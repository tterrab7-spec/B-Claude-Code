#!/usr/bin/env node
/* Pin High host. Node 18+, no dependencies.
 *
 * Serves the app and keeps the GolfKit key on the server, so testers never see it.
 * Also relays swing videos to GolfKit's storage (a browser cannot upload there directly).
 *
 *   GOLFKIT_API_KEY=gk_live_...  ACCESS_CODES=barrett,owyn,guest1  node server.js
 *
 * Env:
 *   GOLFKIT_API_KEY   required. Your GolfKit key.
 *   ACCESS_CODES      comma-separated tester codes. Empty = no code needed (only do that on a private network).
 *   DAILY_CAP_USD     per-code daily spend cap in dollars (default 2).
 *   PORT              default 8080.
 * Put it behind HTTPS (any host that terminates TLS). Phones only share GPS with HTTPS pages.
 */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { Readable } = require('stream');

const KEY = process.env.GOLFKIT_API_KEY || '';
const CODES = (process.env.ACCESS_CODES || '').split(',').map(s => s.trim()).filter(Boolean);
const CAP = Math.round((parseFloat(process.env.DAILY_CAP_USD) || 2) * 1e6);
const PORT = process.env.PORT || 8080;
if (!KEY) { console.error('Set GOLFKIT_API_KEY'); process.exit(1); }

// Tools testers may call. The expensive ones (game grids at $1 to $25, GPU warm-up) are left out on purpose.
const ALLOWED = new Set(('search_courses get_course get_course_score get_course_profile get_course_contact get_course_logo get_course_sentiment ' +
  'find_courses_by_architect get_course_environment list_tees get_tee get_tee_rating get_tee_scorecard get_hole_yardage get_course_handicap ' +
  'recommend_tee get_strokes_on_hole score_hole list_holes get_hole get_green get_green_shape get_fairway get_bunkers get_water get_tee_boxes ' +
  'locate_golfer get_green_distances get_hazard_distances get_distance_to_point get_layup get_hole_elevation get_elevation_at_point get_plays_like ' +
  'get_green_3d get_green_slope get_putt_read list_pro_metrics get_pro_range start_swing_analysis get_swing_status get_swing_score get_swing_findings ' +
  'get_swing_coaching get_swing_frames get_swing_metrics start_shot_tracer get_shot_tracer delete_swing_analysis search_tee_times get_booking_options ' +
  'get_hole_map get_course_map get_wind get_hole_wind get_round_wind get_balance').split(' '));

const spend = new Map(); // code -> { day, micros }
function bucket(code) {
  const day = new Date().toISOString().slice(0, 10);
  let b = spend.get(code);
  if (!b || b.day !== day) { b = { day, micros: 0 }; spend.set(code, b); }
  return b;
}
function auth(req) {
  if (!CODES.length) return 'open';
  const c = String(req.headers['x-access-code'] || '').trim();
  return CODES.includes(c) ? c : null;
}
const send = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const err = (res, status, code, message) => send(res, status, { error: { code, message, charged: false } });
function body(req, limit) {
  return new Promise((ok, no) => {
    const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { no(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks))); req.on('error', no);
  });
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.pdf': 'application/pdf' };
const STATIC = new Set(['index.html', 'sw.js', 'shot-tracer.js', 'Pin-High-Guide.pdf', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'guide.html']);

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/config') return send(res, 200, { pinhigh: true, codeRequired: CODES.length > 0 });

    const tool = (url.pathname.match(/^\/api\/tools\/([a-z0-9_]+)$/) || [])[1];
    if (tool && req.method === 'POST') {
      const who = auth(req);
      if (!who) return err(res, 401, 'bad_code', 'Access code not recognized.');
      if (!ALLOWED.has(tool)) return err(res, 403, 'tool_not_allowed', 'That tool is not available in this app.');
      const b = bucket(who);
      if (b.micros >= CAP) return err(res, 429, 'daily_cap', 'Daily spend cap reached for this access code. It resets at midnight UTC.');
      const raw = await body(req, 64 * 1024);
      const up = await fetch('https://api.golfkit.dev/v1/tools/' + tool, { method: 'POST', headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: raw.length ? raw : '{}' });
      b.micros += parseInt(up.headers.get('x-grassy-cost-micro') || '0', 10) || 0;
      const text = await up.text();
      res.writeHead(up.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(text);
    }

    // One-line yardage for an Apple Watch Shortcut: /api/watch?code=..&course=8709&lat=..&lng=..  ->  "Hole 4: 132 / 145 / 158"
    if (url.pathname === '/api/watch') {
      const q = url.searchParams, code = q.get('code') || '';
      const txt = (st, m) => { res.writeHead(st, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(m); };
      if (CODES.length && !CODES.includes(code)) return txt(401, 'Bad access code');
      const b = bucket(code || 'open'); if (b.micros >= CAP) return txt(429, 'Daily cap reached');
      const at = { courseId: q.get('course'), latitude: parseFloat(q.get('lat')), longitude: parseFloat(q.get('lng')) };
      if (!at.courseId || !isFinite(at.latitude) || !isFinite(at.longitude)) return txt(400, 'Need course, lat, lng');
      const call = async (tool, args) => { const r = await fetch('https://api.golfkit.dev/v1/tools/' + tool, { method: 'POST', headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args) }); b.micros += parseInt(r.headers.get('x-grassy-cost-micro') || '0', 10) || 0; return r.json(); };
      const loc = await call('locate_golfer', at);
      if (!loc.data) return txt(200, (loc.error && loc.error.message) || 'Not on the course');
      const g = await call('get_green_distances', { ...at, hole: loc.data.hole });
      const d = g.data && g.data.green;
      return txt(200, d ? `Hole ${loc.data.hole}: ${d.front} / ${d.center} / ${d.back}` : `Hole ${loc.data.hole}: ${loc.data.toGreenCenterYards} to center`);
    }

    if (url.pathname === '/api/upload' && req.method === 'PUT') {
      if (!auth(req)) return err(res, 401, 'bad_code', 'Access code not recognized.');
      let target; try { target = new URL(String(req.headers['x-upload-url'])); } catch (e) { return err(res, 400, 'bad_upload_url', 'Missing upload URL.'); }
      // Only ever relay to GolfKit's signed storage URLs.
      if (target.protocol !== 'https:' || target.hostname !== 'storage.googleapis.com' || !target.pathname.startsWith('/grassy-')) return err(res, 400, 'bad_upload_url', 'Upload URL is not a GolfKit storage URL.');
      let headers = {}; try { headers = JSON.parse(String(req.headers['x-upload-headers'] || '{}')); } catch (e) {}
      const clean = {};
      for (const [k, v] of Object.entries(headers)) if (/^(content-type|x-goog-[a-z-]+)$/i.test(k)) clean[k] = String(v);
      if (req.headers['content-length']) clean['Content-Length'] = req.headers['content-length'];
      const up = await fetch(target, { method: 'PUT', headers: clean, body: Readable.toWeb(req), duplex: 'half' });
      const text = await up.text();
      return send(res, up.status, { ok: up.ok, status: up.status, detail: up.ok ? undefined : text.slice(0, 300) });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return err(res, 405, 'method', 'Not allowed.');
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!STATIC.has(name)) { res.writeHead(404); return res.end('Not found'); }
    fs.readFile(path.join(__dirname, name), (e, data) => {
      if (e) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  } catch (e) {
    if (!res.headersSent) err(res, 502, 'relay_error', 'The server could not reach GolfKit. Try again.');
    else res.end();
  }
}).listen(PORT, () => console.log('Pin High on http://localhost:' + PORT + (CODES.length ? ' (' + CODES.length + ' access codes)' : ' (no access code)')));

/*
 * GolfKit shot tracer renderer, style grassy-shot-tracer-v1. Draws the "drawing" object of get_shot_tracer on a
 * <canvas> over a <video>, the way the Grassy app draws it: a tapered ribbon that fades in from the tee, a round head,
 * the line revealed with the video's own playback (the head is at points[i] when the video is at points[i].t), the
 * last frame held until drawing.holdUntilT, then APEX and DISTANCE labels. No dependencies; copy it or load it with a
 * <script> tag (it defines window.GolfKitShotTracer, or module.exports under CommonJS).
 *
 *   var tracer = GolfKitShotTracer.attach(video, canvas, result.drawing, { color: 'blue' });
 *   tracer.update({ color: 'red', units: 'metric', carryYards: 251 }); // a golfer's own number shows without "~"
 *   tracer.destroy();
 *
 * The canvas must cover the video element exactly (same box, absolutely positioned over it). The video plays muted
 * and is not looped by the browser: the renderer holds the last frame and loops itself. Options: color (blue, red,
 * yellow, orange, green, white; default blue), showApex and showDistance (default true), units ("imperial" ft/yd,
 * default, or "metric"), apexFeet and carryYards (the golfer's own numbers, in feet and yards), loop (default true).
 *
 * Lower level: GolfKitShotTracer.draw(ctx, drawing, rect, t, options) draws the moment t (seconds into the video)
 * into rect {x, y, width, height}, the rectangle the video picture fills, in the context's units.
 */
(function (root) {
  'use strict';
  var STYLE = 'grassy-shot-tracer-v1';
  var METERS = { apex: 0.3048, distance: 0.9144 };

  /** How far along the line (0..1) the head is at video time t. */
  function drawnAlong(d, t) {
    var p = d.points;
    if (!(t > d.start) || p.length < 2) return 0;
    if (t >= d.end) return 1;
    for (var i = 1; i < p.length; i++) {
      if (p[i].t >= t) {
        if (!(p[i].t > p[i - 1].t)) return 0;
        return p[i - 1].along + (p[i].along - p[i - 1].along) * (t - p[i - 1].t) / (p[i].t - p[i - 1].t);
      }
    }
    return 1;
  }

  /** The ribbon's full width at a point "along" the line, as a fraction of the picture's width. */
  function ribbonWidth(d, along) {
    var r = d.ribbon, top = r.apexAlong === null ? 1 : r.apexAlong;
    if (along <= top || 1 <= top) {
      var f = 1 - along / top;
      if (f !== f) f = 0;
      return r.tipWidth + (r.baseWidth - r.tipWidth) * Math.pow(Math.max(0, f), r.riseExponent);
    }
    return r.farWidth + (r.tipWidth - r.farWidth) * Math.pow(1 - (along - top) / (1 - top), r.fallExponent);
  }

  /** The drawn part of the line in the context's units, ending exactly at the head. */
  function visible(d, along, rect) {
    var p = d.points, out = [];
    for (var i = 0; i < p.length; i++) {
      if (p[i].along >= along) {
        if (i > 0) {
          var q = p[i - 1], u = p[i].along > q.along ? (along - q.along) / (p[i].along - q.along) : 1;
          out.push({ x: rect.x + (q.x + (p[i].x - q.x) * u) * rect.width, y: rect.y + (q.y + (p[i].y - q.y) * u) * rect.height, s: along });
        }
        break;
      }
      out.push({ x: rect.x + p[i].x * rect.width, y: rect.y + p[i].y * rect.height, s: p[i].along });
    }
    return out;
  }

  function rgba(rgb, alpha) {
    return 'rgba(' + Math.round(rgb[0] * 255) + ',' + Math.round(rgb[1] * 255) + ',' + Math.round(rgb[2] * 255) + ',' + alpha + ')';
  }

  function ribbon(ctx, d, rect, along, rgb) {
    var line = visible(d, along, rect);
    if (line.length < 2) return;
    var left = [], right = [], nx = 1, ny = 0, i;
    for (i = 0; i < line.length; i++) {
      var a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
      var dx = b.x - a.x, dy = b.y - a.y, n = Math.sqrt(dx * dx + dy * dy);
      if (n > 0.01) { nx = -dy / n; ny = dx / n; }
      var half = ribbonWidth(d, line[i].s) * rect.width / 2;
      left.push([line[i].x + nx * half, line[i].y + ny * half]);
      right.push([line[i].x - nx * half, line[i].y - ny * half]);
    }
    // One filled shape: a translucent line drawn in pieces shows its seams.
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (i = 1; i < left.length; i++) ctx.lineTo(left[i][0], left[i][1]);
    for (i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
    var fade = d.ribbon.fadeIn, tee = line[0];
    var gradient = ctx.createLinearGradient(tee.x, tee.y, rect.x + fade.to.x * rect.width, rect.y + fade.to.y * rect.height);
    for (i = 0; i < fade.stops.length; i++) gradient.addColorStop(fade.stops[i].offset, rgba(rgb, fade.stops[i].alpha));
    ctx.fillStyle = gradient;
    ctx.fill();
    // The head: a solid round tip.
    var head = line[line.length - 1], r = ribbonWidth(d, head.s) * rect.width / 2;
    ctx.beginPath();
    ctx.arc(head.x, head.y, r, 0, Math.PI * 2);
    ctx.fillStyle = rgba(rgb, d.ribbon.headAlpha);
    ctx.fill();
  }

  /** Whole numbers as the app writes them (half to even). */
  function whole(x) {
    var f = Math.floor(x);
    if (Math.abs(x - f - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1;
    return Math.round(x);
  }

  /** "~92 ft": the label's value with the golfer's units; their own number has no "~". */
  function labelText(kind, label, o) {
    var own = kind === 'apex' ? o.apexFeet : o.carryYards;
    var value = typeof own === 'number' ? own : (kind === 'apex' ? label.feet : label.yards);
    if (typeof value !== 'number' || !isFinite(value)) return null;
    var metric = o.units === 'metric';
    var unit = metric ? 'm' : (kind === 'apex' ? 'ft' : 'yd');
    return (typeof own === 'number' ? '' : '~') + whole(value * (metric ? METERS[kind] : 1)) + ' ' + unit;
  }

  function font(weight, size) {
    return weight + ' ' + size + 'px -apple-system, BlinkMacSystemFont, system-ui, "Helvetica Neue", Helvetica, Arial, sans-serif';
  }

  /** A line's typographic box (as Core Text's), so the pill is as tall as the app's. */
  function measure(ctx, text, weight, size) {
    ctx.font = font(weight, size);
    var m = ctx.measureText(text);
    var ascent = typeof m.fontBoundingBoxAscent === 'number' ? m.fontBoundingBoxAscent : size * 0.952;
    var descent = typeof m.fontBoundingBoxDescent === 'number' ? m.fontBoundingBoxDescent : size * 0.241;
    return { w: m.width, ascent: ascent, h: ascent + descent };
  }

  function roundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** Paints into a layer that is then drawn at alpha, so text over the pill fades as one (the app's transparency layer). */
  function layered(ctx, box, alpha, paint) {
    if (alpha >= 1) { paint(ctx, 0, 0); return; }
    var scale = typeof ctx.getTransform === 'function' ? Math.abs(ctx.getTransform().a) || 1 : 1;
    var w = Math.max(1, Math.ceil(box.w * scale)), h = Math.max(1, Math.ceil(box.h * scale)), layer = null;
    if (typeof OffscreenCanvas === 'function') layer = new OffscreenCanvas(w, h);
    else if (typeof document === 'object' && document.createElement) { layer = document.createElement('canvas'); layer.width = w; layer.height = h; }
    var lctx = layer && layer.getContext('2d');
    if (!lctx) { ctx.save(); ctx.globalAlpha *= alpha; paint(ctx, 0, 0); ctx.restore(); return; }
    lctx.scale(scale, scale);
    lctx.translate(-box.x, -box.y);
    paint(lctx, 0, 0);
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.drawImage(layer, box.x, box.y, w / scale, h / scale);
    ctx.restore();
  }

  /** "APEX" over "~92 ft" on a dark pill, kept inside the picture: above its point, or (tee given) level with it and
   * clear of the whole line, on the roomier side of the tee. Returns its box. */
  function pill(ctx, d, rect, title, value, px, py, tee, avoid, alpha) {
    var P = d.labels.pill, W = rect.width, H = rect.height, unit = Math.min(W, H);
    var a = measure(ctx, title, P.title.weight, unit * P.title.size), b = measure(ctx, value, P.value.weight, unit * P.value.size);
    var pad = unit * P.padding, gap = unit * P.gap, between = unit * P.lineGap;
    var w = Math.max(a.w, b.w) + pad * 2, h = a.h + b.h + between + pad * 1.3;
    var x = px - w / 2, y = py - gap - h;
    if (tee !== null) {
      var clear = d.ribbon.baseWidth * W / 2 + gap, onRight = tee < W * 0.62;
      x = onRight ? Math.max(tee, px) + clear : Math.min(tee, px) - clear - w;
      y = py - h / 2;
    }
    var inset = unit * P.inset;
    x = Math.min(Math.max(inset, x), W - inset - w);
    y = Math.min(Math.max(inset, y), H - inset - h);
    if (avoid && x - pad / 2 < avoid.x + avoid.w && avoid.x < x + w + pad / 2 && y - pad / 2 < avoid.y + avoid.h && avoid.y < y + h + pad / 2) y = avoid.y + avoid.h + pad;
    var box = { x: rect.x + x, y: rect.y + y, w: w, h: h };
    layered(ctx, box, alpha, function (c) {
      var bg = P.background;
      roundedRect(c, box.x, box.y, w, h, h * bg.cornerRadius);
      c.fillStyle = rgba(bg.rgb, bg.alpha);
      c.fill();
      c.textAlign = 'center';
      c.textBaseline = 'alphabetic';
      c.font = font(P.title.weight, unit * P.title.size);
      c.fillStyle = rgba([P.title.gray, P.title.gray, P.title.gray], 1);
      c.fillText(title, box.x + w / 2, box.y + pad * 0.65 + a.ascent);
      c.font = font(P.value.weight, unit * P.value.size);
      c.fillStyle = rgba([P.value.gray, P.value.gray, P.value.gray], 1);
      c.fillText(value, box.x + w / 2, box.y + pad * 0.65 + a.h + between + b.ascent);
    });
    return { x: x, y: y, w: w, h: h };
  }

  function labels(ctx, d, rect, t, o, along) {
    var L = d.labels;
    if (!L) return;
    var taken = null, W = rect.width, H = rect.height, text;
    if (o.showApex !== false && t >= L.apex.showAt && !(along < d.ribbon.apexAlong) && (text = labelText('apex', L.apex, o))) {
      taken = pill(ctx, d, rect, L.apex.title, text, L.apex.x * W, L.apex.y * H, null, null, Math.min(1, (t - L.apex.showAt) / L.pill.fadeSeconds));
    }
    if (o.showDistance !== false && t >= L.distance.showAt && (text = labelText('distance', L.distance, o))) {
      pill(ctx, d, rect, L.distance.title, text, L.distance.x * W, L.distance.y * H, L.teeX * W, taken, Math.min(1, (t - L.distance.showAt) / L.pill.fadeSeconds));
    }
  }

  /** Draws the tracer for the moment t (seconds into the video) into rect, the rectangle the video picture fills. */
  function draw(ctx, d, rect, t, options) {
    var o = options || {};
    if (!d || d.style !== STYLE || !(rect.width > 0) || !(rect.height > 0)) return;
    var along = drawnAlong(d, t);
    if (!(along > 0)) return;
    var own = function (k) { return Object.prototype.hasOwnProperty.call(d.colors, k) && Array.isArray(d.colors[k]) ? d.colors[k] : null; };
    var rgb = own(o.color) || own(d.colors['default']) || [0.10, 0.31, 0.80];
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    ribbon(ctx, d, rect, along, rgb);
    labels(ctx, d, rect, t, o, along);
    ctx.restore();
  }

  /** Where the picture is inside the video element (object-fit: contain, the default), relative to the element. */
  function pictureRect(video) {
    var bw = video.clientWidth, bh = video.clientHeight, vw = video.videoWidth, vh = video.videoHeight;
    if (!(vw > 0) || !(vh > 0)) return { x: 0, y: 0, width: bw, height: bh };
    var scale = Math.min(bw / vw, bh / vh), w = vw * scale, h = vh * scale;
    return { x: (bw - w) / 2, y: (bh - h) / 2, width: w, height: h };
  }

  /** Draws on canvas (laid exactly over video) every frame while the page shows it. */
  function attach(video, canvas, drawing, options) {
    var o = {}, k, alive = true, frame = 0, holdFrom = null;
    for (k in options || {}) o[k] = options[k];
    var ctx = canvas.getContext('2d');
    video.loop = false;
    video.muted = true;
    function restart() {
      holdFrom = null;
      video.currentTime = 0;
      var started = video.play();
      if (started && typeof started.catch === 'function') started.catch(function () {});
    }
    // The clip, then its last frame held until the line has landed and can be read; then again from the start.
    function ended() {
      if (drawing && isFinite(video.duration) && drawing.holdUntilT > video.duration) holdFrom = performance.now();
      else if (o.loop !== false) restart();
    }
    function moved() { holdFrom = null; }
    function paint() {
      if (!alive) return;
      var t = video.currentTime;
      if (holdFrom !== null && drawing) {
        t = video.duration + (performance.now() - holdFrom) / 1000;
        if (t >= drawing.holdUntilT) {
          if (o.loop !== false) { restart(); t = 0; } else t = drawing.holdUntilT;
        }
      }
      var ratio = window.devicePixelRatio || 1, cw = canvas.clientWidth, ch = canvas.clientHeight;
      if (canvas.width !== Math.round(cw * ratio) || canvas.height !== Math.round(ch * ratio)) {
        canvas.width = Math.round(cw * ratio);
        canvas.height = Math.round(ch * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      draw(ctx, drawing, pictureRect(video), t, o);
      frame = requestAnimationFrame(paint);
    }
    video.addEventListener('ended', ended);
    video.addEventListener('seeking', moved);
    video.addEventListener('play', moved);
    frame = requestAnimationFrame(paint);
    return {
      update: function (next) { for (var key in next || {}) o[key] = next[key]; },
      destroy: function () {
        alive = false;
        cancelAnimationFrame(frame);
        video.removeEventListener('ended', ended);
        video.removeEventListener('seeking', moved);
        video.removeEventListener('play', moved);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    };
  }

  var api = { style: STYLE, attach: attach, draw: draw, drawnAlong: drawnAlong, ribbonWidth: ribbonWidth, labelText: labelText };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.GolfKitShotTracer = api;
})(typeof window === 'object' ? window : null);

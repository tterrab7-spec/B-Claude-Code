const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),{pathToFileURL}=require('url');
const D=__dirname,O=path.join(D,'color-versions');
const BASE={ink:'#141418',acc:'#D7263D',cream:'#F6F1EA',line:'#e3dbd0',mute:'#6b6660',light:'#ff8d9b',bright:'#ff5a70',ov:'12,12,16'};
const THEMES={
 'BlackGold':{ink:'#111111',acc:'#CFA94A',cream:'#F8F4EA',line:'#e6dcc6',mute:'#6d6656',light:'#E6CB85',bright:'#EBC65A',ov:'8,8,8',
   css:".badge,.cta,.R{color:#111}.badge{border-color:#111}.phone span,.offer{color:#fff}h2 em,.grow h3 em{color:#96701A}",dark:true},
 'Teal':{ink:'#0E1F26',acc:'#0B7F7A',cream:'#F1F6F5',line:'#d6e2e0',mute:'#5c6b6a',light:'#7FE0D6',bright:'#45D6C8',ov:'8,20,26',css:''},
 'Plum':{ink:'#1B1326',acc:'#7A2BBF',cream:'#F6F2FA',line:'#e2d9ec',mute:'#6a6174',light:'#D7B4FF',bright:'#C68BFF',ov:'16,10,24',css:''}};
function theme(h,t){for(const k in BASE)h=h.split(BASE[k]).join(t[k]);
 if(t.dark)h=h.split("stroke='%23fff'").join("stroke='%23111'");
 return h.replace('</style>',t.css+'</style>');}
(async()=>{const b=await chromium.launch({executablePath:'/opt/pw-browsers/chromium'});
const shot=async(html,w,h,fn)=>{const f=path.join(D,'_tmp.html');fs.writeFileSync(f,html);
 const c=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:3});const p=await c.newPage();
 await p.goto(pathToFileURL(f).href,{waitUntil:'networkidle'});await fn(p);fs.unlinkSync(f);await c.close();};
for(const [n,t] of Object.entries(THEMES)){
 let L=fs.readFileSync(path.join(D,'template.html'),'utf8');
 const v={BADGE_TOP:'Move-in special',BADGE_MAIN:'1st Week<br>FREE',BADGE_SUB:'on monthly suites',BADGE_SIZE:'31'};
 for(const k in v)L=L.split(`__${k}__`).join(v[k]);
 await shot(theme(L,t),816,1056,async p=>{await p.screenshot({path:path.join(O,`SalonSuites-Flyer-${n}.png`)});
  await p.pdf({path:path.join(O,`SalonSuites-Flyer-${n}.pdf`),width:'8.5in',height:'11in',printBackground:true});});
 const P=fs.readFileSync(path.join(D,'postcard.html'),'utf8');
 for(const [sfx,vv] of [['',{B:0,PW:9,PH:6}],['-PrintShop-Bleed',{B:12,PW:9.25,PH:6.25}]]){
  let h=P;for(const k in vv)h=h.split(`__${k}__`).join(vv[k]);
  await shot(theme(h,t),864+2*vv.B,(576+2*vv.B)*2,async p=>{
   if(!vv.B){const s=await p.$$('.side');await s[0].screenshot({path:path.join(O,`SalonSuites-Postcard-6x9-${n}-Front.png`)});await s[1].screenshot({path:path.join(O,`SalonSuites-Postcard-6x9-${n}-Back.png`)});}
   await p.pdf({path:path.join(O,`SalonSuites-Postcard-6x9-${n}${sfx}.pdf`),width:vv.PW+'in',height:vv.PH+'in',printBackground:true});});}}
await b.close();})();

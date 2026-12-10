const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),{pathToFileURL}=require('url');
const T=fs.readFileSync(path.join(__dirname,'postcard.html'),'utf8');
const V={'SalonSuites-Postcard-6x9':{B:0,PW:9,PH:6},'SalonSuites-Postcard-6x9-PrintShop-Bleed':{B:12,PW:9.25,PH:6.25}};
(async()=>{const b=await chromium.launch({executablePath:'/opt/pw-browsers/chromium'});
for(const [n,v] of Object.entries(V)){let h=T;for(const k in v)h=h.split(`__${k}__`).join(v[k]);
 const f=path.join(__dirname,'_tmp.html');fs.writeFileSync(f,h);
 const w=864+2*v.B,ht=576+2*v.B;
 const c=await b.newContext({viewport:{width:w,height:ht*2},deviceScaleFactor:3});const p=await c.newPage();
 await p.goto(pathToFileURL(f).href,{waitUntil:'networkidle'});
 if(!v.B){const s=await p.$$('.side');await s[0].screenshot({path:path.join(__dirname,n+'-Front.png')});await s[1].screenshot({path:path.join(__dirname,n+'-Back.png')});}
 await p.pdf({path:path.join(__dirname,n+'.pdf'),width:v.PW+'in',height:v.PH+'in',printBackground:true});
 fs.unlinkSync(f);await c.close();}
await b.close();})();

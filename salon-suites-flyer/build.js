const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),{pathToFileURL}=require('url');
const T=fs.readFileSync(path.join(__dirname,'template.html'),'utf8');
const V={'Flyer-MoveInSpecial':{BADGE_TOP:'Move-in special',BADGE_MAIN:'1st Week<br>FREE',BADGE_SUB:'on monthly suites',BADGE_SIZE:'31'},
 'Flyer-NoOffer':{BADGE_TOP:'Now leasing',BADGE_MAIN:'Move-In<br>Specials',BADGE_SUB:"Ask us what's available",BADGE_SIZE:'27'}};
(async()=>{const b=await chromium.launch({executablePath:'/opt/pw-browsers/chromium'});
for(const [n,v] of Object.entries(V)){let h=T;for(const k in v)h=h.split(`__${k}__`).join(v[k]);
 const f=path.join(__dirname,n+'.html');fs.writeFileSync(f,h);
 const c=await b.newContext({viewport:{width:816,height:1056},deviceScaleFactor:3});const p=await c.newPage();
 await p.goto(pathToFileURL(f).href,{waitUntil:'networkidle'});
 await p.screenshot({path:path.join(__dirname,`SalonSuites-${n}.png`)});
 await p.pdf({path:path.join(__dirname,`SalonSuites-${n}.pdf`),width:'8.5in',height:'11in',printBackground:true});
 fs.unlinkSync(f);await c.close();}
await b.close();})();

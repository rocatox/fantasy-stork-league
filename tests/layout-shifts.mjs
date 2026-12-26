// Run after npm run build. Gate resources separately so fast responses cannot mask movement.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';

const baseline=process.argv.includes('--baseline');
const root=path.resolve('dist/client');
const origin='http://127.0.0.1:4198';
const now=Date.now();
const birds=Array.from({length:191},(_,i)=>({
  id:'audit-'+i,name:'Research Stork '+(i+1),country:'Spain',longitude:-8+i%18*.7,
  latitude:36+Math.floor(i/18)*.46,distanceToGermanyMiles:900,
  latestValidFixUtc:new Date(now).toISOString(),currentDeployment:true,sex:'f',
  studyId:'audit',portraitId:1+i%20
}));
const migration={successes:2,attempts:3,typicalArrival:'03-20',arrivalSpreadDays:4,pendingYears:0,seasons:[]};
const rankings=Object.fromEntries(birds.map(b=>[b.id,migration]));
const browser=await chromium.launch(process.platform==='win32'&&process.env.AUDIT_BROWSER!=='chromium'?{channel:'msedge'}:{});

async function check(width,view,order,locale='en-US'){
  const mobile=width<=650;
  const context=await browser.newContext({viewport:{width,height:mobile?844:900},isMobile:mobile,hasTouch:mobile,
    deviceScaleFactor:mobile?2:1,serviceWorkers:'block',locale});
  const page=await context.newPage(),errors=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  const gates={birds:Promise.withResolvers(),rankings:Promise.withResolvers(),css:Promise.withResolvers(),map:Promise.withResolvers()};
  await page.addInitScript(()=>{
    window.shifts=[];
    new PerformanceObserver(list=>{
      for(const e of list.getEntries())if(!e.hadRecentInput)window.shifts.push([e.startTime,e.value]);
    }).observe({type:'layout-shift',buffered:true});
  });
  await context.route('**/*',async route=>{
    const u=new URL(route.request().url()),key=u.pathname;
    if(u.origin!==origin)return route.abort();
    if(key==='/api/config')return route.fulfill({json:{clerkPublishableKey:null}});
    if(key==='/api/birds'){
      await gates.birds.promise;
      return route.fulfill({json:{birds,asOf:new Date(now).toISOString(),sources:[]}});
    }
    if(u.pathname==='/api/history/batch')return route.fulfill({json:{birds:u.searchParams.getAll('bird').map(id=>({id,points:[]}))}});
    if(key==='/api/history'){
      if(u.searchParams.has('rankings'))await gates.rankings.promise;
      return route.fulfill({json:{rankings,points:[],migration}});
    }
    if(key.startsWith('/api/'))return route.fulfill({json:{}});
    const file=path.resolve(root,'.'+(key==='/'?'/index.html':key));
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404});
    if(key.includes('MigrationMap-'))await gates[key.endsWith('.css')?'css':'map'].promise;
    return route.fulfill({path:file});
  });
  const positions=[];
  async function sample(){
    await page.waitForTimeout(160);
    positions.push(await page.evaluate(()=>{
      const y=s=>Math.round(document.querySelector(s)?.getBoundingClientRect().top??-1);
      return [y('.birdlist'),y('.scout-board'),y('.scout-entry:nth-of-type(4)'),y('footer')];
    }));
  }
  try{
    await page.goto(origin+'/?view='+view,{waitUntil:'domcontentloaded'});
    await page.locator(view==='birds'?'.scout-board':'.birdlist').waitFor();
    await sample();
    for(const stage of order){
      gates[stage].resolve();
      if(stage==='birds')await page.locator(view==='birds'?'.scout-summary':'.birdrow').first().waitFor();
      if(stage==='rankings')await page.locator('.scout-record').first().waitFor();
      if(stage==='map')await page.locator('.mercator-map canvas').first().waitFor();
      await sample();
    }
    const shifts=await page.evaluate(()=>window.shifts);
    let start=-Infinity,last=-Infinity,score=0,cls=0;
    for(const [ms,value] of shifts){
      if(ms-last>=1000||ms-start>=5000){score=0;start=ms;}
      last=ms;score+=value;cls=Math.max(cls,score);
    }
    console.log(width,locale,view,order.join('/'),cls.toFixed(4),JSON.stringify(positions));
    if(locale==='ar-SA')assert.equal(await page.locator('html').getAttribute('dir'),'rtl');
    assert.deepEqual(errors,[]);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(!baseline){
      assert(cls<0.05,'Unexpected startup shift');
      for(const index of view==='map'?[0]:[1,2]){
        const ys=positions.map(row=>row[index]).filter(y=>y>=0);
        assert(Math.max(...ys)-Math.min(...ys)<=1,'List moved during loading');
      }
    }
  }finally{
    for(const gate of Object.values(gates))gate.resolve();
    await context.close();
  }
}
try{
  for(const width of [1440,390,320,768]){
    await check(width,'birds',['birds','rankings']);
    await check(width,'map',['css','map','birds']);
    await check(width,'map',['birds','css','map']);
  }
  await check(1440,'birds',['birds','rankings'],'ar-SA');
  await check(768,'map',['birds','css','map'],'ar-SA');
  await check(390,'map',['birds','css','map'],'ar-SA');
}finally{await browser.close();}

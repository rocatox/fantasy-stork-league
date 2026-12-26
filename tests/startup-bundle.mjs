// Run against dist/client after npm run build. No live API or external scripts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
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
async function check(mobile,view,fail=false){
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},
    isMobile:mobile,hasTouch:mobile,locale:'en-US',serviceWorkers:'block'});
  const page=await context.newPage(),scripts=[],errors=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message));
  await context.route('**/*',async route=>{
    const u=new URL(route.request().url()),key=u.pathname;
    if(u.origin!==origin)return route.abort();
    if(key==='/api/config')return route.fulfill({json:{clerkPublishableKey:null}});
    if(key==='/api/birds'){
      if(!baseline)assert.equal(u.searchParams.get('view'),'summary');
      return route.fulfill({json:{birds,asOf:new Date(now).toISOString(),sources:[]}});
    }
    if(u.pathname==='/api/history/batch')return route.fulfill({json:{birds:u.searchParams.getAll('bird').map(id=>({id,points:[]}))}});
    if(key==='/api/history')return route.fulfill({json:{rankings,points:[],migration}});
    if(key.startsWith('/api/'))return route.fulfill({json:{}});
    const file=path.resolve(root,'.'+(key==='/'?'/index.html':key));
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404});
    if(key.endsWith('.js')&&!key.includes('trail-worker')){
      if(fail&&key.includes('MigrationMap-'))return route.abort();
      scripts.push(file);
    }
    return route.fulfill({path:file});
  });
  function report(stage){
    const files=scripts.map(file=>fs.readFileSync(file));
    const sum=fn=>files.reduce((n,f)=>n+fn(f),0);
    const gzip=sum(f=>gzipSync(f).length);
    console.log(mobile?'mobile':'desktop',stage,scripts.map(f=>path.basename(f)).join(','),
      sum(f=>f.length),'bytes',gzip,'gzip');
    // Allow modest growth but catch a return to the 832 kB monolithic build.
    if(!baseline)assert(gzip<(stage==='birds'?275000:620000),stage+' startup budget exceeded');
  }
  const nav=name=>page.getByRole('navigation').getByRole('button',{name}).click();
  const map=()=>page.locator('.mercator-map canvas').first().waitFor();
  try{
    await page.goto(origin+'/?view='+view);
    if(fail){
      await page.locator('[data-load-error]').waitFor();
      await nav('Scout storks');
      await page.locator('.scout-summary').first().waitFor();
      await nav('Migration map');
      await page.locator('[data-load-error]').waitFor();
      fail=false;
      await page.locator('[data-load-error] button').click();
      await map();
      console.log('PASS failed map import, alternate navigation and retry');
      return;
    }
    if(view==='map')await map();
    else await page.locator('.scout-summary').first().waitFor();
    report(view);
    if(view==='birds'){
      if(!baseline)assert(!scripts.some(f=>f.includes('MigrationMap-')));
      const initial=scripts.length;
      await nav('Migration map');
      await map();
      report('birds → map');
      if(!baseline)assert(scripts.length>initial);
    }
    const loaded=scripts.length;
    await nav('Scout storks');
    await page.locator('.scout-summary').first().waitFor();
    await nav('Migration map');
    await map();
    assert.equal(scripts.length,loaded);
    await nav('How to play');
    await page.locator('.how-to-play').waitFor();
    await nav('My leagues');
    await page.locator('.league-hub').waitFor();
    if(!baseline){
      assert(scripts.some(f=>f.includes('LeagueHub-')));
      assert(scripts.some(f=>f.includes('HowToPlay-')));
    }
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
}
try{
  for(const mobile of [false,true]){
    await check(mobile,'birds');
    await check(mobile,'map');
  }
  if(!baseline)await check(false,'map',true);
}finally{await browser.close();}

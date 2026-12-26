// Run after npm run build. Use --baseline with the pre-G5.2 build for comparison.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import {mapHistory} from './fixtures/map-history.mjs';

const baseline=process.argv.includes('--baseline');
const touch=process.argv.includes('--touch');
const idle=process.argv.includes('--idle'),priority=process.argv.includes('--priority');
const benchmark=process.argv.includes('--benchmark')||touch||idle,single=process.argv.includes('--single');
const recovery=process.argv.includes('--recovery');
// Compare --filters --unfiltered-build on G5.9 with --filters on G5.11.1.
const filters=process.argv.includes('--filters'),unfiltered=process.argv.includes('--unfiltered-build');
const root=path.resolve(process.env.TRAIL_TEST_ROOT||'dist/client');
// Start each page near the middle of a refresh window so a wall-clock
// boundary cannot invalidate the data during the cache reuse assertions.
// The worker uses real time to wait for page interaction deadlines. Never
// move the page clock ahead of the worker or trail loading can stall.
const now=Math.floor((Date.now()-181000)/600000)*600000+180000;
const birds=Array.from({length:191},(_,i)=>({
  id:i===7?'audit-7':`123456:Sample ${i} / DER AX${i} (eobs + É)`,name:'Research Stork '+(i+1),country:'Spain',longitude:-8+i%18*.7,
  latitude:36+Math.floor(i/18)*.46,distanceToGermanyMiles:900,
  latestValidFixUtc:new Date(now).toISOString(),currentDeployment:true,sex:'f',
  studyId:'audit',portraitId:1+i%20
}));
const migration={successes:2,attempts:3,typicalArrival:'03-20',arrivalSpreadDays:4,pendingYears:0,seasons:[]};
if(filters||benchmark||recovery){
  for(const bird of birds.slice(165))bird.currentDeployment=false;
  for(const bird of birds.slice(0,12))bird.country='Portugal';
}
const rankings=Object.fromEntries(birds.map(b=>[b.id,migration]));
const history=await mapHistory(birds,now);
const browser=await chromium.launch(process.platform==='win32'&&process.env.AUDIT_BROWSER!=='chromium'?{channel:'msedge'}:{});
async function measure(mobile){
  const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},
    isMobile:mobile,hasTouch:mobile,deviceScaleFactor:mobile?2:1,serviceWorkers:'block',locale:'en-US'});
  const page=await ctx.newPage(),cdp=await ctx.newCDPSession(page);
  await page.addInitScript(start=>{
    const origin=performance.now();
    Date.now=()=>start+Math.floor(performance.now()-origin);
  },now+1000);
  if(mobile)await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
  const errors=[],requests=[];
  const batches=[];
  let resumeFirst;
  const firstResponse=new Promise(resolve=>{resumeFirst=resolve;});
  let first=0,failedIds=[];
  let historyBytes=0,revision=now;
  page.on('pageerror',e=>errors.push(e.message));
  await ctx.route('**/*',async route=>{
    const u=new URL(route.request().url()),key=u.pathname;
    if(u.origin!=='http://127.0.0.1:4198')return route.abort();
    if(key==='/api/config')return route.fulfill({json:{clerkPublishableKey:null}});
    if(!key.startsWith('/api/')){
      const file=path.resolve(root,'.'+(key==='/'?'/index.html':key));
      if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404});
      return route.fulfill({path:file});
    }
    if(key==='/api/birds')return route.fulfill({json:{birds,asOf:new Date(revision).toISOString(),sources:[]}});
    if(key==='/api/history/batch'||(u.searchParams.has('timeline')&&u.searchParams.has('start'))){
      first||=Date.now();
      const ids=u.searchParams.getAll('bird');
      batches.push(ids);requests.push(...ids);
      const call=batches.length;
      if(priority&&call===1)await firstResponse;
      if(benchmark||recovery)await new Promise(r=>setTimeout(r,110));
      if(recovery&&call===1){failedIds.push(...ids);return route.fulfill({status:503,json:{error:'offline'}});}
      const response=await history.read(u);
      const json=await response.json();
      if(recovery&&call===2){
        failedIds.push(ids[0]);json.birds[0]={id:ids[0],status:503,error:'History unavailable'};
      }
      historyBytes+=gzipSync(JSON.stringify(json)).length;
      return route.fulfill({status:response.status,json});
    }
    if(key!=='/api/history')return route.fulfill({json:{}});
    if(u.searchParams.has('rankings'))return route.fulfill({json:{rankings}});
    const bird=birds.find(b=>b.id===u.searchParams.get('bird'));
    if(!bird)return route.fulfill({status:404});
    const points=Array.from({length:230},(_,i)=>[+(bird.longitude+.4*Math.sin(i*.12)).toFixed(5),
      +(bird.latitude-i/230).toFixed(5),new Date(now-(230-i)*29*86400000/230).toISOString()]);
    const json={records:230,years:[2026],state:{complete:true},migration,points};
    if(u.searchParams.has('timeline')){
      requests.push(bird.id);
      historyBytes+=gzipSync(JSON.stringify(json)).length;
    }
    return route.fulfill({json});
  });
  const cached=()=>page.locator('main').getAttribute('data-recent-trails-cached');
  const waitAll=()=>page.waitForFunction(()=>document.querySelector('main')?.dataset.recentTrailsCached==='191',null,{timeout:90000});
  try{
    if(priority){
      // Hold the first response in flight until a real gesture takes priority.
      const initial=page.waitForRequest(r=>r.url().includes('/api/history/batch'));
      await page.goto('http://127.0.0.1:4198/?view=map');
      await initial;
      const zoom=page.getByRole('button',{name:'Zoom in',exact:true});
      if(mobile)await zoom.tap();else await zoom.click();
      resumeFirst();
      await page.waitForTimeout(650);
      assert.equal(batches.length,1);
      assert.equal(await cached(),'0');
      await page.waitForFunction(()=>Number(document.querySelector('main')?.dataset.recentTrailsCached)>0);
      await page.locator('.birdrow').first().click();
      await page.locator('input[aria-label="Migration timeline"]').first().waitFor();
      const paused=batches.length;
      assert(paused<Math.ceil(birds.length/6));
      await page.waitForTimeout(1500);
      assert.equal(batches.length,paused);
      assert.deepEqual(errors,[]);
      console.log('PASS zoom defers prefetch and drawing, selection stops queue',{mobile,paused});
      return;
    }
    if(benchmark||recovery){
      const before=history.count(),start=Date.now();
      await page.addInitScript(()=>{
        window.long=[];window.events=[];
        window.strokes=0;
        const gradient=CanvasRenderingContext2D.prototype.createLinearGradient;
        CanvasRenderingContext2D.prototype.createLinearGradient=function(...args){window.strokes++;return gradient.apply(this,args);};
        for(const type of ['longtask','event'])new PerformanceObserver(list=>{
          for(const e of list.getEntries())(type==='event'?window.events:window.long).push(e.duration);
        }).observe({type,buffered:true,durationThreshold:16});
      });
      const initial=page.waitForRequest(r=>r.url().includes('timeline=1')||r.url().includes('/api/history/batch'));
      await page.goto('http://127.0.0.1:4198/?view=map');
      await initial;
      const zoom=page.getByRole('button',{name:'Zoom in',exact:true});
      await page.waitForFunction(()=>Number(document.querySelector('main')?.dataset.recentTrailsCached)>0);
      const firstTrail=Date.now()-start;
      if(touch){
        const out=page.getByRole('button',{name:'Zoom out',exact:true});
        await page.evaluate(()=>{
          window.clicks=[];
          new PerformanceObserver(list=>{
            for(const e of list.getEntries())if(e.name==='click')clicks.push(e.duration);
          }).observe({type:'event',durationThreshold:16});
        });
        for(let i=0;i<9;i++){
          await page.waitForFunction(target=>Number(document.querySelector('main')?.dataset.recentTrailsCached)>=target,1+i*17);
          await (i%2?out:zoom).tap();
        }
      }else if(idle){
        // Leave the initial camera fit uninterrupted for load measurements.
      }else if(mobile)await zoom.tap();
      else await zoom.click();
      if(recovery){
        await page.getByRole('button',{name:'Retry trails'}).click({timeout:90000});
      }
      await page.locator('[data-background-trails="165"]').waitFor({timeout:90000});
      await page.locator('.map-trail-status').waitFor({state:'hidden',timeout:90000});
      const elapsed=Date.now()-start,queue=Date.now()-first;
      const stats=await page.evaluate(()=>({longTasks:long.length,maxTask:Math.max(0,...long),zoomEvent:Math.max(0,...events),gradients:window.strokes,clicks:window.clicks}));
      console.log({mobile,single,recovery,elapsed,queue,firstRequest:first-start,firstTrail,...stats,requests:batches.length,sql:history.count()-before,historyBytes});
      assert.deepEqual(requests.slice(0,165).sort(),birds.slice(0,165).map(b=>b.id).sort());
      assert.deepEqual(requests.slice(165).sort(),failedIds.sort());
      assert.equal(batches.length,single?165:recovery?30:28);
      assert(batches.every(ids=>ids.length<=6));
      assert.deepEqual(errors,[]);
      return;
    }
    if(filters){
      const search=page.getByRole('textbox',{name:'Search storks'});
      const settle=async count=>{
        await page.locator(`[data-background-trails="${count}"]`).waitFor({timeout:90000});
        await page.locator('.map-trail-status').waitFor({state:'hidden',timeout:90000});
        assert.equal(await page.locator('.birdrow').count(),count);
      };
      const check=count=>{
        assert.deepEqual([...requests].sort(),birds.slice(0,count).map(b=>b.id).sort());
        console.log({mobile,unfiltered,timelines:requests.length,historyBytes});
      };
      await page.goto('http://127.0.0.1:4198/?view=birds');
      await page.locator('.scout-summary').first().waitFor();
      await search.fill('Portugal');
      await page.getByRole('navigation').getByRole('button',{name:'Migration map'}).click();
      await settle(12);
      check(unfiltered?191:12);
      await search.fill('no such country');
      await page.locator('.birdrow').first().waitFor({state:'detached'});
      await page.waitForTimeout(1500);
      check(unfiltered?191:12);
      await search.fill('');
      await settle(165);
      check(unfiltered?191:165);
      await page.getByRole('checkbox',{name:'Eligible',exact:true}).uncheck();
      await settle(191);
      check(191);
      await search.fill('Portugal');
      await settle(12);
      await search.fill('');
      await settle(191);
      check(191);
      if(!unfiltered){
        // Narrow the filter while work is in flight. Already-issued requests
        // may finish, but the old queue must stop and never publish stale rows.
        requests.length=0;
        const first=page.waitForRequest(r=>r.url().includes('/api/history/batch'));
        await page.goto('http://127.0.0.1:4198/?view=map');
        await first;
        await search.fill('no such country');
        await settle(0);
        const paused=requests.length;
        assert(paused>0&&paused<165);
        await page.waitForTimeout(1500);
        assert.equal(requests.length,paused);
        await search.fill('Portugal');
        await settle(12);
        assert(requests.slice(paused).every(id=>birds.slice(0,12).some(b=>b.id===id)));
        assert.equal(new Set(requests).size,requests.length);
        console.log('PASS filter change during loading',{mobile,paused});
      }
      assert.deepEqual(errors,[]);
      return;
    }
    await page.goto('http://127.0.0.1:4198/?view=birds');
    await page.waitForFunction(()=>document.querySelectorAll('.scout-summary').length===191);
    if(baseline)await waitAll();
    else await page.waitForTimeout(35000);
    await page.waitForTimeout(4500);
    await cdp.send('HeapProfiler.collectGarbage');
    const heapMiB=((await cdp.send('Runtime.getHeapUsage')).usedSize/1048576).toFixed(1);
    console.log({mobile,baseline,heapMiB,timelines:requests.length,historyBytes,workers:page.workers().length,cached:await cached()});
    assert.equal(requests.length,baseline?191:0);
    assert.equal(await cached(),baseline?'191':'0');
    if(!baseline){
      assert.equal(page.workers().length,0);
      const nav=name=>page.getByRole('navigation').getByRole('button',{name}).click();
      await page.locator('.scout-summary').first().click();
      await page.locator('.scout-card-slot[aria-busy="false"]').waitFor();
      await nav('My leagues');
      await page.locator('.settings-toggle').click();await page.locator('.settings-rules').click();
      await page.locator('.settings-toggle').click();
      await page.waitForTimeout(1500);
      assert.equal(requests.length,0);
      await nav('Migration map');
      await page.waitForFunction(()=>Number(document.querySelector('main')?.dataset.recentTrailsCached)>0);
      await nav('Scout storks');
      await page.waitForTimeout(500);
      const paused=requests.length;
      assert(paused>0&&paused<birds.length);
      await page.waitForTimeout(1500);
      assert.equal(requests.length,paused);
      await nav('Migration map');
      await waitAll();
      await page.locator('.map-trail-status').waitFor({state:'hidden'});
      await page.locator('[data-background-trails="191"]').waitFor();
      assert.equal(requests.length,191);
      assert.equal(new Set(requests).size,191);
      await page.locator('.settings-toggle').click();await page.locator('.settings-rules').click();
      await nav('Migration map');
      await page.locator('[data-background-trails="191"]').waitFor();
      await page.waitForTimeout(1800);
      assert.equal(requests.length,191);
      revision+=1000;
      await nav('Scout storks');
      // Navigation may reuse a fresh roster. Resume to discover the revision.
      await page.waitForTimeout(1100);
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await page.locator('main[data-recent-trails-cached="0"]').waitFor();
      await page.waitForTimeout(1500);
      assert.equal(requests.length,191);
      await nav('Migration map');
      await page.waitForFunction(()=>Number(document.querySelector('main')?.dataset.recentTrailsCached)>0);
      assert(requests.length>191);
      console.log('PASS pause, resume, reuse and revision refresh',{mobile,paused});
      await page.goto('http://127.0.0.1:4198/?view=map&bird=audit-7');
      await page.locator('[data-selected-bird="audit-7"]').waitFor();
      await page.locator('input[aria-label="Migration timeline"]').first().waitFor();
      const selectedCount=requests.length;
      await page.waitForTimeout(2200);
      assert.equal(requests.at(-1),'audit-7');
      assert.equal(requests.length,selectedCount);
      assert.equal(await cached(),'0');
      console.log('PASS selected bird opens without background trails',{mobile});
    }
    assert.deepEqual(errors,[]);
  }finally{resumeFirst();await ctx.close();}
}
try{for(const mobile of touch?[true]:[false,true])await measure(mobile);}
finally{await browser.close();}

// Run with --baseline against the pre-G5.3 app.
import assert from 'node:assert/strict';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {notificationDefaults} from '../lib/notifications.mjs';

const baseline=process.argv.includes('--baseline');
const step=process.argv.includes('--paced')?5:1;
const assets=new Map();
for(const [entry,outfile] of [['tests/fixtures/desktop-entry.tsx','app.js'],['lib/trail-worker.ts','trail-worker.ts']]){
  const bundle=await build({entryPoints:[entry],outfile,bundle:true,write:false,format:'esm',jsx:'automatic',
    loader:{'.svg':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
  for(const file of bundle.outputFiles)assets.set('/'+path.basename(file.path),file.text);
}
const now=Date.parse('2026-11-08T12:00:00Z');
const birds=Array.from({length:12},(_,i)=>({id:'audit-'+i,name:'Research Stork '+(i+1),country:'Spain',longitude:-5+i*.4,latitude:37+i*.2,distanceToGermanyMiles:900,latestValidFixUtc:new Date(now).toISOString(),currentDeployment:true,sex:'f',sourceUrl:'https://example.test/study',studyId:'audit',portraitId:i+1}));
const migration={successes:2,attempts:3,typicalArrival:'03-20',arrivalSpreadDays:4,pendingYears:0,seasons:[{year:2025,attempt:true,arrival:'2025-03-20T12:00:00Z'}]};
const league={id:'audit-league',name:'Isolated audit league',owner:'audit-alice',invite:'012345',year:2027,status:'ready',size:3,members:[{id:'audit-alice',name:'Alice'},{id:'audit-bob',name:'Bob'}],picks:birds.slice(0,6).map((b,i)=>({birdId:b.id,bird:b,userId:i<3?'audit-alice':'audit-bob'})),trades:[]};

const browser=await chromium.launch(process.platform==='win32'?{channel:'msedge'}:{});
try{
 for(const mobile of [false,true]){
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
  const page=await context.newPage(),errors=[],counts={birds:0,leagues:0};
  let userId='audit-alice';
  page.on('pageerror',e=>errors.push(e.message));
  const time=s=>page.clock.setFixedTime(new Date(now+s*1000));
  await time(0);
  await context.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin!=='http://127.0.0.1:4197')return route.abort();
    if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Isolated desktop audit</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>'});
    if(assets.has(u.pathname))return route.fulfill({contentType:u.pathname.endsWith('css')?'text/css':'text/javascript',body:assets.get(u.pathname)});
    if(req.method()==='GET'&&u.pathname==='/api/birds')counts.birds++;
    if(req.method()==='GET'&&u.pathname==='/api/leagues')counts.leagues++;
    const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if(u.pathname==='/api/birds')return send({birds,asOf:new Date(now).toISOString(),sources:[]});
    if(u.pathname==='/api/leagues')return send({signedIn:true,userId,leagues:[{...league,name:userId+' league'}]});
    if(u.pathname==='/api/lists')return send({lists:[]});
    if(u.pathname==='/api/notifications')return send({items:[],preferences:notificationDefaults});
    if(u.pathname==='/api/history/batch')return send({birds:u.searchParams.getAll('bird').map(id=>({id,points:[]}))});
    if(u.pathname==='/api/history')return send({rankings:Object.fromEntries(birds.map(b=>[b.id,migration])),points:[],migration});
    return send({ok:true});
  });
  await page.goto('http://127.0.0.1:4197/?view=map');
  await page.locator('.birdrow').first().waitFor({timeout:8000});
  const nav=async name=>{
    await page.getByRole('navigation').getByRole('button',{name}).click();
    await page.waitForTimeout(120);
  };
  const views=['Migration map','Scout storks','My leagues'];
  for(let i=1;i<18;i++){
    await time(i*step);
    await nav(views[i%3]);
  }
  await page.locator('.league-chip').first().waitFor({timeout:5000});
  console.log({mobile,baseline,step,...counts});
  assert.deepEqual(errors,[]);
  assert.deepEqual(counts,baseline?{birds:18,leagues:19}:step===5?{birds:2,leagues:5}:{birds:1,leagues:1});
  if(!baseline&&step===1){
    await time(21);
    await nav('Scout storks');
    assert.deepEqual(counts,{birds:1,leagues:2});
    await time(62);
    await nav('My leagues');
    assert.deepEqual(counts,{birds:2,leagues:3});
    await time(64);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(300);
    assert.deepEqual(counts,{birds:3,leagues:4});
    const switchTo=async id=>{
      userId=id;
      await page.evaluate(detail=>window.dispatchEvent(new CustomEvent('fixture-account',{detail})),id);
    };
    const chip=page.locator('.league-chip');
    await switchTo('audit-bob');
    await chip.filter({hasText:'audit-bob league'}).waitFor({timeout:5000});
    await switchTo('');
    await chip.waitFor({state:'hidden',timeout:5000});
    await switchTo('audit-alice');
    await chip.filter({hasText:'audit-alice league'}).waitFor({timeout:5000});
    assert.deepEqual(counts,{birds:3,leagues:6});
    await nav('Scout storks');
    const search=page.getByRole('textbox',{name:'Search storks'});
    await search.fill('Research');
    const sort=page.locator('.sort-filter-trigger');
    await sort.click();
    await page.getByRole('menuitemradio',{name:'Closest to Germany'}).click();
    const eligible=page.getByRole('checkbox',{name:'Eligible'});
    await eligible.uncheck();
    const refresh=page.getByRole('button',{name:'Refresh updates'});
    const before={...counts};
    const starred=page.getByRole('checkbox',{name:'Starred storks'});await page.locator('.starred-filter').click();
    const reads=new Set();
    page.on('request',req=>reads.add(new URL(req.url()).pathname+new URL(req.url()).search));
    await refresh.click();
    await page.waitForFunction(()=>document.querySelector('.manual-refresh')?.getAttribute('aria-busy')==='false');
    await page.waitForTimeout(250);
    assert.deepEqual(counts,{birds:before.birds+1,leagues:before.leagues+1});
    for(const url of ['/api/notifications','/api/lists','/api/history?rankings=1'])assert.ok(reads.has(url),url);
    assert.equal(await search.inputValue(),'Research');
    assert.match(await sort.innerText(),/Closest to Germany/);
    assert.equal(await eligible.isChecked(),false);
    assert.equal(await starred.isChecked(),true);
    for(const width of [320,360,390,768,1440]){
      await page.setViewportSize({width,height:840});
      const [brand,button,bell]=await Promise.all(['.brand','.manual-refresh','.notification-bell'].map(s=>page.locator(s).boundingBox()));
      assert.ok(button.x+button.width<=bell.x+1&&brand.x+brand.width<=button.x+1,'header spacing at '+width);
      assert.ok(await page.evaluate(()=>document.querySelector('header').scrollWidth<=innerWidth),'header overflow at '+width);
    }
    assert.deepEqual(errors,[]);
  }
  await context.close();
 }
}finally{await browser.close();}

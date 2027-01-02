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
    // Model the signed-in avatar without loading Clerk or using a real account.
    await page.locator('header .accountcontrols button').evaluate(button=>{
      button.style.padding='2px';
      button.innerHTML='<span class="cl-avatarBox" style="display:block;width:40px;height:40px;border-radius:50%;background:gold"></span>';
    });
    for(const width of (mobile?[320,390,768]:[960,1280,1440])){
      await page.setViewportSize({width,height:580});
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.waitForTimeout(300);
      const metrics=()=>page.evaluate(()=>{
        const rect=s=>document.querySelector(s).getBoundingClientRect();
        const h=rect('header'),logo=rect('.brand-mark'),avatar=rect('.cl-avatarBox');
        return {y:scrollY,top:h.top,height:h.height,logo:logo.width,avatar:avatar.width,
          overflow:document.querySelector('header').scrollWidth>innerWidth+1,
          edge:avatar.right,content:rect('main').top+scrollY};
      });
      const start=await metrics();
      const scroll=async y=>{
        await page.evaluate(top=>window.scrollTo(0,top),y);
        await page.waitForFunction(expected=>Number(document.querySelector('header').style.getPropertyValue('--shrink'))===expected,Math.min(y/160,1),{timeout:3000});
        return metrics();
      };

      const first=await scroll(1),middle=await scroll(80);
      assert.equal(first.y,1);
      assert.ok(first.height<start.height&&middle.height<first.height,JSON.stringify({width,start,first,middle}));
      assert.ok(Math.abs(start.content-middle.content)<=1);
      await scroll(210);
      await page.waitForTimeout(350);
      const small=await metrics();
      assert.equal(small.top,0);
      assert.ok(small.height<middle.height&&small.logo<middle.logo&&middle.logo<first.logo);
      assert.ok(Math.abs(middle.logo-(small.logo+start.logo)/2)<0.1);
      assert.deepEqual(await scroll(80),middle);
      await scroll(210);
      assert.ok(small.height<start.height&&small.logo<start.logo&&small.avatar<start.avatar);
      assert.ok(small.logo>=28&&small.avatar>=28&&small.edge<=width&&!small.overflow);
      assert.ok(Math.abs(start.content-small.content)<=1);
      const accountRow=page.locator('header .brand,header .header-account');
      const tabs=page.locator('header nav button');
      if(width<=650){
        assert.ok(await accountRow.evaluateAll(els=>els.every(el=>getComputedStyle(el).visibility==='hidden')));
        const navBox=await page.locator('header nav').boundingBox();
        assert.ok(navBox.y<=3&&small.height<=navBox.height+7);
        assert.equal(await tabs.count(),3);
        await tabs.first().focus();
        await page.keyboard.press('Tab');
        assert.ok(await tabs.nth(1).evaluate(el=>el===document.activeElement));
      }else{
        await page.locator('.manual-refresh').focus();
        await page.keyboard.press('Tab');
        assert.ok(await page.locator('.notification-bell').evaluate(el=>el===document.activeElement));
      }
      assert.ok(await page.evaluate(()=>scrollY>96));
      assert.ok(await page.locator('header nav button').evaluateAll(buttons=>buttons.every(b=>{
        const rect=b.getBoundingClientRect();
        return b.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
      })));
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.waitForTimeout(350);
      assert.deepEqual(await metrics(),start);
      assert.ok(await accountRow.evaluateAll(els=>els.every(el=>getComputedStyle(el).visibility==='visible')));
    }
    await page.setViewportSize({width:mobile?390:1440,height:850});
    await page.evaluate(()=>window.scrollTo(0,200));
    await page.locator('header.is-compact').waitFor({timeout:3000});
    const expansion=await page.evaluate(async()=>{
      const header=document.querySelector('header');
      const heights=[header.getBoundingClientRect().height];
      header.querySelector('nav button').click();
      for(let i=0;i<60;i++){
        await new Promise(requestAnimationFrame);
        heights.push(header.getBoundingClientRect().height);
        if(!Number(header.style.getPropertyValue('--shrink')))break;
      }
      return {heights,y:scrollY};
    });
    assert.equal(expansion.y,0);
    assert.ok(expansion.heights.some(h=>h>expansion.heights[0]&&h<expansion.heights.at(-1)));
    await nav('Scout storks');
    assert.equal(await page.evaluate(()=>scrollY),0);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>window.scrollTo(0,170));
    await page.locator('header.is-compact').waitFor({timeout:3000});
    assert.equal(await page.locator('.brand-mark').evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.locator('header.is-compact').waitFor({state:'hidden',timeout:3000});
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

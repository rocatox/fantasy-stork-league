import {checkInstallation} from './installation-ui.mjs';
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import http from 'node:http';
import{build}from'esbuild';import {launchBrowser} from './launch-browser.mjs';
import{notificationDefaults}from'../lib/notifications.mjs';
const out=path.resolve('.runner/new-player');fs.mkdirSync(out,{recursive:true});
await build({entryPoints:['tests/fixtures/new-player-entry.tsx'],outfile:out+'/app.js',bundle:true,format:'esm',jsx:'automatic',loader:{'.svg':'dataurl'},define:{'process.env.NODE_ENV':'"development"'}});
await build({entryPoints:['lib/trail-worker.ts'],outfile:out+'/trail-worker.ts',bundle:true,format:'esm'});
fs.writeFileSync(out+'/index.html','<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Isolated new-player walkthrough</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://local').pathname;let file;for(const root of[out,path.resolve('public')]){const p=path.resolve(root,'.'+(name==='/'?'/index.html':name));if(p.startsWith(root+path.sep)&&fs.existsSync(p)&&fs.statSync(p).isFile()){file=p;break;}}if(!file){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.css')?'text/css':/\.(js|ts)$/.test(file)?'application/javascript':file.endsWith('.webp')?'image/webp':'text/html');fs.createReadStream(file).pipe(res);});
await new Promise(r=>server.listen(4199,'127.0.0.1',r));
const browser=await launchBrowser();
const translations=JSON.parse(fs.readFileSync('app/translations.json','utf8'));
const results=[];const now=Date.parse('2026-11-28T12:00:00Z');
try{
 await checkInstallation(browser,'http://127.0.0.1:4199',translations);
 for(const width of[1440,390,320])for(const theme of['light','dark']){
 console.log("Walkthrough",width,theme);
 const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,serviceWorkers:'block'});const page=await context.newPage(),errors=[],external=[];
 // On mobile, scroll back to the account row before using its controls.
 async function revealAccount(){
  if(width>650)return;
  await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
  await page.waitForFunction(()=>window.scrollY===0&&!Number(document.querySelector('header').style.getPropertyValue('--shrink')));
 }
 await context.addInitScript(({now})=>{const RealDate=Date;window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};},{now});
 page.on('pageerror',e=>errors.push(e.message));
 await context.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{if(window.failCopy)throw Error('Clipboard denied');window.copiedInvite=text;}}});});
 const birds=Array.from({length:4},(_,i)=>({id:'new-bird-'+i,name:['Éloïse-Anne','Long named stork','Bernard','Jack'][i],studyId:'isolated',country:'Spain',countryCode:'ES',latitude:37+i*.1,longitude:-5+i*.1,latestValidFixUtc:new Date(now).toISOString(),distanceToGermanyMiles:900,currentDeployment:true,portraitId:144+i}));
 const league={id:'welcome-league',name:'First flock',owner:'host',invite:'001234',year:2027,status:'lobby',size:2,members:[{id:'host',name:'Host'}],picks:[],trades:[]};
 let leagueReads=0,joined=false,joinAttempts=0,pickAttempts=0,failJoin=true,invalidCode=false,items=[];
 await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(u.origin!=='http://127.0.0.1:4199'){external.push(u.origin);return route.abort();}if(!u.pathname.startsWith('/api/'))return route.continue();const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  if(u.pathname==='/api/birds')return send({birds,asOf:new Date(now).toISOString(),sources:[]});
  if(u.pathname==='/api/lists')return send({lists:[]});
  if(u.pathname==='/api/history/batch')return send({birds:u.searchParams.getAll('bird').map(id=>({id,points:[]}))});
  if(u.pathname==='/api/history')return send(u.searchParams.has('rankings')?{rankings:{}}:{records:2,years:[2026],migration:{successes:0,attempts:0,seasons:[],pendingYears:0},state:{complete:true},points:[]});
  if(u.pathname==='/api/leagues'){
   if(req.method()==='POST'){const b=req.postDataJSON();assert.equal(req.headers().authorization,'Bearer isolated-player-token');if(b.action==='join'){joinAttempts++;if(invalidCode)return send({error:'Invite not found or joining has closed.'},404);assert.equal(b.invite,'001234');if(failJoin){failJoin=false;return send({error:'Temporarily unavailable. Please retry.'},503);}await new Promise(r=>setTimeout(r,150));if(!joined)league.members.push({id:'new-player',name:'NewPlayer'});joined=true;return send({league});}if(b.action==='pick'){pickAttempts++;assert.equal(b.id,league.id);assert.ok(!league.picks.some(p=>p.birdId===b.birdId));league.picks.push({birdId:b.birdId,bird:birds.find(x=>x.id===b.birdId),userId:'new-player'});return send({league});}return send({error:'Unexpected write'},400);}
   leagueReads++;return send({signedIn:true,userId:'new-player',leagues:joined?[league]:[]});
  }
  if(u.pathname==='/api/notifications'){if(req.method()==='POST'){const b=req.postDataJSON();assert.equal(b.action,'read');items=items.map(x=>x.id===b.id?{...x,read:true}:x);}return send({items,unread:items.filter(x=>!x.read).length,preferences:notificationDefaults,emailReady:true});}
  throw Error('Unexpected endpoint '+u.pathname);
 });
 async function layout(stage){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${width} ${theme} ${stage} overflow`);await page.screenshot({path:`${out}/${width}-${theme}-${stage}.png`,fullPage:true});}
 await page.goto('http://127.0.0.1:4199/?invite=001234');
 const hub=page.getByRole('region',{name:'My leagues'});await hub.getByText('Your flock starts here.',{exact:true}).waitFor();await layout('signed-out');
 await hub.getByRole('button',{name:'Sign in with Google or email'}).click();
 const code=page.getByLabel('Invite code',{exact:true}),join=hub.locator('form').getByRole('button',{name:'Join league',exact:true});await code.waitFor();assert.equal(await code.inputValue(),'001234');assert.ok(await join.isDisabled());
 await page.evaluate(()=>window.setFixtureUsername('OverlongUsername12345'));assert.ok(await join.isDisabled());
 await page.evaluate(()=>window.setFixtureUsername('NewPlayer'));await page.waitForFunction(()=>!document.querySelector('.league-entry-body form button').disabled);assert.equal(await code.inputValue(),'001234');await layout('join');
 await code.fill('12');assert.equal(await code.evaluate(e=>e.checkValidity()),false);
 invalidCode=true;await code.fill('999999');await join.click();await page.getByText('Invite not found or joining has closed.',{exact:true}).waitFor();assert.equal(joined,false);invalidCode=false;await code.fill('001234');
 const beforeFailure=leagueReads;
 await join.click();await page.getByText("We couldn't confirm your change. Check the refreshed league before trying again.",{exact:true}).waitFor();assert.equal(await code.inputValue(),'001234');assert.equal(joinAttempts,2);assert.equal(leagueReads,beforeFailure+1);
 await join.evaluate(e=>{e.click();e.click();});await page.getByRole('heading',{name:'First flock',exact:true}).waitFor();assert.equal(joinAttempts,3);assert.equal(league.members.filter(m=>m.id==='new-player').length,1);
 await page.waitForURL(url=>!url.searchParams.has('invite')&&url.searchParams.get('league')===league.id,{timeout:5000});
 await page.getByRole('button',{name:'Copy invite code',exact:true}).click();assert.equal(await page.evaluate(()=>window.copiedInvite),'001234');
 await page.getByRole('button',{name:'Copy invite link',exact:true}).click();const sharedLink=await page.evaluate(()=>window.copiedInvite);assert.equal(sharedLink,'http://127.0.0.1:4199/?invite=001234');
 await page.evaluate(()=>window.failCopy=true);await page.getByRole('button',{name:'Copy invite link',exact:true}).click();await page.getByText('Copy the invite link using Show invite link below.',{exact:true}).waitFor();await page.getByText('Show invite link',{exact:true}).click();assert.equal(await page.getByLabel('League invite link',{exact:true}).inputValue(),sharedLink);await layout('lobby');
 // Reopening the shared link uses the same idempotent join path.
 await page.goto(sharedLink);await page.getByRole('region',{name:'My leagues'}).getByRole('button',{name:'Sign in with Google or email'}).click();await page.evaluate(()=>window.setFixtureUsername('NewPlayer'));await page.waitForFunction(()=>!document.querySelector('.league-entry-body form button').disabled);await page.getByRole('region',{name:'My leagues'}).locator('form').getByRole('button',{name:'Join league',exact:true}).click();await page.getByRole('heading',{name:'First flock',exact:true}).waitFor();assert.equal(league.members.filter(m=>m.id==='new-player').length,1);

 league.status='draft';league.members=[league.members[1],league.members[0]];
 items=[{id:'turn-1',title:'Your turn to draft',body:'Choose a stork for your first flock.',leagueName:league.name,leagueId:league.id,createdAt:now,read:false,active:true,actionable:true}];
 // Simulate the host starting the draft while the new player is on another tab.
 await revealAccount();
 await page.locator('.settings-toggle').click();await page.getByRole('button',{name:'How to play',exact:true}).click();
 await page.locator('.rules-back').waitFor();
 await revealAccount();
 await page.getByRole('button',{name:/^Notifications(?:, \d+ unread)?$/}).click();await page.getByRole('button',{name:/Your turn to draft/}).click();
 // The regular league refresh picks up the host change; no player write is needed.
 await page.evaluate(()=>{document.dispatchEvent(new Event('visibilitychange'));});
 await page.getByRole('heading',{name:'You’re on the clock.',exact:true}).waitFor();
 const draft=page.getByRole('button',{name:/^Draft (this stork|Éloïse-Anne)$/});assert.ok(await draft.isDisabled());await page.getByRole('searchbox',{name:'Search draftable storks'}).fill('  eloise  ');assert.equal(await page.locator('.draft-bird').count(),1);assert.match(await page.locator('.draft-bird').innerText(),/Éloïse/);await page.locator('.draft-bird').first().click();assert.ok(await draft.isEnabled());await layout('draft');await draft.click();
 await page.getByRole('button',{name:'Waiting for your turn',exact:true}).waitFor();assert.equal(pickAttempts,1);assert.equal(league.picks.length,1);await layout('picked');
 await revealAccount();
 await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('checkbox',{name:'Draft & league stages — In-app',exact:true}).waitFor();
 for(const box of await page.getByRole('checkbox',{name:/— In-app$/}).all())assert.ok(await box.isChecked());for(const box of await page.getByRole('checkbox',{name:/— Email$/}).all())assert.equal(await box.isChecked(),false);await layout('settings');
 // Language changes preserve the joined league and pick, and never submit notification updates.
 for(const lang of ['es','de','fr','ar']){
  const label=key=>translations[key][lang];
  await page.locator('select[aria-label]').filter({has:page.locator('option[value="auto"]')}).selectOption(lang);
  await page.waitForFunction(lang=>document.documentElement.lang===lang,lang);
  await page.getByRole('heading',{name:label('Settings'),exact:true}).waitFor();assert.equal(await page.locator('html').getAttribute('dir'),lang==='ar'?'rtl':'ltr');
  assert.equal(JSON.parse(await page.evaluate(()=>localStorage.getItem('stork-preferences:new-player'))).language,lang);
  await layout('settings-'+lang);
  await page.locator('.account-privacy > summary').click();const request=page.locator('.account-privacy textarea');await request.fill('Your pick');const kind=page.locator('.account-privacy select');await kind.selectOption('Copy of my account data');
  await page.locator('select').filter({has:page.locator('option[value="auto"]')}).selectOption('en');await page.waitForFunction(()=>document.documentElement.lang==='en');assert.equal(await request.inputValue(),'Your pick');assert.equal(await kind.inputValue(),'Copy of my account data');
  await page.locator('select').filter({has:page.locator('option[value="auto"]')}).selectOption(lang);await page.waitForFunction(lang=>document.documentElement.lang===lang,lang);assert.equal(await request.inputValue(),'Your pick');await page.locator('.account-privacy > summary').click();
  await page.getByRole('button',{name:label('Scout storks'),exact:true}).click();await page.locator('.scout-summary').first().waitFor();await layout('scout-'+lang);
  await page.locator('.scout-summary').first().click();await page.locator('.scout-card-slot').first().waitFor();await layout('scout-open-'+lang);
  await page.getByRole('button',{name:label('Migration map'),exact:true}).click();await page.locator('.birdrow').filter({hasText:'Éloïse-Anne'}).click();await page.getByRole('heading',{name:'Éloïse-Anne',exact:true}).waitFor();assert.equal(await page.locator('.profile h2').textContent(),'Éloïse-Anne');await layout('map-'+lang);
  const sortControl=page.locator('.sort-filter-trigger').first();assert.ok((await sortControl.innerText()).includes(label('Name A–Z')));
  await revealAccount();
  if(lang==='ar'){assert.equal(await page.locator('.map-interaction-layer').evaluate(e=>getComputedStyle(e).direction),'ltr');await sortControl.click();await page.getByRole('menuitemradio',{name:label('Closest to Germany'),exact:true}).click();await sortControl.click();await page.getByRole('menuitemradio',{name:label('Name A–Z'),exact:true}).click();}

  await page.locator('.settings-toggle').click();await page.getByRole('button',{name:label('How to play'),exact:true}).click();await page.getByRole('heading',{name:label('The Season'),exact:true}).waitFor();
  await page.getByRole('button',{name:label('My leagues'),exact:true}).click();await page.getByRole('heading',{name:'First flock',exact:true}).waitFor();assert.equal(league.picks.length,1);assert.equal(league.members.length,2);
  await page.getByRole('button',{name:label('Settings'),exact:true}).click();
 }
 await page.evaluate(()=>{Object.defineProperty(navigator,'languages',{value:['it-IT','fr-CA','de-DE'],configurable:true});window.dispatchEvent(new Event('languagechange'));});
 await page.locator('select').filter({has:page.locator('option[value="auto"]')}).selectOption('auto');await page.waitForFunction(()=>document.documentElement.lang==='fr');
 await page.evaluate(()=>{Object.defineProperty(navigator,'languages',{value:['ar-EG','en-US'],configurable:true});window.dispatchEvent(new Event('languagechange'));});await page.waitForFunction(()=>document.documentElement.lang==='ar'&&document.documentElement.dir==='rtl');
 await page.evaluate(()=>{Object.defineProperty(navigator,'languages',{value:['ja-JP'],configurable:true});window.dispatchEvent(new Event('languagechange'));});await page.waitForFunction(()=>document.documentElement.lang==='en'&&document.documentElement.dir==='ltr');
 if(width===390&&theme==='light'){
  const joins=joinAttempts,picks=pickAttempts;
  const tab=name=>page.getByRole('button',{name,exact:true});
  const profile=page.locator('.profile-close');
  const overview=page.locator('.league-chip').first();
  const leaguePage=page.locator('.league-back');
  const scout=page.locator('.scout-summary').first();
  const rows=page.locator('.birdrow');
  await tab('My leagues').click();
  await leaguePage.click();await overview.waitFor();
  await overview.click();await leaguePage.waitFor();
  await page.goBack();await overview.waitFor();
  assert.equal(new URL(page.url()).searchParams.has('league'),false);
  await page.goForward();await leaguePage.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('league'),league.id);
  await leaguePage.click();await overview.waitFor();
  await tab('Scout storks').click();await scout.waitFor();
  if(await page.evaluate(()=>typeof window.CloseWatcher==='function')){
   // Escape delivers the browser's close request in desktop Chromium.
   await scout.click();await page.locator('.scout-card-slot').first().waitFor();
   await page.keyboard.press('Escape');
   await page.locator('.scout-card-slot').first().waitFor({state:'detached'});
   assert.equal(await scout.getAttribute('aria-expanded'),'false');
  }
  await page.locator('.notification-bell').click();
  await page.locator('dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({state:'detached'});
  await scout.waitFor();
  await tab('Migration map').click();await rows.first().waitFor();
  const depth=await page.evaluate(()=>history.length);
  await tab('Migration map').click();
  assert.equal(await page.evaluate(()=>history.length),depth);
  await rows.first().click();await profile.waitFor();
  await rows.nth(1).click();
  const second=page.url();
  assert.ok(new URL(second).searchParams.has('bird'));
  await page.goBack();await profile.waitFor({state:'detached'});
  assert.equal(new URL(page.url()).searchParams.has('bird'),false);
  await page.goForward();await profile.waitFor();assert.equal(page.url(),second);
  await profile.click();await profile.waitFor({state:'detached'});
  await page.goBack();await scout.waitFor();
  await page.locator('.settings-toggle').click();
  await tab('How to play').click();await page.locator('.rules-back').waitFor();
  await page.goBack();await tab('How to play').waitFor();
  await page.goBack();await scout.waitFor();
  await page.goBack();await overview.waitFor();
  // A fresh deep link should not trap the user inside a synthetic root.
  await page.goto('about:blank');
  await page.goto('http://127.0.0.1:4199/?view=map&bird=new-bird-0');
  await profile.waitFor();
  await page.goBack();
  assert.equal(page.url(),'about:blank');
  assert.equal(joinAttempts,joins);assert.equal(pickAttempts,picks);
  console.log('PASS Back/Forward, league overview, profile switching, explicit close, settings and no replay');
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);results.push({width,theme,joinAttempts,pickAttempts,passed:true});await context.close();
 }
 console.log(JSON.stringify({scenarios:results.length,results,externalRequests:0,realEmails:0}));
}finally{await browser.close();server.close();}

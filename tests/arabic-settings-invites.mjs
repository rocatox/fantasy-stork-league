import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import http from 'node:http';
import{build}from'esbuild';import {launchBrowser} from './launch-browser.mjs';
import{notificationDefaults}from'../lib/notifications.mjs';
const out=path.resolve('.runner/arabic-settings-invites');fs.mkdirSync(out,{recursive:true});
await build({entryPoints:['tests/fixtures/new-player-entry.tsx'],outfile:out+'/app.js',bundle:true,format:'esm',jsx:'automatic',loader:{'.svg':'dataurl'},define:{'process.env.NODE_ENV':'"development"'}});
await build({entryPoints:['lib/trail-worker.ts'],outfile:out+'/trail-worker.ts',bundle:true,format:'esm'});
fs.writeFileSync(out+'/index.html','<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Isolated new-player walkthrough</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://local').pathname;let file;for(const root of[out,path.resolve('public')]){const p=path.resolve(root,'.'+(name==='/'?'/index.html':name));if(p.startsWith(root+path.sep)&&fs.existsSync(p)&&fs.statSync(p).isFile()){file=p;break;}}if(!file){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.css')?'text/css':/\.(js|ts)$/.test(file)?'application/javascript':file.endsWith('.webp')?'image/webp':'text/html');fs.createReadStream(file).pipe(res);});
await new Promise(r=>server.listen(4201,'127.0.0.1',r));
const browser=await launchBrowser();
const translations=JSON.parse(fs.readFileSync('app/translations.json','utf8'));
const tr=key=>translations[key]?.ar||key;
const results=[];const now=Date.parse('2026-11-28T12:00:00Z');
try{for(const width of[1440,390,320])for(const theme of['light','dark']){
 const context=await browser.newContext({locale:'ar-EG',viewport:{width,height:900},colorScheme:theme,serviceWorkers:'block'});const page=await context.newPage(),errors=[],external=[];
 await context.addInitScript(({now})=>{const RealDate=Date;window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};},{now});
 page.on('pageerror',e=>errors.push(e.message));
 await context.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{if(window.failCopy)throw Error('Clipboard denied');window.copiedInvite=text;}}});});
 const birds=Array.from({length:4},(_,i)=>({id:'new-bird-'+i,name:['Éloïse-Anne','Long named stork','Bernard','Jack'][i],studyId:'isolated',country:'Spain',countryCode:'ES',latitude:37+i*.1,longitude:-5+i*.1,latestValidFixUtc:new Date(now).toISOString(),distanceToGermanyMiles:900,currentDeployment:true,portraitId:144+i}));
 const league={id:'welcome-league',name:tr('دوري الأصدقاء — Spring 2027'),owner:'host',invite:'001234',year:2027,status:'lobby',size:2,members:[{id:'host',name:tr('Host')}],picks:[],trades:[]};
 let leagueReads=0,joined=false,joinAttempts=0,pickAttempts=0,failJoin=true,invalidCode=false,items=[];
 await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(u.origin!=='http://127.0.0.1:4201'){external.push(u.origin);return route.abort();}if(!u.pathname.startsWith('/api/'))return route.continue();const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  if(u.pathname==='/api/birds')return send({birds,asOf:new Date(now).toISOString(),sources:[]});
  if(u.pathname==='/api/lists')return send({lists:[]});
  if(u.pathname==='/api/history/batch')return send({birds:u.searchParams.getAll('bird').map(id=>({id,points:[]}))});
  if(u.pathname==='/api/history')return send(u.searchParams.has('rankings')?{rankings:{}}:{records:2,years:[2026],migration:{successes:0,attempts:0,seasons:[],pendingYears:0},state:{complete:true},points:[]});
  if(u.pathname==='/api/leagues'){
   if(req.method()==='POST'){const b=req.postDataJSON();assert.equal(req.headers().authorization,'Bearer isolated-player-token');if(b.action==='join'){joinAttempts++;if(invalidCode)return send({error:'Invite not found or joining has closed.'},404);assert.equal(b.invite,'001234');if(failJoin){failJoin=false;return send({error:'Temporarily unavailable. Please retry.'},503);}await new Promise(r=>setTimeout(r,150));if(!joined)league.members.push({id:'new-player',name:tr('NewPlayer')});joined=true;return send({league});}if(b.action==='pick'){pickAttempts++;assert.equal(b.id,league.id);assert.ok(!league.picks.some(p=>p.birdId===b.birdId));league.picks.push({birdId:b.birdId,bird:birds.find(x=>x.id===b.birdId),userId:'new-player'});return send({league});}return send({error:'Unexpected write'},400);}
   leagueReads++;return send({signedIn:true,userId:'new-player',leagues:joined?[league]:[]});
  }
  if(u.pathname==='/api/notifications'){if(req.method()==='POST'){const b=req.postDataJSON();assert.equal(b.action,'read');items=items.map(x=>x.id===b.id?{...x,read:true}:x);}return send({items,unread:items.filter(x=>!x.read).length,preferences:notificationDefaults,emailReady:true});}
  throw Error('Unexpected endpoint '+u.pathname);
 });
 async function layout(stage){await page.addScriptTag({path:'node_modules/axe-core/axe.min.js'});const audit=await page.evaluate(async()=>window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));assert.deepEqual(audit.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[],stage+' accessibility');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${width} ${theme} ${stage} overflow`);await page.screenshot({path:`${out}/${width}-${theme}-${stage}.png`,fullPage:true});}
 await page.goto('http://127.0.0.1:4201/?invite=001234');
 const hub=page.getByRole('region',{name:tr('My leagues')});await hub.getByText(tr('Your flock starts here.'),{exact:true}).waitFor();await layout('signed-out');
 await hub.getByRole('button',{name:'Sign in with Google or email'}).click();
 const code=page.getByLabel(tr('Invite code'),{exact:true}),join=hub.locator('form').getByRole('button',{name:tr('Join league'),exact:true});await code.waitFor();assert.equal(await code.inputValue(),'001234');assert.equal(await code.evaluate(e=>getComputedStyle(e).direction),'ltr');assert.ok(await join.isDisabled());
 await page.evaluate(()=>window.setFixtureUsername('OverlongUsername12345'));assert.ok(await join.isDisabled());
 await page.evaluate(()=>window.setFixtureUsername('NewPlayer'));await page.waitForFunction(()=>!document.querySelector('.league-entry-body form button').disabled);assert.equal(await code.inputValue(),'001234');await layout('join');
 await page.locator('.entry-switch').getByRole('button',{name:tr('Create league'),exact:true}).click();
 await page.getByLabel(tr('League name'),{exact:true}).fill('دوري الأصدقاء — Spring 2027');await layout('create');
 await page.locator('.entry-switch').getByRole('button',{name:tr('Join league'),exact:true}).click();assert.equal(await code.inputValue(),'001234');
 await code.fill('12');assert.equal(await code.evaluate(e=>e.checkValidity()),false);
 invalidCode=true;await code.fill('999999');await join.click();await page.getByText(tr('Invite not found or joining has closed.'),{exact:true}).waitFor();assert.equal(joined,false);await layout('invalid-invite');invalidCode=false;await code.fill('001234');
 const beforeFailure=leagueReads;
 await join.click();await page.getByText(tr("We couldn't confirm your change. Check the refreshed league before trying again."),{exact:true}).waitFor();assert.equal(await code.inputValue(),'001234');assert.equal(joinAttempts,2);assert.equal(leagueReads,beforeFailure+1);await layout('join-retry');
 await join.evaluate(e=>{e.click();e.click();});await page.getByRole('heading',{name:tr('دوري الأصدقاء — Spring 2027'),exact:true}).waitFor();assert.equal(joinAttempts,3);assert.equal(league.members.filter(m=>m.id==='new-player').length,1);
 await page.waitForURL(url=>!url.searchParams.has('invite')&&url.searchParams.get('league')===league.id,{timeout:5000});
 await page.getByRole('button',{name:tr('Copy invite code'),exact:true}).click();assert.equal(await page.evaluate(()=>window.copiedInvite),'001234');
 await page.getByRole('button',{name:tr('Copy invite link'),exact:true}).click();const sharedLink=await page.evaluate(()=>window.copiedInvite);assert.equal(sharedLink,'http://127.0.0.1:4201/?invite=001234');
 await page.evaluate(()=>window.failCopy=true);await page.getByRole('button',{name:tr('Copy invite link'),exact:true}).click();await page.getByText(tr('Copy the invite link using Show invite link below.'),{exact:true}).waitFor();await page.getByText(tr('Show invite link'),{exact:true}).click();assert.equal(await page.getByLabel(tr('League invite link'),{exact:true}).inputValue(),sharedLink);assert.equal(await page.getByLabel(tr('League invite link'),{exact:true}).evaluate(e=>getComputedStyle(e).direction),'ltr');await layout('lobby');
 // Reopening the shared link uses the same idempotent join path.
 await page.goto(sharedLink);await page.getByRole('region',{name:tr('My leagues')}).getByRole('button',{name:'Sign in with Google or email'}).click();await page.evaluate(()=>window.setFixtureUsername('NewPlayer'));await page.waitForFunction(()=>!document.querySelector('.league-entry-body form button').disabled);await page.getByRole('region',{name:tr('My leagues')}).locator('form').getByRole('button',{name:tr('Join league'),exact:true}).click();await page.getByRole('heading',{name:tr('دوري الأصدقاء — Spring 2027'),exact:true}).waitFor();assert.equal(league.members.filter(m=>m.id==='new-player').length,1);

 await page.getByRole('button',{name:tr('Settings'),exact:true}).click();
 await page.getByRole('heading',{name:tr('Settings'),exact:true}).waitFor();
 const close=await page.locator('.settings-close').boundingBox(),rules=await page.locator('.settings-rules').boundingBox();
 assert.ok(close.x+close.width<=rules.x,'RTL help and close controls must not overlap');
 assert.equal(await page.locator('html').getAttribute('dir'),'rtl');
 assert.equal(await page.locator('.account-privacy').evaluate(e=>e.open),false);
 const inApp=page.getByRole('checkbox',{name:new RegExp('— '+tr('In-app')+'$')}),email=page.getByRole('checkbox',{name:new RegExp('— '+tr('Email')+'$')});
 assert.ok(await inApp.count()>0);for(const box of await inApp.all())assert.ok(await box.isChecked());for(const box of await email.all())assert.equal(await box.isChecked(),false);
 await layout('settings');
 await page.locator('.account-delete > summary').click();const confirmation=page.locator('.account-delete input');const remove=page.locator('.account-delete button[type=submit]');assert.ok(await remove.isDisabled());await confirmation.fill('DELETE');assert.ok(await remove.isEnabled());await layout('delete-confirmation');await confirmation.fill('');await page.locator('.account-delete > summary').click();assert.equal(await page.evaluate(()=>window.fixtureDeleteCalls||0),0);
 await page.locator('.account-privacy > summary').click();
 const request=page.locator('.account-privacy textarea');await request.fill('طلب خصوصية — Éloïse, 1,234');
 const reply=page.locator('.account-privacy input[type=email]');await reply.fill('isolated.player@example.test');assert.equal(await reply.evaluate(e=>getComputedStyle(e).direction),'ltr');
 await layout('privacy');
 const language=page.locator('select').filter({has:page.locator('option[value="auto"]')});
 await language.selectOption('en');await page.waitForFunction(()=>document.documentElement.dir==='ltr');
 assert.equal(await request.inputValue(),'طلب خصوصية — Éloïse, 1,234');
 await language.selectOption('ar');await page.waitForFunction(()=>document.documentElement.dir==='rtl');
 assert.equal(await request.inputValue(),'طلب خصوصية — Éloïse, 1,234');
 await page.locator('.account-privacy > summary').click();
 await page.getByText(tr('Report a bug'),{exact:true}).click();
 await page.locator('.settings-help input').fill('اختبار الواجهة — Mixed title');
 await page.locator('.settings-help textarea').fill('تفاصيل تجريبية محلية فقط — no email is sent.');await layout('report');
 await page.getByText(tr('Donate'),{exact:true}).click();await layout('donate');
 await page.getByRole('button',{name:tr('How to play'),exact:true}).click();await page.getByRole('heading',{name:tr('The Season'),exact:true}).waitFor();await layout('rules');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);results.push({width,theme,joinAttempts,memberships:league.members.filter(m=>m.id==='new-player').length,passed:true});console.log(`${width} ${theme}: passed`);await context.close();
 }
 const report={scenarios:results.length,results,externalRequests:0,realEmails:0};fs.writeFileSync(out+'/results.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser.close();server.close();}

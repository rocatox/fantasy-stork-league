import {checkSelectedMarker} from './selected-marker-ui.mjs';
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import {build} from 'esbuild';
import {notificationDefaults} from '../lib/notifications.mjs';
import {checkStorkNotifications} from './stork-notification-ui.mjs';
import {auditMobile} from './mobile-ux.mjs';
import {checkLeagueRecovery} from './league-recovery-ui.mjs';
import {checkAccountLayout} from './account-layout-ui.mjs';
import {createRequire} from 'node:module';
import {launchBrowser} from './launch-browser.mjs';
const require=createRequire(import.meta.url);
const out=path.resolve('.runner/desktop-ui');fs.mkdirSync(out,{recursive:true});
await build({entryPoints:['tests/fixtures/desktop-entry.tsx'],outfile:out+'/app.js',bundle:true,format:'esm',jsx:'automatic',loader:{'.svg':'dataurl'},define:{'process.env.NODE_ENV':'"development"'}});
await build({entryPoints:['lib/trail-worker.ts'],outfile:out+'/trail-worker.ts',bundle:true,format:'esm'});
fs.writeFileSync(out+'/index.html','<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Isolated desktop audit</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://local').pathname);const roots=[out,path.resolve('public')];let file;for(const root of roots){const p=path.resolve(root,'.'+(name==='/'?'/index.html':name));if(p.startsWith(root+path.sep)&&fs.existsSync(p)&&fs.statSync(p).isFile()){file=p;break;}}if(!file){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',file.endsWith('.css')?'text/css':/\.(js|ts)$/.test(file)?'application/javascript':file.endsWith('.svg')?'image/svg+xml':file.endsWith('.png')?'image/png':'text/html');fs.createReadStream(file).pipe(res);});
await new Promise(r=>server.listen(4197,'127.0.0.1',r));
const browser=await launchBrowser();const context=await browser.newContext({viewport:{width:1440,height:1000},hasTouch:process.env.AUDIT_MOBILE==='true',serviceWorkers:'block'});let page=await context.newPage();
// Pin the fixture season so January deadlines cannot make CI change with the calendar.
const now=Date.parse('2026-11-08T12:00:00Z');
await context.addInitScript(({now})=>{const RealDate=Date;class FixtureDate extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}window.Date=FixtureDate;},{now});
const errors=[],results=[];
function recordErrors(tab){
 tab.on('pageerror',e=>errors.push({url:tab.url(),lastCheck:results.at(-1)?.label,message:e.message}));
}
recordErrors(page);
// These intermediate pages are followed immediately by another navigation.
// Finish their initial reads before WebKit tears down the document.
async function visitIntermediateView(view){
 const reads=['/api/birds','/api/leagues','/api/lists','/api/notifications'];
 await Promise.all([
  ...reads.map(path=>page.waitForEvent('requestfinished',req=>
   req.method()==='GET'&&new URL(req.url()).pathname===path)),
  page.goto('http://127.0.0.1:4197/?view='+view)
 ]);
}
const birds=Array.from({length:12},(_,i)=>({id:'audit-'+i,name:'Research Stork '+(i+1),country:'Spain',longitude:-5+i*.4,latitude:37+i*.2,distanceToGermanyMiles:900,latestValidFixUtc:new Date(now).toISOString(),currentDeployment:true,sex:'f',sourceUrl:'https://example.test/study',studyId:'audit',portraitId:i+1}));
const migration={lastArrival:'2025-03-20',successes:2,attempts:3,typicalArrival:'03-12',arrivalSpreadDays:4,pendingYears:0,seasons:[{year:2025,attempt:true,arrival:'2025-03-20T12:00:00Z'}]};
const league={id:'audit-league',name:'Isolated audit league',owner:'audit-alice',invite:'012345',year:2027,status:'ready',size:3,members:[{id:'audit-alice',name:'Alice'},{id:'audit-bob',name:'Bob'}],picks:birds.slice(0,6).map((b,i)=>({birdId:b.id,bird:b,userId:i<3?'audit-alice':'audit-bob'})),trades:[]};
let pendingBirdId=null;let hideNotifiedBirdOnce=false;let historyGate=null,releaseHistory=null;let leagueWrites=0;let failNotifications=false,failBirds=false,failHistory=false,failLeague=false;
let items=Array.from({length:13},(_,i)=>({id:'n'+i,title:'Trade proposal',body:'Bob offered a trade. Review the birds in your league before accepting.',leagueName:league.name,leagueId:league.id,createdAt:now-i*60000,read:false,active:true}));
await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(u.origin!=='http://127.0.0.1:4197'){await route.abort();return;}if(!u.pathname.startsWith('/api/')){await route.continue();return;}
 const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
 if(u.pathname==='/api/birds'){const visible=hideNotifiedBirdOnce?birds.filter(b=>b.id!=='audit-7'):birds.filter(b=>b.id!==pendingBirdId);hideNotifiedBirdOnce=false;return failBirds?send({error:'offline fixture'},503):send({birds:visible,asOf:new Date(now).toISOString(),sources:[],syncActive:true});}
 if(u.pathname==='/api/leagues'){if(req.method()==='POST'){leagueWrites++;await new Promise(r=>setTimeout(r,200));}return failLeague?send({error:'League request failed; retry.'},503):send({signedIn:true,userId:'audit-alice',leagues:[league],league});}
 if(u.pathname==='/api/account'&&req.method()==='POST'){assert.deepEqual(req.postDataJSON(),{action:'delete',confirmation:'DELETE'});return send({accepted:true,status:'cleanup'});}
 if(u.pathname==='/api/bug-reports'&&req.method()==='POST')return send({id:req.postDataJSON().id});
 if(u.pathname==='/api/lists')return send({lists:[{id:'mvp',name:'MVPs',icon:'trophy',birdIds:['audit-1']}]});
 if(u.pathname==='/api/notifications'){if(failNotifications&&req.method()==='POST')return send({error:'Unable to mark notification read.'},503);if(req.method()==='POST'){const b=req.postDataJSON();if(b.action==='readAll')items=items.map(x=>({...x,read:true}));if(b.action==='read')items=items.map(x=>x.id===b.id?{...x,read:true}:x);}return send({items,unread:items.filter(x=>!x.read).length,preferences:notificationDefaults,emailReady:true});}
 if(u.pathname==='/api/history/batch')return send({birds:u.searchParams.getAll('bird').map(id=>({id,points:[]}))});
 if(u.pathname==='/api/history'){if(historyGate&&!u.searchParams.has('rankings'))await historyGate;if(failHistory)return send({error:'History unavailable'},503);if(u.searchParams.has('rankings'))return send({rankings:Object.fromEntries(birds.map(b=>[b.id,migration]))});return send({records:3,years:[2025],first:'2025-01-01T00:00:00Z',state:{complete:true},migration,points:[[-5,37,new Date(now-86400000).toISOString()],[-4,38,new Date(now).toISOString()]]});}
 return send({ok:true});
});
// The roster can render before the trail worker finishes loading. Wait for
// its first batch response before leaving the map. The fixture clock is
// frozen, so background rendering's quiet period may never elapse.
async function openMap(action=()=>page.goto('http://127.0.0.1:4197/?view=map')){
 await Promise.all([
  page.waitForEvent('requestfinished',req=>new URL(req.url()).pathname==='/api/history/batch'),
  action()
 ]);
 await page.locator('.birdrow').first().waitFor();
}

async function scan(label){
 if(process.env.AUDIT_BROWSER==='webkit')console.log('WebKit scan',label);
 await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});const a=await page.evaluate(async()=>await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']},rules:matchMedia('(forced-colors: active)').matches?{'color-contrast':{enabled:false}}:{}}));results.push({label,violations:a.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary})).slice(0,8)})),overflow:await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)});}
try{
 if(process.env.AUDIT_MOBILE!=='true'&&process.env.AUDIT_STORK_NAV_ONLY!=='true'&&process.env.AUDIT_MAP_KEYS_ONLY!=='true'){
  if(process.env.AUDIT_CONTRAST_ONLY!=='true'){
   const {checkMotion}=await import('./reduced-motion.mjs');
   await checkMotion(page);
   results.push({label:'Reduced motion and live preference changes',passed:true});
   assert.deepEqual(errors,[]);
   if(process.env.AUDIT_MOTION_ONLY==='true'){await browser.close();server.close();process.exit(0);}
  }
  const {checkContrast}=await import('./contrast-focus.mjs');
  await checkContrast(page);
  results.push({label:'Control contrast and visible keyboard focus',passed:true});
  assert.deepEqual(errors,[]);
  if(process.env.AUDIT_CONTRAST_ONLY==='true'){await browser.close();server.close();process.exit(0);}
 }
 if(process.env.AUDIT_MOBILE!=='true'&&process.env.AUDIT_STORK_NAV_ONLY!=='true'){
  const {checkMapKeyboard}=await import('./map-keyboard.mjs');
  await checkMapKeyboard({page,birds});
  const {checkScreenReader}=await import('./screen-reader.mjs');
  await checkScreenReader(page);
  historyGate=new Promise(resolve=>{releaseHistory=resolve;});
  try{
   await page.goto('http://127.0.0.1:4197/?view=birds');
   await page.locator('.scout-summary').first().click();
   const card=page.locator('.scout-card-loading');
   await card.waitFor({state:'attached'});
   assert.equal(await card.locator('.skeleton-portrait,.profile-identity,img').count(),0);
   assert.equal(await card.locator('.migration-highlights').ariaSnapshot(),'');
   assert.equal(await page.locator('.scout-last time').first().getAttribute('datetime'),'2025-03-20');
   const metrics=card.locator('.migration-highlights strong,.profilemetrics strong');
   assert.equal(await metrics.count(),5);
   assert.ok(await metrics.evaluateAll(nodes=>nodes.every(node=>{
    const rect=node.getBoundingClientRect();
    return rect.width>0&&rect.height>0&&getComputedStyle(node).visibility==='hidden'
     &&getComputedStyle(node,'::after').content==='none';
   })));
   await card.getByText('Spring migration record').waitFor();
  }finally{releaseHistory();historyGate=null;}
  await page.locator('.scout-card-slot[aria-busy=false] .profilemetrics strong').first().waitFor();

  results.push({label:'Screen reader labels, headings and result announcements',passed:true});
  assert.deepEqual(errors,[]);
  if(process.env.AUDIT_MAP_KEYS_ONLY==='true'){await browser.close();server.close();process.exit(0);}
 }
 if(process.env.AUDIT_STORK_NAV_ONLY!=='true')await checkSelectedMarker({page,out});
 if(process.env.AUDIT_MARKER_ONLY==='true'){await browser.close();server.close();process.exit(0);}
 if(process.env.AUDIT_MOBILE==='true'){await auditMobile({page,context,league,birds,now,scan,results});const failures=results.filter(r=>r.passed===false||r.overflow||r.violations?.length);fs.writeFileSync('.runner/mobile-ux-results.json',JSON.stringify({results,errors},null,2));console.log(JSON.stringify({checks:results.length,failures,errors},null,2));await browser.close();server.close();assert.equal(failures.length,0);assert.equal(errors.length,0);process.exit(0);}
 if(process.env.AUDIT_STORK_NAV_ONLY!=='true')await checkAccountLayout({page,scan});
 if(process.env.AUDIT_ACCOUNT==='true'){assert.equal(results.filter(r=>r.overflow||r.violations?.length).length,0);assert.equal(errors.length,0);console.log(JSON.stringify({results,errors}));await browser.close();server.close();process.exit(0);}

 const priorItems=items;await checkStorkNotifications({page,now,hideBirdOnce:()=>{hideNotifiedBirdOnce=true;},setItems:value=>{items=value;},scan,results});items=priorItems;
 if(process.env.AUDIT_STORK_ONLY==='true'){
  const failures=results.filter(r=>r.passed===false||r.overflow||r.violations?.length);console.log(JSON.stringify({checks:results.length,failures,errors},null,2));
  await browser.close();server.close();assert.equal(failures.length,0);assert.equal(errors.length,0);process.exit(0);
 }
 if(process.env.AUDIT_PRIVACY_ONLY!=='true'){
 await checkLeagueRecovery({page,league,birds,results});
 for(const theme of ['light','dark']){await page.emulateMedia({colorScheme:theme});for(const view of ['rules','settings','birds','leagues','map']){await page.goto('http://127.0.0.1:4197/?view='+view+(view==='leagues'?'&league=audit-league':''));await page.waitForTimeout(1300);await scan(theme+' '+view);}}
 for(const width of [1440,390])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:1000});await page.emulateMedia({colorScheme:theme});await page.goto('http://127.0.0.1:4197/?view=settings');
  await page.getByRole('checkbox',{name:'Stork updates — In-app',exact:true}).waitFor();
  const email=await page.getByRole('checkbox',{name:'Trades — Email',exact:true}).boundingBox(),inapp=await page.getByRole('checkbox',{name:'Trades — In-app',exact:true}).boundingBox();
  results.push({label:`${theme} ${width} notification columns`,passed:email.x<inapp.x&&await page.getByRole('checkbox',{name:'Stork updates — Email',exact:true}).count()===0});await page.getByRole('button',{name:'How to play',exact:true}).hover();await scan(`${theme} ${width} stork update settings`);
 }
 // Direct entry on a phone should not fetch rankings just for flock rows.
 const rankingRequests=[];
 const trackRankings=req=>{if(req.url().includes('/api/history?rankings=1'))rankingRequests.push(req.url());};
 page.on('request',trackRankings);
 await page.setViewportSize({width:390,height:900});
 await page.goto('http://127.0.0.1:4197/?view=leagues&league=audit-league');
 const flockDate=page.locator('.roster-bird .flock-arrival').first();
 await page.locator('.roster-bird').first().waitFor();
 assert.equal(rankingRequests.length,0);
 await page.setViewportSize({width:1440,height:900});
 await flockDate.waitFor();
 assert.equal(await flockDate.textContent(),'Last arrival Mar 20');
 assert.equal(rankingRequests.length,1);
 await page.setViewportSize({width:390,height:1000});
 assert.equal(await flockDate.isVisible(),false);
 page.off('request',trackRankings);
 results.push({label:'Flock dates load on wide screens and hide on phones',passed:true});

 // Replacement navigation must never submit a swap, even with a previous choice.
 const [firstPick,secondPick,thirdPick,otherPick]=league.picks;
 pendingBirdId=thirdPick.birdId;
 for(const pick of [firstPick,secondPick,otherPick]){
  pick.pickedAt=new Date(now).toISOString();
  pick.replacementRequired={reason:'inactive'};
 }
 const previousItems=items;
 items=[{...items[0],category:'replacements',actionable:true,title:'Replacement available',
  id:league.id+':replacement:'+secondPick.birdId+':'+secondPick.pickedAt}];
 await page.goto('http://127.0.0.1:4197/?view=leagues');
 await page.locator('.notification-bell').click();
 await page.locator('.notification-item').first().click();
 const searchPool=page.locator('.pool-swap-row input'),outgoingPick=page.locator('.pool-swap-row .bird-select-trigger').first();
 await searchPool.waitFor();
 assert.ok(await searchPool.evaluate(e=>e===document.activeElement));
 assert.match(await outgoingPick.innerText(),/Research Stork 2/);
 const pendingRow=page.locator('.league-team li').filter({hasText:'Tracking status under review'});
 await pendingRow.waitFor();
 assert.equal(await pendingRow.locator('button').count(),0);
 assert.equal(await page.locator('.replace-pick').count(),2);
 pendingBirdId=null;
 await searchPool.fill('12');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
 assert.ok(await page.locator('.pool-swap-row .primary').isEnabled());
 await page.locator('.replace-pick').first().click();
 assert.match(await outgoingPick.innerText(),/Research Stork 1/);
 assert.equal(await searchPool.inputValue(),'');
 assert.ok(await page.locator('.pool-swap-row .primary').isDisabled());
 await page.keyboard.press('Escape');
 await page.locator('.swap-affected-birds button').last().click();
 assert.ok(await searchPool.evaluate(e=>e===document.activeElement));
 assert.match(await outgoingPick.innerText(),/Research Stork 2/);
 await page.keyboard.press('Escape');
 assert.equal(leagueWrites,0);
 results.push({label:'replacement shortcuts open a fresh pool search for the correct owned pick',passed:true});
 items=previousItems;
 for(const pick of [firstPick,secondPick,otherPick]){delete pick.replacementRequired;delete pick.pickedAt;}
 // Two incoming proposals from the same manager must remain distinguishable.
 const tradeNotice=(id,active=true)=>({id:league.id+':trade:'+id+':pending',category:'trades',
  leagueId:league.id,leagueName:league.name,title:'Trade proposal',body:'Bob offered a trade.',
  active,actionable:true,read:false,createdAt:now});
 const tradeUrl=id=>'http://127.0.0.1:4197/?view=leagues&league='+league.id+'#proposal='+encodeURIComponent(tradeNotice(id).id);
 league.trades=[
  {id:'first',from:'audit-bob',to:'audit-alice',offer:['audit-3'],request:['audit-0'],status:'pending'},
  {id:'second',from:'audit-bob',to:'audit-alice',offer:['audit-4'],request:['audit-1'],status:'pending'},
  {id:'outgoing',from:'audit-alice',to:'audit-bob',offer:['audit-0'],request:['audit-5'],status:'pending'}
 ];
 const focusedProposal=page.locator('.pending-trade:focus');
 async function verifyProposal(){
  await focusedProposal.waitFor();
  assert.match(await focusedProposal.innerText(),/Research Stork 5/);
  assert.ok(await focusedProposal.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.top<innerHeight&&r.left>=0&&r.right<=innerWidth;}));
  assert.equal(await page.locator('dialog[open]').count(),0);
  assert.equal(leagueWrites,0);
 }
 items=[tradeNotice('second')];
 await page.goto('http://127.0.0.1:4197/?view=leagues');
 await page.locator('.notification-bell').click();
 await page.getByText('View proposal →',{exact:true}).click();
 await verifyProposal();
 await page.keyboard.press('Tab');
 assert.equal(await focusedProposal.count(),0);
 await page.setViewportSize({width:390,height:740});
 await page.goto(tradeUrl('second'));
 await verifyProposal();
 assert.equal(new URL(page.url()).hash,'');
 await visitIntermediateView('leagues');
 await page.goto(tradeUrl('second'));
 await verifyProposal();
 assert.equal(new URL(page.url()).hash,'');
 await page.reload();
 await page.locator('.pending-trade').first().waitFor();
 assert.equal(await focusedProposal.count(),0);
 // Resolved trades stay active for league navigation but no longer have a proposal.
 items=['declined','cancelled','accepted'].map(status=>({...tradeNotice('done'),id:league.id+':trade:done:'+status,
  actionable:false,title:'Trade '+status,body:'Alice → Bob.'}));
 items.push(tradeNotice('past',false));
 await page.goto('http://127.0.0.1:4197/?view=leagues');
 await page.locator('.notification-bell').click();
 const declined=page.locator('.notification-item').filter({hasText:'Trade declined'});
 await declined.waitFor();
 assert.equal(await page.getByText('View proposal →',{exact:true}).count(),0);
 assert.equal(await page.getByText('View league →',{exact:true}).count(),4);
 await declined.click();
 await page.locator('.pending-trade').first().waitFor();
 assert.equal(await focusedProposal.count(),0);
 assert.equal(await page.locator('.message').filter({hasText:'This trade is no longer pending.'}).count(),0);
 results.push({label:'Resolved and inactive trade notices open the league without a proposal link',passed:true});
 // An inbox entry can become stale after it was displayed.
 items=[tradeNotice('second')];
 await page.locator('.notification-bell').click();
 await page.getByText('View proposal →',{exact:true}).waitFor();
 league.trades[1].status='cancelled';
 await page.locator('.notification-item').first().click();
 await page.locator('.message').filter({hasText:'This trade is no longer pending.'}).waitFor();
 assert.equal(await focusedProposal.count(),0);
 await page.goto(tradeUrl('outgoing'));
 await page.locator('.message').filter({hasText:'This trade is no longer pending.'}).waitFor();
 assert.equal(await focusedProposal.count(),0);
 assert.equal(leagueWrites,0);
 items=previousItems;
 results.push({label:'Trade inbox and email links focus the exact incoming proposal once, without changing the league',passed:true});
 league.trades=[
  {id:'accept',from:'audit-bob',to:'audit-alice',offer:['audit-3','audit-4'],request:['audit-2'],status:'pending'},
  {id:'outgoing',from:'audit-alice',to:'audit-bob',offer:['audit-2'],request:['audit-5'],status:'pending'},
  {id:'other',from:'audit-alice',to:'audit-bob',offer:['audit-0'],request:['audit-5'],status:'pending'}
 ];
 await page.setViewportSize({width:1440,height:1000});
 await page.goto('http://127.0.0.1:4197/?view=leagues&league=audit-league');await page.waitForTimeout(1000);
 
 const composer=page.locator('.trade-compose form');
 await composer.locator('.bird-select-trigger').click();
 await composer.getByRole('option',{name:'Bob'}).click();
 const chooseTradeBird=i=>composer.locator('.trade-choice').filter({hasText:'Research Stork '+i}).locator('input');
 const proposeButton=composer.getByRole('button',{name:'Propose trade'});
 const duplicateNotice=composer.getByText(/already pending/);
 await chooseTradeBird(3).check();await chooseTradeBird(6).check();
 await composer.locator('.trade-profiles .trade-stats time').first().waitFor();
 assert.equal(await composer.locator('.trade-profiles .trade-stats').count(),2);
 assert.deepEqual(await composer.locator('.trade-stats').first().locator('small').allTextContents(),['Last arrival','Typical arrival','Successful arrivals']);
 assert.equal(await page.locator('.pending-trade .trade-stats').count(),7);
 assert.equal(await page.locator('.trade-panel').getByText(/Roster sizes after trade/).count(),0);
 assert.equal(await page.locator('.trade-history .trade-stats').count(),0);
 await duplicateNotice.waitFor();
 assert.ok(await proposeButton.isDisabled());
 await composer.evaluate(form=>form.requestSubmit());
 await chooseTradeBird(6).uncheck();await chooseTradeBird(5).check();
 assert.ok(await proposeButton.isEnabled());
 assert.equal(await duplicateNotice.count(),0);
 await chooseTradeBird(4).check();
 await duplicateNotice.waitFor();
 assert.ok(await proposeButton.isDisabled());
 await composer.evaluate(form=>form.requestSubmit());
 for(const i of [3,4,5])await chooseTradeBird(i).uncheck();
 assert.equal(leagueWrites,0);
 results.push({label:'Duplicate outgoing and mirrored incoming trades blocked, counteroffers enabled',passed:true});
 await page.getByRole('button',{name:/Stork to swap out:/}).focus();await page.keyboard.press('Enter');
 await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');results.push({label:'nonsearch dropdown arrows and Enter',passed:(await page.getByRole('button',{name:/Stork to swap out:/}).innerText()).includes('Research Stork 3')});
 await page.getByRole('button',{name:/Stork to swap in:/}).click();await page.getByRole('combobox',{name:'Search available stork'}).fill('12');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');results.push({label:'search dropdown keyboard selection',passed:(await page.getByRole('button',{name:/Stork to swap in:/}).innerText()).includes('12')});
 await page.getByRole('button',{name:/Stork to swap in:/}).click();await page.keyboard.press('Escape');results.push({label:'dropdown Escape restores focus',passed:await page.getByRole('button',{name:/Stork to swap in:/}).evaluate(e=>e===document.activeElement)});
 
 
 const swapButton=page.locator('.pool-swap-row button.primary');
 const modal=page.locator('dialog.exchange-review[open]');
 const accept=page.locator('.trade-actions .primary').first();
 await accept.click();
 await modal.waitFor();
 assert.equal(await modal.locator('.trade-stats').count(),3);
 await scan('Trade review');
 assert.equal(await modal.locator('li').count(),1);
 assert.match(await modal.locator('li').innerText(),/Your proposal to Bob/);
 assert.match(await modal.locator('.review-counts').innerText(),/Alice 4.*Bob 2/);
 await modal.getByRole('button',{name:'Cancel',exact:true}).click();
 assert.equal(leagueWrites,0);
 // Establish keyboard focus before testing Escape restoration. WebKit
 // intentionally does not focus a button on a pointer click.
 await swapButton.press('Enter');
 await modal.waitFor();
 assert.equal(await page.locator('.swap-stats .trade-stats').count(),2);
 assert.equal(await modal.locator('.trade-stats').count(),2);
 await scan('Swap review');
 assert.match(await modal.innerText(),/Research Stork 3[\s\S]*Research Stork 12/);
 assert.equal(await modal.locator('li').count(),2);
 await page.keyboard.press('Escape');
 await modal.waitFor({state:'detached'});
 assert.equal(leagueWrites,0);
 assert.ok(await swapButton.evaluate(e=>e===document.activeElement));
 await swapButton.click();
 await modal.locator('button.primary').evaluate(e=>{e.click();e.click();});
 await page.waitForTimeout(500);
 results.push({label:'double swap submit sends once',passed:leagueWrites===1});
 await page.getByRole('button',{name:/Notifications/}).press('Enter');await page.getByRole('button',{name:'Load older'}).click();await scan('notification dialog');
 
 await page.keyboard.press('Escape');results.push({label:'dialog Escape returns focus',passed:await page.getByRole('button',{name:/Notifications/}).evaluate(e=>e===document.activeElement)});await page.getByRole('button',{name:/Notifications/}).click();failNotifications=true;await page.locator('.notification-item').first().click();results.push({label:'failed notification read retains dialog',passed:await page.locator('dialog.notifications-dialog').evaluate(d=>d.open)});
 
 await page.waitForTimeout(100);results.push({label:'failed read announces error',passed:await page.getByRole('alert').filter({hasText:'Unable to mark'}).count()===1});failNotifications=false;await page.locator('.notification-item').first().click();await page.waitForTimeout(200);results.push({label:'successful read opens league',passed:await page.locator('dialog.notifications-dialog').evaluate(d=>!d.open)});
 await openMap();results.push({label:'new skip-link behavior rolled back',passed:await page.locator('.skip-link').count()===0});
 failHistory=true;await page.locator('.birdrow').first().click();await page.waitForTimeout(600);results.push({label:'history failure retry offered',passed:await page.getByRole('button',{name:'Retry history',exact:true}).count()===1});failHistory=false;await page.getByRole('button',{name:'Retry history',exact:true}).click();await page.waitForTimeout(400);results.push({label:'history retry recovers',passed:await page.locator('.migration-highlights').count()>0});await page.getByRole('button',{name:'Close bird profile'}).click();results.push({label:'profile closes without focus restoration',passed:await page.locator('.profile-inline').count()===0&&await page.evaluate(()=>!document.activeElement?.matches('.birdrow,[data-bird]'))});

 await page.setViewportSize({width:1440,height:800});
 await page.goto('http://127.0.0.1:4197/?view=map');await page.waitForTimeout(800);
 await page.locator('.birdrow').first().click();await page.waitForTimeout(1200);
 results.push({label:'selection reveals only timeline controls',passed:await page.locator('.profile-timeline .migration-timeline.timeline-compact').evaluate(e=>{const r=e.getBoundingClientRect();return r.top>=-1&&r.bottom<=innerHeight+1&&r.bottom>=innerHeight-32;})});
 await page.evaluate(()=>window.scrollBy(0,150));await page.waitForTimeout(100);
 const beforeSwitch=await page.evaluate(()=>scrollY);
 await page.locator('.birdrow').nth(1).evaluate(e=>e.click());await page.waitForTimeout(1200);
 results.push({label:'visible timeline does not scroll on bird switch',passed:Math.abs(await page.evaluate(()=>scrollY)-beforeSwitch)<2});
 await page.mouse.move(30,400);await page.mouse.wheel(0,-100);await page.waitForTimeout(500);
 const afterWheel=await page.evaluate(()=>scrollY);await page.waitForTimeout(700);
 results.push({label:'selection scroll settles and does not fight later scrolling',passed:Math.abs(await page.evaluate(()=>scrollY)-afterWheel)<2});

 // Fresh navigation clears the in-memory full-trail cache. Delay both history
 // endpoints and use real wheel/keyboard input before the timeline can mount.

 for(const gesture of ['page wheel','scouting wheel','PageDown']){
  historyGate=new Promise(resolve=>{releaseHistory=resolve;});
  await page.goto('http://127.0.0.1:4197/?view=map');await page.waitForTimeout(600);
  await page.evaluate(()=>{window.revealCalls=0;const original=window.scrollBy;window.scrollBy=function(...args){window.revealCalls++;return original.apply(this,args);};});
  await page.locator('.birdrow').first().click();
  assert.equal(await page.locator('.profile-timeline .migration-timeline.timeline-compact').count(),0,'history must still be loading');
  if(gesture==='PageDown')await page.keyboard.press('PageDown');
  else {if(gesture==='scouting wheel'){const b=await page.locator('.birdlist').boundingBox();await page.mouse.move(b.x+b.width/2,b.y+150);}else await page.mouse.move(20,400);await page.mouse.wheel(0,160);}
  await page.waitForTimeout(500);
  const before=await page.evaluate(()=>({page:scrollY,list:document.querySelector('.birdlist').scrollTop}));
  releaseHistory();historyGate=null;
  await page.locator('.profile-timeline .migration-timeline.timeline-compact').waitFor();await page.waitForTimeout(800);
  const after=await page.evaluate(()=>({page:scrollY,list:document.querySelector('.birdlist').scrollTop,reveals:window.revealCalls}));
  results.push({label:gesture+' during loading cancels late reveal',passed:after.reveals===0&&Math.abs(after.page-before.page)<8&&Math.abs(after.list-before.list)<2&&(gesture==='scouting wheel'?before.list>0:before.page>0),before,after});
 }
 historyGate=null;
 await page.setViewportSize({width:1440,height:1000});
 failBirds=true;await page.goto('http://127.0.0.1:4197/?view=map');await page.waitForTimeout(400);results.push({label:'failed roster offers retry',passed:await page.getByRole('button',{name:'Retry tracking'}).count()===1});failBirds=false;await openMap(()=>page.getByRole('button',{name:'Retry tracking'}).click());results.push({label:'roster retry recovers',passed:await page.locator('.birdrow').count()===12});
 await page.setViewportSize({width:720,height:500});for(const view of ['rules','settings','leagues','map']){if(view==='map')await openMap();else{await page.goto('http://127.0.0.1:4197/?view='+view+(view==='leagues'?'&league=audit-league':''));await page.waitForTimeout(600);}results.push({label:'200% equivalent '+view,overflow:await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)});}
 
 await page.setViewportSize({width:1440,height:1000});
 for(const stage of ['lobby','draft','ready']){league.status=stage;if(stage==='draft')league.picks=[];if(stage==='ready'){league.year=2026;league.picks=birds.slice(0,6).map((b,i)=>({birdId:b.id,bird:b,userId:i<3?'audit-alice':'audit-bob'}));}await page.goto('http://127.0.0.1:4197/?view=leagues&league=audit-league');await page.waitForTimeout(700);await scan('league stage '+stage);}
 await openMap();failBirds=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(400);results.push({label:'cached roster remains on failed refresh',passed:await page.locator('.birdrow').count()===12});failBirds=false;
 
 await page.getByRole('button',{name:/List:/}).count();
 await page.getByRole('button',{name:/Sort storks:/}).click();await page.keyboard.press('End');await page.keyboard.press('Enter');results.push({label:'sort menu keyboard End and Enter',passed:(await page.getByRole('button',{name:/Sort storks:/}).innerText()).includes('Latest observation')});
 const reportPreview=await page.locator('.birdrow small').first().innerText();
 assert.match(reportPreview,/· Seen /);
 assert.doesNotMatch(reportPreview,/to Germany/);
 assert.equal(await page.locator('.birdrow .scouting-stat').count(),0);
 await page.getByRole('button',{name:/Sort storks:/}).click();
 await page.getByRole('menuitemradio',{name:/Last arrival/}).click();
 await page.locator('.birdrow-heading .scouting-stat').first().filter({hasText:/Last arrival · Mar 20/}).waitFor();
 assert.ok(await page.locator('.birdrow-heading').evaluateAll(rows=>rows.every(row=>{
  const name=row.querySelector('b').getBoundingClientRect(),stat=row.querySelector('.scouting-stat').getBoundingClientRect();
  return name.right<=stat.left&&stat.top<name.bottom&&stat.bottom>name.top;
 })));
 await page.getByRole('button',{name:/Sort storks:/}).click();await page.keyboard.press('Home');await page.keyboard.press('Enter');results.push({label:'sort menu keyboard Home returns to alphabetical order',passed:(await page.getByRole('button',{name:/Sort storks:/}).innerText()).includes('Name A')});
 
 await page.goto('http://127.0.0.1:4197/?view=settings');await page.waitForTimeout(600);await page.evaluate(()=>window.failPreference=true);await page.getByRole('button',{name:'Light',exact:true}).click();await page.waitForTimeout(200);results.push({label:'failed preference offers retry',passed:await page.getByRole('button',{name:'Retry save'}).count()===1});const preferenceLabels=JSON.parse(fs.readFileSync('app/translations.json','utf8'));
 const languageChoice=page.locator('.settings-row select').first();
 const localOnly='Saved on this device; account sync failed. Try saving again.';
 for(const lang of ['es','de','fr','ar']){
  await languageChoice.selectOption(lang);
  await page.locator('.settings-save').getByText(preferenceLabels['Retry save'][lang],{exact:true}).waitFor();
  assert.ok((await page.locator('.settings-save').innerText()).includes(preferenceLabels[localOnly][lang]));
 }
 await page.evaluate(()=>{
  const save=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
   if(key.startsWith('stork-preferences:'))throw new Error('Storage blocked');
   return save.call(this,key,value);
  };
  window.restorePreferenceStorage=()=>{Storage.prototype.setItem=save;};
 });
 await languageChoice.selectOption('fr');
 const bothFailed='Device storage is unavailable and account sync failed. Try saving again.';
 await page.locator('.settings-save').filter({hasText:preferenceLabels[bothFailed].fr}).waitFor();
 await page.evaluate(()=>window.restorePreferenceStorage());
 await languageChoice.selectOption('auto');
 await page.locator('.settings-save').filter({hasText:localOnly}).waitFor();
 await page.evaluate(()=>window.failPreference=false);await page.getByRole('button',{name:'Retry save'}).click();await page.waitForTimeout(200);results.push({label:'preference retry recovers',passed:await page.getByRole('button',{name:'Retry save'}).count()===0});
 await page.emulateMedia({reducedMotion:'reduce'});await page.getByRole('combobox',{name:'Motion preference'}).selectOption('system');await page.waitForTimeout(100);results.push({label:'system reduced motion applied',passed:await page.evaluate(()=>document.documentElement.dataset.reducedMotion==='true')});

 // Forced colors and screen-reader semantics use the real components and synthetic API only.
 league.status='ready';league.year=2027;
 for(const scheme of ['light','dark']){
  await page.emulateMedia({forcedColors:'active',colorScheme:scheme});
  for(const view of ['map','birds','leagues','settings','rules']){
   await page.goto('http://127.0.0.1:4197/?view='+view+(view==='leagues'?'&league=audit-league':''));await page.waitForTimeout(600);await scan('forced colors '+scheme+' '+view);await page.screenshot({path:'.runner/forced-'+scheme+'-'+view+'.png'});
  }
 }
 await page.goto('http://127.0.0.1:4197/?view=leagues&league=audit-league');await page.waitForTimeout(700);
 await page.getByRole('button',{name:/Stork to swap in:/}).click();
 const search=page.getByRole('combobox',{name:'Search available stork'});
 await search.fill('Research');await search.press('Home');
 results.push({label:'search Home keeps native caret behavior',passed:await search.evaluate(e=>e.selectionStart===0&&!e.hasAttribute('aria-activedescendant'))});
 await search.press('End');await search.press('ArrowDown');
 results.push({label:'active descendant resolves to an option',passed:await search.evaluate(e=>document.getElementById(e.getAttribute('aria-activedescendant'))?.getAttribute('role')==='option')});
 await search.fill('no matches');
 results.push({label:'empty search clears active descendant and announces no results',passed:!(await search.getAttribute('aria-activedescendant'))&&await page.getByRole('status').filter({hasText:'No matching storks'}).count()===1});
 await search.fill('Research');await search.press('ArrowDown');
 results.push({label:'forced colors keyboard option has visible outline',passed:await page.locator('[role=option][data-active=true]').evaluate(e=>getComputedStyle(e).outlineStyle==='solid')});
 await page.screenshot({path:'.runner/forced-colors-dropdown.png',fullPage:false});await page.keyboard.press('Escape');
 await page.getByRole('button',{name:/Notifications/}).click();await scan('forced colors notification dialog');await page.keyboard.press('Escape');
 await page.goto('http://127.0.0.1:4197/?view=map');await page.waitForTimeout(900);
 await page.locator('.birdrow').first().click();await page.waitForTimeout(600);
 const timeline=page.getByRole('slider',{name:'Migration timeline'});
 results.push({label:'timeline exposes readable date instead of only epoch value',passed:/Timeline .*UTC/.test(await timeline.getAttribute('aria-valuetext'))});
 await timeline.focus();await page.keyboard.press('Home');
 results.push({label:'timeline Home reaches start',passed:await timeline.evaluate(e=>e.value===e.min)});
 results.push({label:'selected row survives forced palette',passed:await page.locator('.birdrow-selected').evaluate(e=>getComputedStyle(e).outlineStyle==='solid')});
 await page.emulateMedia({forcedColors:'active',colorScheme:'dark'});await page.screenshot({path:'.runner/forced-colors-profile.png'});
 await page.emulateMedia({forcedColors:'none'});

 await page.goto('http://127.0.0.1:4197/?view=leagues&league=audit-league');await page.waitForTimeout(1000);
 }
 // Release the map-heavy rehearsal page before the independent settings checks.
 await page.close();page=await context.newPage();recordErrors(page);
 await visitIntermediateView('settings');
 for(const theme of ['light','dark'])for(const width of [1280,390]){
  console.log('Privacy fixture',theme,width);
  await page.emulateMedia({colorScheme:theme,forcedColors:'none'});await page.setViewportSize({width,height:900});
  await page.evaluate(()=>localStorage.removeItem('stork-preferences:audit-alice'));
  await page.goto('http://127.0.0.1:4197/?view=settings&section=privacy');await page.waitForTimeout(600);
  assert.equal(await page.locator('.account-privacy').getAttribute('open'),null);
  const inApp=page.getByRole('checkbox',{name:/— In-app$/}),email=page.getByRole('checkbox',{name:/— Email$/});
  assert.equal(await inApp.count(),7);assert.equal(await email.count(),6);
  for(const input of await inApp.all())assert.equal(await input.isChecked(),true);
  for(const input of await email.all())assert.equal(await input.isChecked(),false);
  await page.locator('.account-privacy summary').click();
  assert.equal(await page.locator('.account-privacy').getAttribute('open'),'');
  assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
  await scan(`privacy ${theme} ${width}`);
  await page.locator('.account-privacy input[type=email]').fill('isolated@example.test');
  await page.locator('.account-privacy textarea').fill('Synthetic privacy request. Do not send email.');
  await page.getByRole('button',{name:'Send private request',exact:true}).click();
  await page.getByText('Your request was saved privately for review. No account changes have been made.').waitFor();
  results.push({label:`privacy receipt ${theme} ${width}`,passed:true});
  await page.locator('.account-delete summary').click();
  const deletionButton=page.getByRole('button',{name:'Permanently delete my account',exact:true});
  assert.ok(await deletionButton.isDisabled());await page.locator('.account-delete input').fill('DELETE');assert.ok(await deletionButton.isEnabled());
  await scan(`delete confirmation ${theme} ${width}`);
  await deletionButton.click();await page.getByText('Deletion has started.',{exact:false}).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('stork-preferences:audit-alice')),null);
  results.push({label:`isolated deletion receipt ${theme} ${width}`,passed:true});
 }
 await page.screenshot({path:'.runner/desktop-settings-verified.png',fullPage:true});
 fs.writeFileSync('.runner/desktop-audit-results.json',JSON.stringify({results,errors},null,2));console.log(JSON.stringify({checks:results.length,failures:results.filter(r=>r.passed===false||r.overflow||r.violations?.length),errors},null,2));assert.equal(errors.length,0);for(const r of results){assert.notEqual(r.passed,false,r.label);assert.notEqual(r.overflow,true,r.label);assert.equal(r.violations?.length||0,0,r.label);}
}finally{await browser.close();server.close();}

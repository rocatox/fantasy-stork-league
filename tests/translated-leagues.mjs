import {checkSelectedMarker} from './selected-marker-ui.mjs';
import {checkTimestampLayout} from './timestamp-layout-ui.mjs';
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import {build} from 'esbuild';
import {notificationDefaults} from '../lib/notifications.mjs';
import {checkStorkNotifications} from './stork-notification-ui.mjs';
import {auditMobile} from './mobile-ux.mjs';
import {checkAccountLayout} from './account-layout-ui.mjs';
import {createRequire} from 'node:module';
import {launchBrowser} from './launch-browser.mjs';
const require=createRequire(import.meta.url);
const out=path.resolve('.runner/translated-leagues');fs.mkdirSync(out,{recursive:true});
await build({entryPoints:['tests/fixtures/desktop-entry.tsx'],outfile:out+'/app.js',bundle:true,format:'esm',jsx:'automatic',loader:{'.svg':'dataurl'},define:{'process.env.NODE_ENV':'"development"'}});
await build({entryPoints:['lib/trail-worker.ts'],outfile:out+'/trail-worker.ts',bundle:true,format:'esm'});
fs.writeFileSync(out+'/index.html','<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Isolated desktop audit</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://local').pathname);const roots=[out,path.resolve('public')];let file;for(const root of roots){const p=path.resolve(root,'.'+(name==='/'?'/index.html':name));if(p.startsWith(root+path.sep)&&fs.existsSync(p)&&fs.statSync(p).isFile()){file=p;break;}}if(!file){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',file.endsWith('.css')?'text/css':/\.(js|ts)$/.test(file)?'application/javascript':file.endsWith('.svg')?'image/svg+xml':file.endsWith('.png')?'image/png':'text/html');fs.createReadStream(file).pipe(res);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await launchBrowser();const context=await browser.newContext({viewport:{width:1440,height:1000},hasTouch:process.env.AUDIT_MOBILE==='true',serviceWorkers:'block'});let page=await context.newPage();
// Pin the fixture season so January deadlines cannot make CI change with the calendar.
const now=Date.parse('2026-11-08T12:00:00Z');
await context.addInitScript(({now})=>{const RealDate=Date;class FixtureDate extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return window.fixtureNow??now;}}window.Date=FixtureDate;},{now});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await context.addInitScript(()=>localStorage.setItem('stork-stars-v1','["audit-1"]'));
const birds=Array.from({length:12},(_,i)=>({id:'audit-'+i,name:'Research Stork '+(i+1),country:'Spain',longitude:-5+i*.4,latitude:37+i*.2,distanceToGermanyMiles:900,latestValidFixUtc:new Date(now).toISOString(),currentDeployment:true,sex:'f',sourceUrl:'https://example.test/study',studyId:'audit',portraitId:i+1}));
const migration={lastArrival:'2025-03-20',successes:2,attempts:3,typicalArrival:'03-20',arrivalSpreadDays:4,pendingYears:0,seasons:[{year:2025,attempt:true,arrival:'2025-03-20T12:00:00Z'}]};
const league={id:'audit-league',name:'Isolated audit league',owner:'audit-alice',invite:'012345',year:2027,status:'ready',size:3,members:[{id:'audit-alice',name:'Alice'},{id:'audit-bob',name:'Bob'}],picks:birds.slice(0,6).map((b,i)=>({birdId:b.id,bird:b,userId:i<3?'audit-alice':'audit-bob'})),trades:[]};
let historyGate=null,releaseHistory=null;let leagueWrites=0;let failNotifications=false,failBirds=false,failHistory=false,failLeague=false;
let items=Array.from({length:13},(_,i)=>({id:'n'+i,title:'Trade proposal',body:'Bob offered a trade. Review the birds in your league.',leagueName:league.name,leagueId:league.id,createdAt:now-i*60000,read:false,active:true}));
await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(u.origin!==origin){await route.abort();return;}if(!u.pathname.startsWith('/api/')){await route.continue();return;}
 const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
 if(u.pathname==='/api/birds')return failBirds?send({error:'offline fixture'},503):send({birds,asOf:new Date(now).toISOString(),sources:[],syncActive:true});
 if(u.pathname==='/api/leagues'){if(req.method()==='POST'){leagueWrites++;await new Promise(r=>setTimeout(r,200));}return failLeague?send({error:'League request failed; retry.'},503):send({signedIn:true,userId:'audit-alice',leagues:[league.status==='draft'?{...league,picks:[{...league.picks[0],pickedAt:new Date(now-25*3600000).toISOString()}]}:league],league});}
 if(u.pathname==='/api/account'&&req.method()==='POST'){assert.deepEqual(req.postDataJSON(),{action:'delete',confirmation:'DELETE'});return send({accepted:true,status:'cleanup'});}
 if(u.pathname==='/api/bug-reports'&&req.method()==='POST')return send({id:req.postDataJSON().id});
 if(u.pathname==='/api/lists')return send({lists:[{id:'mvp',name:'MVPs',icon:'trophy',birdIds:['audit-1']}]});
 if(u.pathname==='/api/notifications'){if(failNotifications&&req.method()==='POST')return send({error:'Unable to mark notification read.'},503);if(req.method()==='POST'){const b=req.postDataJSON();if(b.action==='readAll')items=items.map(x=>({...x,read:true}));if(b.action==='read')items=items.map(x=>x.id===b.id?{...x,read:true}:x);}return send({items,unread:items.filter(x=>!x.read).length,preferences:notificationDefaults,emailReady:true});}
 if(u.pathname==='/api/history/batch')return send({birds:u.searchParams.getAll('bird').map(id=>({id,points:[]}))});
 if(u.pathname==='/api/history'){if(historyGate&&!u.searchParams.has('rankings'))await historyGate;if(failHistory)return send({error:'History unavailable'},503);if(u.searchParams.has('rankings'))return send({rankings:Object.fromEntries(birds.map(b=>[b.id,migration]))});return send({records:3,years:[2025],first:'2025-01-01T00:00:00Z',state:{complete:true},migration,points:[[-5,37,new Date(now-86400000).toISOString()],[-4,38,new Date(now).toISOString()]]});}
 return send({ok:true});
});
const results=[];
async function scan(label){
 if(process.env.AUDIT_BROWSER==='webkit')console.log('WebKit scan',label);
 await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});const a=await page.evaluate(async()=>await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']},rules:matchMedia('(forced-colors: active)').matches?{'color-contrast':{enabled:false}}:{}}));results.push({label,violations:a.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary})).slice(0,8)})),overflow:await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)});}
const catalog=JSON.parse(fs.readFileSync('app/translations.json','utf8'));
const name='ليلى Éloïse-Anne, North (10111)';birds[0].name=name;birds[0].displayName=name;
birds[1].displayName='SkyCaptain نور — الرحّالة (A-12)';
birds[2].displayName='الرحّالةالعربيةالطويلةجداً LongUnbrokenLatinStorkName12345';
league.name='دوري الأصدقاء — Spring 2026';
league.members[0].name='ليلى (SkyCaptain)';league.members[1].name='Marc — نور';
league.members[0].imageUrl='/stork-portraits/stork-01.webp';
const sampleTrade={from:'audit-bob',to:'audit-alice',offer:[birds[3].id],request:[birds[0].id],createdAt:new Date(now).toISOString()};
const fixtures=[
 {id:'death',title:'Remembering '+name,body:`On November 2, 2026, ${name} passed away. May we keep them in our hearts.`,category:'storks'},
 {id:'new',title:'A new stork to scout',body:name+' has joined the app. Explore their profile and migration history.',category:'storks'},
 {id:league.id+':trade:done:cancelled',category:'trades',title:'Trade cancelled',body:'Marc → Sky. Trading window closed.',leagueId:league.id,actionable:false},
 {id:league.id+':trade:open:pending',actionable:true,title:'Trade proposal',body:league.members[1].name+' offered a trade. Review the birds in your league.',category:'trades',leagueId:league.id,leagueName:league.name}
].map(x=>({...x,createdAt:now,read:false,active:true,emailSuppressed:true}));
try{
 for(const lang of (process.env.AUDIT_LANGUAGE?[process.env.AUDIT_LANGUAGE]:['es','de','fr','ar']))for(const width of (process.env.AUDIT_WIDTHS?process.env.AUDIT_WIDTHS.split(',').map(Number):[1440,390,320]))for(const theme of ['light','dark']){
  const tr=k=>catalog[k]?.[lang]||k;items=structuredClone(fixtures);
  await page.setViewportSize({width,height:1000});await page.emulateMedia({colorScheme:theme});
  await page.goto(origin+'/?view=settings');
  await page.locator('.settings-row select').first().selectOption(lang);
  await page.waitForFunction(lang=>document.documentElement.lang===lang,lang);
  // Browser and Node ICU data can choose different digits for the same locale.
  // Format the known fixture values in the engine that renders the page.
  const expected=await page.evaluate(locale=>({
   score:new Intl.NumberFormat(locale).format(8.5),
   year:new Intl.NumberFormat(locale,{useGrouping:false}).format(2026),
   memorial:new Intl.DateTimeFormat(locale,{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'})
    .format(new Date('2026-11-02T12:00:00Z'))
  }),lang);
  for(const stage of ['lobby','draft','trade','race']){
   league.status=['race','trade'].includes(stage)?'ready':stage;league.year=stage==='race'?2026:2027;
   league.trades=stage==='trade'?['pending','accepted','cancelled'].map(status=>({...sampleTrade,id:status,status,
    resolvedAt:sampleTrade.createdAt,reason:status==='cancelled'?'Trading window closed':undefined})):[];
   league.standings={year:2026,status:'complete',provisional:true,teams:league.members.map(m=>({userId:m.id,name:m.name,rank:1,arrivals:2,points:8.5})),birds:league.picks.map((p,i)=>({birdId:p.birdId,userId:p.userId,rank:i<2?1:i+1,points:i<2?4.5:0,status:i===5?'nonfinisher':'racing',arrival:i<2?{observedAt:'2026-03-21T12:00:00Z'}:null}))};
   await page.goto(origin+'/?view=leagues&league=audit-league');await page.getByRole('heading',{name:league.name,exact:true}).waitFor();
   await page.getByRole('button',{name:tr('← Back to leagues'),exact:true}).waitFor();
   if(stage==='draft'||stage==='trade'){
    assert.equal(await page.locator('.flock-toggle button').first().getAttribute('aria-pressed'),'true');
    assert.ok(await page.locator('.league-teams').isVisible());
    assert.equal(await page.locator('.team-explorer').count(),0);
    await page.locator('.flock-toggle button').last().click();
    await page.locator('.team-map-heading select').waitFor();
    await page.locator('.flock-toggle button').first().click();
   }
   if(stage==='trade'){
    const panel=page.locator('.trade-panel');
    await panel.locator('.trade-history summary').click();
    const labels=await panel.locator('.exchange-label').allTextContents();
    for(const verb of ['offers','would give','gave','offered','was asked for'])
     assert.ok(labels.some(s=>s.endsWith(tr(verb))),lang+' '+verb);
    assert.equal(await panel.locator('.activity-reason').innerText(),tr('Trading window closed'));
   }
   if(stage==='draft'){
    const wait=page.locator('.draft-turn-heading .draft-wait');
    assert.ok((await wait.innerText()).replace(/[\u2068\u2069]/g,'').includes(tr('Turn open for {0} h').replace('{0}','25')));
   }
   if(stage==='race'){
    await page.locator('.team-standings-table').waitFor();assert.equal(await page.locator('.team-standings-table tbody tr').count(),2);
    assert.equal(await page.locator('.team-standings-table tbody tr').first().locator('td').last().innerText(),expected.score);
    assert.equal(await page.locator('.team-standings-table tbody bdi[dir=ltr]').count(),2);
    assert.equal(await page.locator('.league-team .flock-arrival').count(),0);
    assert.equal(await page.locator('.league-team .race-result time').count(),2);
    for(const member of league.members)assert.ok((await page.locator('.team-standings-table').innerText()).includes(member.name));
    await page.getByText(tr('Bird arrivals'),{exact:true}).click();
    await page.locator('.race-standings').getByText(tr('No qualifying arrival'),{exact:true}).waitFor();
    assert.equal(await page.locator('.flock-toggle button').last().getAttribute('aria-pressed'),'true');
    await page.locator('.mercator-map .flock-legend').waitFor();
    assert.equal(await page.locator('.flock-legend img').count(),0);
    assert.equal(await page.locator('.flock-legend i').count(),league.members.length);
    const toggleBox=await page.locator('.flock-toggle').boundingBox(),filterBox=await page.locator('.team-map-heading select').boundingBox();
    assert.ok(Math.abs(toggleBox.y+toggleBox.height/2-filterBox.y-filterBox.height/2)<2);
    assert.deepEqual(await page.locator('.flock-legend bdi').allTextContents(),league.members.map(m=>m.name));
    assert.ok(!await page.locator('.league-teams').isVisible());
    await page.locator('.flock-toggle button').first().click();
    await page.locator('.league-teams').waitFor();
    await page.locator('.race-bird').first().click();await page.locator('.selected-portrait-marker').first().waitFor();
    await page.locator('.profile-league-team .race-result time[datetime="2026-03-21T12:00:00Z"]').waitFor();
    assert.ok(await page.locator('.race-standings .race-disclosure').evaluate(e=>e.open));
    assert.ok(await page.locator('.team-explorer').isVisible());
    assert.ok(await page.locator('.team-explorer .profile').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    assert.equal(await page.locator('.profile h2').innerText(),name);
    await page.locator('.race-bird').nth(1).click();await page.getByRole('heading',{name:birds[1].displayName,exact:true}).waitFor();
    assert.ok(await page.locator('.race-standings .race-disclosure').evaluate(e=>e.open));
    assert.ok(await page.locator('.team-explorer').isVisible());
    await checkTimestampLayout(page,lang);
    if(lang==='ar'){
     const ratios=page.locator('.flock-stats strong bdi');
     assert.equal(await ratios.count(),2);
     assert.ok(await ratios.evaluateAll(nodes=>nodes.every(el=>getComputedStyle(el).direction==='ltr')));
     for(const selector of ['.last-finish','.race-feed']){
      assert.match(await page.locator(selector).textContent(),/\u2066\+[\p{N}.,٫]+\u2069/u,'Keep the plus sign with the score in Arabic');
     }
     assert.equal(await page.locator('.race-standings table').first().evaluate(e=>getComputedStyle(e).direction),'rtl');
     assert.equal(await page.locator('.migration-highlights .arrival-ratio').first().evaluate(e=>getComputedStyle(e).direction),'ltr');
     assert.equal(await page.locator('.migration-highlights .arrival-ratio').first().evaluate(e=>getComputedStyle(e).textAlign),'right');
     await page.locator('.timeline-dial').first().waitFor();
     assert.equal(await page.locator('.timeline-dial input').first().evaluate(e=>getComputedStyle(e).direction),'ltr');
     const columns=await page.locator('.team-standings-table thead th').evaluateAll(es=>es.map(e=>e.getBoundingClientRect().x));assert.ok(columns[0]>columns.at(-1));
    }
   }
   await scan(`${lang} ${width} ${theme} ${stage}`);
   if(stage==='draft'){
    await page.getByRole('button',{name:tr('← Back to leagues'),exact:true}).click();
    await page.locator('.league-chip').first().waitFor();
    assert.equal(await page.locator('.league-prompt').count(),0,'The other manager is on the clock');
    await scan(`${lang} ${width} ${theme} draft card`);
   }
   if(stage==='race')await page.screenshot({path:`${out}/${lang}-${width}-${theme}-race.png`,fullPage:true});
   if(stage==='race'&&width===390&&theme==='light'){
    const original=league.standings;
    for(const [flags,message] of [
     [{dataStale:true,warningOverdue:false},null],
     [{dataStale:true,warningOverdue:true},'Some season checks are overdue.'],
     [{dataStale:true},'Some season checks are overdue.'],
     [{dataStale:true,warningOverdue:false,checkFailed:true},'Some season checks failed.'],
     [{dataPending:true,warningOverdue:false},'Some season checks are pending.'],
     [{warningOverdue:false},null]
    ]){
     league.standings={...original,status:'racing',...flags};
     await page.goto(origin+'/?view=leagues&league=audit-league');
     await page.locator('.race-standings table').first().waitFor();
     const notice=page.locator('.race-standings > p[role="status"]');
     if(message)assert.ok((await notice.innerText()).includes(tr(message)),lang+' '+message);
     else assert.equal(await notice.count(),0);
    }
    league.standings=original;
   }
  }
  // The compact mobile header only contains the navigation tabs.
  if(width<=650)await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
  await page.getByRole('button',{name:new RegExp('^'+tr('Notifications'))}).click();
  const dialog=page.locator('.notifications-dialog');await dialog.locator('.notification-item').first().waitFor();
  assert.equal(await dialog.locator('.notification-item').count(),fixtures.length);
  assert.ok(!(await dialog.innerText()).includes('Remembering '));
  const inbox=await dialog.innerText();
  assert.ok(inbox.includes(tr('Trading window closed')));
  assert.equal(await dialog.getByText(tr('View proposal →'),{exact:true}).count(),1);
  assert.equal(await dialog.getByText(tr('View league →'),{exact:true}).count(),1);
  assert.ok(!inbox.includes('passed away'));assert.ok(!inbox.includes('offered a trade'));
  assert.ok(!inbox.includes('2001'));assert.ok(inbox.includes(expected.year));
  assert.ok((await dialog.innerText()).includes(name));
  assert.ok((await dialog.innerText()).includes(league.members[1].name));
  if(lang==='ar'){
   const memorial=await dialog.locator('.notification-body').first().textContent();
   assert.ok(memorial.includes(expected.memorial));assert.ok(memorial.includes('\u2068'+name+'\u2069'));
  }
  assert.equal(await dialog.evaluate(d=>d.scrollWidth>d.clientWidth+1||[...d.querySelectorAll('.notification-body,.notification-title-row')].some(e=>e.scrollWidth>e.clientWidth+1)),false);
  await scan(`${lang} ${width} ${theme} inbox`);
  await page.screenshot({path:`${out}/${lang}-${width}-${theme}-inbox.png`});
  await dialog.getByRole('button',{name:tr('Mark all read'),exact:true}).click();await dialog.getByText(tr('You’re all caught up.'),{exact:true}).waitFor();
  await dialog.getByRole('button',{name:tr('Close notifications'),exact:true}).click();
  await page.goto(origin+'/?view=map&bird=audit-1');
  await page.locator('.birdrow-name').first().waitFor();
  await page.locator('.playback-time').first().waitFor();
  await checkTimestampLayout(page,lang);
  await checkTimestampLayout(page,'en');
  // Measure the native select's intrinsic width including its arrow and padding.
  const range=page.locator('.map-options select');
  await range.waitFor();
  assert.ok(await range.evaluate(select=>{
   const probe=select.cloneNode(true);
   probe.style.cssText='position:absolute;visibility:hidden;width:max-content;max-width:none';
   select.after(probe);
   const fits=select.clientWidth>=probe.clientWidth-1;
   probe.remove();
   return fits;
  }),lang+' playback range should fit its longest option');
  if(width<=390){
   // Wait for the route fit to settle. The portrait can cross the controls mid-animation.
   await page.waitForFunction(async()=>{
    const map=document.querySelector('.mercator-map');
    const marker=map?.querySelector('.selected-portrait-marker');
    const controls=map?.querySelector('.maptools');
    if(!marker||!controls)return false;
    const box=marker.getBoundingClientRect(),bounds=map.getBoundingClientRect();
    if(box.top<=controls.getBoundingClientRect().bottom||box.bottom>bounds.bottom||
       box.left<bounds.left||box.right>bounds.right)return false;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const next=marker.getBoundingClientRect();
    return next.top===box.top&&next.left===box.left;
   });
   assert.ok(await page.locator('.profile-name-row h2 bdi').first().evaluate(el=>{
    const word=document.createRange();
    word.setStart(el.firstChild,0);word.setEnd(el.firstChild,'SkyCaptain'.length);
    return word.getClientRects().length===1;
   }),lang+' should keep the first word of the mixed-direction name together');
  }
  if(lang==='ar'){
   const header=await page.locator('.listhead').evaluate(e=>{const r=e.getBoundingClientRect(),s=e.querySelector('span').getBoundingClientRect();return {gap:s.left-r.left};});
   assert.ok(header.gap<30,'Arabic bird count belongs at left edge');
   const marked=page.locator('.birdrow').filter({has:page.locator('.bird-list-marks')}).first();
   await marked.locator('.bird-list-marks').waitFor();
   assert.ok(await marked.evaluate(e=>e.querySelector('.bird-list-marks').getBoundingClientRect().right<=e.querySelector('.birdrow-name').getBoundingClientRect().left+1),'List icon belongs to left of name');
   assert.ok(await marked.evaluate(e=>e.querySelector('.scouting-star').getBoundingClientRect().right<=e.querySelector('.birdrow-name').getBoundingClientRect().left+1),'Star belongs to left of name');
   assert.equal(await marked.locator('.birdrow-heading b').evaluate(e=>getComputedStyle(e).textAlign),'right');
   assert.ok((await page.locator('.season-deadline').innerText()).includes('،'));
  }
  await scan(`${lang} ${width} ${theme} scouting`);
  await page.screenshot({path:`${out}/${lang}-${width}-${theme}-scouting.png`,fullPage:true});
  console.log(`${lang} ${width} ${theme}: passed`);
 }
 // Cross midnight Eastern with cached leagues and failing network reads.
 // A pageshow event also exercises restoration from the back-forward cache.
 const jump=async time=>page.evaluate(t=>{window.fixtureNow=t;window.dispatchEvent(new Event('pageshow'));},Date.parse(time));
 for(const [stage,selector] of [['lobby','.invite-code'],['draft','.draft-turn'],['ready','.trade-panel']]){
  await context.setOffline(false);
  failBirds=false;failLeague=false;league.year=2027;league.status=stage;
  await page.goto(origin+'/?view=leagues&league=audit-league');
  await page.locator(selector).first().waitFor();
  failBirds=true;failLeague=true;
  await context.setOffline(true);
  await jump('2027-01-16T04:59:59.999Z');
  assert.ok(await page.locator(selector).first().isVisible());
  await jump('2027-01-16T05:00:00Z');
  await page.locator(selector).first().waitFor({state:'detached'});
  assert.equal(await page.locator('.league-entry-section').count(),0);
  assert.ok((await page.locator('.season-deadline').innerText()).includes('2027'));
  if(stage==='lobby'){
   await jump('2027-07-01T04:00:00Z');
   await page.locator('.league-entry-section').waitFor();
   assert.ok((await page.locator('.season-deadline').innerText()).includes('2028'));
  }
 }
 const failures=results.filter(r=>r.overflow||r.violations?.length);fs.writeFileSync(out+'/results.json',JSON.stringify({results,errors,leagueWrites,realEmailsSent:0},null,2));
 console.log(JSON.stringify({checks:results.length,failures,errors,leagueWrites,realEmailsSent:0},null,2));assert.deepEqual(failures,[]);assert.deepEqual(errors,[]);assert.equal(leagueWrites,0);
}finally{await browser.close();server.close();}


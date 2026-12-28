// Standalone offline rehearsal. Never import a runner before installing the HTTP fixtures.
import './no-network.mjs';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync} from 'node:fs';
import {build} from 'esbuild';
import {seasonWindow,standings} from '../lib/race.mjs';
import {collectRaceHealth} from '../lib/race-health.mjs';
import {STUDY_IDS} from '../lib/operational-policy.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';

const minute=60000,day=1440*minute,year=2027,from=seasonWindow(year).start-31*day;
const start=Date.parse('2027-04-10T04:11:00Z');
let now=start;
Date.now=()=>now;
const out='.runner/race-failure-rehearsal';
mkdirSync(out,{recursive:true});
const studies=Array.from({length:17},(_,i)=>({studyId:String(1000+i),license:'CC BY 4.0'}));
const sql=new DatabaseSync(':memory:');
sql.function('unixepoch',()=>Math.floor(now/1000));
sql.exec('CREATE TABLE leagues(id TEXT PRIMARY KEY,invite TEXT UNIQUE,state TEXT,revision INTEGER DEFAULT 0);CREATE TABLE birds(id TEXT PRIMARY KEY,payload TEXT);CREATE TABLE sync_state(id TEXT PRIMARY KEY,payload TEXT);CREATE TABLE sync_runs(id TEXT PRIMARY KEY,payload TEXT);');
for(const m of ['0002_history','0003_history_parts','0004_race','0007_notifications','0008_notification_outbox','0014_race_notification_changes','0015_race_initial_notifications','0016_race_notification_cycles','0009_notification_race_scope','0010_notification_email','0011_bug_reports','0012_bug_report_email','0013_email_digest','0018_operations','0022_email_failures'])sql.exec(readFileSync('drizzle/'+m+'.sql','utf8'));
const db={prepare(query){
 const st=sql.prepare(query);
 const bind=(...args)=>({first:async()=>st.get(...args),all:async()=>({results:st.all(...args)}),run:async()=>({meta:{size_after:10000000,changes:Number(st.run(...args).changes)}})});
 return {bind,...bind()};
},async batch(statements){
 sql.exec('BEGIN');
 try{const results=[];for(const st of statements)results.push(await st.run());sql.exec('COMMIT');return results;}
 catch(e){sql.exec('ROLLBACK');throw e;}
}};
globalThis.fixture={DB:db,SYNC_SECRET:'fixture'};
Object.assign(process.env,{APP_ORIGIN:'https://local.test',SYNC_SECRET:'fixture',MOVEBANK_API_TOKEN:'fixture',FORCE_RECONCILE:'false'});
await build({entryPoints:['lib/race-endpoint.ts','scripts/race-runner.ts','lib/notification-delivery.ts','lib/operational-monitor.ts','lib/operational-email.ts'],outdir:out,bundle:true,platform:'node',format:'esm',outExtension:{'.js':'.mjs'},plugins:[{name:'isolated',setup(b){
 b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'test'}));
 b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const env=globalThis.fixture;'}));
 b.onLoad({filter:/seed\.json$/},()=>({loader:'json',contents:JSON.stringify({studies,birds:[]})}));
}}]});
const {POST}=await import('../'+out+'/lib/race-endpoint.mjs');
const birds=Array.from({length:191},(_,i)=>{
 const {studyId}=studies[i%17],name='Bird'+(i+1);
 const bird={id:studyId+':'+name,studyId,name,individualId:String(i+1),latestValidFixUtc:new Date(now).toISOString(),currentDeployment:true,recordedDead:false};
 sql.prepare('INSERT INTO birds VALUES(?,?)').run(bird.id,JSON.stringify(bird));return bird;
});
const leagues=[];
for(const [n,count,offset] of [[0,2,0],[1,8,12],[2,8,0]]){
 const members=Array.from({length:count},(_,i)=>({id:'manager-'+n+'-'+i,name:'Manager '+i}));
 const picks=birds.slice(offset,offset+count*6).map((bird,i)=>({birdId:bird.id,bird,individualId:bird.individualId,userId:members[i%count].id,pickedAt:'2027-01-10T00:00:00Z'}));
 const l={id:'league'+n,year,status:'ready',name:'League '+n,members,owner:members[0].id,size:6,picks,trades:[],swaps:[]};
 leagues.push(l);sql.prepare('INSERT INTO leagues VALUES(?,?,?,0)').run(l.id,l.id,JSON.stringify(l));
}
const {deliverNotificationEvent}=await import('../'+out+'/lib/notification-delivery.mjs');
const {runOperations}=await import('../'+out+'/lib/operational-monitor.mjs');
const {deliverOperationalEmail}=await import('../'+out+'/lib/operational-email.mjs');
const messages=[];
const config={BUG_REPORT_EMAIL:'owner@example.test',BREVO_API_KEY:'fixture',EMAIL_FROM:'test@example.test',DB:db,HISTORY_ARCHIVE:db,OPERATIONS_ENABLED:'true',GITHUB_SYNC_TOKEN:'fixture'};
const down=new Set(),arrivals=new Map(),downloads=[];
const slowBirds=new Set(),timeouts=[];
let slowMetadata=false,metadataCalls=0;
let cost=0,stopClose=false,attempt=0;
const iso=ms=>new Date(ms).toISOString();
function stream(id){
 const at=arrivals.get(id);
 const lines=['event_id,individual_local_identifier,tag_local_identifier,timestamp,location_long,location_lat,visible,individual_taxon_canonical_name'];
 for(const [i,t] of [start-day,start-day+3600000].entries()){
  lines.push([id*10+i,'Bird'+id,'tag'+id,iso(at?at+i*3600000:t),at?10:2,at?51:42,'true','Ciconia ciconia'].join(','));
 }
 return new Response(lines.join('\n')+'\n');
}

globalThis.fetch=async(url,options)=>{
 if(String(url)==='https://api.brevo.com/v3/smtp/email'){
  const message=JSON.parse(options.body);
  assert.equal(message.to[0].email,'owner@example.test');
  messages.push(message);
  return Response.json({messageId:'fixture-'+messages.length});
 }
 if(String(url)==='https://local.test/api/race'){
  const input=JSON.parse(options.body);
  if(input.action==='commit'){
   const until=now+cost;
   if(runningPoll!==null&&until>=start+runningPoll*minute){
    await tick(runningPoll,'running');runningPoll=null;
   }
   now=until;
  }
  if(input.action==='cycle-end'&&stopClose)throw Error('Simulated disconnect before close');
  const response=await POST(new Request(url,options));
  if(!response.ok)throw Error(await response.text());
  return response;
 }
 const u=new URL(url),param=k=>u.searchParams.get(k);
 assert.equal(u.origin+u.pathname,'https://www.movebank.org/movebank/service/direct-read');
 const own=birds.filter(b=>b.studyId===param('study_id'));
 function csv(header,row){return new Response(header+'\n'+own.map(b=>row(b.individualId)).join('\n')+'\n');}
 if(param('study_id')==='1000'&&param('entity_type')==='deployment'){
  metadataCalls++;
  if(slowMetadata){now+=3*minute;throw new DOMException('timeout','TimeoutError');}
 }
 switch(param('entity_type')){
  case 'study':if(down.has(param('study_id')))return new Response('i_have_download_access,license_type\nfalse,CC_BY\n');return new Response('i_have_download_access,license_type\ntrue,CC_BY\n');
  case 'individual':return csv('id,local_identifier,taxon_canonical_name',i=>i+',Bird'+i+',Ciconia ciconia');
  case 'tag':return csv('id,local_identifier',i=>i+',tag'+i);
  case 'deployment':return csv('id,individual_id,tag_id,deploy_on_timestamp,deploy_off_timestamp',i=>[i,i,i,'2026-01-01',''].join(','));
  case 'event':{
   const id=Number(param('individual_id'));
   assert.ok(own.some(b=>Number(b.individualId)===id));
   assert.equal(param('timestamp_start'),new Date(from).toISOString().replace(/[-:TZ.]/g,''));
   if(slowBirds.has(id)){
    timeouts.push(id);
    now=Math.min(now+3*minute,workflowStart+20*minute);
    throw new DOMException('timeout','TimeoutError');
   }
   downloads.push(id);return stream(id);
  }
  default:throw Error('Unexpected source request');
 }
};

const health=()=>collectRaceHealth(db,now);
const read=q=>sql.prepare(q).all();
const mail=()=>read('SELECT payload FROM operational_email ORDER BY created_at').flatMap(r=>JSON.parse(r.payload));
const events=()=>read("SELECT payload FROM notification_accounts").flatMap(r=>JSON.parse(r.payload).events).filter(e=>e.category==='race'||e.category==='leagueRace');
const scores=()=>leagues.map(l=>standings(l,read("SELECT payload FROM race_results").map(r=>JSON.parse(r.payload)),now));
async function drain(){
 for(let i=0;i<300;i++)if((await deliverNotificationEvent(now)).status==='empty')return;
 throw Error('Outbox stalled');
}
function at(m){
 assert.ok(start+m*minute>=now);
 now=start+m*minute;
}
const put=(id,payload)=>sql.prepare('INSERT OR REPLACE INTO sync_state VALUES(?,?)').run(id,JSON.stringify(payload));
const {statisticsVersion}=await import('../lib/statistics-queue.mjs');
put('ranking:'+birds[0].id,{statisticsVersion,ranking:{pendingYears:0},validUntil:null});
let runningPoll=null;
let workflowStart;
const runs=[];
const report=console.log;
const ownerTimeline=[];
function finish(conclusion){
 runs.unshift({id:attempt+10,status:'completed',event:'schedule',conclusion,created_at:iso(workflowStart),updated_at:iso(now)});
}
const github=async url=>{
 if(url.includes('/sync.yml/'))return Response.json({workflow_runs:runs.slice(0,10)});
 if(url.includes('/jobs'))return Response.json({jobs:[{conclusion:'success',steps:[
  {name:'Capture, restore-check, encrypt and upload privately',conclusion:'success',completed_at:iso(now)},
  {name:'Reconcile arrivals and league standings',conclusion:'failure'}]}]});
 return Response.json({workflow_runs:[{id:1,status:'completed',conclusion:'success'}]});
};
async function tick(m,timer='current'){
 at(m);
 const {slot,maintenanceSlot}=syncPolicy(now);
 for(const id of STUDY_IDS)put('study:'+id,{lastSuccessAt:iso(now),lastSuccessSlot:slot});
 put('cloudflare-sync-timer',{slot,status:timer,lastCheckedAt:iso(now)});
 const id=birds[0].id;
 sql.prepare('INSERT OR REPLACE INTO history_state(bird_id,payload) VALUES(?,?)').run(id,JSON.stringify({cursor:iso(now),slot:maintenanceSlot,complete:true}));
 const result=await runOperations(config,{now,fetcher:github});
 assert.equal(result.status,'checked');
 assert.deepEqual(result.checks.filter(c=>c.id!=='race'&&c.level!=='ok'),[]);
 if(result.alerts)assert.equal((await deliverOperationalEmail(db,config,now)).status,'accepted');
 const h=await health(),level=result.checks.find(c=>c.id==='race').level;
 if(result.alerts)ownerTimeline.push({m,level:mail().at(-1).level,timer,work:h.outstanding});
 if(m<1200||result.alerts)report('T+'+m,level,'outstanding',h.outstanding,'failed',h.failed,'mixed',h.mixed,'rechecks',h.rechecks,'finals',h.finals,'owner mail',mail().length);
 return level;
}
async function sync(m,expected=0){
 at(m);workflowStart=now;process.env.SYNC_STARTED_MS=String(now);downloads.length=0;timeouts.length=0;metadataCalls=0;
 const {log,error}=console;
 let summary;
 console.log=line=>{if(line.startsWith('{"status":"race-queue-summary"'))summary=JSON.parse(line);};
 console.error=line=>{if(!String(line).includes('race-failed'))error(line);};
 try{await import('../'+out+'/scripts/race-runner.mjs?attempt='+(++attempt));}
 finally{console.log=log;console.error=error;}
 const code=process.exitCode||0;process.exitCode=0;
 assert.equal(code,expected,JSON.stringify(summary));
 finish(code?'failure':'success');
 assert.equal(new Set(downloads).size,downloads.length);
 assert.equal(read("SELECT id FROM sync_state WHERE id GLOB 'race-lock:*'").length,0);
 console.log('run',attempt,summary.reason,'downloads',downloads.length,'remaining',summary.remaining);
 return summary;
}
await drain();
assert.equal((await sync(0)).remaining,0);
await drain();
assert.equal(await tick(1),'ok');
assert.equal((await health()).total,60);
assert.ok(scores().every(s=>s.teams.every(t=>t.points===0)));

// Defer 11 checks with a green exit, then interrupt scoring reconciliation.
arrivals.set(20,start-5*3600000);
cost=24000;
assert.equal((await sync(120)).remaining,11);
cost=0;
const first=new Set(downloads);
await drain();
assert.equal((await health()).deferred,11);
const byLeague=id=>events().filter(e=>e.leagueId==='league'+id);
console.log('Pre-recovery message samples',byLeague(1)[0]?.body,byLeague(2)[0]?.body);
assert.equal(byLeague(1).length,8);
assert.ok(byLeague(1).every(e=>e.body.includes('Points will update')));
assert.equal(byLeague(2).length,8);
assert.ok(byLeague(2).every(e=>e.body.includes('48 points')));
assert.equal(await tick(140),'ok');
assert.equal(await tick(155,'retry-limit'),'critical');
assert.equal(mail().length,0);
assert.equal(await tick(170,'retry-limit'),'critical');
assert.equal(mail().length,1);
assert.equal((await sync(175)).remaining,0);
assert.equal(downloads.length,11);
assert.ok(downloads.every(id=>!first.has(id)));
assert.ok((await health()).finals>0);
await tick(185);await tick(200);
assert.equal(mail().length,1);
await drain();
assert.equal(byLeague(1).filter(e=>e.body.includes('48 points')).length,8);
await tick(215);await tick(230);
assert.deepEqual(mail().map(n=>n.level),['critical','recovered']);
assert.equal((await health()).blocked,false);
assert.equal(scores()[1].birds.find(b=>b.birdId===birds[19].id).points,48);

// Block one study across three slots. Healthy studies must advance.
down.add('1000');
arrivals.set(1,start-7*3600000);
arrivals.set(2,start-4*3600000);
for(const m of [240,360,480]){
 assert.equal((await sync(m,1)).remaining,4);
 assert.equal(downloads.length,56);
 await drain();
 assert.equal((await health()).failed,4);
 assert.equal(await tick(m+5),'critical');
 assert.equal(await tick(m+20),'critical');
 assert.equal(mail().length,3);
}
down.clear();
assert.equal((await sync(510)).remaining,0);
assert.equal(downloads.length,4);
await tick(515);
assert.equal(mail().length,3);
await drain();
await tick(530);await tick(545);
assert.deepEqual(mail().map(n=>n.level),['critical','recovered','critical','recovered']);
const clean=scores();
assert.equal(clean[0].birds[0].points,12);
assert.equal(clean[0].birds[1].points,11);
assert.equal(clean[2].birds.find(b=>b.birdId===birds[19].id).points,47);
assert.equal(clean[1].birds.find(b=>b.birdId===birds[19].id).points,48);
const count=events().length;
assert.ok(count>0);
await sync(550);await drain();
assert.equal(downloads.length,0);
assert.equal(events().length,count);

// Lose cycle-end after some successful writes. Expire the cycle and resume.
arrivals.set(3,start-4*3600000);
stopClose=true;cost=24000;
await assert.rejects(sync(600),/Simulated disconnect/);
finish('cancelled');stopClose=false;cost=0;
const before=new Set(downloads);
assert.equal(before.size,49);
assert.equal((await health()).open,true);
await drain();
assert.equal(events().length,count);
assert.equal(await tick(626),'critical');
await drain();
assert.equal((await health()).open,false);
assert.equal((await sync(645)).remaining,0);
assert.equal(downloads.length,11);
assert.ok(downloads.every(id=>!before.has(id)));
await drain();await tick(650);await tick(665);
assert.equal((await health()).blocked,false);
assert.equal(read('SELECT id FROM notification_outbox').length,0);
assert.equal(read("SELECT id FROM sync_state WHERE id GLOB 'race-gap:*' OR id GLOB 'race-recheck:*'").length,0);
assert.deepEqual(scores()[0].birds.slice(0,3).map(b=>b.points),[12,10.5,10.5]);
for(const row of read('SELECT payload FROM notification_accounts')){
 const items=JSON.parse(row.payload).events;
 assert.equal(new Set(items.map(e=>e.id)).size,items.length);
}

// Three two-hour slots, slow downloads and the real timer's retry cap.
// Compress elapsed transfer time with a virtual clock. Poll before dispatch
// and during the run. The host workflow releases the runner after each pass.
const {timerDecision}=await import('../lib/sync-timer.mjs');
const priorMail=mail().length,priorEvents=events().length;
let state={lastAcceptedAt:iso(now)};
const snapshots=[];
cost=2*minute;
for(const base of [720,840,960]){
 const seen=new Set();
 for(let offset=0;offset<120;offset+=15){
  const m=base+offset;
  if(m*minute+start<now)continue;
  at(m);
  const {slot}=syncPolicy(now);
  const status=timerDecision({now,slot,state,runs,sources:STUDY_IDS.map(studyId=>({studyId,lastSuccessSlot:offset===0?syncPolicy(now-120*minute).slot:slot})),otherPending:!!(await health()).remaining});
  await tick(m,status);
  if(status!=='dispatch'){assert.equal(status,'retry-limit');continue;}
  state={lastAcceptedAt:iso(now),lastDispatchAt:iso(now),slot,attempts:state.slot===slot?state.attempts+1:1};
  runningPoll=m+15;
  const {remaining}=await sync(m);
  for(const id of downloads){assert.equal(seen.has(id),false);seen.add(id);}
  await drain();
  const fresh=sql.prepare("SELECT count(*) n FROM race_results WHERE json_extract(payload,'$.slot')=?").get(slot).n;
  const gaps=read("SELECT id FROM sync_state WHERE id GLOB 'race-gap:*'").length;
  const h=await health();
  assert.equal(fresh,seen.size);
  assert.equal(h.remaining,remaining);
  assert.equal(remaining,60-fresh);
  assert.equal(gaps,60-fresh);
  assert.equal(h.outstanding,gaps);
  snapshots.push({m,remaining,fresh,gaps});
 }
 assert.equal(state.attempts,3);
 assert.equal(seen.size,30);
}
assert.deepEqual(snapshots.map(s=>s.remaining),[50,40,30,50,40,30,50,40,30]);
assert.deepEqual(mail().slice(priorMail).map(n=>n.level),['warning','critical']);
console.log('Sustained backlog',snapshots,'additional owner notices',mail().slice(priorMail).map(n=>n.level));
cost=0;
assert.equal((await sync(1080)).remaining,0);
await drain();
await tick(1100);await tick(1115);
assert.equal((await health()).blocked,false);
assert.equal(events().length,priorEvents);
assert.deepEqual(mail().slice(priorMail).map(n=>n.level),['warning','critical','recovered']);
// Extended all-source denial. Keep the independent study and archive
// telemetry healthy to isolate the race monitor and its daily reminder.
const longStart=1200,mailStart=mail().length,stable=events().length;
const priorResults=read('SELECT payload FROM race_results ORDER BY bird_id');
for(const s of studies)down.add(s.studyId);
for(let i=0;i<13;i++){
 const m=longStart+120*i;
 assert.equal((await sync(m,1)).remaining,60);
 assert.equal(downloads.length,0);
 assert.equal((await health()).failed,60);
 await drain();
 for(let t=5;t<(i===12?35:120);t+=15){
  assert.equal(await tick(m+t),'critical');
  const elapsed=120*i+t;
  assert.equal(mail().length-mailStart,elapsed<20?0:elapsed<1460?1:2);
 }
}
assert.deepEqual(read('SELECT payload FROM race_results ORDER BY bird_id'),priorResults);
assert.equal(events().length,stable);
down.clear();
assert.equal((await sync(longStart+1470)).remaining,0);
await drain();
await tick(longStart+1480);await tick(longStart+1495);
assert.deepEqual(mail().slice(mailStart).map(n=>n.level),['critical','critical','recovered']);
assert.equal(mail().at(-1).automatic,true);
assert.equal(events().length,stable);
assert.equal((await health()).blocked,false);

assert.equal(messages.length,mail().length);
assert.ok(messages.every(m=>m.to.length===1&&!m.textContent.includes('manager-')));
for(const row of read('SELECT payload FROM notification_accounts')){
 const a=JSON.parse(row.payload);
 for(const [leagueId,snapshot] of Object.entries(a.raceSnapshots)){
  const s=scores()[leagues.findIndex(l=>l.id===leagueId)];
  for(const b of snapshot.birds)assert.equal(b.points,s.birds.find(r=>r.birdId===b.id).points);
 }
}

// A late metadata timeout affects all four birds, with no duplicate lookups.
slowMetadata=true;
for(const m of [2760,2790]){
 const result=await sync(m,1);
 assert.equal(metadataCalls,1);
 assert.equal(result.remaining,4);
 assert.equal(downloads.length,m===2760?56:0);
 assert.equal((await health()).failed,4);
}
slowMetadata=false;
assert.equal((await sync(2820)).remaining,0);
assert.equal(downloads.length,4);

// One slow GPS failure must leave every sibling eligible.
slowBirds.add(1);
assert.equal((await sync(2880,1)).remaining,1);
assert.equal(downloads.length,59);
assert.deepEqual(timeouts,[1]);
slowBirds.clear();
assert.equal((await sync(2910)).remaining,0);
assert.deepEqual(downloads,[1]);

// Repeated timeouts yield to other studies. Deferred siblings get a
// chance even if the same exports still fail on the next attempt.
for(const id of [1,18,35,52])slowBirds.add(id);
const priorEvidence=read("SELECT payload FROM race_results WHERE bird_id LIKE '1000:%' ORDER BY bird_id");
const blocked=await sync(3000,1);
assert.equal(blocked.remaining,4);
assert.equal(blocked.elapsedSeconds,360);
assert.equal(downloads.length,56);
assert.equal(timeouts.length,2);
assert.equal((await health()).failed,2);
assert.equal((await health()).deferred,2);
assert.deepEqual(read("SELECT payload FROM race_results WHERE bird_id LIKE '1000:%' ORDER BY bird_id"),priorEvidence);
slowBirds.clear();
for(const id of timeouts)slowBirds.add(id);
assert.equal((await sync(3030,1)).remaining,2);
assert.equal(downloads.length,2);
assert.ok(downloads.every(id=>!slowBirds.has(id)));
assert.equal((await health()).failed,2);
slowBirds.clear();
assert.equal((await sync(3060)).remaining,0);
assert.equal(downloads.length,2);
await drain();
assert.equal((await health()).blocked,false);
assert.equal(events().length,stable);

// Seven different studies time out. Six full failures consume 18 minutes,
// then the budget interrupts the seventh. It stays ahead of ordinary retries.
for(let id=2;id<=8;id++)slowBirds.add(id);
const evidence=read('SELECT payload FROM race_results ORDER BY bird_id');
assert.equal((await sync(3120,1)).remaining,60);
assert.equal(timeouts.length,7);
const interrupted=timeouts.at(-1);
assert.equal((await health()).failed,6);
assert.equal((await health()).deferred,54);
assert.deepEqual(read('SELECT payload FROM race_results ORDER BY bird_id'),evidence);
assert.equal((await sync(3150,1)).remaining,7);
// The first request is a reserved recovery check. The interrupted bird
// goes next, and healthy siblings still finish before ordinary retries.
assert.equal(timeouts[1],interrupted);
assert.equal(timeouts.length,3);
const retried=new Set(timeouts);
assert.equal(downloads.length,53);
assert.equal((await health()).failed,7);
assert.equal((await health()).deferred,0);
assert.equal((await sync(3180,1)).remaining,7);
assert.equal(timeouts.length,3);
for(const id of timeouts){assert.ok(!retried.has(id));retried.add(id);}
assert.equal(downloads.length,0);
assert.equal((await health()).failed,7);
assert.equal((await sync(3240,1)).remaining,7);
assert.equal(timeouts.length,3);
assert.ok(!retried.has(timeouts[0]));
assert.equal(new Set([...retried,...timeouts]).size,7);
assert.equal(downloads.length,53);
slowBirds.clear();
assert.equal((await sync(3270)).remaining,0);
assert.equal(downloads.length,7);
await drain();
assert.equal((await health()).blocked,false);
assert.equal(events().length,stable);

console.table(ownerTimeline);
console.log('PASS: race recovery, point totals, owner notices and remaining counts.',events().length,'race events');
sql.close();

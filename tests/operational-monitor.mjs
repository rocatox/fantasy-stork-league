import {syncPolicy} from '../lib/sync-policy.mjs';
import {statisticsVersion} from '../lib/statistics-queue.mjs';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {operationalChecks,alertTransition,STUDY_IDS,HOUR} from '../lib/operational-policy.mjs';
import {scheduledJobs,SYNC_CRON,EMAIL_CRON} from '../lib/scheduled-jobs.mjs';
const sql=new DatabaseSync(':memory:');sql.exec('CREATE TABLE birds(id TEXT PRIMARY KEY,payload TEXT);CREATE TABLE history_state(bird_id TEXT PRIMARY KEY,payload TEXT);CREATE TABLE leagues(id TEXT PRIMARY KEY,state TEXT,revision INTEGER DEFAULT 1);CREATE TABLE sync_state(id TEXT PRIMARY KEY,payload TEXT);');
for(const f of ['0004_race','0007_notifications','0008_notification_outbox','0016_race_notification_cycles','0010_notification_email','0011_bug_reports','0012_bug_report_email','0013_email_digest','0018_operations','0022_email_failures'])sql.exec(readFileSync(`drizzle/${f}.sql`,'utf8'));
const db={prepare(q){const s=sql.prepare(q);const bound=(a=[])=>({run:async()=>({meta:{changes:Number(s.run(...a).changes),size_after:10000000}}),first:async()=>s.get(...a)||null,all:async()=>({results:s.all(...a)})});return {...bound(),bind:(...a)=>bound(a)};},async batch(stmts){sql.exec('BEGIN');try{const r=[];for(const s of stmts)r.push(await s.run());sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}}};
const config={DB:db,HISTORY_ARCHIVE:db,HISTORY_ARCHIVE_2:db,HISTORY_SHARD_COUNT:'2',OPERATIONS_ENABLED:'true',GITHUB_SYNC_TOKEN:'fixture',EMAIL_ENABLED:'true',BREVO_API_KEY:'fixture',CLERK_SECRET_KEY:'fixture',EMAIL_FROM:'updates@notify.storkleague.fans',BUG_REPORT_EMAIL:'owner@example.test',APP_ORIGIN:'https://storkleague.fans'};
globalThis.opsEnv=config;
await build({entryPoints:['lib/operational-monitor.ts'],outfile:'.runner/ops-monitor.mjs',bundle:true,platform:'node',format:'esm'});
await build({entryPoints:['lib/notification-email.ts'],outfile:'.runner/ops-email.mjs',bundle:true,platform:'node',format:'esm',plugins:[{name:'env',setup(b){b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const env=globalThis.opsEnv',loader:'js'}));}}]});
const {runOperations,backupStatus,collectOperations}=await import('../.runner/ops-monitor.mjs');
const {deliverEmail}=await import('../.runner/ops-email.mjs');
let now=Date.parse('2027-02-02T12:00:00Z');
sql.function('unixepoch',()=>Math.floor(now/1000));
const healthy=()=>({now,backup:{completedAt:new Date(now-HOUR).toISOString()},sources:{values:STUDY_IDS.map(studyId=>({studyId,lastSuccessAt:new Date(now-HOUR).toISOString()}))},databases:{main:10000000,history:300000000,history2:10000000},email:{operational:{pending:0,oldest:null,failed:0,expired:0,uncertain:0},pending:0,oldest:null,failed:0}});
assert.ok(operationalChecks(healthy()).every(c=>c.level==='ok'));
let sample=healthy();sample.sources.values[0].lastSuccessAt=new Date(now-4*HOUR).toISOString();assert.equal(operationalChecks(sample).find(c=>c.id==='sync').level,'critical');
sample=healthy();sample.databases.history=400000000;assert.equal(operationalChecks(sample).find(c=>c.id==='storage:history').level,'warning-expand');
sample=healthy();sample.backup.completedAt=new Date(now-31*HOUR).toISOString();sample.email={pending:101,oldest:now-2*HOUR,failed:0};
assert.equal(operationalChecks(sample).find(c=>c.id==='backup').level,'critical');assert.equal(operationalChecks(sample).find(c=>c.id==='email').level,'warning');
const collect=async()=>({...sample,now});
await runOperations(config,{now,collect,fetcher:async()=>Response.json({workflow_runs:[]})});assert.equal(sql.prepare('SELECT count(*) n FROM operational_email').get().n,0);
assert.equal((await runOperations(config,{now,collect,fetcher:async()=>Response.json({workflow_runs:[]})})).status,'locked-or-current');
now+=15*60000;await Promise.all([runOperations(config,{now,collect,fetcher:async()=>Response.json({workflow_runs:[]})}),runOperations(config,{now,collect,fetcher:async()=>Response.json({workflow_runs:[]})})]);assert.equal(sql.prepare('SELECT count(*) n FROM operational_email').get().n,1);
const notices=JSON.parse(sql.prepare('SELECT payload FROM operational_email').get().payload);assert.deepEqual(notices.map(n=>n.id),['backup','email']);
now+=15*60000;await runOperations(config,{now,collect,fetcher:async()=>Response.json({workflow_runs:[]})});assert.equal(sql.prepare('SELECT count(*) n FROM operational_email').get().n,1);
let calls=[],timeout=true;globalThis.fetch=async(url,options)=>{assert.equal(url,'https://api.brevo.com/v3/smtp/email');calls.push(JSON.parse(options.body));if(timeout)throw new TypeError('simulated ambiguous delivery');return Response.json({messageId:'mocked-id'});};
assert.equal((await deliverEmail(now)).status,'retry-needed');now+=60000;timeout=false;assert.equal((await deliverEmail(now)).status,'accepted');assert.deepEqual(calls[0],calls[1]);assert.deepEqual(calls[0].to,[{email:'owner@example.test'}]);assert.equal((await deliverEmail(now)).status,'empty');assert.equal(calls.length,2);
// Recovery takes two good samples, and a repeated healthy sample cannot duplicate it.
now+=15*60000;sample=healthy();await runOperations(config,{now,collect,fetcher:async()=>Response.json({workflow_runs:[]})});now+=15*60000;sample=healthy();await runOperations(config,{now,collect,fetcher:async()=>Response.json({workflow_runs:[]})});assert.equal(sql.prepare('SELECT count(*) n FROM operational_email').get().n,2);
const recovery=JSON.parse(sql.prepare("SELECT payload FROM operational_email WHERE status='pending'").get().payload);assert.ok(recovery.every(n=>n.level==='recovered'));
sql.prepare('INSERT INTO notification_email_budget(period,attempts) VALUES(?,270) ON CONFLICT(period) DO UPDATE SET attempts=270').run('day:'+new Date(now).toISOString().slice(0,10));assert.equal((await deliverEmail(now)).status,'free-limit');assert.equal(calls.length,2);sql.exec('DELETE FROM notification_email_budget');
assert.equal((await deliverEmail(now)).status,'accepted');assert.equal(calls.length,3);
const bad={id:'x',level:'critical',message:'x'};let t=alertTransition(null,bad,now);t=alertTransition(t.state,bad,now+HOUR);assert.ok(t.notice);assert.equal(alertTransition(t.state,bad,now+2*HOUR).notice,null);assert.ok(alertTransition(t.state,bad,now+25*HOUR).notice);
assert.equal(alertTransition(t.state,{...bad,level:'unknown'},now+2*HOUR).notice,null);
// Off-season cadence is six hours; missing/invalid timestamps never look healthy.
const offseason=healthy();offseason.now=Date.parse('2026-11-08T04:00:00Z');offseason.sources.values=STUDY_IDS.map(studyId=>({studyId,lastSuccessAt:new Date(offseason.now-7*HOUR).toISOString()}));
assert.equal(operationalChecks(offseason).find(c=>c.id==='sync').level,'ok');offseason.sources.values.pop();assert.equal(operationalChecks(offseason).find(c=>c.id==='sync').level,'critical');
for(const [bytes,level] of [[349999999,'ok'],[350000000,'warning'],[400000000,'warning-expand'],[450000000,'critical'],[null,'unknown']]){const s=healthy();s.databases.history=bytes;assert.equal(operationalChecks(s).find(c=>c.id==='storage:history').level,level);}
for(const email of [{pending:500,oldest:now,failed:0},{pending:1,oldest:now-24*HOUR,failed:0},{pending:0,oldest:null,failed:1}]){const s=healthy();s.email=email;assert.equal(operationalChecks(s).find(c=>c.id==='email').level,'critical');}
// Pending operational mail cannot retry beyond provider idempotency protection.
sql.prepare('INSERT INTO operational_email(id,created_at,payload,first_attempt_at) VALUES(?,?,?,?)').run('expired-retry',now-HOUR,JSON.stringify([bad]),now-HOUR);
assert.equal((await deliverEmail(now)).status,'uncertain-expired');assert.equal(calls.length,3);
// Successful but skipped workflow jobs are not accepted as verified backups.
const github=async url=>Response.json(url.includes('/jobs')?{jobs:[{conclusion:'success',steps:[{name:'Capture, restore-check, encrypt and upload privately',conclusion:url.includes('/1/')?'skipped':'success',completed_at:new Date(now).toISOString()}]}]}:{workflow_runs:[1,2].map(id=>({id,status:'completed',conclusion:'success'}))});
assert.equal((await backupStatus(config,github)).runId,2);
assert.equal((await backupStatus(config,async()=>Response.json({workflow_runs:[]}))).completedAt,null);
for(const id of STUDY_IDS)sql.prepare('INSERT INTO sync_state VALUES(?,?)').run('study:'+id,JSON.stringify({lastSuccessAt:new Date(now).toISOString()}));
const actual=await collectOperations(config,now,github);assert.equal(actual.backup.runId,2);assert.equal(actual.sources.values.length,STUDY_IDS.length);assert.equal(Object.keys(actual.databases).length,3);assert.equal(actual.email.pending,0);
const checkStatistics=async()=>operationalChecks(await collectOperations(config,now,github)).find(c=>c.id==='statistics');
sql.prepare('INSERT INTO sync_state VALUES(?,?)').run('statistics-blocked:fixture',JSON.stringify({since:now-HOUR}));
assert.equal((await checkStatistics()).level,'ok');
now+=HOUR/2;
const delayed=await checkStatistics();
assert.equal(delayed.level,'warning');
const firstDelay=alertTransition(null,delayed,now);
assert.equal(firstDelay.notice,null);
const persistent=alertTransition(firstDelay.state,delayed,now+HOUR/4);
assert.equal(persistent.notice.level,'warning');
sql.prepare("DELETE FROM sync_state WHERE id='statistics-blocked:fixture'").run();
const cleared=await checkStatistics();
assert.equal(cleared.level,'ok');
assert.equal(alertTransition(alertTransition(persistent.state,cleared,now+HOUR/2).state,cleared,now+HOUR).notice.level,'recovered');
const unavailable=await collectOperations(config,now,async()=>new Response('',{status:403}));assert.ok(unavailable.backup.error);
const invoked=[],jobs={sync:async()=>{invoked.push('sync');throw Error('simulated sync failure');},notifications:async()=>invoked.push('notifications'),operations:async()=>invoked.push('operations'),email:async()=>invoked.push('email')};
await assert.rejects(scheduledJobs({cron:SYNC_CRON},config,jobs));assert.ok(invoked.includes('operations'));invoked.length=0;await scheduledJobs({cron:EMAIL_CRON},config,jobs);assert.deepEqual(invoked,['email']);
// Exercise the actual monitor, persisted incident, ranking query and owner email sender.
now=Date.parse('2027-02-03T12:00:00Z');
const iso=ms=>new Date(ms).toISOString();
const put=(id,value)=>sql.prepare('INSERT OR REPLACE INTO sync_state VALUES(?,?)').run(id,JSON.stringify(value));
const {slot,maintenanceSlot}=syncPolicy(now);
const refresh=()=>{for(const id of STUDY_IDS)put('study:'+id,{lastSuccessAt:iso(now),lastSuccessSlot:slot});};
refresh();
sql.exec("INSERT INTO birds VALUES('fixture','{}')");
sql.prepare('INSERT INTO history_state VALUES(?,?)').run('fixture',JSON.stringify({cursor:iso(now),slot:maintenanceSlot,complete:true}));
const action=(id,conclusion)=>({id,conclusion,status:'completed',created_at:iso(now-60000),updated_at:iso(now),event:'schedule'});
const runs=[action(101,'success')];
let unavailableSync=false;
const actions=async(url,options)=>{
 if(url.includes('/sync.yml/'))return unavailableSync?new Response('',{status:503}):Response.json({workflow_runs:runs});
 if(url.includes('/runs/102/jobs')||url.includes('/runs/103/jobs'))return Response.json({jobs:[{steps:[
  {name:'Update history for eligible and research storks',conclusion:'failure'},
  {name:'Sync diagnostic Movebank HTTP 503',conclusion:'success'},
  {name:'private data',conclusion:'failure'}]}]});
 return github(url,options);
};
const tick=async()=>{now+=HOUR/4;return runOperations(config,{now,fetcher:actions});};
const pending=()=>sql.prepare("SELECT count(*) n FROM operational_email WHERE status='pending'").get().n;
await tick();
runs.unshift(action(102,'failure'));
put('study:'+STUDY_IDS[0],{lastSuccessAt:iso(now-4*HOUR)});
await tick();
assert.equal(pending(),0);
runs.unshift(action(103,'failure'));
put('cloudflare-sync-timer',{status:'retry-limit',lastCheckedAt:iso(now)});
await tick();
assert.equal(pending(),1);
assert.equal((await deliverEmail(now)).status,'accepted');
const warning=calls.at(-1);
assert.match(warning.subject,/Sync needs attention/);
assert.match(warning.textContent,/2 unsuccessful runs/);
assert.match(warning.textContent,/Movebank HTTP 503/);
assert.match(warning.textContent,/attempts exhausted/);
assert.doesNotMatch(warning.textContent,/private data/);
refresh();
runs.unshift(action(104,'success'));
await tick();
await tick();
assert.equal(pending(),0,'missing ranking still pending despite a successful workflow');
put('ranking:fixture',{statisticsVersion,ranking:{pendingYears:0},validUntil:null});
put('race-work-pending',{remaining:1});
await tick();
assert.equal(pending(),0);
sql.exec("DELETE FROM sync_state WHERE id='race-work-pending'");
unavailableSync=true;
await tick();
assert.equal(pending(),0);
unavailableSync=false;
await tick();
assert.equal(pending(),1);
assert.equal((await deliverEmail(now)).status,'accepted');
const recovered=calls.at(-1);
assert.match(recovered.subject,/Sync recovered automatically/);
assert.match(recovered.textContent,/0 statistics updates pending/);
assert.match(recovered.textContent,/No action required/);
assert.deepEqual(recovered.to,[{email:'owner@example.test'}]);
await tick();
assert.equal(pending(),0);
assert.equal(calls.length,5);
// A failed fallback never suppresses a critical notice, and dispatch alone
// never clears it. Only a verified recovery point can start recovery.
{
 const enabled={...config,SYNC_ENABLED:'true',BACKUP_FALLBACK_ENABLED:'true'};
 let posts=0,age=31;
 const fetcher=async(url,options)=>{
  if(options.method==='POST'){posts++;return new Response(null,{status:503});}
  return Response.json({workflow_runs:[{id:111,status:'completed',conclusion:'success',created_at:new Date(now-HOUR).toISOString(),updated_at:new Date(now-HOUR).toISOString()}]});
 };
 const monitor=async()=>{
  now+=15*60000;
  const collect=async()=>({...healthy(),backup:{completedAt:new Date(now-age*HOUR).toISOString(),runId:111}});
  await runOperations(enabled,{now,collect,fetcher});
  return JSON.parse(sql.prepare("SELECT payload FROM sync_state WHERE id='operational-monitor'").get().payload).sample.backupFallback;
 };
 const alert=()=>JSON.parse(sql.prepare("SELECT payload FROM operational_alert_state WHERE id='backup'").get().payload).alerted;
 assert.equal(await monitor(),'dispatch-failed');
 assert.equal(await monitor(),'cooldown');
 assert.equal(posts,1);
 assert.ok(alert());
 age=1;
 assert.equal(await monitor(),'current');
 assert.ok(alert());
 await monitor();
 assert.ok(!alert());
}
// Observation stays silent. A confirmed inventory incident enters the owner
// outbox once and requires a clean audit before the monitor can recover.
{
 const {inventoryRequest}=await import('../lib/backup-inventory.mjs');
 const env={...config,SYNC_SECRET:'local',BACKUP_INVENTORY_MODE:'observe'};
 const send=async body=>{
  const result=await inventoryRequest(new Request('https://test',{method:'POST',headers:{authorization:'Bearer local'},body:JSON.stringify(body)}),env,now);
  assert.equal(result.status,200);
 };
 const record={at:new Date(now).toISOString(),bytes:123,hash:'b'.repeat(64),runId:12};
 await send({kind:'receipt',receipt:record});
 const scan={free:5000000000,invalidFolder:false,shared:false,files:[]};
 await send({kind:'audit',generation:1,scan});
 const poll=async()=>{
  now+=15*60000;
  await runOperations(env,{now,collect:async()=>healthy(),fetcher:async()=>Response.json({workflow_runs:[]})});
 };
 const notices=()=>sql.prepare('SELECT payload FROM operational_email ORDER BY created_at').all().flatMap(r=>JSON.parse(r.payload)).filter(x=>x.id==='backup-inventory').map(x=>x.level);
 await poll();await poll();assert.deepEqual(notices(),[]);
 env.BACKUP_INVENTORY_MODE='alert';
 await poll();await poll();assert.deepEqual(notices(),['critical']);
 scan.files.push({...record,verified:true,driveHash:record.hash});
 await send({kind:'audit',generation:2,scan});
 await poll();assert.deepEqual(notices(),['critical']);
 await poll();assert.deepEqual(notices(),['critical','recovered']);
}
// Successful workflows can defer a live target. Exercise the real collector,
// incident aggregation and owner outbox without sending any mail.
{
 const {collectRaceHealth,raceHealthCheck}=await import('../lib/race-health.mjs');
 const {RACE_VERSION,seasonWindow}=await import('../lib/race.mjs');
 const minute=60000,year=2027;
 now=Date.parse('2027-03-05T14:01:00Z');
 sql.exec("DELETE FROM operational_alert_state; DELETE FROM operational_email; DELETE FROM sync_state WHERE id='operational-monitor'");
 const picks=Array.from({length:6},(_,i)=>({birdId:'private-'+i,userId:i%2?'a':'b'}));
 const league={year,status:'ready',members:[{id:'a'},{id:'b'}],size:3,picks};
 for(const [id,l] of Object.entries({one:league,two:league,old:{...league,year:2026},draft:{...league,status:'draft'}}))
  sql.prepare('INSERT INTO leagues(id,state) VALUES(?,?)').run(id,JSON.stringify(l));
 const write=(i,time)=>{
  const birdId=picks[i].birdId;
  sql.prepare('INSERT OR REPLACE INTO race_results VALUES(?,?,?)').run(birdId,year,JSON.stringify({
   year,birdId,version:RACE_VERSION,startedAt:iso(time),checkedAt:iso(time),changedAt:iso(time),arrival:null,slot:syncPolicy(time).slot
  }));
 };
 const health=at=>collectRaceHealth(db,at);
 const level=async at=>raceHealthCheck(await health(at),at).level;
 const {start,end}=seasonWindow(year);
 assert.equal((await health(start-1)).total,0);
 assert.equal((await health(end)).total,0);
 assert.equal((await health(start)).missing,6);
 assert.equal(await level(start+150*minute),'ok');
 assert.equal(await level(start+150*minute+1),'warning');
 for(let i=0;i<6;i++)write(i,now);
 write(0,now-150*minute);
 const grace=await health(now);
 assert.equal(grace.total,6);
 assert.equal(grace.mixed,2);
 assert.equal(grace.oldest,now-150*minute);
 assert.equal(grace.outstanding,1);
 assert.equal(grace.blocked,true);
 assert.equal(await level(now),'ok');
 assert.equal(await level(now+1),'warning');
 write(0,now);
 put('race-gap:2027:private-0',{reason:'failed'});
 assert.equal(await level(now),'critical');
 put('race-gap:2027:private-0',{reason:'deferred'});
 put('race-work-pending',{remaining:1});
 const pollRace=async()=>{
  now+=15*minute;
  const {slot,maintenanceSlot}=syncPolicy(now);
  for(const id of STUDY_IDS)put('study:'+id,{lastSuccessAt:iso(now),lastSuccessSlot:slot});
  sql.prepare("UPDATE history_state SET payload=? WHERE bird_id='fixture'").run(JSON.stringify({cursor:iso(now),slot:maintenanceSlot,complete:true}));
  put('cloudflare-sync-timer',{slot,status:'retry-limit',lastCheckedAt:iso(now)});
  return (await runOperations(config,{now,fetcher:actions})).checks.find(c=>c.id==='race');
 };
 const mail=()=>sql.prepare('SELECT payload FROM operational_email ORDER BY created_at').all().flatMap(r=>JSON.parse(r.payload)).filter(n=>n.id==='sync');
 assert.equal((await pollRace()).level,'ok');
 write(0,now-145*minute);
 assert.equal((await pollRace()).level,'critical'); // 160 minutes, no failed run
 assert.equal(mail().length,0);
 await pollRace();await pollRace();
 assert.equal(mail().length,1);
 assert.match(mail()[0].message,/1\/6 live race checks outstanding/);
 assert.match(mail()[0].message,/exhausted/);
 assert.doesNotMatch(mail()[0].message,/private-/);
 sql.exec("DELETE FROM sync_state WHERE id GLOB 'race-gap:*' OR id='race-work-pending'");
 for(let i=0;i<6;i++)write(i,now);
 put('race-recheck:one',{leagueId:'one'});
 await pollRace();await pollRace();
 assert.equal(mail().length,1);
 sql.exec("DELETE FROM sync_state WHERE id='race-recheck:one'");
 sql.prepare("INSERT INTO notification_outbox(event_key,created_at,payload) VALUES('cycle-final:c:one',?,'{}')").run(now);
 await pollRace();await pollRace();
 assert.equal(mail().length,1);
 assert.equal(await level(now+1),'warning');
 sql.exec("DELETE FROM notification_outbox");
 await pollRace();
 sql.prepare("INSERT INTO race_notification_cycles VALUES('c',?,NULL)").run(now+20*minute);
 await pollRace();
 assert.equal(mail().length,1);
 assert.equal(await level(now+5*minute),'critical');
 sql.exec('DELETE FROM race_notification_cycles');
 for(let i=0;i<6;i++)write(i,now);
 await pollRace();assert.equal(mail().length,1);
 await pollRace();await pollRace();
 assert.deepEqual(mail().map(n=>n.level),['critical','recovered']);
 assert.equal((await health(now)).blocked,false);
 put('race-recheck:one',{leagueId:'one'});
 put('operational-monitor',{sample:{race:{since:now-151*minute}}});
 assert.equal(await level(now),'critical');
 put('cloudflare-sync-timer',{status:'retry-limit',slot:'stale',lastCheckedAt:iso(now)});
 assert.equal(await level(now),'warning');
 put('race-work-pending',{remaining:-1});
 const unavailable=await collectOperations(config,now,actions);
 assert.equal(unavailable.race.error,true);
 assert.equal(operationalChecks(unavailable).find(c=>c.id==='race').level,'unknown');
 assert.equal(unavailable.sources.values.length,STUDY_IDS.length);
}
console.log('PASS isolated operations: thresholds, cadence, atomic deduplication, recovery, cooldown, sender retry/idempotency, shared free budget, skipped backups rejected, all stores sampled, failures isolated. No real network/email.');

import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
import {claimRaceReserve} from '../lib/race-reserve.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {syncBudget} from '../scripts/sync-budget.mjs';
import {RACE_VERSION} from '../lib/race.mjs';
import {MIGRATION_START_VERSION} from '../lib/migration-start.mjs';
import {studyOrder} from '../scripts/study-order.mjs';

const minute=60000,start=Date.parse('2027-06-24T04:11:36Z');
const {slot,discoveryDay}=syncPolicy(start);
test('reserve requires due live work, incomplete discovery and a first pass',async t=>{
 const sql=new DatabaseSync(':memory:');
 t.after(()=>sql.close());
 sql.exec('CREATE TABLE sync_state(id TEXT PRIMARY KEY,payload TEXT);CREATE TABLE leagues(state TEXT);CREATE TABLE race_results(year INTEGER,bird_id TEXT,payload TEXT)');
 const db={prepare(q){const s=sql.prepare(q);return {bind:(...a)=>({
  first:async()=>s.get(...a),all:async()=>({results:s.all(...a)}),run:async()=>({meta:s.run(...a)})
 })}}};
 const claim=(time=start,key=syncPolicy(time).slot)=>claimRaceReserve(db,time,key,['1'],'v');
 const state=(id,data)=>sql.prepare('INSERT OR REPLACE INTO sync_state VALUES(?,?)').run(id,JSON.stringify(data));
 const league={status:'ready',year:2027,members:[{},{}],size:1,picks:[{birdId:'1:A'},{birdId:'1:B'}]};
 assert.equal(await claim(),false);
 for(const patch of [{year:2026},{status:'draft'},{size:2},{picks:[{birdId:'x:A'},{birdId:'x:B'}]}])
  sql.prepare('INSERT INTO leagues VALUES(?)').run(JSON.stringify({...league,...patch}));
 assert.equal(await claim(),false);
 sql.prepare('INSERT INTO leagues VALUES(?)').run(JSON.stringify(league));
 assert.equal(await claim(start,'old'),false);
 assert.equal(await claim(Date.parse('2027-01-15T23:00Z')),false);
 state('study:1',{discoveryDay});
 assert.equal(await claim(),false);
 state('study:1',{lastSuccessSlot:slot});
 assert.equal(await claim(),false);
 state('study:1',{});
 state('cloudflare-sync-timer',{slot,attempts:2});
 assert.equal(await claim(),false);
 state('cloudflare-sync-timer',{slot,attempts:1});
 for(const {birdId} of league.picks)sql.prepare('INSERT INTO race_results VALUES(2027,?,?)').run(birdId,
  JSON.stringify({slot,version:RACE_VERSION,migrationStartVersion:MIGRATION_START_VERSION,boundaryVersion:'v'}));
 assert.equal(await claim(),false);
 state('race-gap:2027:1:B',{reason:'deferred'});
 assert.deepEqual(await Promise.all([claim(),claim()]),[true,false]);
 assert.equal(await claim(),false);
 assert.equal(await claim(start+120*minute),true);
 assert.equal(await claim(),false);
 assert.equal(sql.prepare("SELECT count(*) n FROM sync_state WHERE id='race-study-reserve'").get().n,1);
});

test('delayed startup keeps the shared origin and original race and maintenance deadlines',()=>{
 for(const delay of [0,5,15,30]){
  const origin=start+delay*minute;
  let now=origin+25000;
  const budget=stage=>syncBudget(stage,{start:origin,clock:()=>now});
  const studies=budget('studies');
  studies.protectRace();
  assert.equal(studies.deadline,origin+33*minute);
  now=studies.deadline+minute;
  assert.equal(budget('race').remaining(),15*minute);
  assert.equal(budget('history').deadline,origin+53*minute);
  assert.equal(budget('statistics').deadline,origin+56*minute);
  assert.equal(budget('studies').deadline,origin+42*minute);
 }
});

const file='.runner/reserve-study.mjs';
await build({entryPoints:['scripts/sync-runner.ts'],outfile:file,bundle:true,platform:'node',format:'esm',target:'node22'});
// Exercise both leases with real runner, CSV parser and checkpoint compression.
async function rehearse(t,{outages=false,expired=false,saveFails=false,stopAt=32,between=false,
 continuation=false,runAttempt='1',timer='true',elapsed=35,extraCheckpoint=false}={}){
 const env=process.env,exit=process.exitCode;
 t.after(()=>{process.env=env;process.exitCode=exit;});
 const ids=studyOrder(1),dense=ids[2];
 let now=start,lease=null,saved=null,second=false;
 const logs=[],reads=[],commits=[],events=[];
 t.mock.method(Date,'now',()=>now);
 for(const name of ['log','error','warn'])t.mock.method(console,name,line=>{
  if(line.startsWith('{'))logs.push(JSON.parse(line));
 });
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const u=new URL(url);
  if(u.pathname==='/api/birds')return Response.json({});
  if(u.pathname==='/api/sync'){
   const body=JSON.parse(options.body);
   if(body.action==='pendingDiscoveries')return Response.json(second?{
    studyIds:extraCheckpoint?[dense,ids[3]]:[dense],continuationSlot:continuation?body.reserveSlot:undefined
   }:{studyIds:[],reservedSlot:body.reserveSlot});
   if(body.action==='context'){
    assert.equal(lease,null);
    lease=body.studyId;
    if(lease!==dense){
     if(!second&&outages&&ids.indexOf(lease)<2)return Response.json({lease,study:{studyId:lease,license:'CC BY 4.0'},current:[]});
     return Response.json({lease,skipped:true});
    }
    return Response.json({lease,study:{studyId:dense,license:'CC BY 4.0',eventPartition:'individual'},current:[],discoveryCheckpoint:saved});
   }
   assert.equal(body.lease,lease);
   events.push(body.action);
   if(body.action==='checkpoint'){
    if(saveFails&&saved)return new Response('',{status:503});
    saved=body.checkpoint;
    return Response.json({});
   }
   if(body.action==='commit')commits.push(body);
   else assert.equal(body.action,'release');
   lease=null;
   return Response.json({});
  }
  assert.equal(u.hostname,'www.movebank.org');
  if(lease!==dense)return new Response('',{status:403});
  const kind=u.searchParams.get('entity_type');
  if(kind==='study')return new Response('id,i_have_download_access,license_type\n1,true,CC_BY\n');
  if(kind==='individual')return new Response('id,local_identifier,taxon_canonical_name\n'+Array.from({length:48},(_,i)=>(i+1)+',bird'+(i+1)+',Ciconia ciconia').join('\n')+'\n');
  if(kind==='deployment')return new Response('id,individual_id,tag_id\n1,1,A\n');
  assert.equal(kind,'event');
  const id=Number(u.searchParams.get('individual_id'));
  reads.push(id);
  if(!second&&between&&id===stopAt-1)now=start+33*minute;
  if(!second&&!between&&id===stopAt){
   now=start+33*minute;
   throw new DOMException('stage deadline','TimeoutError');
  }
  return new Response('timestamp,individual_local_identifier\n');
 });
 async function pass(origin,elapsed){
  process.env={APP_ORIGIN:'https://app.test',SYNC_SECRET:'fixture',MOVEBANK_API_TOKEN:'fixture',
   SYNC_STARTED_MS:String(origin),GITHUB_RUN_NUMBER:'1',TIMER_TRIGGERED:timer,GITHUB_RUN_ATTEMPT:runAttempt};
  now=origin+elapsed*minute;process.exitCode=0;
  await import('../'+file+'?case='+encodeURIComponent(t.name)+'-'+second);
  assert.equal(lease,null);
  return logs.filter(r=>r.status==='studies-queue-summary').at(-1);
 }
 const first=await pass(start,31);
 assert.equal(first.raceReserved,true);
 assert.equal(first.reason,'budget');
 assert.equal(first.unresolvedFailures,outages?2:0);
 assert.equal(first.retriesPending,outages?2:0);
 assert.equal(process.exitCode,outages?1:0);
 assert.deepEqual(events.slice(-2),['checkpoint','release']);
 assert.equal(commits.length,0);
 assert.ok(saved);
 reads.length=0;second=true;
 const next=await pass(start+(expired?120:60)*minute,elapsed);
 const protectedPass=continuation&&!expired&&runAttempt==='1'&&timer==='true'&&!extraCheckpoint&&elapsed<=37;
 assert.equal(next.continuationReserved,protectedPass);
 assert.equal(next.raceReserved,protectedPass);
 assert.equal(next.completed,protectedPass&&elapsed>=33?1:17);
 assert.equal(process.exitCode,0);
 const resumed=expired?0:saveFails?24:stopAt-1;
 assert.deepEqual(reads,Array.from({length:48-resumed},(_,i)=>resumed+i+1));
 assert.equal(commits.length,1);
 assert.equal(commits[0].report.resumedPartitions??0,resumed);
}
test('timeout at partition 32 checkpoints the first 31 and releases the lease',t=>rehearse(t));
test('a boundary between exports saves the complete prefix without failing the job',t=>rehearse(t,{between:true}));
test('the final partition can be resumed independently',t=>rehearse(t,{stopAt:48}));
test('two unrelated source outages stay visible through handoff',t=>rehearse(t,{outages:true}));
test('expired checkpoint restarts verification at the first partition',t=>rehearse(t,{expired:true}));
test('failed final save retains the earlier 24-partition checkpoint',t=>rehearse(t,{saveFails:true}));
test('second timer pass commits recovery even past the proposed cutoff',t=>rehearse(t,{continuation:true}));
test('quick recovery leaves time for ordinary studies',t=>rehearse(t,{continuation:true,elapsed:5}));
for(const options of [{timer:'false'},{runAttempt:'2'},{expired:true},{elapsed:38},{extraCheckpoint:true}]){
 test('ordinary budget for '+JSON.stringify(options),t=>rehearse(t,{continuation:true,...options}));
}

test('selective reserve limits stage reduction and respects Eastern rollover',()=>{
 for(const [iso,expected] of [
  ['2027-06-24T05:11:00Z',33],['2027-06-24T05:13:00Z',31],
  ['2027-06-24T05:19:00Z',30],['2027-06-24T05:19:01Z',42],
  ['2027-03-14T07:11:00Z',33],['2027-03-14T07:26:00Z',42],
  ['2027-01-15T05:11:00Z',42]
 ]){
  const origin=Date.parse(iso),key=syncPolicy(origin).slot;
  let now=origin+5*minute;
  const stage=syncBudget('studies',{start:origin,clock:()=>now});
  assert.equal(stage.protectContinuation('stale'),false);
  assert.equal(stage.protectContinuation(key),expected<42);
  assert.equal(stage.deadline,origin+expected*minute);
  now=stage.deadline;
  assert.equal(stage.canStart(),false);
 }
});

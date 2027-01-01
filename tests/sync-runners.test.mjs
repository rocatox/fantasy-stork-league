import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {migrationMonth} from '../lib/migration-stats.mjs';
import {statisticsVersion} from '../lib/statistics-queue.mjs';
import {RACE_VERSION} from '../lib/race.mjs';
import {MIGRATION_START_VERSION} from '../lib/migration-start.mjs';
import boundary from '../data/boundary-source.json' with {type:'json'};

// Run the actual bundled entry points against synthetic responses and a shared clock.
const start=Date.parse('2026-12-19T05:11:40Z'),minute=60000;
const studyId='24442409',bird={id:studyId+':fixture',studyId,name:'fixture',individualId:'7'};
async function run(t,stage,minutes,respond,environment={}){
 const file='budget-'+stage+'.mjs';
 await build({entryPoints:['scripts/'+stage+'-runner.ts'],outfile:'.runner/'+file,bundle:true,format:'esm',platform:'node',target:'node22'});
 const previous=process.env,exitCode=process.exitCode;
 process.env={...previous,APP_ORIGIN:'https://app.test',SYNC_SECRET:'fake',MOVEBANK_API_TOKEN:'fake',SYNC_STARTED_MS:String(start),FORCE_RECONCILE:'false',STATISTICS_FORCE:'false',MIGRATION_BIRD_ID:'',HISTORY_BIRD_ID:''};
 Object.assign(process.env,environment);
 let now=start+minutes*minute;
 const logs=[],calls=[];
 t.mock.method(Date,'now',()=>now);
 t.mock.method(console,'log',s=>{if(s.startsWith('{'))logs.push(JSON.parse(s));});
 t.mock.method(console,'error',s=>logs.push(JSON.parse(s)));
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const request=options.body?JSON.parse(options.body):{action:new URL(url).searchParams.get('entity_type')};
  calls.push(request.action);
  const result=respond(request,ms=>now+=ms);
  if(result===undefined)throw Error('unexpected request: '+request.action);
  return result instanceof Response?result:Response.json(result);
 });
 try{
  await import('../.runner/'+file+'?case='+encodeURIComponent(t.name));
  return {calls,logs,summary:logs.at(-1),exit:process.exitCode};
 }finally{process.env=previous;process.exitCode=exitCode;t.mock.restoreAll();}
}

test('study runner stops between studies without taking another lease',async t=>{
 const {calls,summary}=await run(t,'sync',41,({action},advance)=>{
  if(action==='pendingDiscoveries')return {studyIds:[]};
  if(action==='context'){advance(35000);return {state:{lastSuccessSlot:syncPolicy(start).slot},lease:'held'};}
  if(action==='release')return {};
 });
 assert.deepEqual(calls,['pendingDiscoveries','context','release']);
 assert.equal(summary.remaining,16);
 assert.equal(summary.reason,'budget');
});

test('race work closes its notification cycle before yielding',async t=>{
 let remaining;
 const {calls,summary}=await run(t,'race',48,({action,...body},advance)=>{
  if(action==='queue')return {version:RACE_VERSION,migrationStartVersion:MIGRATION_START_VERSION,boundaryVersion:boundary.version,targets:[{}]};
  if(action==='cycle-begin'){advance(35000);return {cycleId:'fixture'};}
  if(action==='cycle-end'){remaining=body.remaining;return {};}
 });
 assert.deepEqual(calls,['queue','cycle-begin','cycle-end']);
 assert.equal(remaining,1);
 assert.equal(summary.reason,'budget');
});

test('history deadline releases its lease without advancing the interrupted cursor',async t=>{
 const {calls,summary,exit}=await run(t,'history',52,({action},advance)=>{
  if(action==='queue')return {birds:[bird],studies:[{studyId,license:'CC BY 4.0'}],metadata:{[studyId]:{individuals:[{id:'7',local_identifier:'fixture'}]}}};
  if(action==='retention')return {protections:{}};
  if(action==='study')return new Response('i_have_download_access,license_type\ntrue,CC_BY\n');
  if(action==='claim'){advance(minute);return {state:{complete:true,cursor:new Date(start).toISOString()},months:[]};}
  if(action==='release')return {};
 });
 assert.deepEqual(calls,['queue','retention','study','claim','release']);
 assert.notEqual(exit,1);
 assert.equal(summary.reason,'budget');
 assert.equal(summary.remaining,1);
});

test('statistics yield after a partial queue without republishing current birds',async t=>{
 const {calls,summary}=await run(t,'migration-stats',55,({action,...body},advance)=>{
  if(action==='queue'&&body.statisticsVersion===statisticsVersion)return {birds:[bird,{id:'next'}],current:189};
  if(action==='claim')return {months:[],summaries:{}};
  if(action==='rankings'){advance(35000);return {};}
  if(action==='release')return {};
 });
 assert.deepEqual(calls,['queue','claim','rankings','release']);
 assert.equal(summary.reason,'budget');
 assert.equal(summary.current,189);
 assert.equal(summary.completed,1);
 assert.equal(summary.remaining,1);
});

test('a persistent statistics lock remains a real failure',async t=>{
 const {exit,summary}=await run(t,'migration-stats',20,({action})=>{
  if(action==='queue')return {birds:[bird]};
  if(action==='claim')return Response.json({error:'History is already running',code:'STATISTICS_LOCK_PERSISTENT'},{status:409});
  if(action==='release')return {};
 });
 assert.equal(exit,1);
 assert.equal(summary.reason,'failure');
});

test('current six-hour window skips both maintenance stages before retention or leases',async t=>{
 for(const stage of ['history','migration-stats']){
  const {calls,summary}=await run(t,stage,10,body=>{
   assert.equal(body.scheduled,true);
   assert.equal(body.statisticsVersion,statisticsVersion);
   return {birds:[],maintenanceSlot:'2026-12-19:00',skipped:true};
  });
  assert.deepEqual(calls,['queue']);
  assert.equal(summary.reason,'current');
 }
});
test('statistics request a verified completion even when all rankings were already current',async t=>{
 const {calls}=await run(t,'migration-stats',10,body=>{
  if(body.action==='queue')return {birds:[],current:191,maintenanceSlot:'2026-12-19:00'};
  assert.equal(body.maintenanceSlot,'2026-12-19:00');
  assert.equal(body.statisticsVersion,statisticsVersion);
  return {complete:true};
 });
 assert.deepEqual(calls,['queue','finishMaintenance']);
});
import {encodeHistory,decodeHistory} from '../lib/history-codec.mjs';
import {summarizeRecords} from '../lib/history.mjs';
import {retainHistory,RETENTION_VERSION} from '../lib/history-retention.mjs';

test('history skips unchanged overlap, reconciles sampled data and publishes a tag correction',async t=>{
 const months=['2025-10','2025-11','2025-12'];
 const rows=months.map(month=>[month+'-01T00:00:00.000Z',month,'12','50','tag','true',true]);
 const summaries={},data={};
 for(const row of rows){
  const month=row[1],{resolution,compactAfter}=retainHistory([row],{now:start});
  summaries[month]={...summarizeRecords([row]),resolution,compactAfter,retentionVersion:RETENTION_VERSION,sampled:month===months[1],migration:{valid:1}};
  data[month]=encodeHistory([row]).toString('base64');
 }
 let events=0,complete;
 const {calls,summary,logs}=await run(t,'history',0,request=>{
  const {action,month}=request;
  if(action==='queue')return {birds:[bird],studies:[{studyId,license:'CC BY 4.0'}],metadata:{[studyId]:{individuals:[{id:'7',local_identifier:'fixture'}]}}};
  if(action==='retention')return {protections:{}};
  if(action==='study')return new Response('i_have_download_access,license_type\ntrue,CC_BY\n');
  if(action==='claim')return {state:{complete:true,cursor:new Date(start).toISOString()},months,summaries,legacyMonths:[]};
  if(action==='event'){
   const source=events++?[rows[1],[months[1]+'-01T00:00:01.000Z','extra','12','50','tag','true']]:rows;
   return new Response('timestamp,event_id,location_long,location_lat,tag_local_identifier,visible,individual_local_identifier,individual_taxon_canonical_name\n'+
    source.map(([at,id])=>[at,id,12,50,id===months[2]?'fixed':'tag',true,'fixture','Ciconia ciconia'].join(',')).join('\n')+'\n');
  }
  if(action==='read')return {data:data[month],binary:true,atDestination:true};
  if(action==='chunk'){data[month]=request.data;return {};}
  if(action==='pruneLegacy')return {};
  if(action==='complete'){complete=request;return {};}
 });
 assert.deepEqual(calls,['queue','retention','study','claim','event','read','read','event','read','chunk','read','pruneLegacy','complete']);
 assert.equal(decodeHistory(Buffer.from(data[months[2]],'base64'))[0][4],'fixed');
 assert.equal(complete.slot,syncPolicy(start).maintenanceSlot);
 assert.equal(summary.completed,1);
 for(const report of [summary,logs.find(log=>log.status==='history-succeeded')]){
  assert.equal(report.monthsWritten,1);
  assert.equal(report.monthsUnchanged,2);
 }
});
test('statistics reuse spring, share year edges and publish only changed summaries',async t=>{
 const months=Array.from({length:13},(_,i)=>new Date(Date.UTC(2025,i,1)).toISOString().slice(0,7));
 const summaries={},data={},writes=[],reads=[];
 for(const [i,month] of months.entries()){
  const rows=[[month+'-01T12:00:00.000Z','id','2','50','tag','true',true]];
  // A boundary-adjacent suspect pair must be rechecked even with a current cache.
  if(i===0)rows[0][0]='2025-01-31T23:59:00.000Z';
  if(i===1){rows[0][0]='2025-02-01T00:01:00.000Z';rows[0][2]='-10';}
  data[month]=encodeHistory(rows).toString('base64');
  summaries[month]=summarizeRecords(rows);
  if(i<6)summaries[month].migration=migrationMonth(rows,()=> 'outside',boundary.version);
  if(i<2)summaries[month].migration={version:summaries[month].migration.version,boundaryVersion:boundary.version,valid:0,first:null,last:null,inside:null};
 }
 const {logs,summary,calls}=await run(t,'migration-stats',0,body=>{
  const {action,month}=body;
  if(action==='queue')return {birds:[bird],maintenanceSlot:'2026-12-19:00'};
  if(action==='claim')return {months,summaries};
  if(action==='read'){reads.push(month);return {data:data[month]};}
  if(action==='migrationSummary'){writes.push(body);return {};}
  if(action==='rankings'||action==='release')return {};
  if(action==='finishMaintenance')return {complete:true};
 });
 assert.equal(summary.completed,1);
 assert.deepEqual(calls.slice(-3),['rankings','release','finishMaintenance']);
 assert.deepEqual(reads.sort(),months);
 assert.deepEqual(writes.map(w=>w.month),months.slice(6));
 for(const w of writes)assert.equal(w.expectedSummary,JSON.stringify(summaries[w.month]));
 const report=logs.find(l=>l.status==='statistics-complete');
 assert.equal(report.monthsRead,13);
 assert.equal(report.reusedMonths,4);
 assert.equal(report.analyzedMonths,9);
 assert.equal(report.monthsWritten,7);
});
test('statistics retry repairs sparse evidence before certifying the year and skips the committed repair',async t=>{
 const months=['2025-01','2025-06','2025-08'];
 const rows=months.map((m,i)=>[[m+'-01T00:00:00.000Z','id',i?'10':'2','51','tag','true',true]]);
 const summaries=Object.fromEntries(months.map((m,i)=>[m,summarizeRecords(rows[i])]));
 summaries['2025-06'].migration=migrationMonth(rows[1],()=> 'inside',boundary.version);
 const writes=[],leases=[];
 const delay=globalThis.setTimeout;
 t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>delay(fn,ms===15000?0:ms,...args));
 const {summary,calls}=await run(t,'migration-stats',0,body=>{
  const {action,month}=body;
  if(action==='queue')return {birds:[bird]};
  if(action==='claim'){leases.push(body.lease);return {months,summaries};}
  if(action==='read')return {data:encodeHistory(rows[months.indexOf(month)]).toString('base64')};
  if(action==='migrationSummary'){
   writes.push(month);
   assert.equal(body.expectedSummary,JSON.stringify(summaries[month]));
   summaries[month].migration=body.migration;
   if(writes.length===1)return Response.json({},{status:503});
   return {};
  }
  if(action==='rankings'||action==='release')return {};
 });
 assert.equal(summary.completed,1);
 assert.deepEqual(writes,['2025-06','2025-01','2025-08']);
 assert.equal(summaries['2025-06'].migration.inside.confirmedAt,rows[2][0][0]);
 assert.equal(leases.length,2);
 assert.equal(new Set(leases).size,1);
 assert.deepEqual(calls.slice(-2),['rankings','release']);
});
test('live runner decodes study tracks and checks cross-study rings before committing',async t=>{
 let committed,contextRequest,previous;
 const {calls,summary}=await run(t,'sync',41,(request,advance)=>{
  if(request.action==='pendingDiscoveries')return {studyIds:[]};
  if(request.action==='context'){
   contextRequest=request;
   // Return the roster for whichever approved study starts this workflow run.
   const {studyId}=request;
   previous={...bird,studyId,id:studyId+':fixture',individualId:null,history:[[2,50,'2026-12-18T00:00:00Z']],ringId:'DER123',boundaryVersion:boundary.version,distanceToGermanyMiles:800};
   return {lease:'held',study:{studyId},state:{lastSuccessAt:new Date(start).toISOString()},metadata:{importerVersion:2,day:syncPolicy(start).discoveryDay,
    individuals:[{id:'7',local_identifier:'renamed',taxon_canonical_name:'Ciconia ciconia'}],deployments:[{individual_id:'7',deploy_on_timestamp:'2025-01-01'}]},
    roster:[{fullBird:JSON.stringify(previous)},{studyId:'other',id:'other:bird',name:'other',ringId:'der-123'}],identities:[{bird_id:previous.id,individualId:'7'}]};
  }
  if(request.action==='event')return new Response('timestamp,individual_local_identifier\n');
  if(request.action==='commit'){committed=request;advance(35000);return {status:'succeeded'};}
  if(request.action==='release')return {};
 });
 assert.deepEqual(calls,['pendingDiscoveries','context','event','commit']);
 assert.ok(contextRequest.prepareRoster&&contextRequest.skipCurrent);
 assert.equal(summary.completed,1);
 assert.equal(committed.birds.length,1);
 const [updated]=committed.birds;
 assert.equal(committed.studyId,contextRequest.studyId);
 assert.equal(updated.id,previous.id);
 assert.equal(updated.sourceName,'renamed');
 assert.equal(updated.duplicateRingReview,true);
 assert.equal(updated.reviewRequired,true);
 assert.deepEqual(updated.history,previous.history);
});

for(const attempt of ['1','2'])test('history preflight reports only verified aggregates on original timer invocation '+attempt,async t=>{
 const dispatch=new Date(start-3000).toISOString();
 const {calls,logs}=await run(t,'history',24,request=>{
  assert.equal(request.observeDispatch,attempt==='1'?dispatch:undefined);
  return {birds:[],skipped:true,observation:{timerAttempt:2,dispatchMs:start-3000,sampledAt:Date.now(),
   histories:0,backfills:0,statistics:0,possibleUpdates:0,private:'sensitive'}};
 },{GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:attempt,OBSERVE_DISPATCH:dispatch,HISTORY_VERIFY_INCREMENTAL:'false',HISTORY_BIRD_ID:''});
 assert.deepEqual(calls,['queue']);
 assert.equal(logs.at(-1).status,'history-queue-summary');
 assert.equal(logs.length,attempt==='1'?2:1);
 if(attempt==='1'){
  assert.equal(logs[0].status,'allocation-queue-summary');
  assert.equal(logs[0].timerAttempt,2);
  assert.equal(logs[0].estimatedSeconds,0);
  assert.equal(logs[0].applied,false);
  assert.equal(logs[0].private,undefined);
 }
});

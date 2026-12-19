import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {statisticsVersion} from '../lib/statistics-queue.mjs';
import {RACE_VERSION} from '../lib/race.mjs';
import {MIGRATION_START_VERSION} from '../lib/migration-start.mjs';
import boundary from '../data/boundary-source.json' with {type:'json'};

// Run the actual bundled entry points against synthetic responses and a shared clock.
const start=Date.parse('2026-12-19T05:11:40Z'),minute=60000;
const studyId='24442409',bird={id:studyId+':fixture',studyId,name:'fixture',individualId:'7'};
async function run(t,stage,minutes,respond){
 const file='budget-'+stage+'.mjs';
 await build({entryPoints:['scripts/'+stage+'-runner.ts'],outfile:'.runner/'+file,bundle:true,format:'esm',platform:'node',target:'node22'});
 const previous=process.env,exitCode=process.exitCode;
 process.env={...previous,APP_ORIGIN:'https://app.test',SYNC_SECRET:'fake',MOVEBANK_API_TOKEN:'fake',SYNC_STARTED_MS:String(start),FORCE_RECONCILE:'false',STATISTICS_FORCE:'false',MIGRATION_BIRD_ID:'',HISTORY_BIRD_ID:''};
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
  if(action==='context'){advance(35000);return {state:{lastSuccessSlot:syncPolicy(start).slot},lease:'held'};}
  if(action==='release')return {};
 });
 assert.deepEqual(calls,['context','release']);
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
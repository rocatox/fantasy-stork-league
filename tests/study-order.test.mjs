import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {STUDY_IDS} from '../lib/operational-policy.mjs';
import {studyOrder} from '../scripts/study-order.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';

const minute=60000,start=Date.parse('2026-12-21T06:11:36Z');
const slow='1176017658',tail=['8732924035','927364554','2204484313'];
const file='.runner/study-order-test.mjs';
await build({entryPoints:['scripts/sync-runner.ts'],outfile:file,bundle:true,format:'esm',platform:'node',target:'node22'});

test('rotation covers all approved IDs even across the wrap and never changes the registry',()=>{
 const original=[...STUDY_IDS],starts=new Set();
 for(let n=1;n<=17;n++){
  const order=studyOrder(n);
  starts.add(order[0]);
  assert.deepEqual([...order].sort(),[...original].sort());
  // Three consecutive runs that each reach six studies cover the entire list.
  assert.equal(new Set([n,n+1,n+2].flatMap(i=>studyOrder(i).slice(0,6))).size,17);
 }
 assert.equal(starts.size,17);
 assert.deepEqual(studyOrder(18),original);
 assert.deepEqual(studyOrder('bad'),original);
 assert.deepEqual(STUDY_IDS,original);
});

// Drive the bundled runner with virtual elapsed time and no external requests.
// Each plan gives an individual study's first attempt and optional retry.
async function simulate(t,plan,{run=1,force=false,pending=[]}={}){
 const env=process.env,exit=process.exitCode;
 process.env={APP_ORIGIN:'https://app.invalid',SYNC_SECRET:'fake',MOVEBANK_API_TOKEN:'fake',
  SYNC_STARTED_MS:String(start),GITHUB_RUN_NUMBER:String(run),FORCE_RECONCILE:String(force)};
 process.exitCode=0;
 let now=start,held=null;
 const contexts=[],commits=[],waits=[],violations=[],logs=[],attempts=new Map();
 const record=line=>{if(line.startsWith('{'))logs.push(JSON.parse(line));};
 t.mock.method(console,'log',record);
 t.mock.method(console,'error',record);
 t.mock.method(Date,'now',()=>now);
 t.mock.method(globalThis,'setTimeout',(fn,ms)=>{
  waits.push({ms,held});now+=ms;queueMicrotask(fn);
 });
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const u=new URL(url);
  if(u.pathname==='/api/birds')return Response.json({birds:[],sources:[]});
  if(u.pathname==='/api/sync'){
   const {action,studyId,lease,skipCurrent}=JSON.parse(options.body);
   if(action==='pendingDiscoveries'){
    if(force||held||contexts.length)violations.push(action);
    if(pending===null)return new Response('',{status:400});
    return Response.json({studyIds:pending});
   }
   if(action==='context'){
    if(held||skipCurrent===force)violations.push(action);
    held=studyId;
    contexts.push(studyId);
    attempts.set(studyId,(attempts.get(studyId)||0)+1);
    if(!plan[studyId]&&!force)return Response.json({skipped:true,lease:held});
    const partitioned=plan[studyId]?.[attempts.get(studyId)-1]==='deadline';
    const individuals=partitioned?Array.from({length:34},(_,i)=>({id:String(i+1),taxon_canonical_name:'Ciconia ciconia'})):[];
    return Response.json({lease:held,study:{studyId,license:'CC BY 4.0',eventPartition:partitioned?'individual':undefined},current:[],
     metadata:{importerVersion:2,day:syncPolicy(now).discoveryDay,individuals,deployments:[]}});
   }
   if(held!==lease||held!==studyId)violations.push(action);
   if(action==='commit')commits.push(studyId);
   else if(action!=='release')violations.push(action);
   held=null;
   return Response.json({status:'succeeded'});
  }
  const id=u.searchParams.get('study_id');
  if(id!==held)violations.push('source');
  switch(u.searchParams.get('entity_type')){
   case 'study':return new Response('id,i_have_download_access,license_type\n1,true,CC_BY\n');
   case 'individual':return new Response('id,taxon_canonical_name\n1,Ciconia ciconia\n');
   case 'deployment':return new Response('id,individual_id\n1,1\n');
   case 'event':{
    const attempt=plan[id]?.[attempts.get(id)-1];
    // 30 individual downloads at 36 seconds each reach the real study deadline.
    const [ms,status=200]=attempt==='deadline'?[36000]:attempt||[0];
    now+=ms;
    if(now>=start+42*minute){
     now=start+42*minute;
     throw new DOMException('Stage cutoff','TimeoutError');
    }
    return new Response('timestamp,individual_local_identifier\n',{status});
   }
   default:throw Error('Unexpected request');
  }
 });
 try{
  await import('../'+file+'?case='+encodeURIComponent(t.name)+'-'+run);
  assert.deepEqual(violations,[]);
  assert.equal(held,null);
  return {summary:logs.find(l=>l.status==='studies-queue-summary'),contexts,commits,waits,exit:process.exitCode,
   failures:logs.filter(l=>l.status==='study-failed')};
 }finally{
  t.mock.restoreAll();process.env=env;process.exitCode=exit;
 }
}

test('discovery priority interleaves fresh work, filters hints and retains back-of-queue retries',async t=>{
 const pending=[tail[2],slow,slow,'unknown'];
 const {contexts,summary,exit}=await simulate(t,{[slow]:[[0,403],[0]]},{pending});
 const remaining=STUDY_IDS.filter(id=>!pending.includes(id));
 assert.deepEqual(contexts,[slow,remaining[0],tail[2],...remaining.slice(1),slow]);
 assert.equal(summary.completed,17);
 assert.equal(exit,0);
});

test('unavailable priority lookup preserves the normal rotated queue',async t=>{
 const result=await simulate(t,{},{run:3,pending:null});
 assert.deepEqual(result.contexts,studyOrder(3));
 assert.equal(result.exit,0);
});

test('four overdue studies: one slow failure cannot spend both attempts ahead of healthy imports',async t=>{
 const plan={[slow]:['deadline','deadline'],[tail[0]]:[[7*minute]],
  [tail[1]]:[[30000]],[tail[2]]:[[30000]]};
 const {contexts,commits,summary,exit,waits,failures}=await simulate(t,plan);
 assert.equal(failures[0].reason,'study-deadline');
 assert.equal(failures[0].partitionsCompleted,30);
 assert.deepEqual(contexts,[...STUDY_IDS,slow]);
 assert.deepEqual(commits,tail);
 assert.deepEqual(waits,[]);
 assert.equal(summary.completed,16);
 assert.equal(summary.remaining,1);
 assert.equal(summary.reason,'budget');
 assert.equal(summary.unresolvedFailures,1);
 assert.equal(summary.retriesStarted,1);
 assert.equal(summary.unstarted,0);
 assert.equal(exit,1);
});

test('retry waits outside lease, starts from fresh context and clears a recovered failure',async t=>{
 const {contexts,commits,summary,exit,waits}=await simulate(t,{[slow]:[[0,403],[1000]],[tail[0]]:[[10000]]});
 assert.deepEqual(contexts,[...STUDY_IDS,slow]);
 assert.deepEqual(commits,[tail[0],slow]);
 assert.deepEqual(waits,[{ms:20000,held:null}]);
 assert.equal(summary.completed,17);
 assert.equal(summary.unresolvedFailures,0);
 assert.equal(summary.reason,'complete');
 assert.equal(exit,0);
});

test('a budget stop before a retry preserves the earlier failure and counts untouched studies',async t=>{
 const {summary,exit,contexts}=await simulate(t,{[slow]:['deadline'],[tail[0]]:[[16*minute]],[tail[1]]:[[8*minute]]});
 assert.equal(summary.unstarted,1);
 assert.equal(summary.retriesPending,1);
 assert.equal(summary.retriesStarted,0);
 assert.equal(summary.unresolvedFailures,1);
 assert.equal(summary.remaining,3);
 assert.equal(exit,1);
 assert.deepEqual(contexts,STUDY_IDS.slice(0,-1));
});

test('a follow-up reaches the untouched tail first when multiple studies exhaust the first pass',async t=>{
 const plan={[STUDY_IDS[0]]:['deadline'],[STUDY_IDS[1]]:['deadline'],[STUDY_IDS[2]]:['deadline'],
  [tail[0]]:[[2*minute]],[tail[1]]:[[minute]],[tail[2]]:[[minute]]};
 const first=await simulate(t,plan);
 assert.equal(first.summary.unstarted,14);
 assert.deepEqual(first.commits,[]);
 const next=await simulate(t,plan,{run:2});
 assert.deepEqual(next.commits,tail);
 assert.equal(next.exit,1);
 assert.equal(next.summary.unresolvedFailures,2);
});

test('forced reconciliation honors rotation and retries failures in order after all first attempts',async t=>{
 const order=studyOrder(2),a=order[0],b=order[1];
 const {summary,exit,contexts,commits,waits}=await simulate(t,{[a]:[[0,403],[0,403]],[b]:[[0,403],[0]]},{run:2,force:true});
 assert.deepEqual(contexts,[...order,a,b]);
 assert.deepEqual(commits,[...order.slice(2),b]);
 assert.deepEqual(waits,[{ms:30000,held:null}]);
 assert.equal(summary.completed,16);
 assert.equal(summary.retriesStarted,2);
 assert.equal(summary.reason,'failure');
 assert.equal(exit,1);
});

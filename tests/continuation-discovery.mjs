// Isolated importer with a virtual clock. The race harness owns Date.now.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {syncBudget} from '../scripts/sync-budget.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {currentDiscovery} from '../lib/discovery-checkpoint.mjs';

await build({entryPoints:['scripts/build-study.ts'],outfile:'.runner/continuation-study.mjs',
 bundle:true,platform:'node',format:'esm',target:'node22'});
const {buildStudy}=await import('../.runner/continuation-study.mjs');
const ids=Array.from({length:215},(_,i)=>i+1);
const study={studyId:'1176017658',eventPartition:'individual',license:'Collaborator permission — custom terms'};

export function discovery({advance,failSave=false}){
 let saved=null,finished=false;
 const reads=[],metadata=[];
 const fix=new Date(Date.now()-3600000).toISOString();
 async function feed(url){
  const params=new URL(url).searchParams,kind=params.get('entity_type');
  const csv=s=>new Response(s+'\n');
  if(kind!=='event'){
   metadata.push(kind);advance(2000);
   if(kind==='study')return csv('id,i_have_download_access,license_type\n1176017658,true,CUSTOM');
   if(kind==='individual')return csv('id,local_identifier,taxon_canonical_name\n'+ids.map(i=>i+',bird'+i+',Ciconia ciconia').join('\n'));
   assert.equal(kind,'deployment');
   return csv('id,individual_id,tag_id,deploy_on_timestamp,deploy_off_timestamp\n1,1,A,2020-01-01,');
  }
  const id=Number(params.get('individual_id'));
  reads.push(id);advance(4000);
  return csv('timestamp,individual_local_identifier,location_long,location_lat,visible,individual_taxon_canonical_name,tag_local_identifier\n'+
   fix+',bird'+id+',13,52,true,Ciconia ciconia,tag'+id);
 }
 async function pass(budget,raceReserved){
  const previous=globalThis.fetch;
  globalThis.fetch=feed;
  const first=reads.length,meta=metadata.length;
  const expired=saved&&!currentDiscovery(saved.started,Date.now());
  try{
   const result=await buildStudy({study,current:[],token:'fixture',budget,raceReserved,discoveryCheckpoint:saved,
    sleep:async ms=>advance(ms),saveCheckpoint:async value=>{
     if(failSave&&!budget.remaining())throw Error('simulated save failure');
     saved=value;
    }});
   assert.equal(result.report.validEventRows,215);
   assert.equal(result.report.eventRows,215);
   assert.equal(result.birds.length,215);
   const resumed=result.report.resumedPartitions??0;
   assert.deepEqual(reads.slice(first),ids.slice(resumed));
   if(expired)assert.equal(resumed,0);
   finished=true;
   return {resumed,birds:result.birds.map(({syncedAt,...b})=>b)};
  }catch(e){
   if(e.name!=='TimeoutError'||budget.remaining())throw e;
   return null;
  }finally{
   globalThis.fetch=previous;
   assert.deepEqual(metadata.slice(meta),['study','individual','deployment']);
  }
 }
 return {pass,reads,metadata,get finished(){return finished;}};
}

// Compare identical GPS inputs across a lost final save and a slot rollover.
export async function verifyRecovery(set,log){
 const start=Date.parse('2027-06-24T04:11:36Z');
 let limit=Infinity;
 const advance=ms=>{
  if(Date.now()+ms>limit){set(limit);throw new DOMException('interrupted','TimeoutError');}
  set(Date.now()+ms);
 };
 set(start);
 const full=await discovery({advance}).pass(syncBudget('studies',{start}),false);
 for(const [name,failSave,delay,expected] of [
  ['same-slot',false,60,148],['lost-save',true,60,144],['expired',false,109,0]
 ]){
  set(start);
  const fixture=discovery({advance,failSave});
  const first=syncBudget('studies',{start});
  first.protectRace();limit=first.deadline;
  set(start+23*60000);
  assert.equal(await fixture.pass(first,true),null);
  assert.equal(fixture.reads.length,149);
  const next=start+delay*60000;
  set(next);
  const second=syncBudget('studies',{start:next});limit=second.deadline;
  const result=await fixture.pass(second,false);
  assert.equal(result.resumed,expected);
  assert.deepEqual(result.birds,full.birds);
  assert.equal(fixture.metadata.length,6);
  log(name+' resumed='+result.resumed+' recoverySeconds='+(Date.now()-next)/1000);
 }
}

const minute=60000;
export function stop(now,deadline){
 const key=syncPolicy(now).slot;
 let end=now-now%minute;
 do{end+=minute;}while(syncPolicy(end).slot===key);
 // Leave 15 minutes for verification plus a minute for handoff.
 return Math.min(deadline,Math.max(now,Math.min(end,deadline+7*minute)-16*minute));
}

export async function compare(replay,set,log){
 await verifyRecovery(set,log);
 const spring=Date.parse('2027-03-14T07:26Z');
 assert.equal(stop(spring,spring+42*minute),Date.parse('2027-03-14T07:44Z'));
 log('birds case | baseline / early / finish / selective: first full misses gap discoveryEnd resumed cuts jobs maintenance');
 for(const n of [44,96,144])for(const scenario of [
  {name:'short',discovery:240},{name:'long'},{name:'observed',delay:[6/60,423/60,6/60]},
  {name:'5m',delay:5},{name:'15m',delay:15},{name:'30m',delay:30},
  {name:'variable',delay:[0,15,5,0,30,0]},{name:'lost',failSave:true,delay:15},
  {name:'outages',delay:15,meta:2,gps:1}
 ]){
  const rows=[];
  for(const protect of [false,'early','finish','selective']){
   rows.push(await replay(n,{slow:true,discovery:2040,...scenario,
    continuation:{protect,discovery,stop,failSave:scenario.failSave}}));
  }
  const [base,early,finish,selective]=rows;
  assert.equal(selective.resumed,base.resumed);
  assert.ok(selective.full>=base.full);
  assert.ok(selective.misses<=base.misses);
  assert.ok(selective.discoveryEnd-base.discoveryEnd<=45);
  assert.ok(selective.cuts<=1);
  if(n===44)assert.deepEqual(selective,base);
  if(n>=96&&scenario.name==='long')assert.ok(selective.first>base.first);
  for(const candidate of [early,finish,selective]){
   if(!candidate.cuts)assert.deepEqual(candidate,base);
   assert.equal(candidate.maintenance,4);
  }
  assert.equal(base.maintenance,4);
  assert.equal(finish.resumed,base.resumed);
  assert.equal(base.resumed,scenario.delay===30?0:scenario.failSave?144:148);
  log([n,scenario.name,...rows.map(row=>Object.values(row).join(','))].join(' '));
 }
}

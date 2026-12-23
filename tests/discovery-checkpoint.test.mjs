import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {usableCheckpoint} from '../lib/discovery-checkpoint.mjs';

test('checkpoints expire at the next Eastern slot, including racing and DST transitions',()=>{
 const valid=(start,end)=>usableCheckpoint({started:Date.parse(start),data:'YWJj'},Date.parse(end));
 assert.ok(valid('2026-12-23T05:00Z','2026-12-23T10:59:59.999Z'));
 assert.ok(!valid('2026-12-23T10:59Z','2026-12-23T11:00Z'));
 assert.ok(valid('2027-02-01T05:00Z','2027-02-01T06:59Z'));
 assert.ok(!valid('2027-02-01T06:59Z','2027-02-01T07:00Z'));
 assert.ok(!valid('2027-03-14T06:59Z','2027-03-14T07:00Z'));
 assert.ok(!valid('2026-11-01T04:00Z','2026-11-01T10:00Z'));
 assert.ok(!valid('2026-12-23T05:05Z','2026-12-23T05:00Z'));
});

test('a 215-partition discovery resumes across leases and matches an uninterrupted import',async t=>{
 await build({entryPoints:['scripts/build-study.ts'],outfile:'.runner/checkpoint-test.mjs',bundle:true,platform:'node',format:'esm'});
 const {buildStudy}=await import('../.runner/checkpoint-test.mjs');
 const start=Date.parse('2026-12-21T17:15:00Z');
 let clock=start,saved,slow=162,access=true,rename=false,broken=false,requests=[];
 t.mock.method(Date,'now',()=>clock);
 const ids=Array.from({length:215},(_,i)=>i+1);
 const study={studyId:'1176017658',eventPartition:'individual',license:'Collaborator permission — custom terms'};
 t.mock.method(globalThis,'fetch',async url=>{
  const params=new URL(url).searchParams;
  switch(params.get('entity_type')){
   case 'study':return new Response('id,i_have_download_access,license_type\n1176017658,'+access+',CUSTOM\n');
   case 'individual':return new Response('id,local_identifier,taxon_canonical_name\n'+ids.map(i=>i+',bird'+i+',Ciconia ciconia').join('\n')+'\n');
   case 'deployment':return new Response('id,individual_id,tag_id,deploy_on_timestamp,deploy_off_timestamp\n1,1,'+(rename?'B':'A')+',2020-01-01,\n');
   case 'event':{
    const id=Number(params.get('individual_id'));
    requests.push(id);
    if(broken&&id===164)return new Response('timestamp,individual_local_identifier,location_long,location_lat,visible,individual_taxon_canonical_name\n'+new Date(start).toISOString()+',bird164,12,51,true,Ciconia ciconia\n"broken');
    if(id===slow)clock+=18*60000;
    return new Response('timestamp,individual_local_identifier,location_long,location_lat,visible,individual_taxon_canonical_name,tag_local_identifier\n'+
     [3600000,60000,120000].map(ms=>new Date(start-ms).toISOString()+',bird'+id+',13,52,true,Ciconia ciconia,tag'+id).join('\n')+'\n');
   }
   default:throw Error('Unexpected request');
  }
 });
 const run=(extra={})=>{requests=[];return buildStudy({study,current:[],token:'fixture',discoveryCheckpoint:saved??null,
  saveCheckpoint:async value=>{saved=value;},...extra});};
 await assert.rejects(run(),/budget exhausted/);
 assert.equal(requests.length,162);
 const original=saved;
 assert.ok(usableCheckpoint(saved,clock));
 clock=start+3*3600000;
 assert.ok(usableCheckpoint(saved,clock));
 assert.ok(!usableCheckpoint({...saved,data:'x'.repeat(1400001)},clock));
 slow=null;
 access=false;
 await assert.rejects(run(),/access or license/);
 assert.deepEqual(requests,[]);
 access=true;
 const resumed=await run();
 assert.deepEqual(requests,ids.slice(162));
 assert.equal(resumed.report.resumedPartitions,162);
 assert.equal(resumed.report.discoveryStartedAt,new Date(start).toISOString());
 assert.equal(resumed.report.validEventRows,645);
 const full=await run({force:true});
 assert.deepEqual(requests,ids);
 const roster=result=>result.birds.map(({syncedAt,...bird})=>bird);
 assert.deepEqual(roster(resumed),roster(full));
 assert.equal(full.birds.length,215);
 broken=true;
 await assert.rejects(run({discoveryCheckpoint:original}),/Truncated event CSV/);
 assert.deepEqual(requests,[163,164]);
 broken=false;
 assert.equal(saved.started,start);
 const repaired=await run();
 assert.deepEqual(requests,ids.slice(163));
 assert.deepEqual(roster(repaired),roster(full));
 for(const extra of [{state:{lastSuccessAt:'changed'}},{discoveryCheckpoint:{...original,data:'broken'}},{discoveryCheckpoint:undefined}]){
  await run({...extra,saveCheckpoint:async()=>{}});
  assert.deepEqual(requests,ids);
 }
 // Replay the 205/215 checkpoint and the 2h 18m delay before the manual run.
 clock=Date.parse('2026-12-23T07:54:10Z');
 slow=205;
 await assert.rejects(run({discoveryCheckpoint:null}),/budget exhausted/);
 const late=saved;
 slow=null;
 clock=Date.parse('2026-12-23T10:12:54Z');
 const lastTen=await run({discoveryCheckpoint:late});
 assert.deepEqual(requests,ids.slice(205));
 assert.equal(lastTen.report.resumedPartitions,205);
 assert.deepEqual(roster(lastTen),roster(await run({force:true})));
 clock=Date.parse('2026-12-21T23:00:00Z');
 await run({discoveryCheckpoint:original,saveCheckpoint:async()=>{}});
 assert.deepEqual(requests,ids);
 clock=start+3*3600000;
 rename=true;
 await run({discoveryCheckpoint:original});
 assert.deepEqual(requests,ids);
});

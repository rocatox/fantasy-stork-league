import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from 'esbuild';
import {studyFailure} from '../scripts/study-diagnostics.mjs';
import {diagnosticLabel} from '../scripts/sync-diagnostic.mjs';
import {failureCause} from '../lib/sync-incidents.mjs';

test('study errors expose fixed categories and known network codes only',()=>{
 const err=Error('Movebank connection failed: https://private.example/token\n::warning::private');
 err.cause={errors:[{code:'ECONNRESET'},{code:'private'},err]};
 assert.deepEqual(studyFailure(err),{reason:'connection',networkCodes:['ECONNRESET']});
 assert.deepEqual(studyFailure(Error('private HTTP 503')),{reason:'unknown'});
 assert.equal(studyFailure(Error('Truncated event CSV')).reason,'invalid-export');
 assert.equal(studyFailure(Error('Study access or license changed; review required')).reason,'access-review');
 assert.equal(studyFailure(Error('Movebank connection failed: request timed out')).reason,'timeout');
 assert.equal(studyFailure(Error('Individual metadata schema changed')).reason,'metadata-schema');
 assert.equal(diagnosticLabel({operation:'commit',httpStatus:409}),'Snapshot HTTP 409');
 assert.equal(diagnosticLabel({operation:'deployment-metadata',httpStatus:503}),'Movebank HTTP 503');
 for(const label of ['Study download deadline','Study access review','Movebank timeout','Snapshot HTTP 409']){
  const cause=name=>failureCause({conclusion:'failure'},[{name:'Sync diagnostic '+name,conclusion:'success'}]);
  assert.equal(cause(label),label);
  assert.equal(cause(label+' private'),'Sync workflow failed');
 }
});

// Run the actual bundled entry point with a synthetic clock, no real credentials
// and a fetch replacement installed before importing the runner.
async function fixture(){
 let clock=Date.now(),releases=0,commits=0,events=0;
 const mode=process.env.SCENARIO;
 Date.now=()=>clock;
 globalThis.setTimeout=(fn,ms)=>{clock+=ms;queueMicrotask(fn);};
 globalThis.fetch=async(url,options)=>{
  const u=new URL(url);
  if(u.pathname==='/api/birds')return Response.json({sources:[],birds:[]});
  if(u.pathname==='/api/sync'){
   const {action,studyId}=JSON.parse(options.body);
   if(action==='release'){releases++;return Response.json({});}
   if(action==='commit'){
    commits++;
    if(mode==='commit')return new Response('private body',{status:409});
    return Response.json({unexpected:'private'});
   }
   if(studyId!=='24442409')return Response.json({skipped:true});
   return Response.json({lease:'private',study:{studyId,license:'CC BY 4.0',eventPartition:'individual'},current:[]});
  }
  switch(u.searchParams.get('entity_type')){
   case 'study':return new Response('id,i_have_download_access,license_type\n24442409,true,CC_BY\n');
   case 'individual':return new Response('id,local_identifier,taxon_canonical_name\n1,privateA,Ciconia ciconia\n2,privateB,Ciconia ciconia\n');
   case 'deployment':return new Response('id,individual_id,tag_id,deploy_on_timestamp,deploy_off_timestamp\na,1,t1,2020-01-01,\nb,2,t2,2020-01-01,\n');
   case 'event':
    events++;
    if(mode==='deadline')clock+=18*60000;
    if(mode==='stage'){clock+=42*60000;throw new DOMException('private','TimeoutError');}
    if(mode==='recover'&&events===1)return new Response('private',{status:429,headers:{'retry-after':'60'}});
    if(mode==='outage'&&u.searchParams.get('individual_id')==='2')return new Response('private',{status:503});
    return new Response('timestamp,individual_local_identifier,location_long,location_lat,visible,individual_taxon_canonical_name\n'+new Date(clock-10000).toISOString()+',privateA,1,45,true,Ciconia ciconia\n');
   default:throw Error('Unexpected request');
  }
 };
 await import('./sync.mjs');
 console.log(JSON.stringify({status:'fixture',releases,commits,events}));
}

test('study runner retains retry, budget, commit and cleanup semantics',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'study-diagnostics-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 await build({entryPoints:['scripts/sync-runner.ts'],outfile:join(dir,'sync.mjs'),bundle:true,platform:'node',format:'esm'});
 writeFileSync(join(dir,'run.mjs'),'await ('+fixture.toString()+')();');
 function run(mode,exit,label=''){
  const output=join(dir,mode);
  writeFileSync(output,'');
  const child=spawnSync(process.execPath,[join(dir,'run.mjs')],{encoding:'utf8',timeout:15000,
   env:{SCENARIO:mode,GITHUB_OUTPUT:output,SYNC_SECRET:'privateSecret',MOVEBANK_API_TOKEN:'privateToken',APP_ORIGIN:'https://local.invalid'}});
  const logs=child.stdout+'\n'+child.stderr;
  assert.doesNotMatch(logs,/private|https?:\/\/|api-token|::error::/i);
  assert.equal(child.status,exit,logs);
  assert.equal(readFileSync(output,'utf8'),label?'cause='+label+'\n':'');
  const rows=logs.split(/\r?\n/).filter(s=>s.startsWith('{')).map(s=>JSON.parse(s));
  return status=>rows.filter(r=>r.status===status);
 }
 const expired=run('deadline',1,'Study download deadline');
 assert.equal(expired('study-progress').length,2);
 assert.deepEqual(expired('study-failed').map(r=>[r.attempt,r.reason,r.elapsedMs,r.downloadRemainingMs,r.partitionsCompleted,r.partitionsTotal,r.eventRows]),
  [1,2].map(i=>[i,'study-deadline',1080000,0,1,2,1]));
 assert.equal(expired('fixture')[0].commits,0);
 assert.equal(expired('fixture')[0].releases,2);
 const deferred=run('stage',0);
 assert.equal(deferred('study-deferred')[0].reason,'stage-budget');
 assert.equal(deferred('studies-queue-summary')[0].reason,'budget');
 assert.equal(deferred('fixture')[0].releases,1);
 const outage=run('outage',1,'Movebank HTTP 503');
 assert.deepEqual(outage('study-failed').map(r=>[r.operation,r.sourceAttempt,r.retries,r.httpStatus,r.eventRows,r.retryDelayMs]),
  [['events',3,2,503,1,30000],['events',3,2,503,1,0]]);
 assert.equal(outage('fixture')[0].events,8);
 const recovered=run('recover',0);
 const retry=recovered('source-request-retrying')[0];
 assert.deepEqual([retry.httpStatus,retry.sourceAttempt,retry.nextSourceAttempt,retry.delayMs],[429,1,2,60000]);
 assert.equal(recovered('succeeded')[0].eventRows,2);
 assert.equal(recovered('fixture')[0].commits,1);
 const conflict=run('commit',1,'Snapshot HTTP 409');
 assert.equal(conflict('study-failed')[0].snapshot,'unconfirmed');
 assert.equal(conflict('fixture')[0].releases,2);
});

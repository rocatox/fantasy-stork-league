import test from 'node:test';
import assert from 'node:assert/strict';
import {statisticsResponse} from '../lib/statistics-response.mjs';
import {retryStatisticsBird} from '../lib/statistics-retry.mjs';

const response=(status,body)=>new Response(JSON.stringify(body),{status});
test('confirmed stale eligibility skips the claim without calculating or retrying',async()=>{
 const actions=[];
 const result=await retryStatisticsBird(async body=>{
  actions.push(body.action);
  if(body.action==='release')return {};
  return statisticsResponse(response(400,{error:'Bird no longer eligible',code:'BIRD_NO_LONGER_ELIGIBLE'}),body.action);
 },'synthetic',()=>assert.fail('must not calculate'),{sleep:()=>assert.fail('must not retry')});
 assert.deepEqual(result,{skipped:true,code:'BIRD_NO_LONGER_ELIGIBLE'});
 assert.deepEqual(actions,['claim','release']);
});
test('only a confirmed temporary statistics claim conflict defers work',async()=>{
 const busy={error:'History is already running',code:'STATISTICS_LOCK_BUSY'};
 const claim=(status,body)=>retryStatisticsBird(async b=>{
  if(b.action==='release')return {};
  assert.equal(b.purpose,'statistics');
  return statisticsResponse(response(status,body),b.action);
 },'synthetic',()=>assert.fail('must not calculate'),{sleep:()=>assert.fail('must not retry')});
 assert.deepEqual(await claim(409,busy),{deferred:true,code:busy.code});
 await assert.rejects(claim(409,{...busy,code:'STATISTICS_LOCK_PERSISTENT'}),e=>e.code==='STATISTICS_LOCK_PERSISTENT');
 for(const [status,body] of [[409,{error:busy.error}],[409,{...busy,error:'Invalid history lease'}],[400,busy],[403,busy]]){
  await assert.rejects(claim(status,body),e=>e.status===status&&!e.code);
 }
 await assert.rejects(retryStatisticsBird(async()=>({}),'synthetic',()=>statisticsResponse(response(409,busy),'rankings')),e=>e.action==='rankings'&&!e.code);
});
test('other errors remain failures with action and HTTP status diagnostics',async()=>{
 for(const [status,body] of [[400,{error:'Invalid claim identifier'}],[400,{error:'Bird no longer eligible'}],[400,{code:'UNKNOWN'}],[401,{code:'BIRD_NO_LONGER_ELIGIBLE'}],[409,{error:'Invalid history lease'}]]){
  await assert.rejects(retryStatisticsBird(async b=>b.action==='release'?{}:statisticsResponse(response(status,body),b.action),'synthetic',()=>assert.fail('must not calculate')),
   e=>e.status===status&&e.action==='claim'&&e.message.includes(`HTTP ${status} for claim`));
 }
 // Even the eligibility code cannot hide a failure after a successful claim.
 await assert.rejects(retryStatisticsBird(async()=>({}),'synthetic',()=>statisticsResponse(response(400,{code:'BIRD_NO_LONGER_ELIGIBLE'}),'migrationSummary')),e=>e.action==='migrationSummary');
});
test('diagnostics keep approved reasons but omit arbitrary response content',async()=>{
 await assert.rejects(statisticsResponse(response(400,{error:'Invalid migration summary'}),'migrationSummary'),/HTTP 400 for migrationSummary: Invalid migration summary/);
 for(const r of [response(400,{error:'secret-token https://private.test',code:'secret-token'}),new Response('<html>secret-token</html>',{status:502})]){
  await assert.rejects(statisticsResponse(r,'claim'),e=>!e.message.includes('secret-token')&&!e.code&&e.action==='claim');
 }
 assert.deepEqual(await statisticsResponse(response(200,{months:[]}),'claim'),{months:[]});
});

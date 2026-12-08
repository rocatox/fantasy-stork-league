import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizeDrive,authorizationSummary} from '../scripts/drive-authorization.mjs';
const cfg={clientId:'private-client',clientSecret:'private-secret',refreshToken:'private-refresh'};
test('transient failures recover with bounded exponential backoff and sanitized notices',async()=>{
 for(const failure of [()=>{throw new TypeError('private-secret');},()=>{throw new DOMException('private-secret','TimeoutError');},()=>new Response('private-secret',{status:503}),()=>Response.json({error:'temporarily_unavailable'},{status:400}),()=>Response.json({error:'server_error'},{status:500})]){
  let calls=0;const delays=[],notices=[];
  const result=await authorizeDrive(cfg,async()=>++calls<3?failure():Response.json({access_token:'private-access',expires_in:3600}),{sleep:async ms=>delays.push(ms),random:()=>0.5,now:()=>1000,onRetry:n=>notices.push(n)});
  assert.equal(result.ok,true);assert.equal(result.attempts,3);assert.equal(result.expiresAt,3601000);
  assert.deepEqual(delays,[2500,4500]);assert.equal(notices.length,2);assert.ok(!JSON.stringify(notices).includes('private-'));
 }
});
test('persistent failures stop at three attempts',async()=>{
 let calls=0;const delays=[];
 const result=await authorizeDrive(cfg,async()=>{calls++;return Response.json({error:'server_error'},{status:503});},{sleep:async ms=>delays.push(ms),random:()=>0});
 assert.equal(result.ok,false);assert.equal(calls,3);assert.equal(delays.length,2);assert.equal(result.attempts,3);
});
test('a timeout while reading the token response is retried',async()=>{
 let calls=0;
 const result=await authorizeDrive(cfg,async()=>{
  if(++calls===1)return {status:200,ok:true,headers:new Headers(),json:async()=>{throw new DOMException('private-secret','TimeoutError');}};
  return Response.json({access_token:'private-access'});
 },{sleep:async()=>{}});
 assert.equal(result.ok,true);assert.equal(result.attempts,2);
});
test('permanent OAuth errors and other client errors are never retried',async()=>{
 for(const [status,error] of [[400,'invalid_grant'],[401,'invalid_client'],[503,'invalid_grant'],[403,'access_denied'],[400,'unknown']]){
  let calls=0;
  const result=await authorizeDrive(cfg,async()=>{calls++;return Response.json({error},{status});},{sleep:async()=>assert.fail('Unexpected retry')});
  assert.equal(result.ok,false);assert.equal(calls,1);
 }
});
test('Retry-After supports seconds and dates and defers waits beyond the bound',async()=>{
 for(const header of ['7','Thu, 01 Jan 1970 00:00:07 GMT']){
  let calls=0;const delays=[];
  const result=await authorizeDrive(cfg,async()=>++calls===1?new Response('busy',{status:429,headers:{'Retry-After':header}}):Response.json({access_token:'private-access'}),{now:()=>0,random:()=>0,sleep:async ms=>delays.push(ms)});
  assert.equal(result.ok,true);assert.deepEqual(delays,[7000]);
 }
 let calls=0;
 const result=await authorizeDrive(cfg,async()=>{calls++;return new Response('busy',{status:429,headers:{'Retry-After':'120'}});},{sleep:async()=>assert.fail('Long wait must be deferred')});
 assert.equal(result.ok,false);assert.equal(calls,1);
});
test('authorization exchanges only with Google and never includes token in summary',async()=>{
 let calls=0;
 const result=await authorizeDrive(cfg,async(url,opts)=>{
  calls++;assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(opts.redirect,'error');
  assert.equal(opts.body.get('refresh_token'),cfg.refreshToken);
  return Response.json({access_token:'private-access'});
 });
 assert.equal(calls,1);assert.equal(result.accessToken,'private-access');
 assert.deepEqual(authorizationSummary(result),{ok:true,stage:'Drive authorization',attempts:1});
});
test('OAuth failures expose only status and allowlisted code',async()=>{
 for(const code of ['invalid_grant','invalid_client','private-secret']){
  const result=await authorizeDrive(cfg,async()=>Response.json({error:code,error_description:'private-refresh',access_token:'private-access'},{status:400}));
  const summary=authorizationSummary(result);
  assert.equal(summary.httpStatus,400);assert.equal(summary.oauthError,code==='private-secret'?'unknown':code);
  assert.ok(!JSON.stringify(summary).includes('private-'));
 }
});
test('malformed, missing-token, timeout and network errors are classified without raw errors',async()=>{
 for(const [fetcher,category] of [
  [async()=>new Response('private-secret',{status:502}),'invalid-response'],
  [async()=>Response.json({access_token:42}),'oauth-error'],
  [async()=>{throw new DOMException('private-secret','TimeoutError');},'timeout'],
  [async()=>{throw Error('private-secret');},'network-error']
 ]){
  const summary=authorizationSummary(await authorizeDrive(cfg,fetcher,{sleep:async()=>{}}));
  assert.equal(summary.category,category);assert.ok(!JSON.stringify(summary).includes('private-'));
 }
});

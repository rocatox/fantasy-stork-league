import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizeDrive,authorizationSummary} from '../scripts/drive-authorization.mjs';
const cfg={clientId:'private-client',clientSecret:'private-secret',refreshToken:'private-refresh'};
test('authorization exchanges only with Google and never includes token in summary',async()=>{
 let calls=0;
 const result=await authorizeDrive(cfg,async(url,opts)=>{
  calls++;assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(opts.redirect,'error');
  assert.equal(opts.body.get('refresh_token'),cfg.refreshToken);
  return Response.json({access_token:'private-access'});
 });
 assert.equal(calls,1);assert.equal(result.accessToken,'private-access');
 assert.deepEqual(authorizationSummary(result),{ok:true,stage:'Drive authorization'});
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
  const summary=authorizationSummary(await authorizeDrive(cfg,fetcher));
  assert.equal(summary.category,category);assert.ok(!JSON.stringify(summary).includes('private-'));
 }
});

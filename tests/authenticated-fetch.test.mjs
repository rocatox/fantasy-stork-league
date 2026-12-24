import test from 'node:test';import assert from 'node:assert/strict';import {authenticatedFetch} from '../lib/authenticated-fetch.mjs';
test('expired session retries once with a fresh token and preserves request',async()=>{const calls=[];let tries=0;const r=await authenticatedFetch(async options=>options?.skipCache?'fresh':'cached','/api/leagues',{method:'POST',body:'{}'},async(url,options)=>{calls.push(options);return new Response('',{status:++tries===1?401:200});});assert.equal(r.status,200);assert.equal(calls.length,2);assert.equal(calls[1].headers.get('authorization'),'Bearer fresh');assert.equal(calls[1].body,'{}');});
test('league actions opt out of replay on an expired session',async()=>{
 let sends=0;
 const response=await authenticatedFetch(async()=> 'cached','/api/leagues',{method:'POST',retryUnauthorized:false},async(_,request)=>{
  sends++;
  assert.equal('retryUnauthorized' in request,false);
  return new Response('',{status:401});
 });
 assert.equal(response.status,401);
 assert.equal(sends,1);
});
test('persistent rejection does not retry indefinitely',async()=>{let tries=0;const r=await authenticatedFetch(async()=> 'token','/',{},async()=>{tries++;return new Response('',{status:401});});assert.equal(r.status,401);assert.equal(tries,2);});
test('missing token never submits a league mutation; forbidden request not retried',async()=>{let tries=0;await assert.rejects(authenticatedFetch(async()=>null,'/',{},async()=>{tries++;}),/not ready/);assert.equal(tries,0);await authenticatedFetch(async()=> 'token','/',{},async()=>{tries++;return new Response('',{status:403});});assert.equal(tries,1);});

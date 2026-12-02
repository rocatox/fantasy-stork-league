import test from 'node:test';
import assert from 'node:assert/strict';
import {historyOperation,historyDiagnostic} from '../lib/history-diagnostics.mjs';
import {retryHistory} from '../lib/history-retry.mjs';
import {readMovebank} from '../lib/feed.mjs';

test('source retries retain operation, total attempts and safe nested network codes',async()=>{
 const cause=Object.assign(Error('private address'),{code:'UND_ERR_CONNECT_TIMEOUT'});
 const error=Error('Movebank connection failed: fetch failed',{cause:Error('fetch failed',{cause})});
 let attempts=0;const reports=[];
 await assert.rejects(retryHistory(()=>historyOperation(()=>{throw error;},'events',++attempts),{sleep:async()=>{},onRetry:(details,e)=>reports.push({...historyDiagnostic(e),...details})}),e=>e===error);
 assert.equal(attempts,3);assert.deepEqual(reports.map(r=>[r.attempts,r.attempt]),[[1,2],[2,3]]);
 assert.deepEqual(historyDiagnostic(error),{operation:'events',attempts:3,networkCodes:['UND_ERR_CONNECT_TIMEOUT'],reason:'Movebank connection failed: fetch failed'});
});
test('single-attempt ambiguous completion is labelled without replaying it',async()=>{
 let calls=0;
 await assert.rejects(historyOperation(()=>{calls++;throw Error('fetch failed');},'complete'),e=>{
  assert.deepEqual(historyDiagnostic(e),{operation:'complete',attempts:1,reason:'fetch failed'});return true;
 });assert.equal(calls,1);
});
test('validation failures remain failures and expose status without retry',async()=>{
 let calls=0;
 await assert.rejects(retryHistory(()=>historyOperation(()=>{calls++;throw Error('History storage HTTP 400');},'chunk'),{sleep:()=>assert.fail('must not retry')}),e=>{
  assert.equal(historyDiagnostic(e).httpStatus,400);assert.equal(historyDiagnostic(e).operation,'chunk');return true;
 });assert.equal(calls,1);
});
test('diagnostics redact both credentials, URLs and controls, and never expose arbitrary causes',()=>{
 const error=Error('move-token sync-token https://example.test/path?secret=value\nprivate');
 error.cause=new AggregateError([Object.assign(Error('sensitive'),{code:'ECONNRESET'}),{code:'sensitive-code',address:'sensitive-address'}],'sensitive aggregate');
 error.cause.cause=error;
 const logged=JSON.stringify(historyDiagnostic(error,['move-token','sync-token']));
 for(const raw of ['move-token','sync-token','example.test','secret=value','sensitive','\\n'])assert.ok(!logged.includes(raw));
 assert.ok(logged.includes('ECONNRESET'));
 assert.equal(historyDiagnostic(Error('x'.repeat(500))).reason.length,180);
});
test('Movebank wrapper retains the cause for safe diagnostics without changing retry classification',async()=>{
 const saved=globalThis.fetch;
 const cause=Object.assign(Error('private TLS detail'),{code:'ECONNRESET'});
 globalThis.fetch=async()=>{throw Error('fetch failed',{cause});};
 try{
  await assert.rejects(historyOperation(()=>readMovebank('synthetic-token','synthetic-study','study'),'study-access'),e=>{
   assert.equal(e.message,'Movebank connection failed: fetch failed');
   assert.ok(!JSON.stringify(e.cause).includes('private'));
   assert.deepEqual(e.cause,{errors:[{code:'ECONNRESET'}]});
   assert.deepEqual(historyDiagnostic(e).networkCodes,['ECONNRESET']);return true;
  });
 }finally{globalThis.fetch=saved;}
});

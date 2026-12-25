import test from 'node:test';
import assert from 'node:assert/strict';
import {readConfig,startConfig} from '../lib/startup.mjs';

const flush=()=>new Promise(resolve=>setImmediate(resolve));
const config={clerkPublishableKey:'fixture',accountDeletionEnabled:true};

test('startup reads only configuration, validates it and allows explicit guest mode',async()=>{
  const result=await readConfig(async(url,options)=>{
    assert.equal(url,'/api/config');
    assert.equal(options.method??'GET','GET');
    assert.equal(options.cache,'no-store');
    return Response.json(config);
  });
  assert.deepEqual(result,{publishableKey:'fixture',accountDeletionEnabled:true});
  assert.equal((await readConfig(async()=>Response.json({clerkPublishableKey:null}))).publishableKey,null);
  for(const response of [new Response('',{status:503}),new Response('invalid'),Response.json({}),Response.json({clerkPublishableKey:' '})]){
    await assert.rejects(readConfig(async()=>response));
  }
});

test('configuration timeout covers stalled headers and body',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const body of [false,true]){
    const request=readConfig(async(_, {signal})=>{
      const hang=()=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
      return body?{ok:true,json:hang}:hang();
    });
    await flush();
    t.mock.timers.tick(8000);
    await assert.rejects(request,/timed out/);
  }
});

test('automatic retries stop, reconnect and manual retry coalesce, success removes listeners',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const win=new EventTarget(), states=[];
  let calls=0,resolve;
  const task=startConfig(s=>states.push(s),async()=>{
    if(++calls<=4)throw Error('offline');
    return new Promise(done=>resolve=done);
  },win);
  await flush();
  for(const time of [2000,5000,15000,60000]){
    t.mock.timers.tick(time);
    await flush();
  }
  assert.equal(calls,4);
  assert.deepEqual(states.at(-1),{status:'failed',retrying:false});
  win.dispatchEvent(new Event('online'));
  task.retry();
  assert.equal(calls,5);
  resolve(config);
  await flush();
  assert.deepEqual(states.at(-1),{status:'ready',config});
  win.dispatchEvent(new Event('online'));
  t.mock.timers.tick(60000);
  assert.equal(calls,5);
});

test('manual recovery cancels scheduled retry and disposal ignores late responses',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const win=new EventTarget(), states=[];
  let calls=0,resolve;
  const task=startConfig(s=>states.push(s),async()=>{
    if(++calls===1)throw Error('offline');
    return new Promise(done=>resolve=done);
  },win);
  await flush();
  task.retry();
  task.stop();
  resolve(config);
  await flush();
  win.dispatchEvent(new Event('online'));
  t.mock.timers.tick(60000);
  assert.equal(calls,2);
  assert.equal(states.at(-1).status,'loading');
});

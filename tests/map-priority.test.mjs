import test from 'node:test';import assert from 'node:assert/strict';import {createMapPriority} from '../lib/map-priority.mjs';
test('background work waits for startup and a renewed interaction quiet period',async()=>{let now=0,ticks=0;const gate=createMapPriority(()=>now,async ms=>{now+=ms;if(++ticks===5)gate.hold(1200);});await gate.wait();assert.equal(now,1700);});
test('selected-history work keeps background paused until completion, then resumes',async()=>{let now=0,release,ticks=0;const gate=createMapPriority(()=>now,async ms=>{now+=ms;if(++ticks===20)release();});release=gate.begin();await gate.wait();assert.ok(now>=3200);assert.equal(gate.state().active,0);release();assert.equal(gate.state().active,0);});
test('abandoned background work can be cancelled instead of starting another download',async()=>{const gate=createMapPriority(()=>0,async()=>{}),controller=new AbortController();controller.abort();await assert.rejects(gate.wait(controller.signal),{name:'AbortError'});});
test('worker subscribers receive priority holds and release updates',()=>{const states=[];const gate=createMapPriority(()=>100);const unsubscribe=gate.subscribe(s=>states.push(s));const release=gate.begin();release();unsubscribe();gate.hold();assert.deepEqual(states.map(s=>s.active),[0,1,0]);});
test('downloads overlap automatic fitting but rendering waits for camera settlement',async()=>{
 let now=0;
 const gate=createMapPriority(()=>now,async ms=>{now+=ms;});
 now=800;
 gate.fit(850);
 await gate.waitForDownload();
 assert.equal(now,800);
 await gate.wait();
 assert.equal(now,1650);
});
test('a gesture during a longer fit still pauses downloads and notifies the worker',async()=>{
 let now=0,last;
 const gate=createMapPriority(()=>now,async ms=>{now+=ms;});
 gate.subscribe(state=>{last=state;});
 gate.fit(2000);
 now=100;gate.hold();
 assert.deepEqual(last,{active:0,until:2000,downloadUntil:1300});
 await gate.waitForDownload();
 assert.equal(now,1300);
 await gate.wait();
 assert.equal(now,2000);
});
test('selection and playback block downloads, including after release and cancellation',async()=>{
 let now=0,release;
 const gate=createMapPriority(()=>now,async ms=>{now+=ms;if(now===500)release();});
 release=gate.begin();
 await gate.waitForDownload();
 assert.equal(now,1700);
 await assert.rejects(gate.waitForDownload(AbortSignal.abort()),{name:'AbortError'});
});

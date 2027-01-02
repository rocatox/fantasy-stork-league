import test from 'node:test';
import assert from 'node:assert/strict';
import {watchUpdates,maintainWorker} from '../lib/app-update.mjs';

const settle=()=>new Promise(resolve=>setImmediate(resolve));
const current='a'.repeat(20),next='b'.repeat(20);
function fixture(){
 const doc=Object.assign(new EventTarget(),{visibilityState:'visible'});
 const versions=[],requests=[];
 const win=Object.assign(new EventTarget(),{
   navigator:{onLine:true},
   setInterval(fn){this.tick=fn;return 1;},clearInterval(){delete this.tick;},
   async fetch(url,opts){requests.push([url,opts]);return Response.json({version:next});}
 });
 const start=()=>watchUpdates(current,v=>versions.push(v),win,doc);
 const fire=type=>win.dispatchEvent(new Event(type));
 return {win,doc,start,fire,versions,requests};
}

test('manual refresh checks for a release immediately and coalesces overlapping checks',async()=>{
 const {start,fire,versions,requests}=fixture();
 const stop=start();
 fire('stork:refresh');fire('stork:refresh');
 await settle();
 assert.equal(requests.length,1);
 assert.deepEqual(versions,[next]);
 stop();fire('stork:refresh');
 assert.equal(requests.length,1);
});
test('no startup fetch, hidden reconnect defers until visible, resume events coalesce',async()=>{
 const {win,doc,start,fire,versions,requests}=fixture();
 const stop=start();
 fire('pageshow');
 assert.equal(requests.length,0);
 doc.visibilityState='hidden';
 fire('online');
 assert.equal(requests.length,0);
 doc.visibilityState='visible';
 doc.dispatchEvent(new Event('visibilitychange'));
 fire('pageshow');
 await settle();
 assert.deepEqual(versions,[next]);
 assert.equal(requests.length,1);
 const [url,opts]=requests[0];
 assert.equal(url,'/app-version.json');
 assert.equal(opts.cache,'no-store');
 assert.equal(opts.credentials,'omit');
 assert.equal(opts.referrerPolicy,'no-referrer');
 stop();
 fire('online');
 assert.equal(requests.length,1);
 assert.equal(win.tick,undefined);
});

test('ignore unavailable or malformed markers and clear the notice on rollback',async()=>{
 const {win,start,fire,versions}=fixture();
 const stop=start();
 for(const reply of [new Response('<html>'),Response.json({version:next},{status:503}),
   Response.json({version:'invalid'}),null,Response.json({version:next}),Response.json({version:current})]){
   win.fetch=async()=>{if(!reply)throw Error('offline');return reply;};
   fire('vite:preloadError');
   await settle();
 }
 assert.deepEqual(versions,[next,null]);
 stop();
});

test('stale response cannot overwrite the reconnect result or publish after cleanup',async()=>{
 const {win,start,fire,versions}=fixture();
 const stop=start();
 const replies=[];
 win.fetch=()=>new Promise(resolve=>replies.push(resolve));
 fire('online');fire('online');
 assert.equal(replies.length,1);
 fire('offline');fire('online');
 replies[1](Response.json({version:next}));
 replies[0](Response.json({version:current}));
 await settle();
 fire('online');stop();
 replies[2](Response.json({version:current}));
 await settle();
 assert.deepEqual(versions,[next]);
});

test('failed worker registration retries on reconnect and checks for updates after an hour',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.now()});
 const {win,doc,fire}=fixture();
 let installs=0,updates=0;
 win.navigator.serviceWorker={async register(url,opts){
   assert.equal(url,'/sw.js');assert.equal(opts.updateViaCache,'none');
   if(++installs===1)throw Error('unavailable');
   return {async update(){updates++;}};
 }};
 maintainWorker(win,doc);
 await settle();
 fire('online');await settle();
 fire('pageshow');
 assert.equal(installs,2);
 assert.equal(updates,0);
 t.mock.timers.tick(3600000);
 win.tick();await settle();
 assert.equal(updates,1);
});

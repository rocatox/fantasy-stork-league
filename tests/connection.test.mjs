import test from 'node:test';
import assert from 'node:assert/strict';
import {submitLeagueAction} from '../lib/league-action.mjs';
import {watchConnection} from '../lib/connection.mjs';
import {visiblePoll} from '../lib/visible-poll.mjs';

const settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
 const win=Object.assign(new EventTarget(),{navigator:{onLine:true}});
 const doc=Object.assign(new EventTarget(),{visibilityState:'visible'});
 const states=[],requests=[];
 let invalidations=0;
 const connection=watchConnection({
  win,doc,change:state=>states.push(state),invalidate:()=>invalidations++,
  refresh:()=>new Promise(resolve=>requests.push(resolve))
 });
 function network(online){
  win.navigator.onLine=online;
  win.dispatchEvent(new Event(online?'online':'offline'));
 }
 function show(visible){
  doc.visibilityState=visible?'visible':'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
 }
 return {win,doc,states,requests,network,show,connection,invalidations:()=>invalidations};
}

test('rapid reconnects supersede old responses and invalidate delayed clicks',async t=>{
 const {connection,network,states,requests}=fixture();
 t.after(connection.stop);
 const allowed=connection.writeGuard();
 assert.ok(allowed());
 network(false);network(true);network(true);
 assert.equal(requests.length,1);
 network(false);network(true);
 assert.equal(requests.length,2);
 requests[0](true);await settle();
 assert.equal(states.at(-1),'checking');
 assert.equal(connection.writeGuard()(),false);
 requests[1](true);await settle();
 assert.ok(connection.writeGuard()());
 assert.equal(allowed(),false);
});

test('hidden reconnect waits for visibility, then retries a failed read without overlap',async t=>{
 const {connection,network,show,states,requests,win}=fixture();
 t.after(connection.stop);
 network(false);show(false);network(true);
 assert.equal(requests.length,0);
 show(true);win.dispatchEvent(new Event('pageshow'));
 assert.equal(requests.length,1);
 requests[0](false);await settle();
 assert.equal(states.at(-1),'failed');
 assert.equal(connection.writeGuard()(),false);
 connection.retry();connection.retry();
 assert.equal(requests.length,2);
 requests[1](true);await settle();
 assert.equal(states.at(-1),'online');
 connection.stop();network(false);network(true);
 assert.equal(requests.length,2);
});

test('stalled verification times out, drops stale results and automatically recovers',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const {connection,network,states,requests,invalidations}=fixture();
 t.after(connection.stop);
 network(false);network(true);
 t.mock.timers.tick(25000);
 assert.equal(states.at(-1),'failed');
 assert.equal(invalidations(),2);
 requests[0](true);await settle();
 assert.equal(connection.writeGuard()(),false);
 t.mock.timers.tick(30000);
 assert.equal(requests.length,2);
 requests[1](true);await settle();
 assert.equal(states.at(-1),'online');
});

test('auxiliary reads pause offline and coalesce focus and reconnect, including pending requests',async t=>{
 const {connection,win,doc,network,show}=fixture();
 connection.stop();
 const pending=[];
 const stop=visiblePoll(()=>new Promise(resolve=>pending.push(resolve)),{window:win,document:doc,reconnect:true,now:()=>0});
 t.after(stop);
 network(false);network(true);network(true);
 assert.equal(pending.length,1);
 pending[0]();await settle();
 assert.equal(pending.length,2);
 pending[1]();await settle();
 network(false);win.dispatchEvent(new Event('focus'));
 show(false);network(true);
 assert.equal(pending.length,2);
 show(true);win.dispatchEvent(new Event('focus'));network(true);
 assert.equal(pending.length,3);
 pending[2]();await settle();
});

test('a pick awaiting authentication cannot be dispatched after reconnect',async t=>{
 const {connection,network,requests}=fixture();
 t.after(connection.stop);
 let token, writes=0;
 const allowed=connection.writeGuard();
 const result=submitLeagueAction(()=>new Promise(resolve=>token=resolve),{action:'pick'},
  async()=>{writes++;return Response.json({league:{id:'fixture'}});},
  ()=>{if(!allowed())throw Error('Connection changed');});
 network(false);network(true);
 requests[0](true);await settle();
 token('fixture');
 await assert.rejects(result,/Connection changed/);
 assert.equal(writes,0);
});

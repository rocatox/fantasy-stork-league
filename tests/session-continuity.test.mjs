import test from 'node:test';
import assert from 'node:assert/strict';
import {signInDestination,scopedToken,watchSession} from '../lib/session-continuity.mjs';
import {submitLeagueAction} from '../lib/league-action.mjs';

test('auth returns preserve invite, map and matching trade destinations only',()=>{
 const link=(route,hash='')=>signInDestination(route,hash);
 assert.equal(link({view:'leagues',invite:'001234'}),'/?view=leagues&invite=001234');
 assert.equal(link({view:'leagues',invite:'12345a'}),'/?view=leagues');
 assert.equal(link({view:'map',bird:'a&redirect_url=bad'},'#access_token=secret'),'/?view=map&bird=a%26redirect_url%3Dbad');
 assert.equal(link({view:'leagues',league:'a'},'#proposal=b:trade:1'),'/?view=leagues&league=a');
 assert.equal(link({view:'leagues',league:'a'},'#proposal=a:trade:1&code=secret'),'/?view=leagues&league=a#proposal=a%3Atrade%3A1');
});

test('a delayed league action never gets sent under another session',async()=>{
 let active=true,finish,writes=0;
 const token=scopedToken(()=>new Promise(resolve=>finish=resolve),()=>active);
 const action=submitLeagueAction(token,{action:'pick'},()=>{writes++;});
 active=false;finish('other-session');
 await assert.rejects(action,/session is not ready/);
 assert.equal(await token(),null);
 assert.equal(writes,0);
});

test('a stalled token cannot dispatch an action after the deadline',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let finish,writes=0;
 const token=scopedToken(()=>new Promise(resolve=>finish=resolve),()=>true);
 const action=submitLeagueAction(token,{action:'join'},()=>{writes++;});
 t.mock.timers.tick(10000);
 await assert.rejects(action,/session is not ready/);
 finish('late');
 await settle();
 assert.equal(writes,0);
});

const settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t){
 t.mock.timers.enable({apis:['setTimeout','setInterval','Date']});
 const win=Object.assign(new EventTarget(),{navigator:{onLine:true}});
 const doc=Object.assign(new EventTarget(),{visibilityState:'visible'});
 const attempts=[],states=[];
 let reads=0;
 const task=watchSession({win,doc,verify:()=>new Promise(resolve=>attempts.push(resolve)),
  refresh:()=>reads++,failed:value=>states.push(value)});
 t.after(task.stop);
 function show(visible){
  doc.visibilityState=visible?'visible':'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
 }
 function emit(type,persisted=false){
  win.dispatchEvent(Object.assign(new Event(type),{persisted}));
 }
 return {task,win,attempts,states,show,emit,reads:()=>reads,tick:ms=>t.mock.timers.tick(ms)};
}

test('hidden and offline checks wait, coalesce on resume and ignore stale results',async t=>{
 const f=fixture(t);
 f.emit('pageshow');f.show(false);f.tick(60000);f.emit('focus');await settle();
 assert.equal(f.reads(),0);assert.equal(f.attempts.length,0);
 f.show(true);f.emit('pageshow',true);f.emit('focus');await settle();
 assert.equal(f.attempts.length,1);
 f.win.navigator.onLine=false;f.emit('offline');f.attempts[0](true);await settle();
 f.tick(60000);assert.equal(f.reads(),0);
 f.win.navigator.onLine=true;f.emit('online');f.emit('focus');await settle();
 f.attempts[1](true);await settle();
 assert.equal(f.reads(),1);assert.deepEqual(f.states,[false]);
 f.emit('pagehide');f.emit('pageshow',true);await settle();
 f.task.stop();f.attempts[2](true);f.emit('focus');f.tick(60000);await settle();
 assert.equal(f.reads(),1);assert.equal(f.attempts.length,3);
});

test('stalled session verification has one bounded retry and manual recovery',async t=>{
 const f=fixture(t);
 f.emit('pageshow',true);await settle();f.tick(10000);f.tick(3000);await settle();
 assert.equal(f.attempts.length,2);
 f.attempts[1](null);await settle();f.tick(60000);await settle();
 assert.deepEqual(f.states,[true]);assert.equal(f.attempts.length,2);
 f.attempts[0](true);await settle();assert.deepEqual(f.states,[true]);
 f.task.retry();await settle();f.attempts[2](true);await settle();
 assert.deepEqual(f.states,[true,false]);
});

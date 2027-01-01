import {test} from 'node:test';
import assert from 'node:assert/strict';
import {statisticsVersion} from '../lib/statistics-queue.mjs';
import {timerDecision} from '../lib/sync-timer.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';
const now=Date.parse('2026-11-04T17:10:00Z'),slot=syncPolicy(now).slot;
const sources=["24442409","21231406","76367850","212096177","173641633","864730855","4809963363","247772625","8740141174","8739749420","8702046608","8739832651","3883692006","1176017658","8732924035","927364554","2204484313"].map(studyId=>({studyId,lastSuccessSlot:slot}));
const base={now,slot,sources,state:{lastAcceptedAt:'2026-11-04T16:00:00Z'},runs:[]};
test('skip current sources; bootstrap a new timer once',()=>{assert.equal(timerDecision(base),'current');assert.equal(timerDecision({...base,state:{}}),'dispatch');});
test('one overdue study is enough to dispatch',()=>assert.equal(timerDecision({...base,sources:sources.slice(1)}),'dispatch'));
test('queued and active workflows prevent duplicate dispatches',()=>{for(const status of ['queued','in_progress','waiting','requested'])assert.equal(timerDecision({...base,runs:[{status}]}),'running');});
test('ambiguous dispatch is rate limited and capped per slot',()=>{assert.equal(timerDecision({...base,state:{lastDispatchAt:new Date(now-1000).toISOString()}}),'cooldown');assert.equal(timerDecision({...base,sources:[],state:{slot,attempts:3}}),'retry-limit');assert.equal(timerDecision({...base,sources:[],state:{slot:'older',attempts:3}}),'dispatch');});
test('retry history failure even when position imports succeeded, but not an older failure',()=>{const failed={status:'completed',conclusion:'failure',created_at:new Date(now-60000).toISOString()};assert.equal(timerDecision({...base,runs:[failed]}),'dispatch');assert.equal(timerDecision({...base,runs:[{...failed,created_at:'2026-11-03T12:00:00Z'}]}),'current');});
test('seasonal slots are two-hourly in season and six-hourly outside it',()=>{assert.equal(syncPolicy(Date.parse('2027-01-16T14:00:00Z')).intervalHours,2);assert.equal(syncPolicy(now).intervalHours,6);});

import {DatabaseSync} from 'node:sqlite';
import {runSyncTimer} from '../lib/sync-timer.mjs';
import {maintenanceSample} from '../lib/maintenance-sample.mjs';
function fixture(){const sql=new DatabaseSync(':memory:');sql.exec('CREATE TABLE sync_state(id TEXT PRIMARY KEY,payload TEXT NOT NULL);CREATE TABLE birds(id TEXT PRIMARY KEY,payload TEXT);CREATE TABLE history_state(bird_id TEXT PRIMARY KEY,payload TEXT)');const db={prepare(q){return {bind(...args){return {run:async()=>({meta:{changes:sql.prepare(q).run(...args).changes}}),all:async()=>({results:sql.prepare(q).all(...args)}),first:async()=>sql.prepare(q).get(...args)}},all:async()=>({results:sql.prepare(q).all()})}}};return {sql,env:{DB:db,SYNC_ENABLED:'true',GITHUB_SYNC_TOKEN:'github_pat_test_only'}};}
test('timer persists accepted dispatch, safely skips overlapping invocation and cooldown',async()=>{
 const {sql,env}=fixture();let sends=0;
 const fetcher=async(url,options)=>{
  if(options.method==='POST'){
   sends++;
   assert.deepEqual(JSON.parse(options.body),{ref:'main',inputs:{timer_triggered:true,timer_dispatch:new Date(now).toISOString()}});
   return new Response(null,{status:204});
  }
  return Response.json({workflow_runs:[]});
 };
 const results=await Promise.all([runSyncTimer(env,{now,fetcher}),runSyncTimer(env,{now,fetcher})]);
 assert.equal(sends,1);assert.ok(results.some(r=>r.status==='locked'));
 assert.equal((await runSyncTimer(env,{now:now+60000,fetcher})).status,'cooldown');sql.close();
});
test('missing token leaves a diagnostic without dispatching',async()=>{const {sql,env}=fixture();delete env.GITHUB_SYNC_TOKEN;assert.equal((await runSyncTimer(env,{now,fetcher:()=>{throw Error('must not fetch')}})).status,'token-required');sql.close();});

test('a lost dispatch does not renumber later observations or change the retry limit',async t=>{
 const {sql,env}=fixture();
 t.after(()=>sql.close());
 const start=Date.parse('2027-06-24T04:11:34Z');
 let calls=0,dispatch;
 const fetcher=async(url,opt)=>{
  if(opt.method!=='POST')return Response.json({workflow_runs:[]});
  dispatch=JSON.parse(opt.body).inputs.timer_dispatch;
  if(++calls===1)throw new TypeError('simulated interruption');
  return new Response(null,{status:204});
 };
 const sample=time=>maintenanceSample(env.DB,{scheduled:true,observeDispatch:dispatch},time,[],true);
 await assert.rejects(runSyncTimer(env,{now:start,fetcher}),/at dispatch/);
 assert.equal(await sample(start+1000),undefined);
 for(const attempt of [2,3]){
  const time=start+(attempt-1)*30*60000;
  assert.equal((await runSyncTimer(env,{now:time,fetcher})).status,'dispatched');
  assert.equal((await sample(time+1000)).timerAttempt,attempt);
 }
 assert.equal((await runSyncTimer(env,{now:start+90*60000,fetcher})).status,'retry-limit');
 assert.equal(calls,3);
});

test('real timer SQL resumes a successful partial history run and stops when caught up',async()=>{
 const {sql,env}=fixture();
 for(const source of sources)sql.prepare('INSERT INTO sync_state VALUES(?,?)').run('study:'+source.studyId,JSON.stringify(source));
 sql.prepare('INSERT INTO sync_state VALUES(?,?)').run('cloudflare-sync-timer',JSON.stringify({...base.state,slot,attempts:0}));
 sql.prepare('INSERT INTO birds VALUES(?,?)').run('fixture','{}');
 sql.prepare('INSERT INTO history_state VALUES(?,?)').run('fixture',JSON.stringify({complete:true,slot:'old'}));
 let sends=0;const fetcher=async(_url,options)=>{if(options.method==='POST'){sends++;return new Response(null,{status:204});}return Response.json({workflow_runs:[{status:'completed',conclusion:'success'}]});};
 assert.equal((await runSyncTimer(env,{now,fetcher})).status,'dispatched');assert.equal(sends,1);
 sql.prepare('UPDATE history_state SET payload=?').run(JSON.stringify({complete:true,slot}));
 // A completed history with an unpublished ranking still needs continuation.
 assert.equal((await runSyncTimer(env,{now:now+31*60000,fetcher})).status,'dispatched');
 sql.prepare('INSERT INTO sync_state VALUES(?,?)').run('ranking:fixture',JSON.stringify({statisticsVersion,ranking:{pendingYears:0}}));
 assert.equal((await runSyncTimer(env,{now:now+62*60000,fetcher})).status,'current');
 sql.prepare('INSERT INTO sync_state VALUES(?,?)').run('race-work-pending','{}');
 assert.equal((await runSyncTimer(env,{now:now+63*60000,fetcher})).status,'dispatched');
 assert.equal((await runSyncTimer(env,{now:now+94*60000,fetcher})).status,'retry-limit');
 assert.equal(sends,3);sql.close();
});
test('GitHub rejection is recorded and the lease released without retaining token',async()=>{const {sql,env}=fixture();await assert.rejects(runSyncTimer(env,{now,fetcher:async()=>new Response(null,{status:401})}),/github-http-401/);const payload=sql.prepare('SELECT payload FROM sync_state').get().payload;assert.equal(JSON.parse(payload).leaseUntil,0);assert.ok(!payload.includes(env.GITHUB_SYNC_TOKEN));sql.close();});

test('trim terminal newline from secret before building Authorization header',async()=>{const {sql,env}=fixture();env.GITHUB_SYNC_TOKEN+='\r\n';let header;await runSyncTimer(env,{now,fetcher:async(_url,options)=>{header=options.headers.Authorization;return options.method==='POST'?new Response(null,{status:204}):Response.json({workflow_runs:[]});}});assert.equal(header,'Bearer github_pat_test_only');sql.close();});

test('redirects are not followed and are recorded as failures',async()=>{const {sql,env}=fixture();await assert.rejects(runSyncTimer(env,{now,fetcher:async(_url,options)=>{assert.equal(options.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://different.example/'}});}}),/github-http-302/);assert.equal(JSON.parse(sql.prepare('SELECT payload FROM sync_state').get().payload).failureStage,'list-runs');sql.close();});

test('race timer separates live slots from completed and unfinished maintenance',async()=>{
 const {sql,env}=fixture();
 const at=hour=>Date.parse('2027-02-01T05:11:00Z')+hour*3600000;
 const update=(id,value)=>sql.prepare('INSERT OR REPLACE INTO sync_state VALUES(?,?)').run(id,JSON.stringify(value));
 const live=hour=>sources.forEach(s=>update('study:'+s.studyId,{lastSuccessSlot:syncPolicy(at(hour)).slot}));
 const maintenance=syncPolicy(at(0)).maintenanceSlot;
 update('cloudflare-sync-timer',base.state);
 sql.prepare('INSERT INTO birds VALUES(?,?)').run('bird','{}');
 const history=slot=>sql.prepare('INSERT OR REPLACE INTO history_state VALUES(?,?)').run('bird',JSON.stringify({slot}));
 history(maintenance);
 update('ranking:bird',{statisticsVersion,ranking:{pendingYears:0}});
 let sends=0;
 const fetcher=async(_,options)=>{
  if(options.method==='POST'){sends++;return new Response(null,{status:204});}
  return Response.json({workflow_runs:[]});
 };
 const tick=async h=>(await runSyncTimer(env,{now:at(h),fetcher})).status;
 live(0);
 assert.equal(await tick(1),'current');
 assert.equal(await tick(2),'dispatched');
 live(2);
 assert.equal(await tick(3),'current');
 history('old');
 assert.equal(await tick(3.1),'dispatched','unfinished history still resumes');
 history(maintenance);
 update('ranking:bird',{});
 live(4);
 assert.equal(await tick(4),'dispatched','resume missing statistics');
 update('ranking:bird',{statisticsVersion,ranking:{pendingYears:0},validUntil:at(4.9)});
 update('history-maintenance',{slot:maintenance,version:statisticsVersion});
 assert.equal(await tick(5),'current','sealed maintenance waits for next window');
 update('race-work-pending',{remaining:1});
 assert.equal(await tick(5.1),'dispatched','live race work can always resume');
 sql.exec("DELETE FROM sync_state WHERE id='race-work-pending'");
 live(6);
 assert.equal(await tick(6),'dispatched','new six-hour history queue is due');
 assert.equal(sends,5);
 sql.close();
});

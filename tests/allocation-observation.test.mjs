import test from 'node:test';
import assert from 'node:assert/strict';
import {observe,summaries,review} from '../scripts/allocation-observation.mjs';
import {estimateWork} from '../scripts/maintenance-estimate.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {recommendation} from '../scripts/allocation-policy.mjs';
import {timerDecision} from '../lib/sync-timer.mjs';

const minute=60000;
function fixture(when='2027-06-24T16:11:36Z'){
 const tick=Date.parse(when);
 function make(offset){
  const time=tick+offset*minute;
  const targetSlot=syncPolicy(time).maintenanceSlot;
  return {databaseId:1000+offset,event:'workflow_dispatch',displayTitle:'Sync approved studies (Cloudflare timer)',
   attempt:1,conclusion:'success',createdAt:new Date(time).toISOString(),stages:{
    allocation:{status:'allocation-queue-summary',timerAttempt:1,dispatchMs:time,sampledAt:time+1444000,
     histories:191,statistics:80,possibleUpdates:111,backfills:0,estimatedSeconds:4011,applied:false},
    studies:{status:'studies-queue-summary',queued:17,completed:17,remaining:0,reason:'complete',elapsedSeconds:210,workflowSeconds:235},
    race:{status:'race-queue-summary',queued:80,completed:60,remaining:20,fresh:40,cached:20,failedChecks:0,
     workflowStartMs:time+3000,liveOnly:true,reason:'budget',workflowSeconds:1440,elapsedSeconds:1200},
    history:{status:'history-queue-summary',targetSlot,queued:191,completed:170,remaining:21,reason:'budget',elapsedSeconds:1290,workflowSeconds:2730},
    statistics:{status:'statistics-queue-summary',targetSlot,queued:80,completed:80,remaining:0,reason:'complete',elapsedSeconds:600,workflowSeconds:3330}
   }};
 }
 return {run:make(0),prior:[make(-120)],make};
}
test('prospective estimate ignores later maintenance duration and completion counts',()=>{
 const {run,prior}=fixture(),before=structuredClone({run,prior});
 const out=observe(run,prior);
 assert.equal(out.action,'would-yield');
 assert.equal(out.applied,false);
 assert.equal(out.estimatedRaceSeconds,600);
 assert.equal(out.estimatedMaintenanceSeconds,191*21);
 assert.equal(out.cutoffUtc,'2027-06-24T16:37:36.000Z');
 assert.equal(out.observedSecondsPastCutoff,1773);
 assert.deepEqual({run,prior},before);
 Object.assign(run.stages.history,{completed:191,remaining:0});
 run.stages.statistics.workflowSeconds=2800;
 assert.equal(observe(run,prior).estimatedMaintenanceSeconds,out.estimatedMaintenanceSeconds);
 assert.equal(observe(run,prior).cutoffUtc,out.cutoffUtc);
});
test('aggregate logs tolerate GitHub prefixes and omit private details',()=>{
 const {run,prior}=fixture();
 const log=Object.values(run.stages).map(q=>'sync\tstep\t2027-06-24T16:18:30Z '+JSON.stringify({...q,private:'secret'})).join('\r\n');
 run.stages=summaries('private error\n'+log);
 const out=observe(run,prior);
 assert.equal(out.action,'would-yield');
 assert.ok(!JSON.stringify(out).includes('secret'));
 assert.deepEqual(summaries(log+'\n'+log),{});
 assert.deepEqual(summaries('{"status":"race-queue-summary",bad}'),{});
});
test('nonstandard, stale, incomplete and failed samples do not recommend yielding',()=>{
 for(const [reason,patch] of [
  ['missing-race-data',r=>delete r.stages.race.fresh],
  ['studies-uncertain',r=>delete r.stages.studies],
  ['studies-uncertain',r=>r.stages.studies.reason='budget'],
  ['studies-uncertain',r=>r.stages.studies.workflowSeconds=300],
  ['missing-race-data',r=>r.stages.race.cached=21],
  ['invalid-start',r=>r.stages.race.workflowStartMs+=61*minute],
  ['missing-maintenance-data',r=>delete r.stages.history],
  ['failed-or-incomplete-run',r=>r.stages.race.failedChecks=1],
  ['failed-or-incomplete-run',r=>r.stages.history.reason='failure'],
  ['failed-or-incomplete-run',r=>r.conclusion='failure'],
  ['nonstandard-run',r=>r.event='schedule'],
  ['nonstandard-run',r=>r.attempt=2],
  ['window-changed',r=>r.stages.statistics.targetSlot='other'],
  ['unsupported-queue',r=>r.stages.race.liveOnly=false],
  ['no-rate',r=>Object.assign(r.stages.race,{fresh:0,cached:60})],
  ['race-current',r=>Object.assign(r.stages.race,{queued:60,remaining:0,reason:'complete'})]
 ]){
  const {run,prior}=fixture();patch(run);
  const result=observe(run,prior);
  assert.equal(result.reason,reason);assert.equal(result.action,'keep');
 }
});
test('timer ordinal survives missing workflows and unrelated manual runs',()=>{
 const {run,prior,make}=fixture('2027-06-24T17:11:36Z');
 run.stages.allocation.timerAttempt=3;
 assert.equal(observe(run,[]).reason,'last-attempt');
 run.stages.allocation.timerAttempt=2;
 assert.equal(observe(run,[...prior,{...make(-30),event:'schedule'}]).timerAttempt,2);
 assert.equal(observe(run,[]).reason,'startup-uncertain');
 prior[0].stages.race.workflowStartMs+=6*minute;
 assert.equal(observe(run,prior).reason,'startup-uncertain');
 assert.equal(observe(run,[make(-780)]).reason,'startup-uncertain');
});

test('missing, stale and contradictory samples cannot suggest yielding',()=>{
 for(const patch of [undefined,{timerAttempt:0},{timerAttempt:4},{dispatchMs:1},{applied:true},
  {histories:190},{statistics:-1},{possibleUpdates:192},{backfills:1},{sampledAt:1},{estimatedSeconds:99}]){
  const {run,prior}=fixture();
  if(patch)Object.assign(run.stages.allocation,patch);else delete run.stages.allocation;
  const report=observe(run,prior);
  assert.equal(report.action,'keep');assert.equal(report.applied,false);
 }
 const {run,prior}=fixture();
 run.stages.allocation.dispatchMs-=2000;
 assert.equal(observe(run,prior).startupSeconds,5);
 delete prior[0].stages.allocation;
 assert.equal(observe(run,prior).reason,'startup-uncertain');
 assert.equal(estimateWork({histories:3,statistics:2,possibleUpdates:2,backfills:0}),73);
 assert.equal(estimateWork({histories:3,statistics:2,possibleUpdates:0,backfills:0}),undefined);
});
test('Eastern windows protect off-season, spring forward and late maintenance',()=>{
 for(const [time,reason] of [['2026-12-27T17:11:36Z','off-season'],['2027-03-14T06:41:36Z','window-changed'],
  ['2027-06-24T15:11:36Z','maintenance-reserve']]){
  const {run,prior}=fixture(time);
  assert.equal(observe(run,prior).reason,reason);
 }
});

test('review reads only relevant logs, never reports raw log or fetch errors',()=>{
 const {run,make}=fixture();
 const jobs=[run,...[1,2,3,4].map(i=>make(-120*i))];
 const runs=jobs.map(({stages,...r})=>({...r,status:'completed'}));
 const calls=[];
 function load(id){
  calls.push(id);
  return Object.values(jobs.find(j=>j.databaseId===id).stages).map(x=>JSON.stringify(x)).join('\n');
 }
 assert.equal(review(runs,'1000',load).action,'would-yield');
 assert.deepEqual(calls,[1000,880,760,640]);
 const unavailable=review(runs,undefined,()=>{throw Error('secret');});
 assert.equal(unavailable.reason,'missing-race-data');
 assert.ok(!JSON.stringify(unavailable).includes('secret'));
 assert.throws(()=>review(runs,'1',load));
 run.stages.race.remaining=0;run.stages.race.queued=60;
 calls.length=0;
 assert.equal(review(runs,undefined,load).reason,'race-current');
 assert.deepEqual(calls,[1000]);
});

test('cutoffs leave cleanup room and allow one missed check before verification',()=>{
 const inputs={studiesComplete:true,recentDelays:[0,0],tick:0,origin:0,now:24*minute,attempt:1,
  remaining:20,reason:'budget',failed:false,fresh:40,elapsed:20*minute,work:50*minute,
  raceEnd:120*minute,windowEnd:360*minute};
 const check=patch=>recommendation({...inputs,...patch});
 assert.equal(check({}).cutoff,26*minute);
 assert.equal(check({now:27*minute}).cutoff,41*minute);
 assert.equal(check({raceEnd:56*minute}).cutoff,26*minute);
 assert.equal(check({raceEnd:56*minute-1}).reason,'insufficient-time');
 assert.equal(check({raceEnd:57*minute,recentDelays:[0,2*minute]}).reason,'insufficient-time');
 assert.equal(check({recentDelays:[0,2*minute+1]}).reason,'startup-uncertain');
 assert.equal(check({recentDelays:[0,NaN]}).reason,'startup-uncertain');
 assert.equal(check({attempt:2,remaining:41}).reason,'insufficient-time');
 assert.equal(check({remaining:60,raceEnd:86*minute-1}).reason,'insufficient-time');
 assert.equal(check({remaining:60,raceEnd:86*minute}).cutoff,26*minute);
 assert.equal(check({now:NaN}).reason,'invalid-timing');
 assert.equal(check({work:minute}).reason,'no-overlap');
});

test('an in-flight item and late cleanup can skip a check without consuming an attempt',()=>{
 const {run,prior}=fixture();
 const tick=Date.parse(run.createdAt),slot=syncPolicy(tick).slot;
 const report=observe(run,prior);
 assert.equal(report.applied,false);
 const cutoff=Date.parse(report.cutoffUtc);
 const state={slot,attempts:1,lastDispatchAt:run.createdAt};
 const decide=(minutes,cleanup)=>{
  const now=tick+minutes*minute;
  const busyUntil=cutoff+11000+cleanup*minute;
  return timerDecision({now,slot,state,sources:[],otherPending:true,
   runs:now<busyUntil?[{status:'in_progress'}]:[]});
 };
 assert.equal(decide(30,3),'dispatch');
 assert.equal(decide(30,5),'running');
 assert.equal(decide(45,5),'dispatch');
 assert.equal(state.attempts,1);
});

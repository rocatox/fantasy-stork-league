import test from 'node:test';
import assert from 'node:assert/strict';
import {observe,summaries,review} from '../scripts/allocation-observation.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';

const minute=60000;
function fixture(when='2027-06-24T16:11:36Z'){
 const tick=Date.parse(when);
 function make(offset){
  const time=tick+offset*minute;
  const targetSlot=syncPolicy(time).maintenanceSlot;
  return {databaseId:1000+offset,event:'workflow_dispatch',displayTitle:'Sync approved studies (Cloudflare timer)',
   attempt:1,conclusion:'success',createdAt:new Date(time).toISOString(),stages:{
    race:{status:'race-queue-summary',queued:80,completed:60,remaining:20,fresh:40,cached:20,failedChecks:0,
     workflowStartMs:time+3000,liveOnly:true,reason:'budget',workflowSeconds:1440,elapsedSeconds:1200},
    history:{status:'history-queue-summary',targetSlot,queued:191,completed:170,remaining:21,reason:'budget',elapsedSeconds:1290,workflowSeconds:2730},
    statistics:{status:'statistics-queue-summary',targetSlot,queued:80,completed:80,remaining:0,reason:'complete',elapsedSeconds:600,workflowSeconds:3330}
   }};
 }
 return {run:make(0),prior:[make(-120)],make};
}
test('retrospective advice counts new commits only and leaves completed work untouched',()=>{
 const {run,prior}=fixture(),before=structuredClone({run,prior});
 const out=observe(run,prior);
 assert.equal(out.action,'would-yield');
 assert.equal(out.applied,false);
 assert.equal(out.estimatedRaceSeconds,600);
 assert.equal(out.estimatedMaintenanceSeconds,1890+21*21);
 assert.equal(out.cutoffUtc,'2027-06-24T16:39:36.000Z');
 assert.equal(out.observedSecondsPastCutoff,1653);
 assert.deepEqual({run,prior},before);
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
test('timer ordinal excludes earlier slots and protects final attempts and uncertain timing',()=>{
 const {run,prior,make}=fixture('2027-06-24T17:11:36Z');
 assert.equal(observe(run,[...prior,make(-30)]).estimatedAttempt,2);
 assert.equal(observe(run,[...prior,make(-30),make(-60)]).reason,'last-attempt');
 assert.equal(observe(run,[]).reason,'ambiguous-attempt');
 assert.equal(observe(run,[...prior,{...make(-30),event:'schedule'}]).reason,'ambiguous-attempt');
 prior[0].stages.race.workflowStartMs+=6*minute;
 assert.equal(observe(run,prior).reason,'startup-uncertain');
 assert.equal(observe(run,[make(-780)]).reason,'startup-uncertain');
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

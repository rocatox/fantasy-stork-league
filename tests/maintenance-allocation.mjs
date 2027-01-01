// Rehearsal only. All deadlines use the fixture's virtual clock.
import assert from 'node:assert/strict';
import {adaptive} from './allocation-baseline.mjs';
import {adaptive as guarded} from '../scripts/allocation-policy.mjs';
const minute=60000;
const current=()=>Infinity;
const fixed=({remaining,attempt,origin})=>remaining&&attempt<3?origin+27*minute:Infinity;

function checkPolicy(){
 const base={recentDelays:[0,0],tick:0,origin:0,now:24*minute,attempt:1,remaining:20,reason:'budget',
  failed:false,fresh:40,elapsed:20*minute,work:50*minute,raceEnd:120*minute,windowEnd:360*minute};
 assert.equal(adaptive(base),28*minute);
 assert.equal(adaptive({...base,now:32*minute}),43*minute);
 assert.equal(adaptive({...base,origin:15*minute,now:39*minute,recentDelays:[15*minute,15*minute]}),43*minute);
 for(const change of [{recentDelays:[0]},{recentDelays:[0,6*minute]},{failed:true},{reason:'failure'},{attempt:3},{remaining:0},{fresh:0},
  {remaining:100},{raceEnd:38*minute},{windowEnd:130*minute},{work:minute},
  {now:55*minute},{attempt:2,remaining:50}]){
  assert.equal(adaptive({...base,...change}),Infinity,JSON.stringify(change));
 }
}

export async function compare(replay,log){
 checkPolicy();
 const cases=[{name:'normal'},{name:'slow',slow:true},{name:'delay15',slow:true,delay:15},
  {name:'30s',seconds:30},{name:'60s',seconds:60},{name:'discovery',slow:true,discovery:2490},
  {name:'outage',slow:true,gps:7,delay:15},{name:'delay5',slow:true,delay:5},
  {name:'delay30',slow:true,delay:30},{name:'jitter',slow:true,delay:[0,15,5,0,30,0]},
  {name:'mixed',meta:2,gps:1,slow:true,delay:15}];
 log('birds scenario | current / fixed / adaptive: full windows, healthy misses, max healthy gap, maintenance, runs, minutes, cutoffs');
 for(const n of [44,96,144,191])for(const scenario of cases){
  const results=[];
  for(const policy of [current,fixed,adaptive]){
   const r=await replay(n,{...scenario,policy});
   results.push(r);
  }
  const [baseline,,candidate]=results;
  log([n,scenario.name,...results.map(r=>[r.full,r.misses,r.gap,r.maintenance,r.attempts,r.minutes,r.yields].join(','))].join(' '));
  assert.equal(candidate.maintenance,4);
  assert.ok(candidate.full>=baseline.full);
  assert.ok(candidate.misses<=baseline.misses);
  assert.ok(candidate.gap<=baseline.gap);
  assert.ok(candidate.attempts<=36);
  if(scenario.name==='normal')assert.deepEqual(candidate,baseline);
  if(n===44&&scenario.name==='60s')assert.equal(candidate.full,12);
  if(n===144&&scenario.name==='30s')assert.deepEqual(candidate,baseline);
 }
}

export async function compareSafety(replay,log){
 const {discovery,stop}=await import('./continuation-discovery.mjs');
 const cases=[
  {name:'ordinary'}, {name:'lag',delay:5}, {name:'overrun',delay:5,cleanup:3},
  {name:'miss',missMinutes:[401,761,1121]},
  {name:'miss-late',delay:5,cleanup:3,missMinutes:[416,776,1136]},
  {name:'lost-start',cleanup:3,missMinutes:[371,731,1091]},
  {name:'lost-continuation',cleanup:3,missMinutes:[431,791,1151]},
  {name:'variable',delay:[0,15,5,0,30,0]}, {name:'drift',delay:[0,1,2,1],cleanup:3},
  {name:'spike',delay:[0,0,0,7,0],cleanup:3},
  {name:'outage',delay:15,meta:2,gps:1,cleanup:3}
 ];
 for(const n of [44,96,144])for(const scenario of cases){
  const rows=[];
  for(const policy of [current,adaptive,guarded]){
   const result=await replay(n,{slow:true,discovery:2040,...scenario,policy,
    continuation:{protect:'selective',discovery,stop}});
   rows.push(result);
  }
  log(JSON.stringify([n,scenario.name,...rows]));
  const [baseline,previous,candidate]=rows;
  assert.equal(candidate.maintenance,4);
  assert.equal(candidate.resumed,baseline.resumed);
  assert.equal(candidate.discoveryEnd,baseline.discoveryEnd);
  assert.ok(candidate.full>=baseline.full);
  assert.ok(candidate.misses<=baseline.misses);
  assert.ok(candidate.gap<=baseline.gap);
  assert.ok(candidate.attempts<=36);
  if(scenario.name==='lost-start')assert.ok(candidate.missedDispatches>0);
  if(n===144&&scenario.name==='lost-continuation')assert.ok(candidate.missedDispatches>0);
  if(n===144&&scenario.name==='ordinary')assert.ok(candidate.full>baseline.full);
  if(scenario.name==='overrun'&&n===144){
   assert.ok(previous.full<baseline.full);
  }
 }
}

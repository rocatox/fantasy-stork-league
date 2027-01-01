import {estimateWork} from './maintenance-estimate.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {recommendation} from './allocation-policy.mjs';

const minute=60000;
const timerTitle='Sync approved studies (Cloudflare timer)';
const count=n=>Number.isSafeInteger(n)&&n>=0;
const valid=q=>q&&[q.queued,q.completed,q.remaining,q.elapsedSeconds,q.workflowSeconds].every(count)&&
 q.completed+q.remaining===q.queued&&q.elapsedSeconds<=q.workflowSeconds&&q.workflowSeconds<=3600;
const timer=r=>r.event==='workflow_dispatch'&&r.displayTitle===timerTitle&&r.attempt===1;

// Only accept runner summary lines. Never copy arbitrary fields into the report.
export function summaries(log){
 const stages={};
 for(const line of log.split(/\r?\n/)){
  const match=line.match(/(?:^|\s)(\{"status":"(allocation|studies|race|history|statistics)-queue-summary",.*\})$/);
  if(!match)continue;
  const stage=match[2];
  if(stages[stage])return {};
  try{stages[stage]=JSON.parse(match[1]);}catch{return {};}
 }
 return stages;
}

// Use Eastern boundaries even on the spring clock change.
function boundary(time,key){
 const initial=syncPolicy(time)[key];
 let end=time-time%minute;
 do{end+=minute;}while(syncPolicy(end)[key]===initial);
 return end;
}

// Only the authenticated queue's pre-work snapshot supplies the estimate.
// GitHub's creation time is rounded to seconds and may lag dispatch.
function dispatch(run){
 const sample=run.stages?.allocation,created=Date.parse(run.createdAt);
 const start=run.stages?.race?.workflowStartMs;
 if(!timer(run)||!sample||sample.applied!==false||![1,2,3].includes(sample.timerAttempt)||
    ![sample.dispatchMs,sample.sampledAt,start,created].every(count))return;
 const tick=sample.dispatchMs;
 if(tick>created+1000||created>start||start<tick||start-tick>60*minute||
    sample.sampledAt<start||sample.sampledAt-start>60*minute||
    syncPolicy(tick).slot!==syncPolicy(sample.sampledAt).slot)return;
 return tick;
}

export function observe(run,runs){
 const report={status:'allocation-observation',run:run.databaseId,action:'keep',applied:false};
 const keep=reason=>({...report,reason});
 const {race:r,history:h,statistics:s}=run.stages??{};
 if(!valid(r)||![r.fresh,r.cached,r.failedChecks,r.workflowStartMs].every(count)||
    r.cached+r.fresh!==r.completed||r.failedChecks>r.remaining)return keep('missing-race-data');
 const origin=r.workflowStartMs,verified=dispatch(run),tick=verified??Date.parse(run.createdAt),now=origin+r.workflowSeconds*1000;
 if(!Number.isFinite(tick)||origin<tick||origin-tick>60*minute)return keep('invalid-start');
 const policy=syncPolicy(tick);
 Object.assign(report,{fresh:r.fresh,cached:r.cached,remaining:r.remaining,failed:r.failedChecks,
  startupSeconds:Math.round((origin-tick)/1000),raceSeconds:r.elapsedSeconds,
  estimatedRaceSeconds:r.fresh?Math.ceil(r.remaining*r.elapsedSeconds/r.fresh):null});
 if(!valid(h)||!valid(s)||h.workflowSeconds<r.workflowSeconds||s.workflowSeconds<h.workflowSeconds)
  return keep('missing-maintenance-data');
 const observed=s.workflowSeconds-r.workflowSeconds;
 const sample=run.stages.allocation;
 const workSeconds=estimateWork(sample);
 Object.assign(report,{historyQueued:h.queued,statisticsQueued:s.queued,historySeconds:h.elapsedSeconds,statisticsSeconds:s.elapsedSeconds,
  historyLeft:h.remaining,
  statisticsLeft:s.remaining,observedMaintenanceSeconds:observed});
 if(verified!==undefined)report.timerAttempt=sample.timerAttempt;
 const validSample=verified!==undefined&&workSeconds!==undefined&&sample.estimatedSeconds===workSeconds&&sample.histories===h.queued&&
  sample.sampledAt>=now-1000&&sample.sampledAt<=now+minute&&sample.sampledAt<=origin+h.workflowSeconds*1000+1000;
 if(validSample)Object.assign(report,{estimatedMaintenanceSeconds:workSeconds,backfills:sample.backfills,
  initialStatistics:sample.statistics,possibleUpdates:sample.possibleUpdates});
 if(!timer(run))return keep('nonstandard-run');
 if(r.failedChecks||run.conclusion!=='success'||![h,s].every(q=>['complete','current','budget'].includes(q.reason)))
  return keep('failed-or-incomplete-run');
 if(!policy.racing)return keep('off-season');
 if(!r.remaining)return keep('race-current');
 if(r.liveOnly!==true||r.reason!=='budget'||!r.elapsedSeconds)return keep('unsupported-queue');
 if(syncPolicy(now).slot!==policy.slot||[h,s].some(q=>q.targetSlot!==policy.maintenanceSlot))
  return keep('window-changed');
 if(verified===undefined)return keep('unverified-attempt');
 if(!validSample)return keep('invalid-workload');
 if(sample.backfills)return keep('backfill');
 const attempt=sample.timerAttempt;
 const prior=runs.filter(x=>x.databaseId!==run.databaseId&&Date.parse(x.createdAt)<tick).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
 const recentDelays=[origin-tick];
 for(const x of prior){
  if(!timer(x))continue;
  const created=dispatch(x),start=x.stages?.race?.workflowStartMs;
  if(created===undefined||created>=tick||tick-created>12*60*minute||start>tick)break;
  recentDelays.push(start-created);
  if(recentDelays.length===4)break;
 }
 Object.assign(report,{startSamples:recentDelays.length,
  startupSpreadSeconds:Math.round((Math.max(...recentDelays)-Math.min(...recentDelays))/1000)});
 const studies=run.stages.studies;
 const studiesComplete=valid(studies)&&studies.reason==='complete'&&studies.remaining===0&&
  studies.workflowSeconds<=r.workflowSeconds-r.elapsedSeconds+1;
 const result=recommendation({recentDelays,tick,origin,now:Math.max(now,sample.sampledAt),attempt,remaining:r.remaining,studiesComplete,
  reason:r.reason,failed:false,fresh:r.fresh,elapsed:r.elapsedSeconds*1000,work:workSeconds*1000,
  raceEnd:boundary(tick,'slot'),windowEnd:boundary(tick,'maintenanceSlot')});
 if(!result.cutoff)return keep(result.reason);
 return {...report,action:'would-yield',reason:result.reason,cutoffUtc:new Date(result.cutoff).toISOString(),
  observedSecondsPastCutoff:Math.max(0,Math.round((origin+s.workflowSeconds*1000-result.cutoff)/1000))};
}

// Fetch only the selected job and, if needed, up to three earlier timer samples.
export function review(runs,id,readLog){
 const completed=runs.filter(r=>r.status==='completed');
 const selected=id?completed.find(r=>String(r.databaseId)===id):completed[0];
 if(!selected)throw Error('No completed run');
 function load(run){
  try{return {...run,stages:summaries(readLog(run.databaseId))};}
  catch{return {...run,stages:{}};}
 }
 const sample=load(selected);
 const initial=observe(sample,runs);
 if(initial.reason!=='startup-uncertain')return initial;
 const prior=runs.filter(r=>Date.parse(r.createdAt)<Date.parse(selected.createdAt)&&timer(r))
  .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,3);
 const samples=prior.map(load);
 return observe(sample,runs.map(r=>samples.find(x=>x.databaseId===r.databaseId)??r));
}

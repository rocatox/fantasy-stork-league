import {STUDY_IDS} from './operational-policy.mjs';
import {syncPolicy,maintenanceSlotFor} from './sync-policy.mjs';

const failures=new Set(['failure','cancelled','timed_out','action_required','startup_failure']);
const stages=new Map([
 ['Sync and discover approved storks','Study import failed'],
 ['Reconcile arrivals and league standings','Race reconciliation failed'],
 ['Update history for eligible and research storks','History update failed'],
 ['Update historical migration statistics','Statistics update failed'],
 ['Check free-plan storage and email capacity','Capacity check failed']
]);

// Only fixed categories enter owner mail. Never fetch workflow logs or relay error strings.
export function failureCause(run,steps=[]){
 if(run.conclusion==='timed_out')return 'Workflow timed out';
 if(run.conclusion==='cancelled')return 'Workflow cancelled or timed out';
 if(run.conclusion==='action_required')return 'GitHub requires approval';
 const causes=[];
 for(const step of steps){
  if(step.conclusion==='failure'&&stages.has(step.name))causes.push(stages.get(step.name));
  const detail=/^Sync diagnostic ((?:Movebank|Snapshot) HTTP [45]\d\d|Movebank connection failed|Movebank timeout|Study download deadline|Study access review|Persistent statistics lock)$/.exec(step.name);
  if(detail&&step.conclusion==='success')causes.push(detail[1]);
 }
 return causes.join(', ')||'Sync workflow failed';
}

export function completedRuns(runs){
 if(!Array.isArray(runs))throw Error('Invalid run list');
 return runs.filter(r=>r.status==='completed'&&(failures.has(r.conclusion)||r.conclusion==='success')).map(r=>{
  const ended=Date.parse(r.updated_at),started=Date.parse(r.created_at);
  if(!Number.isSafeInteger(r.id)||!Number.isFinite(started)||!(ended>=started))throw Error('Invalid sync run');
  return {id:r.id,ended,slot:syncPolicy(started).slot,conclusion:r.conclusion,
   automatic:r.event==='schedule'||r.display_title==='Sync approved studies (Cloudflare timer)'};
 }).sort((a,b)=>a.ended-b.ended||a.id-b.id);
}

// First observation establishes a baseline. A later poll can see both a failure
// and its successful retry. Keep one incident until the queues actually drain.
export function observeRuns(previous,runs){
 const state={...previous};
 for(const run of runs){
  if(previous&&(run.ended>previous.through||(run.ended===previous.through&&run.id>previous.id))){
   if(failures.has(run.conclusion)){
    const prior=state.incident;
    state.incident={since:prior?.since??run.ended,count:(prior?.count||0)+1,last:run};
   }else if(state.incident)state.incident={...state.incident,success:run};
  }
  if(!state.through||run.ended>state.through||(run.ended===state.through&&run.id>state.id)){
   state.through=run.ended;
   state.id=run.id;
  }
 }
 return state;
}

export function backlog(sample,slot){
 const {slot:current,maintenanceSlot}=syncPolicy(sample.now);
 const historyTarget=maintenanceSlotFor(slot);
 const covered=(s,from,to)=>typeof s==='string'&&/^\d{4}-\d\d-\d\d:\d\d$/.test(s)&&s>=from&&s<=to;
 const sources=sample.sources.values,history=sample.history.values;
 return {
  studies:STUDY_IDS.filter(id=>sources.some(s=>s.studyId===id&&covered(s.lastSuccessSlot,slot,current))).length,
  histories:history.filter(h=>covered(h.slot,historyTarget,maintenanceSlot)).length,total:history.length,
  statistics:sample.pendingStatistics,race:sample.pendingRace,locks:sample.statistics.blocked
 };
}

function progress(q){
 if(!q)return 'Queue counts unavailable.';
 return [q.studies+'/'+STUDY_IDS.length+' studies current',q.histories+'/'+q.total+' histories current',
  q.statistics+' statistics updates pending',q.race+' race updates pending',q.locks+' statistics locks pending'].join(' · ');
}

function guidance(timer){
 switch(timer){
  case 'running':return 'A sync is running. Check its result before intervening.';
  case 'dispatched':return 'The timer requested another run. Check its result before intervening.';
  case 'cooldown':return 'The timer is cooling down. Check the next automatic attempt.';
  case 'retry-limit':return 'Timer attempts exhausted for this slot. Inspect the failed runs now.';
  case 'disabled':return 'The sync timer is disabled. Check the schedule now.';
  case 'current':return 'The timer sees no work due. Inspect the overdue checks below.';
  default:return 'Automatic retry unconfirmed. Check the timer and workflow now.';
 }
}

export const syncCheck=id=>['sync','history','statistics','race'].includes(id);
export function syncNotices(state,sample,checks,notices,stillAlerted){
 const incident=state.incident;
 const alerts=notices.filter(n=>n.level!=='recovered');
 const slot=incident?.last.slot??syncPolicy(sample.now).slot;
 const q=sample.queuesKnown?backlog(sample,slot):null;
 const minutes=since=>Math.max(0,Math.round((sample.now-since)/60000));
 const context=incident?[
  incident.last.cause||failureCause(incident.last),
  incident.count+' unsuccessful run'+(incident.count===1?'':'s')+' · first failure '+new Date(incident.since).toISOString(),
  'https://github.com/rocatox/fantasy-stork-league/actions/runs/'+incident.last.id
 ]:[];
 const details=['Live slot '+slot.replace(':',' ')+':00 Eastern · maintenance '+maintenanceSlotFor(slot).slice(-2)+':00 Eastern',progress(q)];
 if(alerts.length){
  state.alertSince??=Math.min(...alerts.map(a=>a.abnormalSince??sample.now));
  const level=alerts.some(a=>a.level==='critical')?'critical':alerts[0].level;
  const message=[...context,...details,minutes(incident?.since??state.alertSince)+' min since first '+(incident?'failure':'abnormal check'),
   guidance(sample.timer),...alerts.map(a=>a.message)].join('\n');
  return [{id:'sync',level,message}];
 }
 if(!stillAlerted)delete state.alertSince;
 if(!incident&&notices.some(n=>n.id==='race')){
  return [{id:'sync',level:'recovered',message:[...notices.map(n=>n.message),...details].join('\n')}];
 }
 if(!incident)return notices.map(n=>({...n,message:n.message+'\n'+details.join('\n')}));
 // A green run alone can still leave deferred work. Do not send a partial recovery.
 if(sample.race?.blocked||sample.race?.error||!incident.success||!sample.runsKnown||sample.active||stillAlerted||
    checks.some(c=>c.level!=='ok')||!q||q.studies!==STUDY_IDS.length||!q.total||
    q.histories!==q.total||q.statistics!==0||q.race!==0||q.locks!==0)return [];
 const success=incident.success;
 const elapsed=Math.round((success.ended-incident.since)/60000);
 delete state.incident;
 return [{id:'sync',level:'recovered',automatic:success.automatic,message:[
  success.automatic?'Sync recovered automatically.':'Sync recovered.',
  ...context,...details,'Successful follow-up after '+elapsed+' min. All queues verified clear. No action required.',
  'https://github.com/rocatox/fantasy-stork-league/actions/runs/'+success.id
 ].join('\n')}];
}

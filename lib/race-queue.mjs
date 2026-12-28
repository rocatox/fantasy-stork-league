import {seasonWindow,standings,RACE_VERSION} from './race.mjs';
import {MIGRATION_START_VERSION} from './migration-start.mjs';
import {ARRIVAL_CONTEXT_MS} from './gps-quality.mjs';
import {syncPolicy} from './sync-policy.mjs';

// Apply the same skip rule to unvisited targets when a pass runs out of time.
export function raceTargetCurrent(state,slot,boundaryVersion,force=false){
 return !force&&state?.version===RACE_VERSION&&state.slot===slot&&!state.checkGap&&
  state.migrationStartVersion===MIGRATION_START_VERSION&&state.boundaryVersion===boundaryVersion;
}

// Active races retain the runner's same-slot skip and continuation accounting.
// For older races only a committed check in the current Eastern period counts.
export function raceQueue(leagues,states,now,boundaryVersion,force=false){
 const current=syncPolicy(now),targets=new Map();
 for(const league of leagues){
  const {year,picks,members,size}=league;
  if(league.status!=='ready'||!size||picks.length!==members.length*size)continue;
  const {start,end}=seasonWindow(year);
  if(start>now)continue;
  const results=picks.map(p=>states.get(year+':'+p.birdId)).filter(Boolean);
  const board=now>=end?standings(league,results,now):null;
  const final=board?.status==='complete';
  const priority=!board?0:final?2:1;
  for(const {birdId,individualId} of picks){
   const key=year+':'+birdId,state=states.get(key);
   if(targets.get(key)?.priority<=priority)continue;
   if(board&&!force&&state?.version===RACE_VERSION&&state.boundaryVersion===boundaryVersion&&state.migrationStartVersion===MIGRATION_START_VERSION){
    // Use export start, not commit time. A fetch spanning midnight belongs to yesterday.
    const began=Date.parse(state.startedAt),checked=Date.parse(state.checkedAt);
    if(began>=end&&began<=checked&&checked<=now){
     const last=syncPolicy(began);
     if(!final&&last.maintenanceSlot===current.maintenanceSlot)continue;
     // Require a verification after the 72-hour review, including after a correction.
     if(final&&began>=Date.parse(board.provisionalUntil)){
      const length=now<end+ARRIVAL_CONTEXT_MS?10:7;
      if(last.discoveryDay.slice(0,length)===current.discoveryDay.slice(0,length))continue;
     }
    }
   }
   targets.set(key,{birdId,year,individualId:individualId||null,state:state||null,priority});
  }
 }
 return [...targets.values()];
}

// A failed attempt spent queue time but supplied no fresh evidence.
// Budget deferrals keep their place, including a request cut short at the deadline.
function lastAttempt(target){
 const checked=Date.parse(target.state?.checkedAt);
 return Math.max(Number.isFinite(checked)?checked:0,Number.isSafeInteger(target.failedAt)?target.failedAt:0);
}

export function raceQueueOrder(a,b){
 return (a.priority??0)-(b.priority??0)||lastAttempt(a)-lastAttempt(b);
}

// Prior failures are scheduling hints only. A probe is a normal queued
// verification, never a second download or a substitute for evidence.
export function racePass(targets,availableMs,isCurrent){
 const ordered=[...targets].sort(raceQueueOrder);
 const affected=new Map(),multiple=new Set();
 for(const t of ordered){
  if(t.priority!==0||!Number.isSafeInteger(t.failedAt)||t.failedAt<=0)continue;
  const id=t.study.studyId;
  if(affected.has(id))multiple.add(id);
  affected.set(id,Math.max(affected.get(id)??0,t.failedAt));
 }
 const first=new Map(),healthy=[],untried=[],rest=[],older=[];
 for(const t of ordered){
  if(t.priority!==0){older.push(t);continue;}
  const id=t.study.studyId;
  if(!affected.has(id))healthy.push(t);
  else if(!multiple.has(id)&&!t.failedAt)untried.push(t);
  else if(!first.has(id)&&!isCurrent(t))first.set(id,t);
  else rest.push(t);
 }
 // Give one study a turn even when healthy work alone fills the pass.
 // Its next failure moves that study behind the others on the next run.
 const probes=[...first.values()].sort((a,b)=>affected.get(a.study.studyId)-affected.get(b.study.studyId));
 const queue=[...probes.slice(0,1),...healthy,...untried,...probes.slice(1),...rest,...older];
 // One failed tracker alone does not implicate its siblings. Pause known
 // retries and unverified clusters of failures, never cut a download short.
 const allowance=Math.min(9*60000,availableMs/2);
 const verified=new Set();
 let spent=0;
 return {
  queue,
  failed(ms){spent+=ms;},
  verified(id,index){
   verified.add(id);
   // If the leading probe succeeded, restore normal fairness so old
   // evidence catches up even when a whole slot cannot fit in the budget.
   if(index===0&&queue[0]===probes[0])queue.splice(1,queue.length,...ordered.filter(t=>t!==probes[0]));
  },
  defer(t){
   const id=t.study.studyId;
   return t.priority===0&&spent>=allowance&&
    (!!t.failedAt||(multiple.has(id)&&!verified.has(id)));
  }
 };
}

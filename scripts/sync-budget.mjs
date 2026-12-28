// The first workflow step records one UTC clock for every Node process.
// Keep the last four minutes for cleanup, capacity reporting and job teardown.
import {syncPolicy} from '../lib/sync-policy.mjs';
const minute=60000;
const limits={
 studies:{until:42,stage:42},
 race:{until:49,stage:20},
 history:{until:53,stage:22},
 statistics:{until:56,stage:22}
};
export class BudgetReached extends Error {
 constructor(){super('Sync work window closed');}
}
export function syncBudget(stage,{start=process.env.SYNC_STARTED_MS,clock=Date.now}={}){
 const begun=clock(),origin=start===undefined?begun:Number(start);
 if(!Number.isSafeInteger(origin)||origin<=0||origin>begun)throw Error('Invalid synchronization start time');
 const {until,stage:duration}=limits[stage];
 let deadline=Math.min(origin+until*minute,begun+duration*minute);
 const remaining=()=>Math.max(0,deadline-clock());
 const canStart=()=>remaining()>30000;
 function signal(ms=120000){
  const left=remaining();
  if(!left)throw new BudgetReached();
  return AbortSignal.timeout(Math.min(ms,left));
 }
 function exhausted(error){
  return error instanceof BudgetReached||(!remaining()&&['TimeoutError','AbortError'].includes(error?.name));
 }
 function report(queued,completed,reason='complete',extra={}){
  const pending=queued-completed;
  const result={status:stage+'-queue-summary',queued,completed,remaining:pending,reason,
   elapsedSeconds:Math.round((clock()-begun)/1000),workflowSeconds:Math.round((clock()-origin)/1000),...extra};
  console.log(JSON.stringify(result));
  if(reason==='budget'||reason==='deferred'){
   const cause=reason==='budget'?'reached its work window':'encountered busy leases';
   console.log('::warning::'+stage+' '+cause+'. '+pending+' items remain for continuation.');
  }
 }
 // Keep a minute between the stop and the 15-minute race reserve for
 // checkpointing, lease release, readback and process transitions.
 function protectRace(){
  if(stage!=='studies')throw Error('Only studies can reserve race time');
  deadline=Math.min(deadline,origin+33*minute);
 }
 // Only after successful checkpoint recovery. Never shorten the study stage
 // below 30 minutes or spend the last 10 minutes on a speculative handoff.
 function protectContinuation(slot){
  if(stage!=='studies')throw Error('Only studies can reserve race time');
  const now=clock(),policy=syncPolicy(now);
  if(!policy.racing||policy.slot!==slot||syncPolicy(origin).slot!==slot)return false;
  const raceEnd=origin+limits.race.until*minute;
  const floor=origin+30*minute;
  const latest=Math.max(now,floor);
  // Test the Eastern slot at the required instant, including spring forward.
  const fits=t=>t<=raceEnd&&syncPolicy(t-1).slot===slot;
  if(!fits(latest+11*minute))return false;
  let stop=raceEnd-16*minute;
  while(stop>latest&&!fits(stop+16*minute))stop-=minute;
  deadline=Math.min(deadline,Math.max(stop,latest));
  return true;
 }
 return {get deadline(){return deadline;},protectRace,protectContinuation,remaining,canStart,signal,exhausted,report};
}

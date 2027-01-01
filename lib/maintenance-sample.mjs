import {syncPolicy} from './sync-policy.mjs';
import {pendingStatistics} from './statistics-queue.mjs';

// Aggregate only. A missing observation must never interrupt queue processing.
export async function maintenanceSample(db,input,now,history,skipped=false){
 if(!input.scheduled||input.force||typeof input.observeDispatch!=='string'||!input.observeDispatch)return;
 try{
  const dispatchMs=Date.parse(input.observeDispatch);
  if(!Number.isSafeInteger(dispatchMs)||dispatchMs>now||new Date(dispatchMs).toISOString()!==input.observeDispatch)return;
  const {slot}=syncPolicy(now);
  if(syncPolicy(dispatchMs).slot!==slot)return;
  const row=await db.prepare("SELECT payload FROM sync_state WHERE id=?").bind('cloudflare-sync-timer').first();
  if(!row)return;
  const state=JSON.parse(row.payload);
  if(state.slot!==slot||state.lastDispatchAt!==input.observeDispatch||state.lastAcceptedAt!==input.observeDispatch||
     ![1,2,3].includes(state.attempts))return;
  const due=skipped?[]:await pendingStatistics(db,now);
  const ranked=new Set(due.map(b=>b.id));
  return {dispatchMs,timerAttempt:state.attempts,sampledAt:now,histories:history.length,
   backfills:history.filter(b=>!b.archiveState?.complete).length,statistics:ranked.size,
   possibleUpdates:history.filter(b=>!ranked.has(b.id)).length};
 }catch{return;}
}

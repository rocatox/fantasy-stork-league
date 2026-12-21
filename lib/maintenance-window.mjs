import {pendingStatistics,statisticsVersion} from './statistics-queue.mjs';
import {syncPolicy} from './sync-policy.mjs';
import {heldHistorySQL,blockedHistorySQL,historyWindow} from './history-visibility.mjs';

// A successful workflow can still have a backlog. Seal a window only after
// verifying both queues, so the timer and scheduled fallback agree on skips.
const key='history-maintenance';
export async function maintenanceCurrent(db,now){
 const row=await db.prepare('SELECT payload FROM sync_state WHERE id=?').bind(key).first();
 if(!row)return false;
 const state=JSON.parse(row.payload);
 if(state.slot!==syncPolicy(now).maintenanceSlot||state.version!==statisticsVersion)return false;
 // A late study retry can enqueue a new bird after the original pass.
 if(await pendingHistories(db,state.slot,now))return false;
 const blocked=await db.prepare(`SELECT 1 ${blockedHistorySQL} LIMIT 1`).bind(...historyWindow(now)).first();
 return !blocked;
}

export async function reopenMaintenance(db){
 await db.prepare('DELETE FROM sync_state WHERE id=?').bind(key).run();
}

export async function pendingHistories(db,slot,now){
 const row=await db.prepare(`SELECT count(*) pending FROM history_state h JOIN birds b ON b.id=h.bird_id WHERE COALESCE(json_extract(h.payload,'$.slot'),'')<>? AND NOT ${heldHistorySQL}`).bind(slot,...historyWindow(now)).first();
 return Number(row.pending);
}

export async function finishMaintenance(db,slot,now){
 if(slot!==syncPolicy(now).maintenanceSlot||await pendingHistories(db,slot,now)||(await pendingStatistics(db,now)).length)return false;
 await db.prepare('INSERT OR REPLACE INTO sync_state(id,payload) VALUES(?,?)').bind(key,JSON.stringify({slot,version:statisticsVersion,completedAt:now})).run();
 return true;
}

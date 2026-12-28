import {seasonWindow} from './race.mjs';

// A closed cycle owns immutable league snapshots until every captured event is delivered.
// Only failed active-season checks bypass the warning grace period. A budget stop
// isn't evidence of an outage, and post-season review has its own timing rules.
export async function closeRaceNotificationCycle(db:any,id:string,now:number,gaps:[number,string,'failed'|'deferred'][]=[],remaining?:number){
 const guard='EXISTS(SELECT 1 FROM race_notification_cycles WHERE id=? AND closed_at IS NULL)';
 const year=new Date(now).getUTCFullYear(),{start,end}=seasonWindow(year);
 const live=now>=start&&now<end;
 const active=live?gaps.filter(([y])=>y===year):[];
 // The continuation count must commit with the snapshot. A retry of an old
 // cycle must not replace a newer cycle's recovery state.
 const work=remaining===undefined?[]:[remaining===0
  ?db.prepare(`DELETE FROM sync_state WHERE id='race-work-pending' AND ${guard}`).bind(id)
  :db.prepare(`INSERT OR REPLACE INTO sync_state(id,payload) SELECT 'race-work-pending',? WHERE ${guard}`).bind(JSON.stringify({remaining}),id)];
 await db.batch([
  ...work,
  db.prepare(`INSERT INTO sync_state(id,payload)
   SELECT 'race-gap:'||json_extract(value,'$[0]')||':'||json_extract(value,'$[1]'),json_object('reason',json_extract(value,'$[2]'),'failedAt',CASE WHEN json_extract(value,'$[2]')='failed' THEN ? END)
   FROM json_each(?) WHERE ${guard}
   ON CONFLICT(id) DO UPDATE SET payload=excluded.payload WHERE json_extract(excluded.payload,'$.reason')='failed'`).bind(now,JSON.stringify(active),id),
  db.prepare(`INSERT OR IGNORE INTO race_notification_cycle_leagues(cycle_id,league_id,payload)
   SELECT ?,l.id,json_object('league',json_remove(l.state,'$.invite'),'results',json(COALESCE((
    SELECT json_group_array(json_set(r.payload,'$.checkGap',(
      SELECT json_extract(payload,'$.reason') FROM sync_state WHERE id='race-gap:'||r.year||':'||r.bird_id)))
    FROM race_results r WHERE r.year=json_extract(l.state,'$.year')
      AND r.bird_id IN (SELECT json_extract(value,'$.birdId') FROM json_each(l.state,'$.picks'))),'[]')))
   FROM leagues l WHERE l.id IN (
    SELECT json_extract(payload,'$.league.id') FROM notification_outbox WHERE json_extract(payload,'$.cycleId')=?
    UNION SELECT json_extract(payload,'$.leagueId') FROM sync_state WHERE id GLOB 'race-recheck:*'
   ) AND ${guard}`).bind(id,id,id),
  // A continuation may refresh a bird without changing any evidence or reaching
  // the two-hour trigger. Keep affected leagues in the next close until caught up.
  db.prepare(`DELETE FROM sync_state WHERE id GLOB 'race-recheck:*' AND ${guard}`).bind(id),
  db.prepare(`INSERT INTO sync_state(id,payload)
   SELECT 'race-recheck:'||league_id,json_object('leagueId',league_id)
   FROM race_notification_cycle_leagues WHERE cycle_id=? AND ${guard}
   AND json_extract(payload,'$.league.year')=? AND (
     SELECT count(DISTINCT json_extract(value,'$.slot'))>1 OR count(json_extract(value,'$.checkGap'))>0
     FROM json_each(payload,'$.results')
   )`).bind(id,id,live?year:0),
  db.prepare(`INSERT OR IGNORE INTO notification_outbox(event_key,created_at,payload)
   SELECT 'cycle-final:'||cycle_id||':'||league_id,?,json_set(payload,'$.cycleId',cycle_id,'$.cycleFinal',json('true')) FROM race_notification_cycle_leagues WHERE cycle_id=? AND ${guard}`).bind(now,id,id),
  db.prepare('UPDATE race_notification_cycles SET closed_at=? WHERE id=? AND closed_at IS NULL').bind(now,id)
 ]);
}
export async function expireRaceNotificationCycle(db:any,now:number){
 const row=await db.prepare('SELECT id FROM race_notification_cycles WHERE closed_at IS NULL AND expires_at<=?').bind(now).first();
 if(row)await closeRaceNotificationCycle(db,row.id,now);
}
export async function pruneRaceNotificationCycles(db:any){
 // Delete only drained closed cycles; replay and partial recipient delivery retain evidence.
 await db.batch([
  db.prepare(`DELETE FROM race_notification_cycle_leagues WHERE cycle_id IN (SELECT id FROM race_notification_cycles c WHERE closed_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM notification_outbox o WHERE json_extract(o.payload,'$.cycleId')=c.id))`),
  db.prepare(`DELETE FROM race_notification_cycles WHERE closed_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM notification_outbox o WHERE json_extract(o.payload,'$.cycleId')=race_notification_cycles.id)`)
 ]);
}

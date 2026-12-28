import {syncPolicy} from './sync-policy.mjs';
import {raceTargetCurrent} from './race-queue.mjs';

// Called only by the authenticated study runner. A single replaceable marker
// covers timer, fallback and manual runs, including a crash before any commit.
export async function claimRaceReserve(db,now,requestedSlot,studyIds,boundaryVersion){
 const {slot,racing,discoveryDay}=syncPolicy(now);
 if(!racing||requestedSlot!==slot)return false;
 const ids=JSON.stringify(studyIds);
 const state=await db.prepare(`SELECT
  EXISTS(SELECT 1 FROM sync_state WHERE id='cloudflare-sync-timer'
   AND json_extract(payload,'$.slot')=? AND json_extract(payload,'$.attempts')>1) continuation,
  count(*) FILTER (WHERE json_extract(s.payload,'$.lastSuccessSlot')=?) started,
  count(*) FILTER (WHERE json_extract(s.payload,'$.discoveryDay') IS NOT ?) due
  FROM json_each(?) p LEFT JOIN sync_state s ON s.id='study:'||p.value`)
  .bind(slot,slot,discoveryDay,ids).first();
 if(state.continuation||state.started||!state.due)return false;

 // Use the same live eligibility and version checks as the race queue.
 // No replacement refresh, lease, or notification cycle during this lookup.
 const year=Number(discoveryDay.slice(0,4));
 const {results}=await db.prepare(`WITH targets AS (
  SELECT DISTINCT json_extract(p.value,'$.birdId') bird
  FROM leagues l,json_each(l.state,'$.picks') p
  WHERE json_extract(l.state,'$.year')=? AND json_extract(l.state,'$.status')='ready'
  AND json_extract(l.state,'$.size')>0
  AND json_array_length(l.state,'$.picks')=json_array_length(l.state,'$.members')*json_extract(l.state,'$.size')
 ) SELECT t.bird,json_extract(r.payload,'$.version') version,json_extract(r.payload,'$.slot') slot,
 json_extract(r.payload,'$.migrationStartVersion') migrationStartVersion,
 json_extract(r.payload,'$.boundaryVersion') boundaryVersion,g.id checkGap FROM targets t
 LEFT JOIN race_results r ON r.year=? AND r.bird_id=t.bird
 LEFT JOIN sync_state g ON g.id='race-gap:'||?||':'||t.bird`).bind(year,year,String(year)).all();
 const approved=new Set(studyIds);
 if(!results.some(row=>approved.has(row.bird.split(':')[0])&&
    !raceTargetCurrent(row,slot,boundaryVersion)))return false;
 const claim=await db.prepare(`INSERT INTO sync_state(id,payload) VALUES('race-study-reserve',?)
  ON CONFLICT(id) DO UPDATE SET payload=excluded.payload
  WHERE json_extract(sync_state.payload,'$.slot')<?`).bind(JSON.stringify({slot}),slot).run();
 return claim.meta.changes===1;
}

import {syncPolicy} from './sync-policy.mjs';
import {studyRoster} from './study-roster.mjs';
import {assignDisplayNames} from './bird-name.mjs';
import {refreshReplacements} from './replacements';
import {env} from 'cloudflare:workers';
import {database,json} from './store';
import {disbandExpired} from './disband';
import {validateSnapshot} from './snapshot.mjs';
import {currentDiscovery,checkpointLimit,usableCheckpoint} from './discovery-checkpoint.mjs';
import {claimRaceReserve,continuationEligible} from './race-reserve.mjs';
import boundary from '../data/boundary-source.json';
import seed from '../data/seed.json';
import {keepBird,keepForImport,retentionDecision,rosterMetadata} from './bird-lifecycle.mjs';
import {archiveCandidate} from './rules.mjs';
import {storkImportEvents} from './stork-notifications.mjs';
// Names and ring review span studies, but only the importing study needs tracks.
// Project in D1 so unrelated history never crosses the Worker boundary.
const identityFields=`json_extract(payload,'$.studyId') studyId,json_extract(payload,'$.individualId') individualId,
 json_extract(payload,'$.recordedDead') recordedDead`;
async function importRoster(db:any,studyId:string,now:number,includeStudy:boolean){
 const selection=includeStudy?"CASE WHEN json_extract(payload,'$.studyId')=? THEN payload END fullBird":"NULL fullBird";
 const query=db.prepare(`SELECT id,${identityFields},json_extract(payload,'$.name') name,
  json_extract(payload,'$.sourceName') sourceName,json_extract(payload,'$.ringId') ringId,
  json_extract(payload,'$.latestValidFixUtc') latestValidFixUtc,${selection} FROM birds${includeStudy?'':' WHERE id NOT LIKE ?'}`);
 const rows=await query.bind(includeStudy?studyId:studyId+':%').all();
 return rows.results.filter((b:any)=>b.fullBird?keepForImport(b,now):keepBird(b,now));
}

export async function POST(req:Request){
 const secret=(env as any).SYNC_SECRET;if(!secret||req.headers.get('authorization')!==`Bearer ${secret}`)return json({error:'Unauthorized'},401);
 const raw=await req.text();if(raw.length>2000000)return json({error:'Payload too large'},413);
 let input:any;try{input=JSON.parse(raw);}catch{return json({error:'Invalid JSON'},400);}
 // Scheduling hints only. Keep compressed tracks inside the leased context.
 if(input.action==='pendingDiscoveries'){
  const now=Date.now(),slot=syncPolicy(now).slot;
  const approved=seed.studies.filter(s=>'eventPartition' in s&&s.eventPartition==='individual').map(s=>s.studyId);
  const rows=await database().prepare(`SELECT p.value studyId,json_extract(c.payload,'$.started') started
   FROM json_each(?) p JOIN sync_state c ON c.id='discovery:'||p.value
   LEFT JOIN sync_state s ON s.id='study:'||p.value
   WHERE json_valid(c.payload) AND json_extract(s.payload,'$.lastSuccessSlot') IS NOT ?
   AND length(json_extract(c.payload,'$.data')) BETWEEN 1 AND ?`).bind(JSON.stringify(approved),slot,checkpointLimit).all();
  const pending=rows.results.filter((r:any)=>currentDiscovery(r.started,now)).map((r:any)=>r.studyId);
  if(pending.length===1&&input.timerContinuation===true&&input.reserveSlot===slot){
   try{
    if(await continuationEligible(database(),now,seed.studies.map(s=>s.studyId),boundary.version))
     return json({studyIds:pending,continuationSlot:slot});
   }catch{console.warn('Continuation hint unavailable; keeping the ordinary study budget.');}
  }
  if(!pending.length&&input.reserveSlot===slot){
   try{
    if(await claimRaceReserve(database(),now,slot,seed.studies.map(s=>s.studyId),boundary.version))
     return json({studyIds:pending,reservedSlot:slot});
   }catch{console.warn('Race reserve unavailable; keeping the ordinary study budget.');}
  }
  return json({studyIds:pending});
 }
 const study=seed.studies.find(s=>s.studyId===input.studyId);if(!study)return json({error:'Study is not approved'},400);
 const db=database(),now=Date.now(),lockId='external-sync-lock';
 const checkpointId='discovery:'+study.studyId;
 const partitioned='eventPartition' in study&&study.eventPartition==='individual';
 if(input.action==='context'){
  await disbandExpired(now);
  await db.prepare("DELETE FROM sync_state WHERE id=? AND json_extract(payload,'$.expiresAt')<?").bind(lockId,now).run();
  const lease=crypto.randomUUID();const claim=await db.prepare('INSERT OR IGNORE INTO sync_state(id,payload) VALUES(?,?)').bind(lockId,JSON.stringify({lease,studyId:study.studyId,expiresAt:now+20*60000})).run();
  if(!claim.meta.changes)return json({error:'Sync already running'},409);
  const rows=await db.prepare('SELECT id,payload FROM sync_state WHERE id IN (?,?)').bind('study:'+study.studyId,'metadata:'+study.studyId).all();
  const state=rows.results.find((r:any)=>r.id==='study:'+study.studyId),metadata=rows.results.find((r:any)=>r.id==='metadata:'+study.studyId);
  const previous=state?JSON.parse(state.payload):null;
  if(input.skipCurrent===true&&previous?.lastSuccessSlot===syncPolicy(now).slot)return json({lease,state:previous,skipped:true});
  const identities=await db.prepare("SELECT bird_id,json_extract(payload,'$.individualId') individualId FROM history_state WHERE bird_id LIKE ?").bind(study.studyId+':%').all();
  const roster=await importRoster(db,study.studyId,now,true);
  const context:any={lease,study,state:previous,metadata:metadata?JSON.parse(metadata.payload):null};
  if(partitioned&&input.resumeDiscovery===true){
   const saved=await db.prepare('SELECT payload FROM sync_state WHERE id=?').bind(checkpointId).first();
   let value=null;
   if(saved)try{value=JSON.parse(saved.payload);}catch{/* Discard malformed progress and restart. */}
   context.discoveryCheckpoint=usableCheckpoint(value,now)?value:null;
   if(saved&&!context.discoveryCheckpoint)await db.prepare("DELETE FROM sync_state WHERE id=? AND EXISTS (SELECT 1 FROM sync_state WHERE id=? AND json_extract(payload,'$.lease')=?)").bind(checkpointId,lockId,lease).run();
  }
  // Allow older runners to finish during a rolling deployment. New runners
  // decode tracks and resolve display names on GitHub instead of the Worker.
  if(input.prepareRoster===true)return json({...context,roster,identities:identities.results});
  return json({...context,current:studyRoster(study.studyId,roster,identities.results)});
 }
 const lock=await db.prepare('SELECT payload FROM sync_state WHERE id=?').bind(lockId).first();const owner=lock?JSON.parse(lock.payload):null;
 if(!owner||owner.lease!==input.lease||owner.studyId!==study.studyId||owner.expiresAt<now)return json({error:'Sync lease expired or invalid'},409);
 if(input.action==='release'){
  await db.prepare("DELETE FROM sync_state WHERE id=? AND json_extract(payload,'$.lease')=?").bind(lockId,input.lease).run();return json({released:true});
 }
 if(input.action==='checkpoint'){
  if(!partitioned||!usableCheckpoint(input.checkpoint,now))return json({error:'Invalid checkpoint'},400);
  const {started,data}=input.checkpoint;
  const result=await db.prepare(`INSERT INTO sync_state(id,payload) SELECT ?,? WHERE EXISTS
   (SELECT 1 FROM sync_state WHERE id=? AND json_extract(payload,'$.lease')=? AND json_extract(payload,'$.expiresAt')>?)
   ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`).bind(checkpointId,JSON.stringify({started,data}),lockId,input.lease,Date.now()).run();
  return result.meta.changes?json({saved:true}):json({error:'Sync lease expired'},409);
 }
 if(input.action!=='commit'||!validateSnapshot(input,now))return json({error:'Invalid snapshot'},400);
 const oldBirds=(await db.prepare(`SELECT id,${identityFields} FROM birds WHERE id LIKE ?`).bind(study.studyId+':%').all()).results;
 const priorStates=await db.prepare('SELECT id,payload FROM sync_state WHERE id IN (?,?)').bind('study:'+study.studyId,'stork-seen:'+study.studyId).all();
 const established=priorStates.results.some((r:any)=>r.id==='study:'+study.studyId&&JSON.parse(r.payload).lastSuccessAt);
 const seenRow=priorStates.results.find((r:any)=>r.id==='stork-seen:'+study.studyId);
 const seen=seenRow?JSON.parse(seenRow.payload):[];
 let updates=storkImportEvents(oldBirds,input.birds,seen,established,now);
 // Only a discovery or a death needs a roster-wide display label.
 if(updates.events.length){
  const others=await importRoster(db,study.studyId,now,false);
  const named=assignDisplayNames([...others,...input.birds]).slice(others.length);
  updates=storkImportEvents(oldBirds,named,seen,established,now);
 }
 input.metadata=rosterMetadata(input.metadata,input.birds.filter((b:any)=>keepForImport(b,now)));
 const guard="EXISTS (SELECT 1 FROM sync_state WHERE id='external-sync-lock' AND json_extract(payload,'$.lease')=?)";
 const rows=[db.prepare(`INSERT INTO birds(id,payload) SELECT json_extract(value,'$.id'),value FROM json_each(?) WHERE ${guard} ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`).bind(JSON.stringify(input.birds),input.lease)];
 for(const [id,value] of [['metadata:'+study.studyId,input.metadata],['study:'+study.studyId,input.state]])rows.push(db.prepare(`INSERT INTO sync_state(id,payload) SELECT ?,? WHERE ${guard} ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`).bind(id,JSON.stringify(value),input.lease));
 rows.push(db.prepare(`INSERT INTO sync_state(id,payload) SELECT ?,? WHERE ${guard} ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`).bind('stork-seen:'+study.studyId,JSON.stringify(updates.seen),input.lease));
 rows.push(db.prepare(`INSERT OR IGNORE INTO stork_notification_events(event_key,created_at,payload) SELECT json_extract(value,'$.id'),json_extract(value,'$.createdAt'),value FROM json_each(?) WHERE ${guard}`).bind(JSON.stringify(updates.events),input.lease));
 rows.push(db.prepare(`DELETE FROM stork_notification_events WHERE created_at<? AND ${guard}`).bind(now-90*86400000,input.lease));
 rows.push(db.prepare(`INSERT INTO sync_runs(id,payload) SELECT ?,? WHERE ${guard} ON CONFLICT(id) DO NOTHING`).bind(input.state.lastSuccessAt+':'+study.studyId,JSON.stringify(input.report),input.lease));
 // Persist first-eligibility backfills in the same transaction as the new birds.
 // A later stale fix must not cause a queued archive to disappear.
 const candidates=input.birds.filter((b:any)=>archiveCandidate(b,now)).map((b:any)=>b.id);
 if(candidates.length)rows.push(db.prepare(`INSERT OR IGNORE INTO history_state(bird_id,payload) SELECT value,? FROM json_each(?) WHERE ${guard}`).bind(JSON.stringify({version:1,complete:false,queuedAt:new Date(now).toISOString()}),JSON.stringify(candidates),input.lease));
 // A discovery retry can confirm inactivity after this slot's maintenance
 // already skipped the held bird. Give cleanup a chance before the next slot.
 if(input.birds.some((b:any)=>retentionDecision(b,input.report,now)==='remove')){
  rows.push(db.prepare(`DELETE FROM sync_state WHERE id='history-maintenance' AND ${guard}`).bind(input.lease));
 }
 if(partitioned)rows.push(db.prepare(`DELETE FROM sync_state WHERE id=? AND ${guard}`).bind(checkpointId,input.lease));
 rows.push(db.prepare("DELETE FROM sync_state WHERE id=? AND json_extract(payload,'$.lease')=?").bind(lockId,input.lease));
 const results=await db.batch(rows);if(!results[2].meta.changes)return json({error:'Snapshot was not committed'},409);
 await refreshReplacements(now);
 await db.prepare('DELETE FROM sync_runs WHERE id<?').bind(new Date(now-90*86400000).toISOString()).run();
 return json({status:'succeeded',studyId:study.studyId,updated:input.birds.length,lastSuccessAt:input.state.lastSuccessAt});
}

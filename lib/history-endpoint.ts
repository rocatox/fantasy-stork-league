import {archiveStores,archiveRow,archiveWriteStore,historyRows,shardedHistory,checkArchiveHeadroom} from './history-shards';
import {maintenanceCurrent,finishMaintenance,reopenMaintenance} from './maintenance-window.mjs';
import {syncPolicy} from './sync-policy.mjs';
import {maintenanceSample} from './maintenance-sample.mjs';
import {pendingStatistics,statisticsVersion} from './statistics-queue.mjs';
import {invalidateRanking,rebuildRanking} from './rankings';
import {env} from 'cloudflare:workers';
import {database,getBirds,json} from './store';
import {cleanupBirds} from './bird-cleanup';
import {archiveCandidate} from './rules.mjs';
import seed from '../data/seed.json';
import {transportData,storageData} from './history-binary';
import {MIGRATION_STATS_VERSION} from './migration-stats.mjs';
import {standings} from './race.mjs';
import {keepBird} from './bird-lifecycle.mjs';


export {GET} from './history-read';
const leaseMs=20*60000;

export async function POST(req:Request){
 const secret=(env as any).SYNC_SECRET;
 if(!secret||req.headers.get('authorization')!==`Bearer ${secret}`)return json({error:'Unauthorized'},401);
 const raw=await req.text();if(raw.length>1800000)return json({error:'Payload too large'},413);
 let input:any;try{input=JSON.parse(raw);}catch{return json({error:'Invalid JSON'},400);}
 const db=database(),now=Date.now();
 if(input.action==='retention'){
  const leagues=await db.prepare("SELECT state FROM leagues WHERE json_extract(state,'$.status')='ready'").all();
  const results=(await db.prepare('SELECT payload FROM race_results').all()).results.map((r:any)=>JSON.parse(r.payload));
  const evidence=(await db.prepare('SELECT bird_id,previous_arrival,arrival FROM race_audit').all()).results;
  const protections:any={};const entry=(id:string)=>protections[id]||(protections[id]={heldYears:[],pinnedIds:[]});
  for(const row of leagues.results){const league=JSON.parse(row.state);if(standings(league,results,now).status!=='complete')for(const p of league.picks)entry(p.birdId).heldYears.push(league.year);}
  for(const r of results)if(r.arrival)entry(r.birdId).pinnedIds.push(r.arrival.eventId,...(r.arrival.confirmation?[r.arrival.confirmation.eventId]:[]),...(r.arrival.before?[r.arrival.before.eventId]:[]));
  for(const r of evidence)for(const raw of [r.previous_arrival,r.arrival]){const a=raw?JSON.parse(raw):null;if(a)entry(r.bird_id).pinnedIds.push(a.eventId,...(a.confirmation?[a.confirmation.eventId]:[]),...(a.before?[a.before.eventId]:[]));}
  return json({now,protections});
 }
 if(input.action==='finishMaintenance'){
  return json({complete:input.statisticsVersion===statisticsVersion&&await finishMaintenance(db,input.maintenanceSlot,now)});
 }
 if(input.action==='queue'){
  const {maintenanceSlot}=syncPolicy(now);
  if(input.force)await reopenMaintenance(db);
  else if(input.scheduled&&input.statisticsVersion===statisticsVersion&&await maintenanceCurrent(db,now)){
   const observation=input.purpose==='statistics'?undefined:await maintenanceSample(db,input,now,[],true);
   return json({birds:[],maintenanceSlot,skipped:true,observation});
  }
  await cleanupBirds(now);
  const states=await db.prepare('SELECT bird_id,payload FROM history_state').all();
  const known=new Map(states.results.map((r:any)=>[r.bird_id,JSON.parse(r.payload)]));
  const birds=(await getBirds()).filter(b=>archiveCandidate(b,now)||known.has(b.id));
  const pending=birds.filter(b=>!known.has(b.id));
  if(pending.length)await db.batch(pending.map(b=>db.prepare('INSERT OR IGNORE INTO history_state(bird_id,payload) VALUES(?,?)').bind(b.id,JSON.stringify({version:1,complete:false,queuedAt:new Date(now).toISOString()}))));
  if(input.purpose==='statistics'){
   const force=input.force||input.statisticsVersion!==statisticsVersion;
   const due=force?birds:await pendingStatistics(db,now);
   const ids=new Set(birds.map(b=>b.id));
   const work=due.filter(b=>ids.has(b.id)).map(({id})=>({id}));
   return json({maintenanceSlot,birds:work,current:birds.length-work.length});
  }
  const metadata=await db.prepare("SELECT id,payload FROM sync_state WHERE id LIKE 'metadata:%'").all();
  const queued=birds.map(b=>({...b,archiveState:known.get(b.id)||null}));
  const observation=input.observeDispatch&&input.statisticsVersion===statisticsVersion
   ?await maintenanceSample(db,input,now,queued.filter(b=>b.archiveState?.slot!==maintenanceSlot)):undefined;
  return json({maintenanceSlot,birds:queued,observation,studies:seed.studies,metadata:Object.fromEntries(metadata.results.map((r:any)=>[r.id.slice(9),JSON.parse(r.payload)]))});
 }
 const birdId=input.birdId,study=seed.studies.find(s=>birdId?.startsWith(s.studyId+':'));
 if(!study)return json({error:'Unapproved study'},400);
 if(input.action==='claim'){
  if(input.lease!==undefined&&!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.lease))return json({error:'Invalid claim identifier'},400);
  // Claiming one bird must not parse every bird's GPS trail or resolve display names.
  const row=await db.prepare('SELECT payload FROM birds WHERE id=?').bind(birdId).first();
  const bird=row?JSON.parse(row.payload):null,prior=await db.prepare('SELECT payload FROM history_state WHERE bird_id=?').bind(birdId).first();
  if(!bird||!keepBird(bird,now))return json({error:'Bird no longer eligible',code:'BIRD_NO_LONGER_ELIGIBLE'},400);
  if(!prior&&!(await getBirds()).some(b=>b.id===birdId&&archiveCandidate(b,now)))return json({error:'Bird does not qualify for its first research backfill'},400);
  const lease=input.lease||crypto.randomUUID(),id='history-lock:'+birdId;
  await db.prepare("DELETE FROM sync_state WHERE id=? AND json_extract(payload,'$.expiresAt')<?").bind(id,now).run();
  const result=await db.prepare('INSERT OR IGNORE INTO sync_state(id,payload) VALUES(?,?)').bind(id,JSON.stringify({lease,expiresAt:now+leaseMs})).run();
  if(!result.meta.changes){
   const existing=await db.prepare('SELECT payload FROM sync_state WHERE id=?').bind(id).first();
   if(!existing)return json({error:'History is already running'},409);
   const owner=JSON.parse(existing.payload);
   if(owner.lease!==lease){
    const error='History is already running';
    if(input.purpose!=='statistics'||!owner.lease||!Number.isFinite(owner.expiresAt)||owner.expiresAt<=now||owner.expiresAt>now+leaseMs)return json({error},409);
    // Preserve the first conflict across workflow runs and lock renewals.
    const key='statistics-blocked:'+birdId;
    await db.prepare("INSERT OR IGNORE INTO sync_state(id,payload) SELECT ?,? WHERE EXISTS (SELECT 1 FROM sync_state WHERE id=? AND json_extract(payload,'$.lease')=?)").bind(key,JSON.stringify({since:now}),id,owner.lease).run();
    const marker=await db.prepare('SELECT payload FROM sync_state WHERE id=?').bind(key).first();
    const since=marker&&JSON.parse(marker.payload).since;
    const temporary=Number.isFinite(since)&&since<=now&&now-since<leaseMs;
    return json({error,code:temporary?'STATISTICS_LOCK_BUSY':'STATISTICS_LOCK_PERSISTENT'},409);
   }
  }
  if(!prior)await db.prepare('INSERT OR IGNORE INTO history_state(bird_id,payload) VALUES(?,?)').bind(birdId,JSON.stringify({version:1,complete:false,queuedAt:new Date(now).toISOString()})).run();
  const existing=[{results:await historyRows(birdId,'summary')}];
  const legacy=archiveStores().length>1?await db.prepare('SELECT month FROM history_chunks WHERE bird_id=?').bind(birdId).all():{results:[]};
  const summaries=Object.fromEntries(existing.flatMap(result=>result.results.map((r:any)=>[r.month,JSON.parse(r.summary)])));
  return json({lease,state:prior?JSON.parse(prior.payload):null,months:Object.keys(summaries),summaries,legacyMonths:legacy.results.map((r:any)=>r.month)});
 }
 const lockId='history-lock:'+birdId;
 const lock=input.action==='rankings'
  ?await db.prepare('SELECT payload, EXISTS(SELECT 1 FROM sync_state WHERE id=?) blocked FROM sync_state WHERE id=?').bind('statistics-blocked:'+birdId,lockId).first()
  :await db.prepare('SELECT payload FROM sync_state WHERE id=?').bind(lockId).first();
 const owner=lock?JSON.parse(lock.payload):null;
 if(!owner||owner.lease!==input.lease||owner.expiresAt<now)return json({error:'Invalid history lease'},409);
 if(input.action==='rankings'){
  const ranking=await rebuildRanking(birdId,input.lease);
  if(lock.blocked)await db.prepare('DELETE FROM sync_state WHERE id=?').bind('statistics-blocked:'+birdId).run();
  return json({ranking});
 }
 if(input.action==='migrationSummary'){
  if(!/^\d{4}-\d{2}$/.test(input.month)||input.migration?.version!==MIGRATION_STATS_VERSION||!Number.isInteger(input.migration.valid)||input.migration.valid<0)return json({error:'Invalid migration summary'},400);
  const {store,row}=await archiveRow(birdId,input.month,true);
  if(!row||row.summary!==input.expectedSummary)return json({error:'Archive changed; rescan required'},409);
  await invalidateRanking(birdId);
  const summary={...JSON.parse(row.summary),migration:input.migration};
  await store.prepare('UPDATE history_chunks SET summary=? WHERE bird_id=? AND month=? AND summary=?').bind(JSON.stringify(summary),birdId,input.month,row.summary).run();
  await db.prepare('UPDATE sync_state SET payload=? WHERE id=?').bind(JSON.stringify({...owner,expiresAt:now+leaseMs}),lockId).run();
  return json({stored:true});
 }
 if(input.action==='pruneLegacy'){
  const archive=await archiveWriteStore(birdId,input.month,input.lease);
  if(archive===db)return json({removed:false});
  const newer=await archive.prepare('SELECT summary FROM history_chunks WHERE bird_id=? AND month=?').bind(birdId,input.month).first();
  if(!newer||newer.summary!==JSON.stringify(input.verifiedSummary))return json({error:'Verified replacement changed'},409);
  await invalidateRanking(birdId);
  await db.batch([db.prepare('DELETE FROM history_parts WHERE bird_id=? AND month=?').bind(birdId,input.month),db.prepare('DELETE FROM history_chunks WHERE bird_id=? AND month=?').bind(birdId,input.month)]);
  return json({removed:true});
 }
 if(input.action==='read'){
  const {row,store,atDestination}=await archiveRow(birdId,input.month);
  if(typeof row?.data==='string'&&row.data.startsWith('parts:')){
   const [,generation,count]=row.data.split(':');
   if(input.manifest)return json({parts:{generation,count:Number(count)},atDestination});
   const pieces=await store.prepare('SELECT data FROM history_parts WHERE bird_id=? AND month=? AND generation=? ORDER BY part').bind(birdId,input.month,generation).all();
   if(pieces.results.length!==Number(count))return json({error:'Incomplete stored archive'},503);
   return json({data:pieces.results.map((p:any)=>transportData(p.data)).join('')});
  }
  return json({data:row?transportData(row.data):null,...(input.manifest?{atDestination,binary:!!row&&typeof row.data!=='string'}:{})});
 }
 if(input.action==='readPart'){
  if(!Number.isInteger(input.part)||input.part<0||input.part>999)return json({error:'Invalid archive part'},400);
  const {row,store}=await archiveRow(birdId,input.month);
  if(typeof row?.data!=='string'||!row.data.startsWith(`parts:${input.generation}:`))return json({error:'Archive generation changed'},409);
  const piece=await store.prepare('SELECT data FROM history_parts WHERE bird_id=? AND month=? AND generation=? AND part=?').bind(birdId,input.month,input.generation,input.part).first();if(piece)return json({data:transportData(piece.data),binary:typeof piece.data!=='string'});
  return json({error:'Archive part missing'},404);
 }
 if(input.action==='part'){
  if(!/^\d{4}-\d{2}$/.test(input.month)||!Number.isInteger(input.part)||input.part<0||input.part>999||typeof input.data!=='string'||input.data.length>500000)return json({error:'Invalid archive part'},400);
  const archive=await archiveWriteStore(birdId,input.month,input.lease);await checkArchiveHeadroom(archive);
  await archive.prepare('INSERT INTO history_parts(bird_id,month,generation,part,data) VALUES(?,?,?,?,?) ON CONFLICT(bird_id,month,generation,part) DO UPDATE SET data=excluded.data').bind(birdId,input.month,input.lease,input.part,storageData(input.data,input.binary===true)).run();
  await db.prepare('UPDATE sync_state SET payload=? WHERE id=?').bind(JSON.stringify({...owner,expiresAt:now+leaseMs}),lockId).run();return json({stored:true});
 }
 if(input.action==='chunk'||input.action==='chunks'){
  const chunks=input.action==='chunk'?[input]:input.chunks;
  if(!Array.isArray(chunks)||!chunks.length||chunks.length>(shardedHistory()?1:8)||new Set(chunks.map((c:any)=>c.month)).size!==chunks.length)return json({error:'Invalid archive batch'},400);
  const groups=new Map<any,any[]>();
  for(const chunk of chunks){
   const s=chunk.summary;
   if(!/^\d{4}-\d{2}$/.test(chunk.month)||typeof chunk.data!=='string'||chunk.data.length>1600000||!s||!Number.isInteger(s.records)||s.records<0||!Number.isInteger(s.valid)||s.valid<0||s.valid>s.records||!Array.isArray(s.preview)||s.preview.length>121)return json({error:'Invalid history chunk'},400);
   const archive=await archiveWriteStore(birdId,chunk.month,input.lease);await checkArchiveHeadroom(archive);
   if(!groups.has(archive))groups.set(archive,[]);const writes=groups.get(archive)!;
   let generation='';
   if(chunk.data.startsWith('parts:')){
    const [,key,count]=chunk.data.split(':');generation=key;
    if(key!==input.lease||!/^\d+$/.test(count)||Number(count)<1||Number(count)>1000)return json({error:'Invalid multipart archive'},400);
    const parts=await archive.prepare('SELECT COUNT(*) AS count,MIN(part) AS first,MAX(part) AS last FROM history_parts WHERE bird_id=? AND month=? AND generation=?').bind(birdId,chunk.month,key).first();
    if(parts.count!==Number(count)||parts.first!==0||parts.last!==Number(count)-1)return json({error:'Archive upload incomplete'},400);
   }
   const {migration:discarded,...baseSummary}=s;
   writes.push(archive.prepare('INSERT INTO history_chunks(bird_id,month,data,summary) VALUES(?,?,?,?) ON CONFLICT(bird_id,month) DO UPDATE SET data=excluded.data,summary=excluded.summary').bind(birdId,chunk.month,storageData(chunk.data,chunk.binary===true&&!generation),JSON.stringify(baseSummary)));
   writes.push(archive.prepare('DELETE FROM history_parts WHERE bird_id=? AND month=? AND generation<>?').bind(birdId,chunk.month,generation));
  }
  await invalidateRanking(birdId);
  // Invalidate before publishing. A retry may see identical rows and skip publication.
  // Recheck spring evidence only when relevant; later updates also invalidate late-arrival evidence.
  for(const store of archiveStores())for(const chunk of chunks)await store.prepare("UPDATE history_chunks SET summary=json_remove(summary,'$.migration') WHERE bird_id=? AND json_type(summary,'$.migration') IS NOT NULL AND (substr(month,1,4)=substr(?,1,4) AND (substr(month,6,2)>='07' OR substr(?,6,2)<='07') OR (substr(?,6,2)='01' AND month=strftime('%Y-%m',?,'-1 month')) OR (substr(?,6,2)='12' AND substr(month,6,2)<='06' AND substr(month,1,4)=strftime('%Y',?,'+1 month')))").bind(birdId,chunk.month,chunk.month,chunk.month,chunk.month+'-01',chunk.month,chunk.month+'-01').run();
  for(const [archive,writes] of groups)await archive.batch(writes);
  await db.prepare('UPDATE sync_state SET payload=? WHERE id=?').bind(JSON.stringify({...owner,expiresAt:now+leaseMs}),lockId).run();return json({stored:true});
 }
 if(input.action==='complete'){
  if(!Number.isFinite(Date.parse(input.startedAt))||Date.parse(input.startedAt)>now)return json({error:'Invalid cursor'},400);
  const state={version:1,complete:true,lastSuccessAt:new Date(now).toISOString(),cursor:input.startedAt,slot:input.slot,individualId:input.individualId,sourceUrl:study.sourceUrl,license:study.license};
  await db.prepare('INSERT INTO history_state(bird_id,payload) VALUES(?,?) ON CONFLICT(bird_id) DO UPDATE SET payload=excluded.payload').bind(birdId,JSON.stringify(state)).run();
 }
 if(input.action==='complete'||input.action==='release'){
  // Unchanged histories and releases after publication need no second archive scan.
  const cached=await db.prepare("SELECT payload FROM sync_state WHERE id=?").bind('ranking:'+birdId).first();
  const prior=cached?JSON.parse(cached.payload):null;
  if(!prior||prior.statisticsVersion!==statisticsVersion||(prior.validUntil&&prior.validUntil<=now))await rebuildRanking(birdId,input.lease);
  await db.prepare("DELETE FROM sync_state WHERE id=? AND json_extract(payload,'$.lease')=?").bind(lockId,input.lease).run();return json({ok:true});
 }
 return json({error:'Unknown history action'},400);
}

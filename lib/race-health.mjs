import {seasonWindow,raceCheck,LIVE_CHECK_MS,WARNING_GRACE_MS} from './race.mjs';
import {syncPolicy} from './sync-policy.mjs';

// One snapshot across cycle close, queue markers and results. Group before
// fetching evidence so overlapping leagues only read each bird once.
export async function collectRaceHealth(db,now){
 const year=new Date(now).getUTCFullYear();
 const {start,end}=seasonWindow(year);
 const live=now>=start&&now<end;
 const {results}=await db.prepare(`
  WITH config AS (SELECT ? live,CAST(? AS INTEGER) season), active AS (
   SELECT id,state FROM leagues,config WHERE live AND json_extract(state,'$.year')=season
    AND json_extract(state,'$.status')='ready' AND json_extract(state,'$.size')>0
    AND json_array_length(state,'$.picks')=json_array_length(state,'$.members')*json_extract(state,'$.size')
  ), targets AS (
   SELECT json_extract(p.value,'$.birdId') bird,json_group_array(l.id) leagues
   FROM active l,json_each(l.state,'$.picks') p GROUP BY 1
  )
  SELECT NULL leagues,NULL reason,json_object(
   'remaining',coalesce((SELECT payload FROM sync_state WHERE id='race-work-pending'),'{"remaining":0}'),
   'timer',(SELECT payload FROM sync_state WHERE id='cloudflare-sync-timer'),
   'since',(SELECT json_extract(payload,'$.sample.race.since') FROM sync_state WHERE id='operational-monitor'),
   'expires',(SELECT expires_at FROM race_notification_cycles WHERE closed_at IS NULL),
   'rechecks',(SELECT count(*) FROM active WHERE EXISTS(SELECT 1 FROM sync_state WHERE id='race-recheck:'||active.id)),
   'finals',count(*),'firstFinal',min(created_at)
  ) payload FROM notification_outbox WHERE event_key GLOB 'cycle-final:*'
  UNION ALL
  SELECT t.leagues,json_extract(g.payload,'$.reason'),r.payload FROM targets t CROSS JOIN config
   LEFT JOIN race_results r ON r.year=season AND r.bird_id=t.bird
   LEFT JOIN sync_state g ON g.id='race-gap:'||season||':'||t.bird
 `).bind(Number(live),year).all();
 const meta=JSON.parse(results[0].payload);
 const {remaining}=JSON.parse(meta.remaining);
 if(!Number.isSafeInteger(remaining)||remaining<0)throw Error('Invalid race queue');
 const timer=JSON.parse(meta.timer||'{}');
 const retryLimit=timer.status==='retry-limit'&&timer.slot===syncPolicy(now).slot&&
  Math.abs(now-Date.parse(timer.lastCheckedAt))<=WARNING_GRACE_MS;
 let missing=0,failed=0,deferred=0,stale=0,overdue=0,outstanding=0,oldest=null;
 const slots=new Map(),mixed=new Set();
 for(const row of results.slice(1)){
  const r=JSON.parse(row.payload);
  const {checked,began,verified:valid}=raceCheck(r,year,start,now);
  if(!valid)missing++;
  else{
   oldest=oldest===null?checked:Math.min(oldest,checked);
   const slot=r.slot??syncPolicy(began).slot;
   for(const id of JSON.parse(row.leagues)){
    if(slots.has(id)&&slots.get(id)!==slot)mixed.add(id);
    slots.set(id,slot);
   }
  }
  if(row.reason==='failed')failed++;
  if(row.reason==='deferred')deferred++;
  if(valid&&now-checked>LIVE_CHECK_MS)stale++;
  if(now-(valid?checked:start)>LIVE_CHECK_MS+WARNING_GRACE_MS)overdue++;
  if(!valid||row.reason||now-checked>LIVE_CHECK_MS)outstanding++;
 }
 const total=results.length-1;
 const open=meta.expires!==null,expired=open&&meta.expires<=now;
 // A short continuation can be healthy while still blocking a recovery email.
 // Track persistent unfinished work even if the last workflow exited green.
 const backlog=total>0&&!!(remaining||meta.rechecks||mixed.size||outstanding);
 const since=backlog?(meta.since??now):null;
 const blocked=!!(backlog||open||meta.finals||remaining);
 return {total,oldest,missing,failed,deferred,stale,overdue,outstanding,remaining,retryLimit,
  open,expired,mixed:mixed.size,rechecks:meta.rechecks,finals:meta.finals,firstFinal:meta.firstFinal,since,blocked};
}

export function raceHealthCheck(r,now){
 if(r.error)return {id:'race',level:'unknown',message:'Race checks and scoring reconciliation could not be verified.'};
 const stuck=r.since!==null&&now-r.since>LIVE_CHECK_MS+WARNING_GRACE_MS;
 const delayed=r.finals>0&&now-r.firstFinal>WARNING_GRACE_MS;
 const bad=r.failed||r.overdue||r.expired||delayed||stuck;
 const level=bad?(r.failed||(r.retryLimit&&r.since!==null)||r.expired?'critical':'warning'):'ok';
 const detail=[
  `${r.outstanding}/${r.total} live race checks outstanding (${r.failed} failed, ${r.deferred} deferred, ${r.missing} missing, ${r.overdue} overdue).`,
  r.oldest!==null?`Oldest successful check ${new Date(r.oldest).toISOString()}.`:'',
  r.expired?'Race cycle expired before completion.':r.open?'Race cycle in progress.':'',
  `${r.mixed} leagues with mixed checks, ${r.rechecks} awaiting reconciliation, ${r.finals} score updates queued.`,
  bad?'Inspect the race reconciliation step and notification queue.':''
 ];
 return {id:'race',level,message:detail.filter(Boolean).join(' ')};
}

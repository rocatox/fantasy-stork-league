import {collectRaceHealth} from './race-health.mjs';
import {inventoryCheck,inventoryEnabled} from './backup-inventory.mjs';
import {completedRuns,observeRuns,failureCause,syncCheck,syncNotices} from './sync-incidents.mjs';
import {maintenanceCurrent} from './maintenance-window.mjs';
import {heldHistorySQL,blockedHistorySQL,historyWindow} from './history-visibility.mjs';
import {pendingStatistics} from './statistics-queue.mjs';
import {operationalChecks,alertTransition,HOUR} from './operational-policy.mjs';
import {backupStatus,backupFallback} from './backup-fallback.mjs';
export {backupStatus};
const ROOT='https://api.github.com/repos/rocatox/fantasy-stork-league/actions';
function github(config:any,fetcher:typeof fetch){
 const request=async(path:string)=>{const r=await fetcher(ROOT+path,{headers:{Authorization:`Bearer ${config.GITHUB_SYNC_TOKEN}`,Accept:'application/vnd.github+json','User-Agent':'FSL-Operations','X-GitHub-Api-Version':'2022-11-28'},redirect:'manual',signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error('Workflow status unavailable');return r.json() as Promise<any>;};
 if(!config.GITHUB_SYNC_TOKEN)throw Error('Workflow status not configured');
 return request;
}
export async function collectOperations(config:any,now:number,fetcher=fetch){
 const db=config.DB,sample:any={now,databases:{}};
 try{sample.backup=await backupStatus(config,fetcher);}catch{sample.backup={error:true};}
 try{const rows=await db.prepare("SELECT id,payload FROM sync_state WHERE id LIKE 'study:%'").all();sample.sources={values:rows.results.map((r:any)=>({studyId:r.id.slice(6),...JSON.parse(r.payload)}))};}catch{sample.sources={error:true};}
 try{const rows=await db.prepare(`SELECT json_extract(h.payload,'$.slot') slot,json_extract(h.payload,'$.complete') complete,json_extract(h.payload,'$.cursor') cursor,json_extract(h.payload,'$.queuedAt') queuedAt FROM history_state h JOIN birds b ON b.id=h.bird_id WHERE NOT ${heldHistorySQL}`).bind(...historyWindow(now)).all();sample.history={values:rows.results};}catch{sample.history={error:true};}
 try{
  sample.statistics=await db.prepare(`SELECT count(*) blocked,min(json_extract(s.payload,'$.since')) oldest ${blockedHistorySQL}`).bind(...historyWindow(now)).first();
 }catch{sample.statistics={error:true};}
 try{sample.race=await collectRaceHealth(db,now);}catch{sample.race={error:true};}
 const stores:[string,any][]=[['main',db],['history',config.HISTORY_ARCHIVE]];
 for(let n=2;n<=Number(config.HISTORY_SHARD_COUNT||1);n++)stores.push(['history'+n,config['HISTORY_ARCHIVE_'+n]]);
 for(const [key,store] of stores){try{const result=await store.prepare('SELECT 1').run();sample.databases[key]=Number(result.meta?.size_after)||null;}catch{sample.databases[key]=null;}}
 try{
  const q=await db.prepare(`SELECT count(*) pending,min(created_at) oldest,
    count(CASE WHEN player=1 AND created_at<? THEN 1 END) pastExpiry
    FROM (SELECT created_at,1 player FROM notification_email_queue WHERE status='pending'
    UNION ALL SELECT r.created_at,0 FROM bug_report_email e JOIN bug_reports r ON r.id=e.report_id WHERE e.status='pending')`).bind(now-48*HOUR).first();
  const owners=await db.prepare("SELECT count(*) pending,min(created_at) oldest FROM operational_email WHERE status='pending'").first();
  const failures=await db.prepare(`SELECT channel,reason,count(*) n,max(failed_at) latest
    FROM email_failures WHERE failed_at>? GROUP BY channel,reason`).bind(now-24*HOUR).all();
  const summary=(channel:string)=>{
   const reasons:Record<string,number>={};
   let failed=0,lastFailureAt=0;
   for(const row of failures.results)if(row.channel===channel){
    reasons[row.reason]=Number(row.n);
    failed+=Number(row.n);
    lastFailureAt=Math.max(lastFailureAt,row.latest);
   }
   return {failed,expired:reasons.expired||0,uncertain:reasons['uncertain-expired']||0,lastFailureAt:lastFailureAt||null,reasons};
  };
  const player=summary('player'),bug=summary('bug');
  sample.email={pending:Number(q.pending),oldest:q.oldest,pastExpiry:Number(q.pastExpiry),failed:player.failed+bug.failed,
   expired:player.expired+bug.expired,uncertain:player.uncertain+bug.uncertain,player,bug,
   operational:{pending:Number(owners.pending),oldest:owners.oldest,...summary('operational')}};
 }catch{sample.email={error:true};}
 if(config.ACCOUNT_DELETION_ENABLED==='true'){
  try{sample.deletions=await db.prepare("SELECT count(*) pending,min(requested_at) oldest,(SELECT json_extract(payload,'$.status') FROM sync_state WHERE id='account-deletion-discovery') discoveryStatus FROM account_deletions WHERE status!='complete'").first();}catch{sample.deletions={error:true};}
 }
 return sample;
}
async function incidentSample(config:any,sample:any,previous:any,needsCounts:boolean,fetcher:typeof fetch){
 const db=config.DB;
 let state={...previous};
 try{
  const request=github(config,fetcher);
  const {workflow_runs:runs}=await request('/workflows/sync.yml/runs?branch=main&per_page=10');
  const completed=completedRuns(runs);
  state=observeRuns(previous,completed);
  state.through??=sample.now;
  sample.active=runs.some((run:any)=>run.status!=='completed');
  sample.runsKnown=runs.length>0;
  const last=state.incident?.last;
  if(last&&!last.cause){
   last.cause=failureCause(last);
   if(last.conclusion==='failure'){
    const {jobs}=await request('/runs/'+last.id+'/jobs?per_page=10');
    last.cause=failureCause(last,jobs.flatMap((job:any)=>job.steps||[]));
   }
  }
 }catch{/* Unavailable GitHub metadata must not block other operational checks. */}
 if(!state.incident&&!needsCounts)return state;
 try{
  const timer=await db.prepare("SELECT payload FROM sync_state WHERE id='cloudflare-sync-timer'").first();
  const t=JSON.parse(timer?.payload||'{}');
  if(Math.abs(sample.now-Date.parse(t.lastCheckedAt))<=30*60000)sample.timer=t.status;
  if(!sample.sources?.values||!sample.history?.values||!Number.isInteger(sample.statistics?.blocked))return state;
  sample.pendingRace=sample.race?.remaining;
  sample.pendingStatistics=await maintenanceCurrent(db,sample.now)?0:(await pendingStatistics(db,sample.now)).length;
  sample.queuesKnown=Number.isSafeInteger(sample.pendingRace)&&sample.pendingRace>=0;
 }catch{/* Unknown queue state must never produce a recovery. */}
 return state;
}
export async function runOperations(config:any,{now=Date.now(),fetcher=fetch,collect=collectOperations}={}){
 if(config.OPERATIONS_ENABLED!=='true')return {status:'disabled'};
 const db=config.DB,lease=crypto.randomUUID(),id='operational-monitor';
 const lock=await db.prepare("INSERT INTO sync_state(id,payload) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=json_set(sync_state.payload,'$.lease',?,'$.leaseUntil',?) WHERE COALESCE(json_extract(sync_state.payload,'$.leaseUntil'),0)<? AND COALESCE(json_extract(sync_state.payload,'$.checkedAt'),0)<?").bind(id,JSON.stringify({lease,leaseUntil:now+120000}),lease,now+120000,now,now-10*60000).run();
 if(!lock.meta.changes)return {status:'locked-or-current'};
 try{
  await db.prepare("UPDATE operational_email SET status='expired',message=NULL WHERE status='pending' AND created_at<?").bind(now-2*24*HOUR).run();
  const sample=await collect(config,now,fetcher),checks=operationalChecks(sample),notices:any[]=[],updates:any[]=[];
  if(inventoryEnabled(config)){
   try{sample.inventory=await inventoryCheck(db,now,sample.backup);}
   catch{sample.inventory={id:'backup-inventory',level:'unknown',message:'Backup inventory records unavailable.'};}
   if(config.BACKUP_INVENTORY_MODE==='alert'&&sample.inventory.level!=='pending')checks.push(sample.inventory);
  }
  // Read the small fixed set of monitor states together to keep the new
  // race check within the request's database query budget.
  const rows=await db.prepare('SELECT id,payload FROM operational_alert_state').all();
  const priorStates=new Map<string,any>(rows.results.map((r:any)=>[r.id,JSON.parse(r.payload)]));
  const syncAlerts:any[]=[];
  let stillAlerted=false;
  for(const check of checks){
   // Keep this check in the private snapshot. Never email about the alert sender itself.
   if(check.id==='operational-email')continue;
   const prior=priorStates.get(check.id);
   // A backlog inside grace is silent, but cannot count as a clean recovery sample.
   if(syncCheck(check.id)&&prior?.alerted&&check.level==='ok'&&(sample.race?.blocked||sample.race?.error)){
    stillAlerted=true;
    updates.push(db.prepare("UPDATE operational_alert_state SET payload=json_set(payload,'$.streak',0) WHERE id=?").bind(check.id));
    continue;
   }
   const {state,notice}=alertTransition(prior,check,now);
   if(syncCheck(check.id)){
    if(state.alerted)stillAlerted=true;
    if(notice)syncAlerts.push({...notice,abnormalSince:state.abnormalSince});
   }else if(notice)notices.push(notice);
   updates.push(db.prepare('INSERT INTO operational_alert_state(id,payload) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').bind(check.id,JSON.stringify(state)));
  }
  const incident=await incidentSample(config,sample,priorStates.get('sync-incident'),syncAlerts.length>0,fetcher);
  sample.backupFallback=await backupFallback(config,sample,fetcher);
  notices.push(...syncNotices(incident,sample,checks.filter(c=>syncCheck(c.id)),syncAlerts,stillAlerted));
  updates.push(db.prepare("INSERT INTO operational_alert_state(id,payload) VALUES('sync-incident',?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload").bind(JSON.stringify(incident)));
  if(notices.length)updates.push(db.prepare('INSERT INTO operational_email(id,created_at,payload) VALUES(?,?,?)').bind(crypto.randomUUID(),now,JSON.stringify(notices)));
  updates.push(db.prepare("UPDATE sync_state SET payload=? WHERE id=? AND json_extract(payload,'$.lease')=?").bind(JSON.stringify({checkedAt:now,status:'checked',checks,sample,leaseUntil:0}),id,lease));
  await db.batch(updates);
  // Keep bounded diagnostic history; unattempted stale mail must not arrive days later.
  if(!sample.email.error)await db.prepare('DELETE FROM email_failures WHERE failed_at<=?').bind(now-24*HOUR).run();
  await db.prepare('DELETE FROM operational_email WHERE created_at<?').bind(now-30*24*HOUR).run();
  return {status:'checked',alerts:notices.length,checks};
 }finally{await db.prepare("UPDATE sync_state SET payload=json_set(payload,'$.leaseUntil',0) WHERE id=? AND json_extract(payload,'$.lease')=?").bind(id,lease).run();}
}
// Separate request gives monitoring its own free Worker CPU budget.
export async function pumpOperations(config:any){
 if(config.OPERATIONS_ENABLED!=='true')return;
 const r=await fetch(config.APP_ORIGIN+'/api/operations',{method:'POST',headers:{Authorization:`Bearer ${config.SYNC_SECRET}`},redirect:'manual',signal:AbortSignal.timeout(100000)});
 if(!r.ok)throw Error('Operational monitor failed');
}

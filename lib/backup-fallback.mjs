const HOUR=3600000;
const ROOT='https://api.github.com/repos/rocatox/fantasy-stork-league/actions';
const KEY='backup-fallback';
const DUE=25*HOUR;

function github(config,fetcher){
 const token=config.GITHUB_SYNC_TOKEN?.trim();
 if(!token)throw Error('Workflow status not configured');
 return async(path,body)=>{
  const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','User-Agent':'FSL-Operations','X-GitHub-Api-Version':'2022-11-28'};
  const options=body?{method:'POST',body:JSON.stringify(body)}:{};
  if(body)headers['Content-Type']='application/json';
  const response=await fetcher(ROOT+path,{...options,headers,redirect:'manual',signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Error('Workflow request failed');
  if(!body)return response.json();
 };
}

// Both the watchdog and the runner require a successful capture step.
// A successful authorization check or a skipped job is not a recovery point.
export async function backupStatus(config,fetcher=fetch){
 const request=github(config,fetcher);
 const data=await request('/workflows/backup.yml/runs?branch=main&status=success&per_page=5');
 if(!Array.isArray(data.workflow_runs))throw Error('Invalid backup status');
 for(const run of data.workflow_runs){
  if(run.conclusion!=='success'||run.status!=='completed')continue;
  const jobs=await request('/runs/'+run.id+'/jobs?per_page=100');
  const capture=jobs.jobs.flatMap(j=>j.conclusion==='success'?j.steps||[]:[]).find(s=>s.name==='Capture, restore-check, encrypt and upload privately'&&s.conclusion==='success');
  if(capture&&Number.isFinite(Date.parse(capture.completed_at)))return {completedAt:capture.completed_at,runId:run.id};
 }
 return {completedAt:null};
}

// Recheck inside the shared Actions concurrency group. Manual runs bypass
// this guard. Preserve the ordinary daily backup if metadata is unavailable.
export async function shouldCapture(config,fallback,now=Date.now(),fetcher=fetch){
 try{
  const {completedAt}=await backupStatus(config,fetcher);
  if(!completedAt)return !fallback;
  return now-Date.parse(completedAt)>=(fallback?DUE:6*HOUR);
 }catch{return !fallback;}
}

export async function backupFallback(config,sample,fetcher=fetch){
 if(config.BACKUP_FALLBACK_ENABLED!=='true'||config.SYNC_ENABLED!=='true'||config.OPERATIONS_ENABLED!=='true')return 'disabled';
 const {now,backup}=sample;
 if(!Number.isFinite(Date.parse(backup?.completedAt))||backup.error)return 'unknown';
 if(now-Date.parse(backup.completedAt)<DUE)return 'current';
 if(sample.active)return 'busy';
 const db=config.DB;
 let stage='preflight';
 try{
  const row=await db.prepare('SELECT payload FROM sync_state WHERE id=?').bind(KEY).first();
  const attempts=JSON.parse(row?.payload||'{"attempts":[]}').attempts.filter(t=>now-t<24*HOUR);
  if(attempts.length>=2)return 'daily-limit';
  if(attempts.some(t=>now-t<2*HOUR))return 'cooldown';
  const request=github(config,fetcher);
  // Include manual runs on other branches sharing the same concurrency group.
  for(const workflow of ['backup','sync']){
   const {workflow_runs:runs}=await request('/workflows/'+workflow+'.yml/runs?per_page=10');
   if(!Array.isArray(runs)||!runs.length)return 'unknown';
   if(runs.some(run=>run.status!=='completed'))return 'busy';
  }
  // The sync timer runs in parallel. Yield during its lease and while a
  // newly dispatched sync may still be invisible to the Actions API.
  const timer=await db.prepare('SELECT payload FROM sync_state WHERE id=?').bind('cloudflare-sync-timer').first();
  const state=JSON.parse(timer?.payload||'{}');
  if(state.leaseUntil>now||now-Date.parse(state.lastDispatchAt)<10*60000)return 'busy';
  // Compare-and-set before POST. A timeout can mean GitHub accepted it.
  const payload=JSON.stringify({attempts:[...attempts,now],runId:backup.runId});
  const claim=await db.prepare('INSERT INTO sync_state(id,payload) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload WHERE sync_state.payload=?').bind(KEY,payload,row?.payload??null).run();
  if(!claim.meta.changes)return 'contended';
  stage='dispatch';
  await request('/workflows/backup.yml/dispatches',{ref:'main',inputs:{freshness_fallback:true}});
  return 'dispatched';
 }catch{return stage+'-failed';}
}

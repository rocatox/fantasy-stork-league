import {studyOrder,prioritizeDiscoveries} from './study-order.mjs';
import {studyRoster} from '../lib/study-roster.mjs';
import {buildStudy} from './build-study';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {syncBudget} from './sync-budget.mjs';
import {studyFailure,studyProgress} from './study-diagnostics.mjs';
import {reportDiagnostic} from './sync-diagnostic.mjs';
const budget=syncBudget('studies');
const origin=process.env.APP_ORIGIN||'https://fantasy-stork-league.rocatox.workers.dev';
const secret=process.env.SYNC_SECRET,token=process.env.MOVEBANK_API_TOKEN;
if(!secret||!token)throw Error('Required sync credentials are missing');
if(new URL(origin).origin!==origin||!origin.startsWith('https://'))throw Error('Invalid app origin');
const force=process.env.FORCE_RECONCILE==='true';
let ids=studyOrder(),raceReserved=false;
const timerContinuation=process.env.TIMER_TRIGGERED==='true'&&process.env.GITHUB_RUN_ATTEMPT==='1';
let recovery:{studyId:string,slot:string}|undefined,continuationReserved=false;
function requestSignal(action:string){
 if(action==='release')return AbortSignal.timeout(15000);
 // A final save may need the handoff allowance after a timed-out export.
 if(action==='checkpoint'&&raceReserved)return AbortSignal.timeout(5000);
 return budget.signal(action==='checkpoint'||action==='pendingDiscoveries'?5000:undefined);
}
async function api(body:any){
 const r=await fetch(origin+'/api/sync',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${secret}`},
  body:JSON.stringify(body),signal:requestSignal(body.action),redirect:'error'});
 if(!r.ok)throw Error(`Snapshot API returned HTTP ${r.status}`);
 return r.json() as Promise<any>;
}
// A slow or older Worker must not prevent the ordinary rotated pass.
if(!force&&budget.canStart()){
 try{
  const policy=syncPolicy();
  const reserveSlot=policy.racing?policy.slot:undefined;
  const hints=await api({action:'pendingDiscoveries',reserveSlot,timerContinuation});
  const pending=ids.filter(id=>Array.isArray(hints?.studyIds)&&hints.studyIds.includes(id));
  ids=prioritizeDiscoveries(ids,pending);
  if(timerContinuation&&reserveSlot&&hints.continuationSlot===reserveSlot&&
     pending.length===1&&hints.studyIds.length===1)recovery={studyId:pending[0],slot:reserveSlot};
  if(reserveSlot&&hints.reservedSlot===reserveSlot&&syncPolicy().slot===reserveSlot&&
     Array.isArray(hints.studyIds)&&!hints.studyIds.length){
   budget.protectRace();
   raceReserved=true;
  }
  if(pending.length)console.log(JSON.stringify({status:'discovery-priority',count:pending.length}));
 }catch{console.warn('Discovery priorities unavailable; using normal rotation.');}
}
// A whole-study retry goes behind every first attempt. A retry always gets
// fresh context and a fresh lease. Never hold a lease during the cooldown.
const queue=ids.map(studyId=>({studyId,attempt:1,readyAt:0}));
const failures=new Map();
let completed=0,limited=false,started=0,retriesStarted=0;
for(const {studyId,attempt,readyAt} of queue){
 const waitMs=readyAt-Date.now();
 if(waitMs>0&&budget.remaining()>waitMs+30000){
  while(Date.now()<readyAt)await new Promise(r=>setTimeout(r,readyAt-Date.now()));
 }
 if(!budget.canStart()||Date.now()<readyAt){
  console.log(JSON.stringify({studyId,attempt,status:'study-deferred',reason:'stage-budget',operation:'before-start',stageRemainingMs:budget.remaining()}));
  limited=true;break;
 }
 if(attempt===1)started++;else retriesStarted++;
 const progress=studyProgress(studyId,attempt,budget);
 let lease;
 try{
  const context=await api({action:'context',studyId,skipCurrent:!force,prepareRoster:true,resumeDiscovery:!force});
  lease=context.lease;
  if(!force&&(context.skipped||context.state?.lastSuccessSlot===syncPolicy().slot)){
   console.log(JSON.stringify({studyId,attempt,status:'skipped'}));
  }else{
   progress.operation='roster';
   const current=context.roster?studyRoster(studyId,context.roster,context.identities):context.current;
   const saveCheckpoint=(checkpoint:any)=>api({action:'checkpoint',studyId,lease,checkpoint});
   const snapshot=await buildStudy({...context,current,token,budget,force,saveCheckpoint,raceReserved},progress);
   progress.operation='commit';
   await api({...snapshot,action:'commit',lease});
   lease=null;
   if(recovery&&studyId===recovery.studyId&&attempt===1&&snapshot.report.resumedPartitions>0){
    continuationReserved=budget.protectContinuation(recovery.slot);
    if(continuationReserved)raceReserved=true;
   }
   console.log(JSON.stringify({...progress.fields(),status:'succeeded',resumedPartitions:snapshot.report.resumedPartitions,updated:snapshot.report.updated,lastSuccessAt:snapshot.report.lastSuccessAt,discovered:snapshot.report.discovered}));
  }
  failures.delete(studyId);
  completed++;
 }catch(error){
  const deferred=budget.exhausted(error);
  const retry=!deferred&&attempt===1&&budget.remaining()>60000;
  const failure={...progress.fields(),...studyFailure(error)};
  if(failure.reason==='study-deadline'&&progress.deadline===budget.deadline)failure.reason='stage-budget';
  console.error(JSON.stringify({...failure,status:deferred?'study-deferred':'study-failed',
   ...(deferred?{reason:'stage-budget'}:{}),snapshot:progress.operation==='commit'?'unconfirmed':'previous-retained',
   retryDelayMs:retry?30000:0,retryQueued:retry}));
  if(deferred){limited=true;break;}
  // Keep the failure visible if the budget closes before its retry.
  failures.set(studyId,failure);
  if(retry)queue.push({studyId,attempt:2,readyAt:Date.now()+30000});
 }finally{
  if(lease)await api({action:'release',studyId,lease}).catch(error=>{
   console.warn(JSON.stringify({...progress.fields(),operation:'release',status:'release-failed',...studyFailure(error)}));
  });
 }
}
let failed=failures.size>0;
budget.report(ids.length,completed,limited?'budget':failed?'failure':'complete',{
 raceReserved,continuationReserved,firstStudy:ids[0],unstarted:ids.length-started,retriesStarted,
 retriesPending:queue.length-ids.length-retriesStarted,unresolvedFailures:failures.size
});
if(failed)reportDiagnostic(failures.values().next().value);
if(budget.canStart()){
 try{
  const readback=await fetch(origin+'/api/birds',{signal:budget.signal(20000)}).then(r=>r.json()) as any;
  console.log(JSON.stringify({verifiedSources:Array.isArray(readback.sources)?readback.sources.length:undefined,birds:Array.isArray(readback.birds)?readback.birds.length:undefined}));
 }catch(error){
  console.error(JSON.stringify({operation:'readback',status:'readback-failed',...studyFailure(error)}));
  failed=true;
 }
}
if(failed)process.exitCode=1;

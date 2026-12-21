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
const ids=["24442409","21231406","76367850","212096177","173641633","864730855","4809963363","247772625","8740141174","8739749420","8702046608","8739832651","3883692006","1176017658","8732924035","927364554","2204484313"];
async function api(body:any){const r=await fetch(origin+'/api/sync',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${secret}`},body:JSON.stringify(body),signal:body.action==='release'?AbortSignal.timeout(15000):budget.signal(),redirect:'error'});if(!r.ok)throw Error(`Snapshot API returned HTTP ${r.status}`);return r.json() as Promise<any>;}
let failed=false,completed=0,limited=false,firstFailure;
studies: for(const studyId of ids){
 if(!budget.canStart()){
  console.log(JSON.stringify({studyId,status:'study-deferred',reason:'stage-budget',operation:'before-start',stageRemainingMs:budget.remaining()}));
  limited=true;break;
 }
 let done=false;
 for(let attempt=0;attempt<2&&!done;attempt++){
  const progress=studyProgress(studyId,attempt+1,budget);
  let lease;
  try{
   const force=process.env.FORCE_RECONCILE==='true';
   const context=await api({action:'context',studyId,skipCurrent:!force,prepareRoster:true});lease=context.lease;
   if(!force&&(context.skipped||context.state?.lastSuccessSlot===syncPolicy().slot)){console.log(JSON.stringify({studyId,status:'skipped'}));done=true;continue;}
   progress.operation='roster';
   const current=context.roster?studyRoster(studyId,context.roster,context.identities):context.current;
   const snapshot=await buildStudy({...context,current,token,budget,force},progress);
   progress.operation='commit';
   await api({...snapshot,action:'commit',lease});
   lease=null;
   console.log(JSON.stringify({...progress.fields(),status:'succeeded',updated:snapshot.report.updated,lastSuccessAt:snapshot.report.lastSuccessAt,discovered:snapshot.report.discovered}));done=true;
  }catch(error){
   const deferred=budget.exhausted(error);
   const retry=!deferred&&attempt===0&&budget.remaining()>60000;
   const failure={...progress.fields(),...studyFailure(error)};
   if(failure.reason==='study-deadline'&&progress.deadline===budget.deadline)failure.reason='stage-budget';
   console.error(JSON.stringify({...failure,status:deferred?'study-deferred':'study-failed',
    ...(deferred?{reason:'stage-budget'}:{}),snapshot:progress.operation==='commit'?'unconfirmed':'previous-retained',
    retryDelayMs:retry?30000:0}));
   if(deferred){limited=true;break studies;}
   if(!retry){firstFailure??=failure;break;}
   await new Promise(r=>setTimeout(r,30000));
  }
  finally{if(lease)await api({action:'release',studyId,lease}).catch(error=>{
   console.warn(JSON.stringify({...progress.fields(),operation:'release',status:'release-failed',...studyFailure(error)}));
  });
  }
}
 if(!done)failed=true;else completed++;
}
budget.report(ids.length,completed,limited?'budget':failed?'failure':'complete');
if(firstFailure)reportDiagnostic(firstFailure);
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

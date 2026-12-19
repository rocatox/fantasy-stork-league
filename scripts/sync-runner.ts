import {studyRoster} from '../lib/study-roster.mjs';
import {buildStudy} from './build-study';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {syncBudget} from './sync-budget.mjs';
const budget=syncBudget('studies');
const origin=process.env.APP_ORIGIN||'https://fantasy-stork-league.rocatox.workers.dev';
const secret=process.env.SYNC_SECRET,token=process.env.MOVEBANK_API_TOKEN;
if(!secret||!token)throw Error('Required sync credentials are missing');
if(new URL(origin).origin!==origin||!origin.startsWith('https://'))throw Error('Invalid app origin');
const ids=["24442409","21231406","76367850","212096177","173641633","864730855","4809963363","247772625","8740141174","8739749420","8702046608","8739832651","3883692006","1176017658","8732924035","927364554","2204484313"];
async function api(body:any){const r=await fetch(origin+'/api/sync',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${secret}`},body:JSON.stringify(body),signal:body.action==='release'?AbortSignal.timeout(15000):budget.signal(),redirect:'error'});if(!r.ok)throw Error(`Snapshot API returned HTTP ${r.status}`);return r.json() as Promise<any>;}
let failed=false,completed=0,limited=false;
studies: for(const studyId of ids){
 if(!budget.canStart()){limited=true;break;}
 let done=false;for(let attempt=0;attempt<2&&!done;attempt++){let lease;try{
 const force=process.env.FORCE_RECONCILE==='true';
 const context=await api({action:'context',studyId,skipCurrent:!force,prepareRoster:true});lease=context.lease;
 if(!force&&(context.skipped||context.state?.lastSuccessSlot===syncPolicy().slot)){console.log(JSON.stringify({studyId,status:'skipped'}));done=true;continue;}
 const current=context.roster?studyRoster(studyId,context.roster,context.identities):context.current;
 const snapshot=await buildStudy({...context,current,token,budget,force});
 const result=await api({...snapshot,action:'commit',lease});lease=null;
 console.log(JSON.stringify({...result,discovered:snapshot.report.discovered,eventRows:snapshot.report.eventRows}));done=true;
 }catch(error){
 if(budget.exhausted(error)){limited=true;break studies;}
 console.error(JSON.stringify({studyId,attempt:attempt+1,error:'Sync failed; previous committed snapshot retained'}));if(attempt===0&&budget.remaining()>60000)await new Promise(r=>setTimeout(r,30000));
 else break;}
 finally{if(lease)await api({action:'release',studyId,lease}).catch(()=>{});}}
 if(!done)failed=true;else completed++;
}
budget.report(ids.length,completed,limited?'budget':failed?'failure':'complete');
if(budget.canStart()){
const readback=await fetch(origin+'/api/birds',{signal:budget.signal(20000)}).then(r=>r.json()) as any;
console.log(JSON.stringify({verifiedSources:readback.sources?.length,birds:readback.birds?.length}));
}
if(failed)process.exitCode=1;

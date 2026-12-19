import {readArchive} from '../lib/history-transfer.mjs';
import {retryHistory} from '../lib/history-retry.mjs';
import {retryStatisticsBird} from '../lib/statistics-retry.mjs';
import {statisticsResponse} from '../lib/statistics-response.mjs';
import {isDeepStrictEqual} from 'node:util';
import {migrationMonths,currentMigration} from '../lib/migration-stats.mjs';
import {germanyPosition,germanyInteriorMargin,BOUNDARY_VERSION} from '../lib/geo';
import {statisticsVersion} from '../lib/statistics-queue.mjs';
import {reportDiagnostic} from './sync-diagnostic.mjs';
import {syncBudget} from './sync-budget.mjs';
const budget=syncBudget('statistics');
const origin=process.env.APP_ORIGIN||'https://storkleague.fans',secret=process.env.SYNC_SECRET;
if(!secret)throw Error('Missing sync credential');
async function api(body:any){const r=await fetch(origin+'/api/history',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${secret}`},body:JSON.stringify(body),signal:body.action==='release'?AbortSignal.timeout(15000):budget.signal(),redirect:'error'});return statisticsResponse(r,body.action);}
const deadline=budget.deadline;
const queue=await retryHistory(()=>api({action:'queue',purpose:'statistics',scheduled:true,statisticsVersion,force:process.env.STATISTICS_FORCE==='true'||!!process.env.MIGRATION_BIRD_ID}),{deadline,onRetry:r=>console.log(JSON.stringify({status:'statistics-queue-retry',...r}))});let failed=false,limited=false,completed=0;
const birds=queue.birds.filter((b:any)=>!process.env.MIGRATION_BIRD_ID||b.id===process.env.MIGRATION_BIRD_ID);
for(const bird of birds){
 if(!budget.canStart()){limited=true;break;}
 try{
  const result=await retryStatisticsBird(api,bird.id,async(context:any,lease:string)=>{
   const cached=Object.fromEntries(context.months.map((month:string)=>[month,context.summaries[month].migration]));
   const outdated=context.months.filter((m:string)=>!currentMigration(cached[m],BOUNDARY_VERSION));
   const years=[...new Set<string>(outdated.map((m:string)=>m.slice(0,4)))].sort();
   let analyzedMonths=0,reusedMonths=0,monthsRead=0,monthsWritten=0;
   let overlap=new Map<string,any[]>();
   for(const year of years){
    const targets=context.months.filter((m:string)=>m.startsWith(year+'-'));
    const needed=context.months.filter((m:string)=>m===String(Number(year)-1)+'-12'||m.startsWith(year+'-')||m===String(Number(year)+1)+'-01');
    const byMonth:any={};let index=0;
    const reads=await Promise.allSettled(Array.from({length:Math.min(3,needed.length)},async()=>{
     while(index<needed.length){
      const month=needed[index++];
      if(overlap.has(month))byMonth[month]=overlap.get(month);
      else{byMonth[month]=await readArchive(api,bird.id,lease,month);monthsRead++;}
     }
    }));
    const failure=reads.find(r=>r.status==='rejected');if(failure?.status==='rejected')throw failure.reason;
    // Only December and January can be needed again in the next year.
    overlap=new Map();
    for(const m of [year+'-12',String(Number(year)+1)+'-01'])if(byMonth[m])overlap.set(m,byMonth[m]);
    const monthRows=Object.fromEntries(targets.map((m:string)=>[m,byMonth[m]]));
    const adjacent=needed.filter((m:string)=>!targets.includes(m)).flatMap((m:string)=>byMonth[m]);
    const summaries=migrationMonths(monthRows,germanyPosition,BOUNDARY_VERSION,adjacent,germanyInteriorMargin,cached);
    // Repair context-dependent changes first. Leave a stale summary outstanding
    // until the year is safe to certify, even on an interrupted publication.
    const changed=targets.filter((month:string)=>{
     if(summaries[month]===cached[month]){reusedMonths++;return false;}
     analyzedMonths++;
     return !isDeepStrictEqual(summaries[month],cached[month]);
    });
    changed.sort((a:string,b:string)=>Number(currentMigration(cached[b],BOUNDARY_VERSION))-Number(currentMigration(cached[a],BOUNDARY_VERSION)));
    for(const month of changed){
     await api({action:'migrationSummary',birdId:bird.id,lease,month,expectedSummary:JSON.stringify(context.summaries[month]),migration:summaries[month]});
     monthsWritten++;
    }
   }
   await api({action:'rankings',birdId:bird.id,lease});
   console.log(JSON.stringify({birdId:bird.id,analyzedMonths,reusedMonths,monthsRead,monthsWritten,status:'statistics-complete',rankingPublished:true}));
  },{deadline,onRetry:r=>console.log(JSON.stringify({birdId:bird.id,status:'statistics-retry',...r}))});
  if(!result?.deferred)completed++;
  if(result?.deferred)console.log(JSON.stringify({birdId:bird.id,status:'statistics-lock-deferred',action:'claim',httpStatus:409,code:result.code}));
  if(result?.skipped)console.log(JSON.stringify({birdId:bird.id,status:'statistics-skipped',code:result.code,reason:'Bird no longer eligible'}));
 }catch(e:any){if(budget.exhausted(e)){limited=true;break;}failed=true;reportDiagnostic(e);console.error(JSON.stringify({birdId:bird.id,status:'statistics-deferred',action:e.action,httpStatus:e.status,code:e.code,reason:String(e.message).replaceAll(secret,'[redacted]').replace(/https?:\/\/\S+/g,'[URL redacted]').slice(0,240)}));}
}
const targetSlot=queue.maintenanceSlot;
if(targetSlot&&!queue.skipped&&!limited&&!failed&&completed===birds.length&&!process.env.MIGRATION_BIRD_ID&&budget.canStart()){
 const result=await api({action:'finishMaintenance',maintenanceSlot:targetSlot,statisticsVersion});
 console.log(JSON.stringify({status:'maintenance-window',targetSlot,complete:result.complete}));
}
budget.report(birds.length,completed,queue.skipped?'current':limited?'budget':failed?'failure':completed<birds.length?'deferred':'complete',{targetSlot,current:queue.current});
if(failed)process.exitCode=1;

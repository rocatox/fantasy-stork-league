import {expectedStudyLicense} from '../lib/study-access.mjs';
import {retryHistory} from '../lib/history-retry.mjs';
import {readArchiveMonth,unchangedMonth,writeArchive} from '../lib/history-transfer.mjs';
import {retainHistory,RETENTION_VERSION} from '../lib/history-retention.mjs';
import {readMovebank,readMovebankEvents,timestamp} from '../lib/feed.mjs';
import {historyRecord,mergeRecords,summarizeRecords} from '../lib/history.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {sourceIndividual} from '../lib/source-identity.mjs';
import {readIdentityCheckedEvents} from '../lib/history-identity.mjs';
import {statisticsVersion} from '../lib/statistics-queue.mjs';
import {pendingHistory} from '../lib/history-queue.mjs';
import {historyOperation,historyDiagnostic} from '../lib/history-diagnostics.mjs';
import {reportDiagnostic} from './sync-diagnostic.mjs';
import {syncBudget} from './sync-budget.mjs';
import {estimateWork} from './maintenance-estimate.mjs';
const origin=process.env.APP_ORIGIN||'https://storkleague.fans';
const token=process.env.MOVEBANK_API_TOKEN,secret=process.env.SYNC_SECRET;
if(!token||!secret||!origin.startsWith('https://'))throw Error('Missing history configuration');
const stamp=(n:number)=>new Date(n).toISOString().replace(/[-:TZ.]/g,'');
const budget=syncBudget('history'),deadline=budget.deadline;
function retry(operation:any,birdId?:string,operationName='processing'){
 let attempts=0;
 return retryHistory(()=>historyOperation(operation,operationName,++attempts),{deadline,onRetry:(details:any,error:any)=>console.log(JSON.stringify({birdId,status:'history-retrying',...historyDiagnostic(error,[token,secret]),...details}))});
}
async function request(body:any){
 const response=await fetch(origin+'/api/history',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${secret}`},body:JSON.stringify(body),redirect:'error',signal:body.action==='release'?AbortSignal.timeout(15000):budget.signal()});
 if(!response.ok)throw Error(`History storage HTTP ${response.status}`);
 return response.json() as Promise<any>;
}
async function api(body:any){
 // Completion releases the lock; do not blindly replay an ambiguous completion.
 if(body.action==='release')return request(body);
 return body.action==='complete'?historyOperation(()=>request(body),'complete'):retry(()=>request(body),body.birdId,body.action);
}
async function main(){
const verify=process.env.HISTORY_VERIFY_INCREMENTAL==='true',birdId=process.env.HISTORY_BIRD_ID;
const observeDispatch=!verify&&!birdId&&process.env.GITHUB_RUN_ATTEMPT==='1'&&process.env.GITHUB_EVENT_NAME==='workflow_dispatch'
 ?process.env.OBSERVE_DISPATCH:undefined;
const queue=await api({action:'queue',scheduled:true,statisticsVersion,force:verify||!!birdId,observeDispatch});
if(observeDispatch&&queue.observation){
 const {dispatchMs,timerAttempt,sampledAt,histories,backfills,statistics,possibleUpdates}=queue.observation;
 console.log(JSON.stringify({status:'allocation-queue-summary',dispatchMs,timerAttempt,sampledAt,
  histories,backfills,statistics,possibleUpdates,estimatedSeconds:estimateWork(queue.observation),applied:false}));
}
let failed=false;
// Oldest work first, including across sync-slot boundaries. The existing scheduled
// invocation resumes the tail without extra jobs or a larger free-plan budget.
const targetSlot=queue.maintenanceSlot??syncPolicy().maintenanceSlot;
if(queue.skipped){budget.report(0,0,'current',{targetSlot,monthsWritten:0,monthsUnchanged:0});return;}
const birds=pendingHistory(queue.birds,targetSlot,{verify,birdId});
const retention=birds.length?await api({action:'retention'}):null;
let completed=0,limited=false,monthsWritten=0,monthsUnchanged=0;
const checked=new Set();
const refreshedIndividuals=new Map<string,any[]>();
for(const bird of birds){
 if(!budget.canStart()){limited=true;break;}
 console.log(JSON.stringify({birdId:bird.id,status:'history-started',mode:bird.archiveState?.complete?'incremental':'backfill'}));
 let lease:string|undefined;
 try{
  if(!checked.has(bird.studyId)){
   const study=queue.studies.find((s:any)=>s.studyId===bird.studyId);
   const info=await retry(()=>readMovebank(token,bird.studyId,'study',{},budget),bird.id,'study-access');
   if(info.length!==1||info[0].i_have_download_access!=='true'||info[0].license_type!==(expectedStudyLicense(study)))throw Error('History access or license changed');
   checked.add(bird.studyId);
  }
  let animal=sourceIndividual(bird,refreshedIndividuals.get(bird.studyId)||queue.metadata[bird.studyId]?.individuals);
  if(!animal&&!refreshedIndividuals.has(bird.studyId)){
   refreshedIndividuals.set(bird.studyId,await retry(()=>readMovebank(token,bird.studyId,'individual',{},budget),bird.id,'individual-metadata'));
   animal=sourceIndividual(bird,refreshedIndividuals.get(bird.studyId));
  }
  if(!animal?.id)throw Error('History individual identity missing');
  async function events(query:any,reset:()=>void,onRow:(event:any)=>void,operation:string){
   const result=await readIdentityCheckedEvents({individual:animal,reset,onRow,
    read:(accept:any)=>readMovebankEvents(token!,bird.studyId,query,accept,budget),
    retry:(run:any)=>retry(run,bird.id,operation),
    refresh:async()=>{
     if(!refreshedIndividuals.has(bird.studyId))refreshedIndividuals.set(bird.studyId,await retry(()=>readMovebank(token!,bird.studyId,'individual',{},budget),bird.id,'individual-metadata'));
     return refreshedIndividuals.get(bird.studyId)!;
    }});
   animal=result!.individual;return result!.count;
  }
  lease=crypto.randomUUID();
  const context=await api({action:'claim',birdId:bird.id,lease});
  const start=Date.now(),months=new Map<string,any[]>();
  const query:any={sensor_type:'gps',individual_id:animal.id,attributes:'event_id,individual_local_identifier,tag_local_identifier,timestamp,location_long,location_lat,visible,individual_taxon_canonical_name'};
  if(context.state?.complete)query.update_ts_start=stamp(Date.parse(context.state.cursor)-86400000);
  // Start before the source's first recorded event. An explicit range also avoids
  // Movebank returning an empty unbounded export for some otherwise accessible birds.
  else if(Number.isFinite(timestamp(animal.timestamp_start)))query.timestamp_start=stamp(timestamp(animal.timestamp_start)-86400000);
  const count=await events(query,()=>months.clear(),(event:any)=>{
   const row=historyRecord(event,start);if(!row)return;
   const month=row[0].slice(0,7);if(!months.has(month))months.set(month,[]);months.get(month)!.push(row);
  },'events');
  if(!context.state?.complete&&!count)throw Error('Unexpected empty history backfill');
  for(const month of context.months||[]){const summary=context.summaries[month];if(summary.retentionVersion!==RETENTION_VERSION||summary.compactAfter&&summary.compactAfter<=start||summary.sampled&&retention.protections[bird.id]?.heldYears.includes(Number(month.slice(0,4))))if(!months.has(month))months.set(month,[]);}
  let stored=0,unchanged=0;
  for(const [month,incoming] of months){
   const archive=await readArchiveMonth(api,bird.id,lease,month),previous=archive.rows;
   let source=incoming;
   // Re-fetch a sampled month when source corrections arrive: discarded alternatives
   // cannot otherwise be recovered when a previously selected fix becomes invalid.
   const restore=!!context.summaries[month]?.sampled&&!!retention.protections[bird.id]?.heldYears.includes(Number(month.slice(0,4)));
   if(context.summaries[month]?.sampled&&(incoming.length||restore)){
    source=[];const from=Date.parse(month+'-01T00:00:00Z'),next=new Date(from);next.setUTCMonth(next.getUTCMonth()+1);
    await events({sensor_type:'gps',individual_id:animal.id,timestamp_start:stamp(from),timestamp_end:stamp(next.getTime()),attributes:query.attributes},()=>{source=[];},(event:any)=>{const r=historyRecord(event,start);if(r&&r[0].startsWith(month))source.push(r);},'month-events');
    if(!source.length&&previous.length)throw Error('Unexpected empty month reconciliation; archive preserved');
   }
   const merged=context.summaries[month]?.sampled&&(incoming.length||restore)?mergeRecords([],source):mergeRecords(previous,source);
   const retained=retainHistory(merged,{now:start,...retention.protections[bird.id]});
   const summary={...summarizeRecords(retained.rows),retentionVersion:RETENTION_VERSION,resolution:retained.resolution,compactAfter:retained.compactAfter,sampled:retained.rows.length<merged.length||(!incoming.length&&!restore&&!!context.summaries[month]?.sampled)};
   stored+=retained.rows.length;
   if(unchangedMonth(archive,context,month,retained.rows,summary)){
    unchanged++;monthsUnchanged++;continue;
   }
   await writeArchive(api,bird.id,lease,month,retained.rows,summary);
   monthsWritten++;
  }
  await api({action:'complete',birdId:bird.id,lease,startedAt:new Date(start).toISOString(),slot:targetSlot,individualId:animal.id});lease=undefined;
  completed++;
  console.log(JSON.stringify({birdId:bird.id,status:'history-succeeded',mode:context.state?.complete?'incremental':'backfill',fetched:count,months:months.size,monthsWritten:months.size-unchanged,monthsUnchanged:unchanged,recordsInTouchedMonths:stored}));
 }catch(error:any){
  if(budget.exhausted(error)){limited=true;break;}
  if(String(error?.message)==='History storage HTTP 409'){
   console.log(JSON.stringify({birdId:bird.id,status:'history-deferred',...historyDiagnostic(error,[token,secret]),reason:'Another writer is active; retry next run'}));continue;
  }
  failed=true;
  // Deliberately omit request URLs and exception stacks, which may contain a token.
  const rateLimited=String(error?.message).includes('HTTP 429');
  const diagnostic=historyDiagnostic(error,[token,secret]);
  reportDiagnostic(diagnostic);
  console.error(JSON.stringify({birdId:bird.id,status:rateLimited?'rate-limited':'history-failed',...diagnostic}));
  if(rateLimited)break;
 }finally{if(lease)await api({action:'release',birdId:bird.id,lease}).catch(()=>{});}
 await new Promise(resolve=>setTimeout(resolve,3000));
}
budget.report(birds.length,completed,limited?'budget':failed?'failure':completed<birds.length?'deferred':'complete',{targetSlot,monthsWritten,monthsUnchanged});
if(failed)process.exitCode=1;
}
await main().catch(error=>{console.error(JSON.stringify({status:'history-failed',...historyDiagnostic(error,[token,secret])}));process.exitCode=1;});

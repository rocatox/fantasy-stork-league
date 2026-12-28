import {expectedStudyLicense} from '../lib/study-access.mjs';
import {MIGRATION_START_VERSION} from '../lib/migration-start.mjs';
import {readMovebank,readMovebankEvents} from '../lib/feed.mjs';
import {arrivalCollector} from '../lib/race-observations.mjs';
import {germanyPosition,germanyInteriorMargin,BOUNDARY_VERSION} from '../lib/geo';
import {seasonWindow,RACE_VERSION} from '../lib/race.mjs';
import {racePass,raceTargetCurrent} from '../lib/race-queue.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {syncBudget} from './sync-budget.mjs';
const budget=syncBudget('race');
const origin=process.env.APP_ORIGIN||'https://storkleague.fans',secret=process.env.SYNC_SECRET,token=process.env.MOVEBANK_API_TOKEN;
if(!secret||!token||new URL(origin).origin!==origin||!origin.startsWith('https://'))throw Error('Invalid race configuration');
async function api(body:any){const r=await fetch(origin+'/api/race',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${secret}`},body:JSON.stringify(body),redirect:'error',signal:['release','cycle-end'].includes(body.action)?AbortSignal.timeout(30000):budget.signal()});if(!r.ok)throw Error(`Race API HTTP ${r.status}`);return r.json() as Promise<any>;}
const force=process.env.FORCE_RECONCILE==='true';
const queue=await api({action:'queue',force});if(queue.boundaryVersion!==BOUNDARY_VERSION||queue.version!==RACE_VERSION||queue.migrationStartVersion!==MIGRATION_START_VERSION)throw Error('Race rules mismatch');
const gaps:[number,string,'failed'|'deferred'][]=[];
const metadata=new Map();let failed=false,limited=false,completed=0,fresh=0;
// Pass-local only. Retry shared metadata and individual exports on the next run.
const unavailable=new Set<string>(),slowExports=new Map<string,number>();
const slowFailureMs=60000;
const pass=racePass(queue.targets,budget.remaining(),t=>raceTargetCurrent(t.state,syncPolicy().slot,BOUNDARY_VERSION,force));
queue.targets=pass.queue;
function yieldStudy(index:number){
 const {priority,study}=queue.targets[index];
 const peers=[],siblings=[],retries=[],siblingRetries=[];
 // Yield within priority, keeping untried siblings ahead of known retries.
 let end=index+1;
 while(end<queue.targets.length&&queue.targets[end].priority===priority){
  const t=queue.targets[end++];
  const same=t.study.studyId===study.studyId;
  if(t.failedAt)(same?siblingRetries:retries).push(t);
  else (same?siblings:peers).push(t);
 }
 queue.targets.splice(index+1,end-index-1,...peers,...siblings,...retries,...siblingRetries);
}
const {cycleId}=await api({action:'cycle-begin'});
try{
for(const [index,target] of queue.targets.entries()){
 if(raceTargetCurrent(target.state,syncPolicy().slot,BOUNDARY_VERSION,force)){completed++;continue;}
 const defer=()=>{
  limited=true;
  const slot=syncPolicy().slot;
  for(const t of queue.targets.slice(index)){
   if(raceTargetCurrent(t.state,slot,BOUNDARY_VERSION,force))completed++;
   else gaps.push([t.year,t.birdId,'deferred']);
  }
 };
 if(!budget.canStart()){defer();break;}
 const {study}=target,id=study.studyId;
 if(unavailable.has(id)){
  gaps.push([target.year,target.birdId,'failed']);
  continue;
 }
 // Only live races persist per-bird failure order for the next pass.
 if(pass.defer(target)||(target.priority===0&&(slowExports.get(id)??0)>=2)){
  gaps.push([target.year,target.birdId,'deferred']);
  continue;
 }
 const metadataStart=Date.now();
 let lease,exportStart:number|undefined;
 try{
  if(!metadata.has(study.studyId)){
   const info=await readMovebank(token,study.studyId,'study',{},budget);
   if(info.length!==1||info[0].i_have_download_access!=='true'||info[0].license_type!==(expectedStudyLicense(study)))throw Error('Study access or license changed');
   const individuals=await readMovebank(token,study.studyId,'individual',{},budget);
   const tags=await readMovebank(token,study.studyId,'tag',{attributes:'id,local_identifier'},budget);
   const deployments=await readMovebank(token,study.studyId,'deployment',{attributes:'id,individual_id,tag_id,deploy_on_timestamp,deploy_off_timestamp'},budget);
   const tagNames=new Map(tags.map(t=>[String(t.id),t.local_identifier]));
   metadata.set(study.studyId,{individuals,deployments:deployments.map(d=>({...d,tag_local_identifier:tagNames.get(String(d.tag_id))}))});
  }
  const context=await api({action:'claim',cycleId,birdId:target.birdId,year:target.year});lease=context.lease;
  const info=metadata.get(study.studyId),individualId=context.state?.individualId||target.individualId;
  const animal=info.individuals.find((a:any)=>individualId?String(a.id)===String(individualId):a.local_identifier===target.name);
  if(!animal||animal.taxon_canonical_name&&animal.taxon_canonical_name!=='Ciconia ciconia')throw Error('Race identity missing or changed');
  const deployments=info.deployments.filter((d:any)=>String(d.individual_id)===String(animal.id));
  if(!deployments.length||deployments.some((d:any)=>!d.tag_local_identifier))throw Error('Race deployment identity missing');
  const now=Date.now(),window=seasonWindow(target.year),collector=arrivalCollector({year:target.year,individual:animal,deployments,classify:germanyPosition,interior:germanyInteriorMargin,now});
  const stamp=(n:number)=>new Date(n).toISOString().replace(/[-:TZ.]/g,'');
  exportStart=now;
  await readMovebankEvents(token,study.studyId,{sensor_type:'gps',individual_id:animal.id,timestamp_start:stamp(window.start-31*86400000),timestamp_end:stamp(Math.min(now,window.end+31*86400000)),attributes:'event_id,individual_local_identifier,tag_local_identifier,timestamp,location_long,location_lat,visible,individual_taxon_canonical_name'},(e:any)=>collector.add(e),budget);
  exportStart=undefined;
  const result=await api({action:'commit',birdId:target.birdId,year:target.year,lease,result:{...collector.result(),individualId:String(animal.id),startedAt:new Date(now).toISOString(),boundaryVersion:BOUNDARY_VERSION}});lease=null;completed++;fresh++;pass.verified(id,index);
  console.log(JSON.stringify({birdId:target.birdId,year:target.year,status:result.status,revision:result.revision,arrival:result.arrival?.observedAt||null}));
 }catch(error){
  if(budget.exhausted(error)){defer();break;}
  if(!metadata.has(id)){
   unavailable.add(id);
   const elapsed=Date.now()-metadataStart;
   if(elapsed>=slowFailureMs)pass.failed(elapsed);
  }
  if(exportStart!==undefined&&Date.now()-exportStart>=slowFailureMs){
   pass.failed(Date.now()-exportStart);
   const count=(slowExports.get(id)??0)+1;
   slowExports.set(id,count);
   if(count===1)yieldStudy(index);
  }
  failed=true;gaps.push([target.year,target.birdId,'failed']);console.error(JSON.stringify({birdId:target.birdId,year:target.year,status:'race-failed',message:'Previous committed result retained; inspect source access and deployment metadata'}));}
 finally{if(lease)await api({action:'release',birdId:target.birdId,year:target.year,lease}).catch(()=>{});}
}
}finally{await api({action:'cycle-end',cycleId,remaining:queue.targets.length-completed,gaps});}
budget.report(queue.targets.length,completed,limited?'budget':failed?'failure':'complete',{
 fresh,cached:completed-fresh,failedChecks:gaps.filter(g=>g[2]==='failed').length,
 liveOnly:!force&&queue.targets.every((t:any)=>t.priority===0),
 workflowStartMs:Number(process.env.SYNC_STARTED_MS)||null
});if(failed)process.exitCode=1;

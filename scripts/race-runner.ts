import {expectedStudyLicense} from '../lib/study-access.mjs';
import {MIGRATION_START_VERSION} from '../lib/migration-start.mjs';
import {readMovebank,readMovebankEvents} from '../lib/feed.mjs';
import {arrivalCollector} from '../lib/race-observations.mjs';
import {germanyPosition,germanyInteriorMargin,BOUNDARY_VERSION} from '../lib/geo';
import {seasonWindow,RACE_VERSION} from '../lib/race.mjs';
import {raceQueueOrder} from '../lib/race-queue.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {syncBudget} from './sync-budget.mjs';
const budget=syncBudget('race');
const origin=process.env.APP_ORIGIN||'https://storkleague.fans',secret=process.env.SYNC_SECRET,token=process.env.MOVEBANK_API_TOKEN;
if(!secret||!token||new URL(origin).origin!==origin||!origin.startsWith('https://'))throw Error('Invalid race configuration');
async function api(body:any){const r=await fetch(origin+'/api/race',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${secret}`},body:JSON.stringify(body),redirect:'error',signal:['release','cycle-end'].includes(body.action)?AbortSignal.timeout(30000):budget.signal()});if(!r.ok)throw Error(`Race API HTTP ${r.status}`);return r.json() as Promise<any>;}
const force=process.env.FORCE_RECONCILE==='true';
const queue=await api({action:'queue',force});if(queue.boundaryVersion!==BOUNDARY_VERSION||queue.version!==RACE_VERSION||queue.migrationStartVersion!==MIGRATION_START_VERSION)throw Error('Race rules mismatch');
const gaps:[number,string,'failed'|'deferred'][]=[];
const metadata=new Map();let failed=false,limited=false,completed=0;
queue.targets.sort(raceQueueOrder);
const {cycleId}=await api({action:'cycle-begin'});
try{
for(const [index,target] of queue.targets.entries()){
 if(!target.state?.checkGap&&target.state?.migrationStartVersion===MIGRATION_START_VERSION&&target.state?.version===RACE_VERSION&&target.state?.slot===syncPolicy().slot&&target.state?.boundaryVersion===BOUNDARY_VERSION&&!force){completed++;continue;}
 const defer=()=>{
  limited=true;
  for(const t of queue.targets.slice(index))if(force||t.state?.slot!==syncPolicy().slot)gaps.push([t.year,t.birdId,'deferred']);
 };
 if(!budget.canStart()){defer();break;}
 let lease;
 try{
  const study=target.study;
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
  await readMovebankEvents(token,study.studyId,{sensor_type:'gps',individual_id:animal.id,timestamp_start:stamp(window.start-31*86400000),timestamp_end:stamp(Math.min(now,window.end+31*86400000)),attributes:'event_id,individual_local_identifier,tag_local_identifier,timestamp,location_long,location_lat,visible,individual_taxon_canonical_name'},(e:any)=>collector.add(e),budget);
  const result=await api({action:'commit',birdId:target.birdId,year:target.year,lease,result:{...collector.result(),individualId:String(animal.id),startedAt:new Date(now).toISOString(),boundaryVersion:BOUNDARY_VERSION}});lease=null;completed++;
  console.log(JSON.stringify({birdId:target.birdId,year:target.year,status:result.status,revision:result.revision,arrival:result.arrival?.observedAt||null}));
 }catch(error){if(budget.exhausted(error)){defer();break;}failed=true;gaps.push([target.year,target.birdId,'failed']);console.error(JSON.stringify({birdId:target.birdId,year:target.year,status:'race-failed',message:'Previous committed result retained; inspect source access and deployment metadata'}));}
 finally{if(lease)await api({action:'release',birdId:target.birdId,year:target.year,lease}).catch(()=>{});}
}
}finally{await api({action:'cycle-end',cycleId,remaining:queue.targets.length-completed,gaps});}
budget.report(queue.targets.length,completed,limited?'budget':failed?'failure':'complete');if(failed)process.exitCode=1;

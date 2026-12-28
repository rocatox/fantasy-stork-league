import {BudgetReached} from './sync-budget.mjs';
import {expectedStudyLicense} from '../lib/study-access.mjs';
import {readMovebank,readMovebankEvents,timestamp,validEvent} from '../lib/feed.mjs';
import {distanceMiles,countryLabel,BOUNDARY_VERSION} from '../lib/geo';
import {syncPolicy,speciesOf,sameRing} from '../lib/sync-policy.mjs';
import {keepBird} from '../lib/bird-lifecycle.mjs';
import {retryHistory} from '../lib/history-retry.mjs';
import {studyFailure,studyProgress} from './study-diagnostics.mjs';
import {discoveryKey,packDiscovery,unpackDiscovery} from './discovery-checkpoint.mjs';
import {usableCheckpoint} from '../lib/discovery-checkpoint.mjs';
const DAY=86400000;
const stamp=(v:number)=>new Date(v).toISOString().replace(/[-:TZ.]/g,'');
export async function buildStudy({study,current,metadata,state,token,force=false,now=Date.now(),sleep,budget,raceReserved=false,discoveryCheckpoint,saveCheckpoint}:any,progress=studyProgress(study.studyId,1,budget)){
 const deadline=Math.min(Date.now()+18*60000,budget?.deadline??Infinity);
 progress.deadline=deadline;
 function retry(operation:string,read:any){
  progress.operation=operation;
  progress.sourceAttempt=0;
  return retryHistory(()=>{progress.sourceAttempt++;return read();},{
   deadline,...(sleep?{sleep}:{}),
   onRetry:({attempt,delayMs},error)=>{
    progress.retries++;
    console.log(JSON.stringify({...progress.fields(),status:'source-request-retrying',nextSourceAttempt:attempt,delayMs,...studyFailure(error)}));
   }
  });
 }
 const policy=syncPolicy(now);const report:any={studyId:study.studyId,startedAt:new Date(now).toISOString(),status:'running',updated:0,discovered:0,metadataRefreshed:false,intervalHours:policy.intervalHours};
  const discovery=force||metadata?.importerVersion!==2||metadata?.day!==policy.discoveryDay;
  progress.mode=discovery?'discovery':'incremental';
  if(discovery){
   const info=await retry('study-access',()=>readMovebank(token,study.studyId,'study',{},budget));const expected=expectedStudyLicense(study);
   if(info.length!==1||info[0].i_have_download_access!=='true'||info[0].license_type!==expected)throw Error('Study access or license changed; review required');
   const individuals=await retry('individual-metadata',()=>readMovebank(token,study.studyId,'individual',{},budget));
   const deployments=await retry('deployment-metadata',()=>readMovebank(token,study.studyId,'deployment',{attributes:'id,individual_id,tag_id,deploy_on_timestamp,deploy_off_timestamp'},budget));
   progress.operation='validate-metadata';progress.sourceAttempt=undefined;
   if(!individuals.length||!('taxon_canonical_name' in individuals[0]||'individual_taxon_canonical_name' in individuals[0]))throw Error('Individual metadata schema changed');
   metadata={importerVersion:2,day:policy.discoveryDay,individuals,deployments};report.metadataRefreshed=true;
  }
  progress.operation='prepare-events';
  const {individuals,deployments}=metadata;
  const query:any={sensor_type:'gps',timestamp_start:stamp(now-30*DAY),attributes:'individual_local_identifier,tag_local_identifier,timestamp,location_long,location_lat,visible,individual_taxon_canonical_name'};
  // Daily full reconciliation discovers new eligible birds and catches corrected records.
  // Other runs use the documented update timestamp, with overlap for late telemetry.
  if(!discovery&&state?.lastSuccessAt)query.update_ts_start=stamp(Date.parse(state.lastSuccessAt)-DAY);
  report.eventRows=0;
  // Dense collaborator studies can time out on a whole-study export. Query each
  // white-stork individual without relying on metadata freshness to omit birds.
  const partitions=study.eventPartition==='individual'?individuals.filter((a:any)=>speciesOf(a)==='Ciconia ciconia').map((a:any)=>({...query,individual_id:a.id})):[query];
  progress.partitionsTotal=partitions.length;
  // Only new Workers advertise support (null means no saved progress).
  const enabled=discovery&&!force&&study.eventPartition==='individual'&&discoveryCheckpoint!==undefined&&saveCheckpoint;
  const key=enabled?discoveryKey(study,policy.slot,state,metadata):null;
  const restored=enabled?unpackDiscovery(discoveryCheckpoint,key,partitions.length,now):null;
  const latest=restored?.latest??new Map(),hourly=restored?.hourly??new Map();
  let valid=restored?.valid??0,saved=restored?.completed??0;
  if(restored){
   report.discoveryStartedAt=new Date(restored.started).toISOString();
   report.resumedPartitions=progress.partitionsCompleted=saved;
   report.eventRows=progress.eventRows=restored.rows;
   console.log(JSON.stringify({...progress.fields(),status:'discovery-resumed'}));
  }
  async function checkpoint(){
   const done=progress.partitionsCompleted;
   if(!enabled||done<=saved||done>=partitions.length||(!raceReserved&&budget?.remaining?.()<5000))return;
   try{
    const value=packDiscovery(key,restored?.started??now,done,report.eventRows,valid,hourly);
    if(!usableCheckpoint(value,Date.now()))throw Error('Checkpoint unavailable');
    await saveCheckpoint(value);
    saved=done;
   }catch{
    // Optional acceleration must never mask a source error or abort a good export.
    console.warn(JSON.stringify({studyId:study.studyId,status:'checkpoint-unavailable',partitionsCompleted:done}));
   }
  }
  let lastProgress=Date.now();
  try{
  for(const part of partitions.slice(saved)){
   progress.operation='events';progress.sourceAttempt=undefined;
   if(raceReserved&&budget.remaining()===0)throw new BudgetReached();
   if(Date.now()>=deadline)throw Error('Study download budget exhausted; previous snapshot retained');
   // Stage each attempt separately: a broken stream must not leave partial fixes
   // or inflate counts, and a retry must not re-download completed individuals.
   const staged=await retry('events',async()=>{
    const latest=new Map<string,any>(),hourly=new Map<string,Map<number,any>>();let valid=0;
    const count=await readMovebankEvents(token,study.studyId,part,(e:any)=>{
     if(!validEvent(e,now))return;valid++;const name=e.individual_local_identifier,t=timestamp(e.timestamp);
     if(!latest.has(name)||t>timestamp(latest.get(name).timestamp))latest.set(name,e);
     if(!hourly.has(name))hourly.set(name,new Map());const bucket=Math.floor(t/3600000),slots=hourly.get(name)!;
     if(!slots.has(bucket)||t>timestamp(slots.get(bucket).timestamp))slots.set(bucket,e);
    },budget);
    return {latest,hourly,valid,count};
   });
   report.eventRows+=staged.count;valid+=staged.valid;
   progress.partitionsCompleted++;
   progress.eventRows=report.eventRows;
   progress.sourceAttempt=undefined;
   if(Date.now()-lastProgress>=60000){
    console.log(JSON.stringify({...progress.fields(),status:'study-progress'}));
    lastProgress=Date.now();
   }
   for(const [name,e] of staged.latest)if(!latest.has(name)||timestamp(e.timestamp)>timestamp(latest.get(name).timestamp))latest.set(name,e);
   for(const [name,slots] of staged.hourly){if(!hourly.has(name))hourly.set(name,new Map());for(const [bucket,e] of slots){const prior=hourly.get(name)!.get(bucket);if(!prior||timestamp(e.timestamp)>timestamp(prior.timestamp))hourly.get(name)!.set(bucket,e);}}
   // Keep the last resumable prefix if the final export or commit may time out.
   if(enabled&&(progress.partitionsCompleted%24===0||
      (raceReserved&&progress.partitionsCompleted===partitions.length-1&&budget.remaining()<180000)))await checkpoint();
  }
  }catch(error){await checkpoint();throw error;}
  progress.operation='validate-events';
  report.validEventRows=valid; if(discovery&&report.eventRows===0&&current.some(b=>b.studyId===study.studyId&&Date.parse(b.latestValidFixUtc)>=now-30*DAY))throw Error('Movebank unexpectedly returned an empty event export; existing data retained');
  progress.operation='assemble-snapshot';
  const visible=current.filter(b=>b.studyId!==study.studyId||keepBird(b,now));
  const birds:any[]=[];
  for(const animal of individuals){
   if(speciesOf(animal)!=='Ciconia ciconia')continue;
   const name=animal.local_identifier,e=latest.get(name);
   const matches=current.filter((b:any)=>b.studyId===study.studyId&&(b.individualId?String(b.individualId)===String(animal.id):b.name===name));
   if(matches.length>1)throw Error('Duplicate stable individual identity; review required');
   const previous:any=matches[0],id=previous?.id||study.studyId+':'+name;
   if(!previous&&(!discovery||!e))continue;
   const b:any=previous?{...previous}:{id,name,studyId:study.studyId,study:study.study,sourceUrl:study.sourceUrl,history:[],ageYears:null,minimumAgeYears:null,distanceObservedKm:null};
   b.individualId=String(animal.id);b.sourceName=name;
   b.mortalityDate=animal.mortality_date||null;
   b.ringId=animal.ring_id||previous?.ringId||null;b.sex=animal.sex||null;b.recordedDead=Boolean(animal.mortality_date);
   b.minimumAgeYears=animal.latest_date_born?Math.round((now-timestamp(animal.latest_date_born))/(365.2425*DAY)*100)/100:null;
   b.ageYears=animal.exact_date_of_birth?Math.round((now-timestamp(animal.exact_date_of_birth))/(365.2425*DAY)*100)/100:null;
   const own=deployments.filter((d:any)=>d.individual_id===animal.id);b.currentDeployment=own.some((d:any)=>d.deploy_on_timestamp&&timestamp(d.deploy_on_timestamp)<=now&&(!d.deploy_off_timestamp||timestamp(d.deploy_off_timestamp)>now));
   if(e&&(!previous?.syncedAt||timestamp(e.timestamp)>=Date.parse(previous.latestValidFixUtc))){
    const lat=Number(e.location_lat),lon=Number(e.location_long),moved=lat!==b.latitude||lon!==b.longitude;
    b.latitude=lat;b.longitude=lon;b.latestValidFixUtc=new Date(timestamp(e.timestamp)).toISOString();b.latestTagId=e.tag_local_identifier;
    if(moved||!previous?.syncedAt||previous?.boundaryVersion!==BOUNDARY_VERSION)b.distanceToGermanyMiles=distanceMiles(lon,lat);
    if(moved||!previous?.syncedAt||previous?.boundaryVersion!==BOUNDARY_VERSION){const country=countryLabel(lon,lat);b.countryCode=country.code;b.country=country.name;b.boundaryVersion=BOUNDARY_VERSION;}
   }
   if(b.boundaryVersion!==BOUNDARY_VERSION){b.distanceToGermanyMiles=distanceMiles(b.longitude,b.latitude);const c=countryLabel(b.longitude,b.latitude);b.countryCode=c.code;b.country=c.name;b.boundaryVersion=BOUNDARY_VERSION;}
   // A full reconciliation is authoritative when the previous fix has been withdrawn.
   if(discovery&&!e)b.reviewRequired=true;
   else b.reviewRequired=Boolean(Math.abs(b.distanceToGermanyMiles-450)<50/1609.344||!own.length);
   b.duplicateRingReview=Boolean(b.ringId&&visible.some(other=>other.id!==id&&sameRing(other.ringId,b.ringId)));b.reviewRequired=b.reviewRequired||b.duplicateRingReview;
   if(hourly.has(name)){
    const h=new Map((discovery?[]:(b.history||[])).map((p:any)=>[p[2],p]));
    for(const event of hourly.get(name)!.values()){const t=new Date(timestamp(event.timestamp)).toISOString();h.set(t,[Number(event.location_long),Number(event.location_lat),t]);}
    const track:any[]=[...h.values()].filter((p:any)=>Date.parse(p[2])>=now-30*DAY).sort((a:any,c:any)=>Date.parse(a[2])-Date.parse(c[2]));
    b.history=track.filter((_:any,i:number)=>i%Math.max(1,Math.ceil(track.length/240))===0);if(track.length&&b.history.at(-1)!==track.at(-1))b.history.push(track.at(-1));
    // Do not carry the old audit's distance into a new reporting window.
    b.distanceObservedKm=null;b.historyDescription='Hourly samples of valid observations from the past 30 days';
   }
   b.syncedAt=new Date().toISOString();birds.push(b);report.updated++;if(!previous)report.discovered++;
  }
 const lastSuccessAt=new Date().toISOString();report.status='succeeded';report.lastSuccessAt=lastSuccessAt;report.finishedAt=lastSuccessAt;
 return {studyId:study.studyId,birds,metadata,state:{importerVersion:2,lastSuccessAt,lastSuccessSlot:policy.slot,discoveryDay:metadata.day},report};
}

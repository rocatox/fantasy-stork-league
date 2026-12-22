import {syncPolicy} from './sync-policy.mjs';
const DAY=86400000;
export function retiredStudyBird(b){return String(b?.studyId)==='10449318'||String(b?.id||'').startsWith('10449318:');}
export function birdStatus(b,now=Date.now()){
 if(retiredStudyBird(b))return 'unavailable';
 if(b.recordedDead)return 'deceased';
 const fix=Date.parse(b.latestValidFixUtc);
 return !Number.isFinite(fix)||now-fix>30*DAY?'inactive':'active';
}
export function seasonProtected(now=Date.now()){
 const year=new Date(now).getUTCFullYear();
 return now>=Date.parse(`${year}-01-16T05:00:00Z`)&&now<Date.parse(`${year}-07-31T04:00:00Z`);
}
export function keepBird(b,now=Date.now()){return !retiredStudyBird(b)&&(birdStatus(b,now)==='active'||seasonProtected(now));}
// Public visibility still expires at 30 days. Private import context must keep
// stable identities until the source can actually confirm inactivity.
export function keepForImport(b,now=Date.now()){
 return keepBird(b,now)||birdStatus(b,now)==='inactive';
}

export function retentionDecision(b,report,now=Date.now()){
 if(keepBird(b,now))return 'keep';
 if(birdStatus(b,now)!=='inactive')return 'remove';
 return confirmedInactivity(b,report,now)?'remove':'hold';
}

// Confirmation is independent of seasonal retention: a pre-deadline gap
// can first be verified after the season opens, when removal is prohibited.
export function confirmedInactivity(b,report,now=Date.now()){
 // Only the latest committed full study export can establish absence. A
 // successful incremental check, checkpoint or unrelated study cannot.
 if(birdStatus(b,now)!=='inactive'||!b.individualId||!b.studyId||report?.studyId!==b.studyId||
    report.status!=='succeeded'||report.metadataRefreshed!==true||!(report.validEventRows>0))return false;
 const start=Date.parse(report.startedAt),end=Date.parse(report.lastSuccessAt);
 const first=report.resumedPartitions?Date.parse(report.discoveryStartedAt):start;
 const synced=Date.parse(b.syncedAt),fix=Date.parse(b.latestValidFixUtc);
 const maxAge=(syncPolicy(now).intervalHours+1)*3600000;
 return fix+30*DAY<first&&first<=start&&start<=synced&&synced<=end&&end<=now&&now-first<=maxAge;
}
export function birdRecord(b){return {id:b.id,name:b.name,...(b.displayName?{displayName:b.displayName}:{}),studyId:b.studyId,study:b.study,ringId:b.ringId||null,sourceUrl:b.sourceUrl};}
// Cache only roster metadata. Daily discovery still fetches every source individual.
export function rosterMetadata(metadata,birds){
 const names=new Set(birds.filter(b=>!b.individualId).map(b=>b.name));
 const sourceIds=new Set(birds.filter(b=>b.individualId).map(b=>String(b.individualId)));
 const individuals=(metadata.individuals||[]).filter(a=>sourceIds.has(String(a.id))||names.has(a.local_identifier));
 const ids=new Set(individuals.map(a=>String(a.id)));
 return {...metadata,individuals,deployments:(metadata.deployments||[]).filter(d=>ids.has(String(d.individual_id)))};
}

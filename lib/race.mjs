import {MIGRATION_START_VERSION} from './migration-start.mjs';
import {implausibleLeg,ARRIVAL_CONTEXT_MS,BRIEF_LEG_MS} from './gps-quality.mjs';
import {syncPolicy} from './sync-policy.mjs';
import {cutoff} from './rules.mjs';
export const LIVE_CHECK_MS=2*3600000;
export const WARNING_GRACE_MS=30*60000;
export const RACE_VERSION=4;
export const PROVISIONAL_MS=72*60*60*1000;
export function seasonWindow(year){
 if(!Number.isInteger(year)||year<2026||year>2100)throw Error('Invalid season');
 return {start:cutoff(year),end:Date.parse(`${year}-07-01T04:00:00Z`)};
}
export function validArrival(a,year,now=Date.now()){
 if(a===null)return true;
 const {start,end}=seasonWindow(year);
 const fix=f=>typeof f?.eventId==='string'&&f.eventId.length>0&&f.eventId.length<=200&&typeof f.tagId==='string'&&Number.isFinite(Date.parse(f.observedAt))&&new Date(Date.parse(f.observedAt)).toISOString()===f.observedAt&&Date.parse(f.observedAt)<=now&&Number.isFinite(f.longitude)&&Math.abs(f.longitude)<=180&&Number.isFinite(f.latitude)&&Math.abs(f.latitude)<=90;
 if(!fix(a)||!fix(a.confirmation)||a.qualityVersion!==4)return false;
 const c=a.confirmation,t=Date.parse(a.observedAt),ct=Date.parse(c.observedAt),point=f=>[f.longitude,f.latitude,f.observedAt];
 if(t<start||t>=end||ct<=t||ct>=end+ARRIVAL_CONTEXT_MS||c.eventId===a.eventId||c.tagId!==a.tagId||implausibleLeg(point(a),point(c)))return false;
 if(a.support==='repeat-inside')return !a.before;
 const b=a.before,bt=Date.parse(b?.observedAt);
 return a.support==='surrounding'&&fix(b)&&b.eventId!==a.eventId&&b.eventId!==c.eventId&&b.tagId===a.tagId&&bt>=start-ARRIVAL_CONTEXT_MS&&bt<t&&t-bt<=BRIEF_LEG_MS&&ct-t<=BRIEF_LEG_MS&&!implausibleLeg(point(b),point(a));
}
export function reconcileResult(previous,result,now=Date.now()){
 const change=Date.parse(previous?.changedAt);
 const changed=!previous||previous.version!==RACE_VERSION||JSON.stringify(previous.arrival)!==JSON.stringify(result.arrival)||previous.boundaryVersion!==result.boundaryVersion||
  !(change>=seasonWindow(result.year).start&&change<=Date.parse(previous.checkedAt)&&change<=now);
 return {...result,version:RACE_VERSION,checkedAt:new Date(now).toISOString(),changedAt:changed?new Date(now).toISOString():previous.changedAt,revision:(previous?.revision||0)+(changed?1:0)};
}
export function raceCheck(result,year,start,now){
 const valid=result?.version===RACE_VERSION&&validArrival(result.arrival,year,now);
 const began=Date.parse(result?.startedAt),checked=Date.parse(result?.checkedAt),change=Date.parse(result?.changedAt);
 const verified=valid&&began>=start&&began<=checked&&change>=start&&change<=checked&&checked<=now;
 return {began,checked,valid,verified};
}
// Inputs are already restricted to a member's league by the endpoint.
export function standings(league,results,now=Date.now()){
 const {start,end}=seasonWindow(league.year);
 const eligibleLeague=league.status==='ready'&&league.picks.length>0&&league.size>0&&league.picks.length===league.size*league.members.length&&new Set(league.picks.map(p=>p.birdId)).size===league.picks.length&&league.picks.every(p=>league.members.some(m=>m.id===p.userId))&&league.members.every(m=>league.picks.some(p=>p.userId===m.id));
 const base={year:league.year,start:new Date(start).toISOString(),end:new Date(end).toISOString(),rulesVersion:RACE_VERSION};
 if(!eligibleLeague)return {...base,status:league.status==='disbanded'?'disbanded':'draft-incomplete',teams:[],birds:[],provisional:false};
 const byId=new Map(results.filter(r=>r.year===league.year).map(r=>[r.birdId,r]));
 // A correction restarts review for the entire league. A successful export for
 // one bird (or a separate roster sync) cannot verify another bird's season.
 let changedAt=start,checkedAt=Infinity,pending=false,stale=false;
 for(const p of league.picks){
  const change=Date.parse(byId.get(p.birdId)?.changedAt);
  if(change<=now)changedAt=Math.max(changedAt,change);
 }
 const provisionalUntil=Math.max(changedAt,now>=end?end:start)+PROVISIONAL_MS;
 const verificationDue=now>=end&&now>=provisionalUntil;
 // Compare export slots, not commit times. A continuation can finish a slot
 // without re-downloading birds already checked by an earlier pass.
 const live=now>=start&&now<end,slots=new Set();
 let warningOverdue=false,checkFailed=false,deferred=false;
 const birds=league.picks.map(p=>{
  const result=byId.get(p.birdId);
  const {began,checked,valid,verified}=raceCheck(result,league.year,start,now);
  const missing=!verified||(now>=end&&began<end);
  // Once verified, later daily/monthly maintenance gaps do not undo a finish.
  const failed=live&&result?.checkGap==='failed';
  if(live&&result?.checkGap==='deferred')deferred=true;
  if(failed)checkFailed=true;
  if(live&&verified)slots.add(result.slot??syncPolicy(began).slot);
  const overdue=verified&&(verificationDue?began<provisionalUntil:now-checked>(live?LIVE_CHECK_MS:12*3600000));
  if(overdue&&(!live||now-checked>LIVE_CHECK_MS+WARNING_GRACE_MS))warningOverdue=true;
  if(missing)pending=true;
  if(overdue||failed)stale=true;
  if(verified)checkedAt=Math.min(checkedAt,checked);
  const arrival=valid&&now>=start?result.arrival:null;
  const status=now<start?'not-started':arrival?'arrived':missing||overdue||failed?'awaiting-data':now>=end?'nonfinisher':'racing';
  return {birdId:p.birdId,bird:p.bird||null,userId:p.userId,arrival,migrationStart:valid&&now>=start&&result.migrationStartVersion===MIGRATION_START_VERSION&&result.migrationStart?{version:MIGRATION_START_VERSION,observedAt:result.migrationStart.observedAt,confirmedAt:result.migrationStart.confirmedAt}:null,rank:null,points:0,status,checkedAt:verified?result.checkedAt:null};
 });
 const finishers=birds.filter(b=>b.arrival).sort((a,b)=>a.arrival.observedAt.localeCompare(b.arrival.observedAt)||a.birdId.localeCompare(b.birdId));
 for(let i=0;i<finishers.length;){let j=i+1;while(j<finishers.length&&finishers[j].arrival.observedAt===finishers[i].arrival.observedAt)j++;
  const points=birds.length-i-(j-i-1)/2;
  for(let k=i;k<j;k++){finishers[k].rank=i+1;finishers[k].points=points;}i=j;
 }
 const teams=league.members.map(m=>({userId:m.id,name:m.name,points:birds.filter(b=>b.userId===m.id).reduce((n,b)=>n+b.points,0),arrivals:birds.filter(b=>b.userId===m.id&&b.arrival).length,rank:0})).sort((a,b)=>b.points-a.points||a.userId.localeCompare(b.userId));
 teams.forEach((t,i)=>t.rank=i&&teams[i-1].points===t.points?teams[i-1].rank:i+1);
 const checksIncomplete=slots.size>1||deferred;
 const settled=verificationDue&&!pending&&!stale;
 return {...base,status:now<start?'not-started':settled?'complete':now>=end?'reconciling':'racing',provisional:now>=start&&(!settled&&(pending||stale||checksIncomplete||now<provisionalUntil)),provisionalUntil:new Date(provisionalUntil).toISOString(),dataPending:pending,dataStale:stale,warningOverdue,checkFailed,checksIncomplete,checkedAt:Number.isFinite(checkedAt)?new Date(checkedAt).toISOString():null,teams,birds:birds.sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity)||a.birdId.localeCompare(b.birdId))};
}

import {cutoff,turn} from './rules.mjs';

// Only operate on the current league, never replay gameplay on historical snapshots.
// Removing a seat from every snake round is equivalent to filtering the pick log.
export function recoverDraft(league,now){
 if(league.status!=='draft'||!(now<cutoff(league.year))||!league.members.some(m=>m.deleted))return false;
 const members=league.members.filter(m=>!m.deleted);
 const removed=new Set(league.members.filter(m=>m.deleted).map(m=>m.id));
 const picks=league.picks.filter(p=>!removed.has(p.userId));
 const total=members.length*league.size;
 if(members.length>=2&&(!Number.isInteger(league.size)||league.size<1||picks.length>total||
    picks.some((p,i)=>p.userId!==members[turn(i,members.length)].id)))return false;

 league.members=members;
 league.picks=picks;
 if(members.length&&!members.some(m=>m.id===league.owner)){
  league.owner=members.reduce((a,b)=>(b.joinedOrder??members.indexOf(b))<(a.joinedOrder??members.indexOf(a))?b:a).id;
 }
 if(members.length<2){
  league.status='disbanded';
  league.disbandedAt=new Date(now).toISOString();
  league.disbandReason='Fewer than two managers remain';
  league.invite='deleted-'+league.id;
 }else if(picks.length===total){
  league.status='ready';
  league.draftCompletedAt=new Date(now).toISOString();
  league.draftCompletedBy='system';
 }
 // Pick indices can repeat after compaction. Give future turn prompts fresh IDs.
 league.draftRecoveredAt=new Date(now).toISOString();
 league.draftRevision=(league.draftRevision||0)+1;
 return true;
}

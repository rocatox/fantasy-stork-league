import {DAY,cutoff,turn} from './rules.mjs';

// A snake turnaround starts a fresh turn even when the manager stays the same.
export function draftWait(league,now){
 if(league?.status!=='draft'||!league.members.length||!league.size)return null;
 const {picks,members,size}=league,end=cutoff(league.year);
 if(!(now<end)||picks.length>=members.length*size)return null;
 const manager=members[turn(picks.length,members.length)];
 if(!manager?.id||manager.deleted)return null;
 const started=Date.parse(picks.length?picks.at(-1).pickedAt:league.draftStartedAt);
 const since=league.draftRecoveredAt?Math.max(started,Date.parse(league.draftRecoveredAt)):started;
 if(!Number.isFinite(since)||now-since<DAY)return null;
 return {
  manager:manager.id,hours:Math.floor((now-since)/3600000),
  // The final day already has two dedicated deadline reminders.
  reminder:now<end-DAY?'draft-wait:'+picks.length+':'+(league.draftRevision||0):null
 };
}

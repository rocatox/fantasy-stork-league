// Frozen pre-G9.4.5a comparator for local rehearsals only.
// Advisory only. No synchronization stage imports this policy. All times are milliseconds.
const minute=60000;
export function adaptive(input){return recommendation(input).cutoff??Infinity;}

export function recommendation({recentDelays,tick,origin,now,attempt,remaining,reason,failed,fresh,elapsed,work,raceEnd,windowEnd}){
 // Preserve ordinary maintenance when there is no useful continuation or
 // less than an hour of slack beyond the estimated maintenance backlog.
 if(failed)return {reason:'race-failure'};
 if(!remaining)return {reason:'race-current'};
 if(reason!=='budget'||!fresh)return {reason:'no-rate'};
 if(attempt>=3)return {reason:'last-attempt'};
 if(!work)return {reason:'no-maintenance'};
 if(windowEnd-now<work+60*minute)return {reason:'maintenance-reserve'};
 // Estimate throughput from this pass's new commits, excluding cached hits.
 // Assume the next job sees the same startup lag. Allow 30 s for setup.
 if(recentDelays.length<2||Math.max(...recentDelays)-Math.min(...recentDelays)>5*minute)return {reason:'startup-uncertain'};
 const delay=origin-tick;
 let needed=remaining*elapsed/fresh;
 let next=tick+30*minute;
 while(next<now+2*minute)next+=15*minute;
 const cutoff=next-2*minute;
 if(now+work<=cutoff||cutoff>=origin+56*minute)return {reason:'no-overlap'};
 for(let i=attempt;i<3;i++){
  const available=Math.min(20*minute,raceEnd-next-delay-30000);
  if(available<=0)break;
  if(needed<=available)return {reason:'protect-continuation',cutoff};
  needed-=available;
  next+=minPassDelay(delay);
 }
 return {reason:'insufficient-time'};
}

// Earliest next timer tick after setup, a full race pass and teardown.
function minPassDelay(delay){
 return Math.max(30*minute,Math.ceil((delay+22*minute)/(15*minute))*15*minute);
}

// Advisory only. No synchronization stage imports this policy. All times are milliseconds.
const minute=60000;
export function adaptive(input){return recommendation(input).cutoff??Infinity;}

export function recommendation({recentDelays,tick,origin,now,attempt,remaining,reason,failed,fresh,elapsed,work,raceEnd,windowEnd,studiesComplete}){
 // Preserve ordinary maintenance when there is no useful continuation or
 // less than an hour of slack beyond the estimated maintenance backlog.
 if(failed)return {reason:'race-failure'};
 if(!remaining)return {reason:'race-current'};
 if(reason!=='budget'||!fresh)return {reason:'no-rate'};
 if(attempt>=3)return {reason:'last-attempt'};
 if(!work)return {reason:'no-maintenance'};
 if(windowEnd-now<work+60*minute)return {reason:'maintenance-reserve'};
 if(studiesComplete!==true)return {reason:'studies-uncertain'};
 if(![tick,origin,now,elapsed,work,raceEnd,windowEnd,remaining,fresh].every(Number.isFinite)||
    ![1,2].includes(attempt)||origin<tick||now<origin+elapsed||elapsed<=0||work<=0||remaining<=0||fresh<=0)
  return {reason:'invalid-timing'};
 if(!Array.isArray(recentDelays)||recentDelays.length<2||recentDelays.some(d=>!Number.isFinite(d)||d<0)||
    Math.max(...recentDelays)-Math.min(...recentDelays)>2*minute)return {reason:'startup-uncertain'};
 const delay=Math.max(origin-tick,...recentDelays);
 // Allow three minutes to finish the job plus one for an in-flight item and timer jitter.
 const buffer=4*minute;
 let needed=remaining*elapsed/fresh;
 let next=tick+30*minute;
 while(next<now+buffer)next+=15*minute;
 const cutoff=next-buffer;
 if(now+work<=cutoff||cutoff>=origin+56*minute)return {reason:'no-overlap'};
 // Budget for one unavailable timer check. It consumes time, not an attempt.
 next+=15*minute;
 for(let i=attempt;i<3;i++){
  const available=Math.min(20*minute,raceEnd-next-delay-minute);
  if(available<=0)break;
  if(needed<=available)return {reason:'protect-continuation',cutoff};
  needed-=available;
  next+=Math.max(30*minute,Math.ceil((delay+21*minute+buffer)/(15*minute))*15*minute);
 }
 return {reason:'insufficient-time'};
}

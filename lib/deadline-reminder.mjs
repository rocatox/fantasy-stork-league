import {cutoff,DAY} from './rules.mjs';

// A league has one reminder per window. Its instructions can change without
// creating another notification when the last pick opens trading.
export function deadlineReminder(league,now){
 if(!['lobby','draft','ready'].includes(league?.status))return null;
 const left=cutoff(league.year)-now;
 if(!(left>0&&left<=DAY))return null;
 const urgent=left<=3600000;
 return {
  tier:urgent?'1h':'24h',
  title:urgent?'Preseason ends within an hour':'Preseason ends within 24 hours',
  body:league.status==='ready'?'Finish trades and swaps by January 15, 11:59 p.m. Eastern.':'Finish drafting by January 15, 11:59 p.m. Eastern or this league will be disbanded.'
 };
}

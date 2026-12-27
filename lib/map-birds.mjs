import {birdSearchKey} from './bird-search.mjs';
import {birdName} from './bird-name.mjs';
import {eligible,unavailableBirdIds} from './rules.mjs';
export const RESEARCH_COLOR='#858b8a';
export function explorerBirds(birds,{only=true,study='all',query='',now=Date.now()}={}){
 const term=birdSearchKey(query);
 return birds.filter(b=>(!only||eligible(b,now))&&(study==='all'||b.studyId===study)&&
  (!term||birdSearchKey([birdName(b),b.name,b.country,b.ringId].join(' ')).includes(term)));
}
export function explorerColor(b,now=Date.now()){return eligible(b,now)?'#c29a34':RESEARCH_COLOR;}

export function compareBirds(a,b,sort='name',rankings={},locale){
 const name=()=>birdName(a).localeCompare(birdName(b),locale,{numeric:true})||a.id.localeCompare(b.id);
 if(['success','arrival','last'].includes(sort)){
  const x=rankings[a.id],y=rankings[b.id];
  const known=s=>s&&!s.pendingYears&&s.attempts>0&&(sort==='success'||!!(sort==='last'?s.lastArrival:s.typicalArrival));
  const hasX=!!known(x),hasY=!!known(y);
  if(hasX!==hasY)return hasX?-1:1;if(!hasX)return name();
  if(sort==='success')return y.successes/y.attempts-x.successes/x.attempts||y.attempts-x.attempts||name();
  if(sort==='last')return x.lastArrival.slice(5).localeCompare(y.lastArrival.slice(5))||y.lastArrival.localeCompare(x.lastArrival)||name();
  return x.typicalArrival.localeCompare(y.typicalArrival)||name();
 }
 if(sort==='name')return name();
 if(sort==='freshness')return Date.parse(b.latestValidFixUtc)-Date.parse(a.latestValidFixUtc)||name();
 return a.distanceToGermanyMiles-b.distanceToGermanyMiles||name();
}

export function leagueMapBirds(birds,league,team,now=Date.now()){
 const picks=league?.picks||[];
 const taken=new Set(unavailableBirdIds(league));
 return birds.filter(b=>team==='undrafted'?eligible(b,now)&&!taken.has(b.id):picks.some(p=>p.birdId===b.id&&(team==='all'||p.userId===team)));
}

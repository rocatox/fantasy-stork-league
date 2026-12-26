import {useState} from 'react';
import {currentLocale,localizedDate,storedMessage,shortPoints,t as tr} from './locale';
import {useNotifications} from './Notifications';
import ScrollFade from './ScrollFade';
import {raceSummary,raceActivity} from '../lib/race-dashboard.mjs';
import {birdName} from '../lib/bird-name.mjs';

const num=(n:number)=>n.toLocaleString(currentLocale());
const points=(value:number)=>num(value)+' '+shortPoints(value);
// Keep the sign with its number, while the unit follows the sentence direction.
const gain=(value:number)=>currentLocale()==='ar'?'\u2066+'+num(value)+'\u2069\u00a0'+shortPoints(value):'+'+points(value);
const isolate=(name:string)=>currentLocale()==='ar'?'\u2068'+name+'\u2069':name;
const names=(teams:any[])=>teams.map(t=>isolate(t.name)).join(' · ');
const shortDate=(at:string | number)=>localizedDate(new Date(at),{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const deadline=(at:string)=>localizedDate(new Date(at),{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',timeZone:'UTC'})+' UTC';

export function RaceDashboard({race,userId,name}:any){
 const {mine,rosterSize,gap,latest,leaders,first,mostArrivals}=raceSummary(race,userId);
 const final=race.status==='complete';
 const arrived=race.birds.some((b:any)=>b.arrival);
 const lead=leaders.length>1?tr("Shared lead"):tr("In the lead");
 return <>
  {final&&<div className="finish-banner">
   <span>{leaders.length>1?tr("Shared champions"):tr("League champion")}</span>
   <strong>{names(leaders)}</strong>
   <div className="season-highlights">
    {first.length>0&&<div><span>{tr("First arrival & top score")}</span><b>{first.map((b:any)=>isolate(name(b))).join(' · ')} · {points(first[0].points)}</b><time dateTime={first[0].arrival.observedAt}>{shortDate(first[0].arrival.observedAt)}</time></div>}
    {mostArrivals.length>0&&<div><span>{tr("Most arrivals")}</span><b>{names(mostArrivals)} · {num(mostArrivals[0].arrivals)}</b></div>}
   </div>
  </div>}
  {mine&&<div className="flock-summary">
   <div className="flock-title"><b>{tr("Your flock")}</b><span>{!arrived?tr("No arrivals yet"):gap?tr("{0} behind first",[points(gap)]):final?tr("Season complete"):lead}</span></div>
   <div className="flock-stats">
    <div><strong><bdi dir="ltr">{arrived||final?num(mine.rank):'—'} <small>/ {num(race.teams.length)}</small></bdi></strong>{tr("Place")}</div>
    <div><strong>{num(mine.points)}</strong>{tr("Points")}</div>
    <div><strong><bdi dir="ltr">{num(mine.arrivals)} <small>/ {num(rosterSize)}</small></bdi></strong>{tr("Arrived")}</div>
   </div>
   {latest.length>0&&<div className="last-finish">{tr("Your latest arrival")} · <b>{latest.map((b:any)=>isolate(name(b))).join(' · ')}</b> · {shortDate(latest[0].arrival.observedAt)} · {gain(latest.reduce((sum:number,b:any)=>sum+b.points,0))}</div>}
  </div>}
  {!final&&<div className="race-review" role="status">
   <details><summary>{race.provisional?tr("Provisional results"):tr("Live standings")} · {tr("When are scores final?")}</summary>
    <p>{tr("New arrivals and corrections can change points and restart the 72-hour review. Results are final at least 72 hours after season end, once review and tracking checks are complete.")}</p>
    {race.end&&<p>{tr("Season ends {0}",[deadline(race.end)])}</p>}
   </details>
  </div>}
 </>;
}

export function RaceFeed({race,leagueId,name}:any){
 const notifications=useNotifications();
 const [all,setAll]=useState(false);
 const events=raceActivity(race,leagueId,notifications?.items);
 if(!events.length)return null;
 return <section className="race-feed">
  <h4>{tr("Race activity")}</h4>
  <ScrollFade as="ol" className={all?"expanded":""}>{(all?events:events.slice(0,3)).map((e:any,i:number)=><li key={i}>
   <time dateTime={new Date(e.at).toISOString()}>{shortDate(e.at)}</time>
   <div>{e.kind==='update'?<><b>{tr("Race score updated")}</b> · {storedMessage(e.body)}</>:<>
    {e.birds.map((b:any)=><div key={b.birdId}><b><bdi>{name(b)}</bdi></b> · <bdi>{race.teams.find((t:any)=>t.userId===b.userId)?.name}</bdi> · {e.kind==='migration'?tr("Migration detected"):tr("Arrived in Germany · {0}",[gain(b.points)])}</div>)}
    {e.leaders?.length>0&&<strong>{names(e.leaders)} · {e.leaders.length>1?tr("Shared lead"):tr("In the lead")}</strong>}
    {e.passed?.map(({team,overtaken}:any)=><strong key={team.userId}>{tr("{0} overtook {1}",[team.name,names(overtaken)])}</strong>)}
   </>}</div>
  </li>)}</ScrollFade>
  {events.length>3&&<button type="button" aria-expanded={all} onClick={()=>setAll(!all)}>{all?tr("Show less"):tr("Show all activity")}</button>}
 </section>;
}

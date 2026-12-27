import {localizedDate,t as tr,useLocale,currentLocale,arrivalRatio} from './locale';
import {birdName} from '../lib/bird-name.mjs';
import {raceStatus} from './RaceResult';
import Portrait from './Portrait';
import {birdStatus} from '../lib/bird-lifecycle.mjs';
import {RaceDashboard,RaceFeed} from './RaceDashboard';
import './RaceStandings.css';
const date=(value:string)=>localizedDate(new Date(value),{dateStyle:'medium',timeStyle:'short'});
const labels:any={'not-started':'Season starts January 16',racing:'Race in progress',reconciling:'Season ended · reconciling results',complete:'Season complete','draft-incomplete':'Complete your draft to enter the race',disbanded:'League disbanded'};
export default function RaceStandings({race,userId,leagueId,birds,onBird,members=[],teamColors=[]}:{race:any,userId:string,leagueId:string,birds:any[],onBird:(bird:any)=>void,members?:any[],teamColors?:string[]}){useLocale();
 if(!race)return <section className="race-standings"><h3>{tr("Standings")}</h3><p>{tr("Loading standings…")}</p></section>;
 if(!race.teams.length)return <section className="race-standings"><h3>{tr("Standings")}</h3><p>{tr(labels[race.status])}</p></section>;
 const name=(r:any)=>birdName(birds.find(b=>b.id===r.birdId)||r.bird||r.birdId);
 const final=race.status==='complete';
 // Older responses have only dataStale. Grace applies to the warning alone.
 const warning=race.checkFailed?tr("Some season checks failed."):race.dataPending?tr("Some season checks are pending."):
  (race.warningOverdue??race.dataStale)?tr("Some season checks are overdue."):null;
 return <section className="race-standings" aria-label={tr("League standings")}>
  <div className="race-heading"><h3>{race.year} {tr("standings")}</h3><span className="badge">{tr(labels[race.status])}</span></div>
  {race.status!=='not-started'&&<RaceDashboard race={race} userId={userId} name={name}/>}
  {warning&&race.status!=='not-started'&&<p role="status">{warning} {tr("Previous results remain visible; standings cannot be finalized yet.")}</p>}
  <div className="race-table-wrap"><table className="team-standings-table"><caption>{tr("Flock standings")}</caption><thead><tr><th scope="col">{tr("Place")}</th><th scope="col">{tr("Player")}</th><th scope="col">{tr("Arrived")}</th><th scope="col">{tr("Points")}</th></tr></thead><tbody>{race.teams.map((t:any)=>{const memberIndex=members.findIndex(m=>m.id===t.userId),member=members[memberIndex],size=race.birds.filter((r:any)=>r.userId===t.userId).length;return <tr key={t.userId} className={t.userId===userId?'my-standing':undefined}><td className="race-place"><span className={final&&t.rank<=3?'podium podium-'+t.rank:undefined}>{race.status==='not-started'?'—':t.rank}</span></td><th scope="row"><span className="race-player"><span className="team-manager-avatar" style={{borderColor:teamColors[memberIndex]||'var(--gold)'}}>{member?.imageUrl?<img src={member.imageUrl} alt="" width={28} height={28} referrerPolicy="no-referrer"/>:<span className="member-avatar-fallback" aria-hidden="true">{(member?.name||t.name||'?').slice(0,1).toUpperCase()}</span>}</span><span><bdi>{t.name}</bdi>{t.userId===userId&&tr(" (you)")}</span></span></th><td><span className="sr-only">{arrivalRatio(t.arrivals,size)}</span><bdi aria-hidden="true" dir="ltr">{t.arrivals.toLocaleString(currentLocale())}/{size.toLocaleString(currentLocale())}</bdi></td><td>{t.points.toLocaleString(currentLocale())}</td></tr>;})}</tbody></table></div>
  <RaceFeed race={race} leagueId={leagueId} name={name}/>
  <details className="race-disclosure"><summary>{tr("Bird arrivals")}</summary><div className="race-table-wrap"><table aria-label={tr("Bird arrivals")}><thead><tr><th scope="col">{tr("Place")}</th><th scope="col">{tr("Stork")}</th><th scope="col">{tr("First recorded arrival")}</th><th scope="col">{tr("Points")}</th></tr></thead><tbody>{race.birds.map((r:any)=>{const bird=birds.find(b=>b.id===r.birdId);return <tr key={r.birdId}><td className="race-place">{r.rank??'—'}</td><th scope="row">{bird?<button className="race-bird" onClick={()=>onBird(bird)}><span className="race-bird-portrait"><span className="race-bird-team-dot" style={{background:teamColors[members.findIndex(m=>m.id===r.userId)]||'var(--gold)'}} aria-hidden="true"/><Portrait bird={bird} className="league-portrait"/></span><span className="race-bird-info">{birdName(bird)}<small>{race.teams.find((t:any)=>t.userId===r.userId)?.name}</small></span></button>:birdName(r.bird||r.birdId)}{bird&&birdStatus(bird)!=='active'&&<small>{birdStatus(bird)==='deceased'?tr("Deceased"):tr("Inactive")}</small>}{!bird&&<small>{race.teams.find((t:any)=>t.userId===r.userId)?.name}</small>}</th><td>{r.arrival?<><time dateTime={r.arrival.observedAt} title={r.arrival.observedAt}>{date(r.arrival.observedAt)}</time></>:raceStatus(r.status)}</td><td>{r.points.toLocaleString(currentLocale())}</td></tr>;})}</tbody></table></div></details>
 </section>;
}

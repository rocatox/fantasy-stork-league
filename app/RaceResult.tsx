import {currentLocale,localizedDate,shortPoints,t as tr} from './locale';

export function raceStatus(status:string){
 switch(status){
  case 'not-started':return tr("Not started");
  case 'nonfinisher':return tr("No qualifying arrival");
  case 'racing':return tr("Still racing");
  default:return tr("Awaiting data");
 }
}

// Use the league's scored observation, even if the tracker is now inactive.
export default function RaceResult({result}:{result:any}){
 if(!result)return null;
 if(!result.arrival)return <span className="race-result">{raceStatus(result.status)}</span>;
 const at=result.arrival.observedAt;
 return <span className="race-result">
  <time dateTime={at} title={at}>{localizedDate(new Date(at),{month:'short',day:'numeric'})}</time>
  {' · '}<bdi><span className="sr-only">{tr("Place")} </span><span aria-hidden="true">#</span>{result.rank.toLocaleString(currentLocale())}</bdi>
  {' · '}<bdi>{result.points.toLocaleString(currentLocale())} {shortPoints(result.points)}</bdi>
 </span>;
}

import RaceResult from './RaceResult';
import {roundedDistance} from '../lib/preferences.mjs';
import {ageLabel,currentLocale,pluralForm,t as tr,useLocale,storedMessage,countryName} from './locale';
import {usePreferences} from './Preferences';
import {BirdLists} from './ScoutLists';
import {birdName} from '../lib/bird-name.mjs';
import {useState} from 'react';
import type {Ref} from 'react';
import HistoryPanel from './HistoryPanel';
import Portrait from './Portrait';
import {profileAge} from '../lib/profile-age.mjs';
import {eligible} from '../lib/rules.mjs';
import {birdStatus} from '../lib/bird-lifecycle.mjs';
const short=birdName;
function distanceUnit(miles:number,units:string){
 const km=units==='km',form=pluralForm(roundedDistance(miles,units));
 if(form==='one'||(currentLocale()==='ar'&&form!=='few'&&form!=='two'))return km?tr('kilometre'):tr('mile');
 if(form==='two')return km?'كيلومتران':'ميلان';
 return km?tr('kilometres'):tr('miles');
}
export {ageLabel};
export default function BirdProfile({bird,now,starred=false,onStar,compact=false,onMap,onClose,profileRef,timelineRef,leagueTeam,suppliedHistory,historyUnavailable=false}:{bird:any,now:number,starred?:boolean,onStar?:()=>void,compact?:boolean,onMap?:(bird:any)=>void,onClose?:React.MouseEventHandler<HTMLButtonElement>,profileRef?:Ref<HTMLElement>,timelineRef?:Ref<HTMLDivElement>,leagueTeam?:{name:string,color?:string,result?:any},suppliedHistory?:any,historyUnavailable?:boolean}){useLocale();
 const prefs=usePreferences();
 const [expanded,setExpanded]=useState(false);
 const [historyInfo,setHistoryInfo]=useState<any>(null);
 return <section ref={profileRef} tabIndex={-1} className={"profile profile-inline profile-expanded"+(compact?" scout-profile":"")+(timelineRef?" profile-with-timeline"+(expanded?" details-open":""):"")} aria-label={birdName(bird)}>{timelineRef&&<div ref={timelineRef} className="profile-timeline" aria-label={tr("Migration playback")}/>}<div className="profile-overview">{!compact&&<div className="profile-identity"><div className="profile-name-row"><Portrait bird={bird} className="profile-portrait"/><div className="profile-name-and-star"><h2><bdi>{short(bird)}</bdi></h2><span className="profile-symbols">{onStar&&<button className={"star-button"+(starred?" is-starred":"")} onClick={onStar} aria-pressed={starred} aria-label={(starred?tr("Unstar "):tr("Star "))+short(bird)} title={starred?tr("Remove from starred storks"):tr("Star this stork")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.78 5.63L21 9.54l-4.5 4.39 1.06 6.2L12 17.2l-5.56 2.93 1.06-6.2L3 9.54l6.22-.91Z"/></svg></button>}<BirdLists bird={bird} icons/></span></div><div className="profile-status-actions"><BirdLists bird={bird}/></div></div>{timelineRef&&<div className="fix-summary">{countryName(bird.countryCode,bird.country)} · {prefs.distance(bird.distanceToGermanyMiles)} {prefs.units} {tr("to Germany · Seen")} {ageLabel(bird.latestValidFixUtc,now)}</div>}{leagueTeam&&<div className="profile-league-team">{leagueTeam.color&&<span className="profile-team-dot" style={{backgroundColor:leagueTeam.color}} aria-hidden="true"/>}<span>{leagueTeam.name}<RaceResult result={leagueTeam.result}/></span></div>}</div>}<div className="profilemetrics"><div><strong>{prefs.distance(bird.distanceToGermanyMiles)}</strong><span>{distanceUnit(bird.distanceToGermanyMiles,prefs.units)} {tr("to Germany")}</span></div><div><strong>{ageLabel(bird.latestValidFixUtc,now)}</strong><span>{tr("last valid observation")}</span></div></div><div className="profile-facts"><dl className="profile-data-list"><div><dt>{tr("Location")}</dt><dd>{countryName(bird.countryCode,bird.country)||tr("Country not resolved")} · <bdi dir="ltr">{bird.latitude.toFixed(4)}, {bird.longitude.toFixed(4)}</bdi></dd></div><div><dt>{tr("Sex")}</dt><dd>{bird.sex==='m'?tr("Male"):bird.sex==='f'?tr("Female"):tr("Not recorded")}</dd></div><div><dt>{tr("Estimated age")}</dt><dd>{storedMessage(profileAge(bird,suppliedHistory?.first||(historyInfo?.id===bird.id?historyInfo.first:null),now))}</dd></div><div><dt>{tr("Draft status")}</dt><dd>{eligible(bird,now)?tr("Eligible for drafting"):birdStatus(bird,now)==='deceased'?tr("Deceased"):birdStatus(bird,now)==='inactive'?tr("Inactive"):tr("Currently ineligible")}</dd></div></dl>{onMap&&<button className="primary scout-map-button" onClick={()=>onMap(bird)} aria-label={tr("See on map")+" · "+short(bird)}>{tr("See on map")} <span aria-hidden="true">↗</span></button>}</div></div>{onClose&&<button className="close profile-close" onClick={onClose} aria-label={tr("Close bird profile")} title={tr("Close profile")}>×</button>}{timelineRef&&<button className="profile-disclosure" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?tr("Hide details"):tr("Show details")} <span aria-hidden="true">{expanded?"−":"+"}</span></button>}<HistoryPanel key={bird.id} bird={bird} onHistory={setHistoryInfo} defer={compact} showArrivals={compact} suppliedInfo={suppliedHistory} unavailable={historyUnavailable}/><a className="source" href={bird.sourceUrl} target="_blank" rel="noreferrer">{tr("View original Movebank study ↗")}</a></section>;
}

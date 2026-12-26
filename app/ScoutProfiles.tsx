import {t as tr,arrivalRatio,useLocale,storedMessage,countryName,localizedDate,currentLocale} from './locale';
import {useEffect,useRef,useState} from 'react';
import BirdProfile from './BirdProfile';
import {portraitSource} from '../lib/portrait-source.mjs';
import {scoutProfileCache,stableScoutOrder} from '../lib/scout-profile-cache.mjs';
import {birdName} from '../lib/bird-name.mjs';
import Portrait from './Portrait';
import {BirdLists,BirdListMarks} from './ScoutLists';
import {usePreferences} from './Preferences';
import {eligible} from '../lib/rules.mjs';
import './ScoutProfiles.css';

const placeholder={records:1,years:[],first:'2000-01-01',state:{complete:true},migration:{successes:0,attempts:0,typicalArrival:null,arrivalSpreadDays:null,pendingYears:0,seasons:[{attempt:true,year:2026}]}};
export function ScoutCard({bird,now,revision,starred,onStar,onMap}:any){useLocale();
 const ref=useRef<HTMLDivElement>(null),[near,setNear]=useState(false);
 const [info,setInfo]=useState<any>(()=>scoutProfileCache.peek(bird.id)),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 useEffect(()=>{const observer=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){setNear(true);observer.disconnect();}},{rootMargin:'400px'});if(ref.current)observer.observe(ref.current);return()=>observer.disconnect();},[]);
 useEffect(()=>{if(!near)return;let active=true;setError('');
  const portraitUrl=portraitSource(bird)?.src;
  const portrait=portraitUrl?new Promise<void>(resolve=>{const img=new Image();img.onload=()=>{img.decode().catch(()=>{}).finally(resolve);};img.onerror=()=>resolve();img.src=portraitUrl;setTimeout(resolve,4000);}):Promise.resolve();
  Promise.all([scoutProfileCache.load(bird.id,revision,!!retry),portrait]).then(([d])=>{if(active)setInfo(d);}).catch(()=>{if(active)setError(info?tr("Could not refresh statistics. Showing saved data."):tr("Statistics are unavailable."));});
  return()=>{active=false;};
 },[bird.id,near,revision,retry]);
 const loading=!info&&!error;
 return <div ref={ref} className={'scout-card-slot'+(loading?' scout-card-loading':'')} data-bird-id={bird.id} aria-busy={loading}>
  <div className="scout-card-content" inert={loading} aria-hidden={loading||undefined}>
   <h2 className="sr-only">{birdName(bird)}</h2>
   <BirdProfile bird={bird} now={now} starred={starred} onStar={onStar} compact onMap={onMap} suppliedHistory={info||(error?{...placeholder,first:null}:placeholder)} historyUnavailable={!info&&!!error}/>
  </div>
  {loading&&<div className="scout-card-placeholder" role="status" aria-label={tr("Loading profile for ")+birdName(bird)}><span className="skeleton-portrait"/><span className="skeleton-line"/><span className="skeleton-record"/><span className="skeleton-line"/><span className="skeleton-line"/><span className="scout-loading-label">{tr("Loading profile…")}</span></div>}
  <div className="scout-card-status" role="status">{error&&<>{storedMessage(error)} <button onClick={()=>setRetry(n=>n+1)}>{tr("Retry")}</button></>}</div>
 </div>;
}
function ScoutRow({bird,now,rank,failed,starred,onStar,children}:any){
 const prefs=usePreferences();
 const [open,setOpen]=useState(false);
 const name=birdName(bird);
 const location=countryName(bird.countryCode,bird.country)||tr("Country not resolved");
 const distance=prefs.distance(bird.distanceToGermanyMiles)+' '+prefs.units;
 const note=!rank?(failed?tr("Unavailable"):tr("Loading…")):rank.pendingYears?tr("Pending"):!rank.attempts?tr("No attempts"):'';
 const date=rank?.typicalArrival?localizedDate(new Date('2000-'+rank.typicalArrival+'T12:00:00Z'),{month:'short',day:'numeric',timeZone:'UTC'}):'—';
 const spread=rank?.arrivalSpreadDays;
 return <div className={'scout-entry'+(open?' expanded':'')}>
  <div className="scout-row">
   <button className="scout-summary" aria-expanded={open} onClick={()=>setOpen(!open)}>
    <span className="scout-who"><Portrait bird={bird}/><span>
     <strong><bdi>{name}</bdi><BirdListMarks birdId={bird.id}/></strong>
     <span className="scout-where">{location} · {distance} <span className="scout-destination">{tr("to Germany")}</span></span>
     {!eligible(bird,now)&&<small>{tr("Currently ineligible")}</small>}
    </span></span>
    {note&&<span className="scout-note">{note}</span>}
     <span className="scout-date" aria-hidden={!!note}><small>{tr("Typical arrival")}</small>{date}</span>
     <span className="scout-record" aria-hidden={!!note}><small>{tr("Successful arrivals")}</small><span>{note?'—':<><span className="sr-only">{arrivalRatio(rank.successes,rank.attempts,true)}</span><bdi aria-hidden="true" dir="ltr">{rank.successes}/{rank.attempts}</bdi>
      <em className="scout-percent" aria-hidden="true">{Math.round(rank.successes*100/rank.attempts)}%</em></>}</span>
     </span>
     <span className="scout-spread" aria-hidden={!!note}><small>{tr("Spread")}</small>{spread==null?'—':<><span aria-hidden="true">{spread.toLocaleString(currentLocale(),{maximumFractionDigits:1})} {tr("d")}</span><span className="sr-only">{spread.toLocaleString(currentLocale(),{style:'unit',unit:'day',unitDisplay:'long',maximumFractionDigits:1})}</span></>}</span>
    <span className="scout-country" aria-hidden="true">{location}</span>
    <span className="scout-distance" aria-hidden="true">{distance}</span>
    <svg className="scout-chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="m4 7 6 6 6-6"/></svg>
   </button>
   <div className="scout-actions">
    <button className="scout-favorite" aria-label={(starred?tr("Unstar "):tr("Star "))+name} aria-pressed={starred} onClick={onStar}>
     <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.78 5.63L21 9.54l-4.5 4.39 1.06 6.2L12 17.2l-5.56 2.93 1.06-6.2L3 9.54l6.22-.91Z"/></svg>
    </button>
    <BirdLists bird={bird}/>
   </div>
  </div>
  {open&&children}
 </div>;
}

export default function ScoutProfiles({birds,now,revision,starred,onStar,onMap,orderKey,orderRef,waiting,loaded,loading,rankings,failed}:any){useLocale();
 const order=stableScoutOrder(orderRef.current,waiting&&orderRef.current?orderRef.current.key:orderKey,birds);
 if(!waiting)orderRef.current=order;
 const byId=new Map(birds.map((b:any)=>[b.id,b]));
 return <div className="scout-board" aria-busy={loading}>
  <div className="scout-compact">
   {birds.length>0&&<div className="scout-columns" aria-hidden="true">
    <span>{tr("Stork")}</span><span>{tr("Typical arrival")}</span><span>{tr("Successful arrivals")}</span><span>{tr("Spread")}</span><span>{tr("Country")}</span><span>{tr("To Germany")}</span>
   </div>}
   {order.ids.map((id:string)=>{
    const bird=byId.get(id),favorite=starred.includes(id),toggle=()=>onStar(id);
    const card=<ScoutCard bird={bird} now={now} revision={revision} starred={favorite} onStar={toggle} onMap={onMap}/>;
    return <ScoutRow key={id} bird={bird} now={now} starred={favorite} onStar={toggle} rank={rankings?.[id]} failed={failed||!!rankings}>{card}</ScoutRow>;
   })}
   {!birds.length&&<p className="empty">{loaded?tr("No storks match these filters."):tr("Loading storks…")}</p>}
  </div>
 </div>;
}

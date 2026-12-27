import {useRetryOnReconnect} from './ConnectionNotice';
import {quantity,localizedDate,spreadLabel,t as tr,arrivalRatio,useLocale,currentLocale,requestError,storedMessage} from './locale';
import {fetchWithTimeout} from '../lib/request-timeout.mjs';
import {useEffect,useState,useRef} from 'react';
export default function HistoryPanel({bird,onHistory,defer=false,suppliedInfo,unavailable=false,showArrivals=false}:{bird:any,onHistory?:(info:any)=>void,defer?:boolean,suppliedInfo?:any,unavailable?:boolean,showArrivals?:boolean}){useLocale();
 const [retry,setRetry]=useState(0);
 const panelRef=useRef<HTMLElement>(null);const [ready,setReady]=useState(!defer);
 useEffect(()=>{if(ready||!panelRef.current)return;const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setReady(true);observer.disconnect();}},{rootMargin:"400px"});observer.observe(panelRef.current);return()=>observer.disconnect();},[ready]);
 const [fetched,setInfo]=useState<any>(null),[error,setError]=useState(''),[expanded,setExpanded]=useState(false);const info=suppliedInfo===undefined?fetched:suppliedInfo;
 useEffect(()=>{if(!ready||suppliedInfo!==undefined)return;let active=true;setInfo(null);setError('');
  fetchWithTimeout('/api/history?bird='+encodeURIComponent(bird.id)).then(async r=>{if(!r.ok)throw Error(tr("History is temporarily unavailable."));return r.json();}).then((d:any)=>{if(active){setInfo(d);onHistory?.({id:bird.id,first:d.first});}}).catch(e=>{if(active)setError(requestError(e,'read'));});return()=>{active=false;};
 },[bird.id,ready,suppliedInfo,retry]);
 useRetryOnReconnect(!!error,()=>setRetry(v=>v+1));
 const attempts=info?.migration?.seasons.filter((s:any)=>s.attempt)||[];
 const record=info?.migration;
 const ratio=record&&<div><strong className="arrival-ratio">
  <span className="sr-only">{unavailable?tr("Unavailable"):record.attempts?arrivalRatio(record.successes,record.attempts):tr("No attempts")}</span>
  <bdi aria-hidden="true" dir="ltr">{unavailable||!record.attempts?'—':<>{record.successes}<span> / {record.attempts}</span></>}</bdi>
 </strong><span>{tr("Successful arrivals")}</span></div>;
 const last=info?.migration?.lastArrival&&!unavailable&&!info.migration.pendingYears?new Date(info.migration.lastArrival+'T12:00:00Z'):null;
 const arrivals=(showArrivals||expanded)&&!unavailable&&attempts.length>0?<><ul className="migration-arrivals">{attempts.slice().reverse().map((s:any)=><li key={s.year}><b>{s.year}</b><span>{s.arrival?new Date(s.arrival).toLocaleDateString(currentLocale(),{month:'short',day:'numeric',timeZone:'UTC'}):s.lateArrival?tr("Arrived late on ")+new Date(s.lateArrival).toLocaleDateString(currentLocale(),{month:'short',day:'numeric',timeZone:'UTC'}):s.status==='ongoing'?tr("Season in progress"):tr("Arrival not confirmed")}</span></li>)}</ul><p className="fine">{tr("Arrival dates show the first quality-screened GPS fix inside Germany, supported by surrounding observations (UTC), not the exact crossing time. Missing tracking can hide arrivals.")}</p></>:null;
 return <section ref={panelRef} className={"spring-scouting"+(defer?" stable-scout-history":"")} aria-label={tr("Migration history")}><h3>{tr("Spring migration record")}</h3>{error&&<p role="alert">{storedMessage(error)} <button type="button" onClick={()=>setRetry(v=>v+1)}>{tr("Retry history")}</button></p>}{!info&&!error&&<p>{tr("Fetching the scouting tape…")}</p>}{info&&<>
  <p className="history-coverage">{unavailable?tr("Statistics are unavailable."):info.records?quantity("history",info.years.length):tr("Historical import pending.")}</p>
  <div className="history-status-notes">{info.records>0&&!info.state?.complete&&<p>{tr("Backfill in progress; coverage is incomplete.")}</p>}{info.migration?.pendingYears>0&&<p role="status">{tr("Analyzing")} {info.migration.pendingYears} {tr("historical seasons…")}</p>}</div>

 {info.migration&&<div className="migration-record">
 <div className="migration-highlights">
  {showArrivals?<div><strong>{last?<time dateTime={record.lastArrival}>{localizedDate(last,{month:'short',day:'numeric',timeZone:'UTC'})}</time>:'—'}</strong><span>{tr("Last arrival")}</span></div>:null}
  {!showArrivals&&ratio}
  <div><strong>{info.migration.typicalArrival?new Date('2000-'+info.migration.typicalArrival+'T12:00:00Z').toLocaleDateString(currentLocale(),{month:'short',day:'numeric',timeZone:'UTC'}):'—'}</strong><span title={tr("Mean of confirmed arrival dates, including late arrivals, rounded to the nearest day.")}>{showArrivals?tr("Typical arrival"):tr("typical arrival · mean date")}</span></div>
  {showArrivals?ratio:<div title={tr("Median absolute difference from the median arrival date, in days. Includes late arrivals. At least two confirmed arrivals are needed.")}><strong>{info.migration.arrivalSpreadDays!=null?spreadLabel(info.migration.arrivalSpreadDays):'—'}</strong><span>{tr("arrival spread · median deviation")}</span></div>}
 </div>

 {attempts.length>0&&!unavailable?(
  showArrivals?<div className="scout-arrivals"><h4>{tr("Previous arrivals")}<span className="history-spread" title={tr("Median absolute difference from the median arrival date, in days. Includes late arrivals. At least two confirmed arrivals are needed.")}>{tr("Spread")} {record.arrivalSpreadDays!=null?<><span aria-hidden="true">· {spreadLabel(record.arrivalSpreadDays)}</span><span className="sr-only">{record.arrivalSpreadDays.toLocaleString(currentLocale(),{style:'unit',unit:'day',unitDisplay:'long',maximumFractionDigits:1})}</span></>:'—'}</span></h4>{arrivals}</div>:
  <details className="crossing-history" onToggle={e=>setExpanded(e.currentTarget.open)}>
   <summary>{tr("Previous arrivals")}<span className="arrivals-chevron" aria-hidden="true"/></summary>
   {arrivals}
  </details>
 ):defer?<div className="no-previous-arrivals">{unavailable?tr("Previous arrivals unavailable"):tr("No recorded attempts")}</div>:null}
 </div>}
 </>}</section>;
}

import {useBackDismiss} from './navigation';
import {BirdLists} from './ScoutLists';
import {useRef,useLayoutEffect,useState} from 'react';
import {turn,teamSize,cutoff} from '../lib/rules.mjs';
import {tradePartners} from '../lib/trades.mjs';
import {birdName} from '../lib/bird-name.mjs';
import {quantity,t as tr,arrivalRatio,localizedDate,useLocale} from './locale';
import {usePreferences} from './Preferences';
import {ageLabel} from './BirdProfile';
import Portrait from './Portrait';
import {ScoutCard} from './ScoutProfiles';

export function lobbySummary(players:number,available:number){
 const size=teamSize(available,players);
 return tr("{0} · {1} each · {2}",[quantity("player",players),size,quantity("pick",players*size)]);
}

export function leaguePrompt(l:any,user:string,now:number,available:number){
 if(now>=cutoff(l.year))return '';
 if(l.status==='lobby'){
  if(l.owner!==user)return tr("Waiting for the host to start the draft.");
  if(l.members.length<2)return tr("Invite at least one friend to start.");
  return available<l.members.length?tr("Not enough eligible storks for every player yet."):tr("Ready to start");
 }
 if(l.status==='draft'){
  const next=l.members[turn(l.picks.length,l.members.length)];
  return next.id===user?tr("Your turn"):tr("Waiting for {0}",[next.name]);
 }
 if(l.status!=='ready')return '';
 const incoming=(l.trades||[]).filter((t:any)=>t.status==='pending'&&t.to===user).length;
 const replace=l.picks.filter((p:any)=>p.userId===user&&p.replacementRequired).length;
 return [replace&&(replace===1?tr("Replacement available"):tr("Replacements available"))+' · '+replace,incoming&&tr("Review trades")].filter(Boolean).join(' / ')||(tradePartners(l,user).length?tr("Trade with a manager"):tr("Swap with the pool"));
}

export function DraftGuide({league:l,userId}:any){
 useLocale();
 const n=l.members.length,at=l.picks.length,total=n*l.size;
 const progress=useRef<HTMLDivElement>(null);
 const [continuous,setContinuous]=useState(false);
 useLayoutEffect(()=>{
  const bar=progress.current!;
  // Allow 10px per pick and 4px between picks.
  const minWidth=total*10+(total-1)*4;
  const measure=()=>setContinuous(bar.clientWidth<minWidth);
  measure();
  const observer=new ResizeObserver(measure);
  observer.observe(bar);
  return ()=>observer.disconnect();
 },[total]);
 return <div className="draft-guide">
  <div ref={progress} className={continuous?"pick-progress continuous":"pick-progress"} role="progressbar" aria-label={tr("Draft progress")} aria-valuemin={0} aria-valuemax={total} aria-valuenow={at}>
   {continuous?<span className="picked" style={{width:(100*at/total)+"%"}}/>:Array.from({length:total},(_,i)=><span key={i} className={i<at?'picked':undefined}/>)}
  </div>
  <details className="snake" onToggle={event=>{
   const board=event.currentTarget;
   if(!board.open)return;
   const current=board.querySelector('td[aria-current]');
   if(!current)return;
   const scroll=board.querySelector('div')!;
   const cell=current.getBoundingClientRect(),frame=scroll.getBoundingClientRect();
   scroll.scrollBy({left:cell.left+cell.width/2-frame.left-frame.width/2});
  }}><summary>{tr("Draft order")}</summary>
   <div tabIndex={0}><table><thead><tr><th>{tr("Round")}</th>{l.members.map((m:any)=><th scope="col" key={m.id}>{m.name}{m.id===userId&&tr(" (you)")}</th>)}</tr></thead>
   <tbody>{Array.from({length:l.size},(_,r)=><tr key={r}><th scope="row">{r+1} {r%2?'←':'→'}</th>{l.members.map((m:any,j:number)=>{
    const i=r*n+(r%2?n-1-j:j),p=l.picks[i];
    return <td key={m.id} aria-current={i===at?'step':undefined}>{p?birdName(p.bird||p.birdId):i===at?tr("Picking now"):'#'+(i+1)}</td>;
   })}</tr>)}</tbody></table></div>
  </details>
 </div>;
}

export function DraftPreview({bird,rank,now,onClose,children}:any){
 const prefs=usePreferences();
 const [expanded,setExpanded]=useState(false);
 useBackDismiss(!!bird,onClose);
 useBackDismiss(expanded,()=>setExpanded(false));
 return <div className={expanded?"pick-review expanded":"pick-review"}>
  <button className="close-pick" type="button" aria-label={tr("Close")} onClick={onClose}>×</button>
  <div className="pick-name"><Portrait bird={bird} className="league-portrait"/><div><b>{birdName(bird)}</b><BirdLists bird={bird} icons/>
   <small>{prefs.distance(bird.distanceToGermanyMiles)} {prefs.units} {tr("to Germany · Seen")} {ageLabel(bird.latestValidFixUtc,now)}</small></div></div>
  <div className="pick-stats"><span>{tr("Typical arrival")} <b>{rank?.typicalArrival?localizedDate(new Date('2000-'+rank.typicalArrival+'T12:00:00Z'),{month:'short',day:'numeric',timeZone:'UTC'}):'—'}</b></span>
   <span>{tr("Successful arrivals")} <b>{rank?.attempts?<><span className="sr-only">{arrivalRatio(rank.successes,rank.attempts)}</span><bdi aria-hidden="true" dir="ltr">{rank.successes}/{rank.attempts}</bdi></>:'—'}</b></span></div>
  <button className="profile-toggle" type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?tr("Hide profile"):tr("View profile")}</button>
  {children}
  {expanded&&<div className="scout-board scout-entry"><ScoutCard bird={bird} now={now} revision={bird.latestValidFixUtc}/></div>}
 </div>;
}

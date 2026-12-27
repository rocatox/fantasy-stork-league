import {localizedDate,t as tr,useLocale,currentLocale} from './locale';
import {TradeStats} from './TradeStats';
import ExchangeReview from './ExchangeReview';
import ScrollFade from './ScrollFade';
import SearchableBirdSelect from './SearchableBirdSelect';
import {Fragment,useEffect,useState} from 'react';
import {birdName} from '../lib/bird-name.mjs';
import Portrait from './Portrait';
import {hasPendingExchange,tradePartners} from '../lib/trades.mjs';
import {leagueActivity} from '../lib/league-activity.mjs';
export default function TradePanel({noticeId,proposalRef,league,userId,birds,busy,action,onBird,swapPicker}:any){useLocale();
 const [to,setTo]=useState(''),[offer,setOffer]=useState<string[]>([]),[request,setRequest]=useState<string[]>([]);
 const [reviewId,setReviewId]=useState('');
 const trades=league.trades||[],pending=trades.filter((t:any)=>t.status==='pending'&&(t.from===userId||t.to===userId)),outgoing=pending.filter((t:any)=>t.from===userId).length;
 const duplicate=hasPendingExchange(pending,userId,to,offer,request);
 const review=pending.find((t:any)=>t.id===reviewId&&t.to===userId);
 const mine=league.picks.filter((p:any)=>p.userId===userId&&!p.replacementRequired),theirs=league.picks.filter((p:any)=>p.userId===to&&!p.replacementRequired);
 const members=tradePartners(league,userId),name=(id:string)=>league.members.find((m:any)=>m.id===id)?.name||tr("Player");
 const partnerPresent=members.some((m:any)=>m.id===to);
 const canPropose=!busy&&outgoing<3&&partnerPresent&&offer.length>0&&request.length>0&&!duplicate;
 useEffect(()=>{if(to&&!partnerPresent){setTo('');setRequest([]);}},[to,partnerPresent]);
 const rosterKey=league.picks.map((p:any)=>p.birdId+':'+p.userId+':'+!!p.replacementRequired).join('|');
 useEffect(()=>{setOffer(ids=>ids.filter(id=>mine.some((p:any)=>p.birdId===id)));setRequest(ids=>ids.filter(id=>theirs.some((p:any)=>p.birdId===id)));},[rosterKey,to]);
 const activity=leagueActivity(league,userId);
 const savedBirds=(league.swaps||[]).flatMap((s:any)=>[s.original,s.replacement]);
 const bird=(id:string)=>birds.find((b:any)=>b.id===id)||league.picks.find((p:any)=>p.birdId===id)?.bird||savedBirds.find((p:any)=>p?.birdId===id)?.bird||{name:id};
 const manager=(id:string)=>name(id)+(id===userId?tr(" (you)"):'');
 const exchange=(t:any,pending=false)=><div className="exchange-sides"><div><span className="exchange-label">{manager(t.from)} {pending?tr("offers"):t.status==='accepted'?tr("gave"):tr("offered")}</span><div className="exchange-birds">{tradeBirds(t.offer,pending)}</div></div><div><span className="exchange-label">{manager(t.to)} {pending?tr("would give"):t.status==='accepted'?tr("gave"):tr("was asked for")}</span><div className="exchange-birds">{tradeBirds(t.request,pending)}</div></div></div>;
 const linkedNames=(ids:string[])=>ids.map((id,i)=>{const live=birds.find((b:any)=>b.id===id);return <Fragment key={id}>{i>0?', ':''}{live?<button type="button" className="trade-bird-link" onClick={()=>onBird(live)} aria-label={tr("View ")+birdName(live)+tr(" on map")}>{birdName(live)}</button>:birdName(bird(id))}</Fragment>;});
 function tradeBirds(ids:string[],showStats:boolean){
  if(!showStats)return linkedNames(ids);
  return ids.map(id=><div key={id}>{linkedNames([id])}<TradeStats id={id}/></div>);
 }
 function rosterSizes(other:string,give:string[],receive:string[]){
  const count=(id:string)=>league.picks.filter((p:any)=>p.userId===id).length;
  const delta=receive.length-give.length;
  return tr("Roster sizes after trade")+' · '+manager(userId)+' '+(count(userId)+delta)+' / '+name(other)+' '+(count(other)-delta);
 }
 const toggle=(set:any,id:string)=>set((ids:string[])=>ids.includes(id)?ids.filter(x=>x!==id):[...ids,id]);
 const choices=(picks:any[],selected:string[],set:any)=>picks.map(p=>{const b=bird(p.birdId);return <label className="trade-choice" key={p.birdId}><input dir="auto" type="checkbox" checked={selected.includes(p.birdId)} onChange={()=>toggle(set,p.birdId)} disabled={busy}/><Portrait bird={b} className="league-portrait"/><span>{birdName(b)}</span></label>;});
 return <section className="league-section trade-panel"><h4>{tr("Trading is open")}</h4><p>{members.length?tr("Agree to a trade or swap before January 15, 11:59 p.m. Eastern. Unequal trades are allowed, including rosters over six storks."):tr("No other managers are available to trade. You can still swap with the pool until January 15, 11:59 p.m. Eastern.")}</p>
 <div className="trade-compose-grid">{members.length>0&&<section className="trade-compose"><h4>{tr("Trade with a manager")}</h4><p className="trade-proposal-count">{outgoing}{tr("/3 pending proposals")}</p><form onSubmit={async e=>{e.preventDefault();if(!canPropose)return;if(await action('proposeTrade',{to,offer,request})){setTo('');setOffer([]);setRequest([]);}}}>
 <div className="trade-heading"><SearchableBirdSelect fieldLabel={tr("Trade with")} label={tr("Trade with")} searchable={false} value={to} disabled={busy} placeholder={tr("Choose a player")} options={members.map((m:any)=>({value:m.id,label:m.name}))} onChange={value=>{setTo(value);setRequest([]);}}/></div>
 {partnerPresent&&<div className="trade-rosters"><fieldset><legend>{tr("You give ·")} {offer.length}</legend>{choices(mine,offer,setOffer)}{!mine.length&&<p>{tr("No storks available to trade.")}</p>}</fieldset><fieldset><legend>{tr("You receive ·")} {request.length}</legend>{choices(theirs,request,setRequest)}{!theirs.length&&<p>{tr("No storks available to trade.")}</p>}</fieldset></div>}
 {partnerPresent&&(offer.length>0||request.length>0)&&<div className="trade-profiles">
  {offer.length>0&&<div><b>{tr("You give")}</b>{tradeBirds(offer,true)}</div>}
  {request.length>0&&<div><b>{tr("You receive")}</b>{tradeBirds(request,true)}</div>}
 </div>}
 {partnerPresent&&offer.length>0&&request.length>0&&<div className="deal-summary" role="status">{rosterSizes(to,offer,request)}</div>}<div className="trade-submit"><button className="primary" disabled={!canPropose}>{tr("Propose trade")}</button></div>{duplicate?<p role="status" className="league-help">{tr("This trade is already pending. Review it under Pending trades.")}</p>:outgoing>=3&&<p className="league-help">{tr("Cancel a pending proposal before sending another.")}</p>}</form></section>}{swapPicker}</div>
 {pending.length>0&&<div className="trade-proposals"><h4>{tr("Pending trades")} <span className="activity-count">({pending.length})</span></h4>{pending.map((t:any)=>{const incoming=t.to===userId;return <article className="trade-card pending-trade" key={t.id} tabIndex={-1} aria-label={incoming?name(t.from)+tr(" proposed a trade"):tr("Your proposal to ")+name(t.to)} ref={incoming&&noticeId===league.id+':trade:'+t.id+':pending'?proposalRef:undefined}><div className="activity-heading"><b>{incoming?name(t.from)+tr(" proposed a trade"):tr("Your proposal to ")+name(t.to)}</b>{!incoming&&<span className="trade-event-status">{tr("Awaiting response")}</span>}</div>{exchange(t,true)}{incoming&&<p>{rosterSizes(t.from,t.request,t.offer)}</p>}<div className="trade-actions">{incoming?<><button className="primary" disabled={busy} aria-haspopup="dialog" onClick={()=>setReviewId(t.id)}>{tr("Accept trade")}</button><button disabled={busy} onClick={()=>action('declineTrade',{tradeId:t.id})}>{tr("Decline")}</button></>:<button disabled={busy} onClick={()=>action('cancelTrade',{tradeId:t.id})}>{tr("Cancel proposal")}</button>}</div></article>;})}</div>}

 {review&&<ExchangeReview league={league} userId={userId} birds={birds} trade={review} give={review.request} receive={review.offer} busy={busy} dismiss={()=>setReviewId('')} confirm={reviewedConflicts=>action('acceptTrade',{tradeId:review.id,reviewedConflicts})}/>}
 <details className="trade-history activity-stream"><summary>{tr("Recent trade & swap activity")} {activity.length>0&&<span className="activity-count">({activity.length})</span>}</summary>{activity.length?<ScrollFade as="ol">{activity.map((event:any)=>{const t=event.data,isSwap=event.kind==='swap';return <li className="activity-event" key={event.key}><div className="activity-heading"><div className="activity-title"><b>{isSwap?manager(t.replacement?.userId||t.original?.userId)+tr(" · Pool swap"):name(t.from)+' → '+name(t.to)}</b><span className={'trade-event-status '+(isSwap||t.status==='accepted'?'completed':'')}>{isSwap?tr("Completed"):t.status==='accepted'?tr("Accepted"):t.status==='declined'?tr("Declined"):t.status==='expired'?tr("Expired"):tr("Cancelled")}</span></div>{event.at&&<time dateTime={event.at}>{localizedDate(new Date(event.at),{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</time>}</div>{isSwap?<div className="exchange-sides"><div><span className="exchange-label">{tr("Released to pool")}</span><div className="exchange-birds">{linkedNames([t.original.birdId])}</div></div><div><span className="exchange-label">{tr("Received from pool")}</span><div className="exchange-birds">{linkedNames([t.replacement.birdId])}</div></div></div>:exchange(t)}{t.reason&&<p className="activity-reason">{tr(t.reason)}</p>}</li>;})}</ScrollFade>:<p>{tr("No trade or swap activity yet.")}</p>}</details>
 </section>;
}

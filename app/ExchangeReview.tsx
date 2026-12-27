import {TradeStats} from './TradeStats';
import ConnectionNotice from './ConnectionNotice';
import {useId,useLayoutEffect,useRef} from 'react';
import {t as tr,useLocale} from './locale';
import Portrait from './Portrait';
import {birdName} from '../lib/bird-name.mjs';
import {conflictingTrades} from '../lib/trades.mjs';
import './ExchangeReview.css';

type Props={
 league:any; userId:string; birds:any[]; trade?:any; give:string[]; receive:string[];
 busy:boolean; dismiss:()=>void; confirm:(ids:string[])=>Promise<unknown>;
};

export default function ExchangeReview({league,userId,birds,trade,give,receive,busy,dismiss,confirm}:Props){
 useLocale();
 const dialog=useRef<HTMLDialogElement>(null),submitted=useRef(false),title=useId();
 useLayoutEffect(()=>{
  const node=dialog.current!;
  node.showModal();
  node.querySelector('h2')?.focus({preventScroll:true});
  return ()=>node.close();
 },[]);
 const manager=(id:string)=>league.members.find((m:any)=>m.id===id)?.name||tr("Player");
 const size=(id:string)=>league.picks.filter((p:any)=>p.userId===id).length;
 const delta=receive.length-give.length;
 const bird=(id:string)=>birds.find(b=>b.id===id)||league.picks.find((p:any)=>p.birdId===id)?.bird||{name:id};
 const names=(ids:string[])=>ids.map(id=>birdName(bird(id))).join(', ');
 const conflicts=conflictingTrades(league,userId,[...give,...receive],trade?.id);
 const side=(label:string,ids:string[])=><section>
  <h3>{label}</h3>
  {ids.map(id=>{const b=bird(id);return <div key={id}><div className="review-bird"><Portrait bird={b} className="league-portrait"/><bdi>{birdName(b)}</bdi></div><TradeStats id={id}/></div>;})}
 </section>;
 async function submit(){
  if(submitted.current||busy)return;
  submitted.current=true;
  dismiss();
  await confirm(conflicts.map((t:any)=>t.id).sort());
 }
 return <dialog ref={dialog} className="exchange-review" aria-labelledby={title} onCancel={e=>{e.preventDefault();dismiss();}}>
  <div className="review-heading"><h2 id={title} tabIndex={-1}>{trade?tr("Trade with {0}",[manager(trade.from)]):tr("Swap with the pool")}</h2>
   <button type="button" className="review-close" aria-label={tr("Close")} onClick={dismiss}>×</button>
  </div>
  <div className="review-body">
   <ConnectionNotice/>
   <div className="review-sides">{side(tr("You give"),give)}{side(tr("You receive"),receive)}</div>
   {trade&&<div className="review-counts">{tr("Roster sizes after trade")} · <bdi>{manager(userId)}</bdi> <b>{size(userId)+delta}</b> / <bdi>{manager(trade.from)}</bdi> <b>{size(trade.from)-delta}</b></div>}
   {conflicts.length?<section className="review-conflicts">
    <h3>{tr("Proposals this will cancel")} ({conflicts.length})</h3>
    <ul>{conflicts.map((t:any)=>{
     const sent=t.from===userId;
     return <li key={t.id}>
      <strong>{sent?<>{tr("Your proposal to ")}<bdi>{manager(t.to)}</bdi></>:<><bdi>{manager(t.from)}</bdi>{tr(" proposed a trade")}</>}</strong>
      <div>{tr("You give ·")} <bdi>{names(sent?t.offer:t.request)}</bdi></div>
      <div>{tr("You receive ·")} <bdi>{names(sent?t.request:t.offer)}</bdi></div>
     </li>;
    })}</ul>
   </section>:<div className="review-clear">{tr("None of your other proposals will be cancelled.")}</div>}
  </div>
  <div className="review-actions"><button type="button" onClick={dismiss}>{tr("Cancel")}</button>
   <button type="button" className="primary" disabled={busy} onClick={submit}>{trade?tr("Accept trade"):tr("Swap storks")}</button>
  </div>
 </dialog>;
}

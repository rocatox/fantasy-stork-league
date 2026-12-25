// Recurring reads stop while hidden. Explicit writes are never scheduled here.
export function visiblePoll(run, {
 document:doc=document, window:win=window, interval=()=>60000, now=Date.now,
 setTimer=setTimeout, clearTimer=clearTimeout, reconnect=false
}={}){
 let stopped=false, pending=false, timer, last=-Infinity;
 const offline=()=>win.navigator?.onLine===false;
 let needsRefresh=reconnect&&offline();
 const visible=()=>!stopped&&!offline()&&doc.visibilityState==='visible';
 function schedule(){
  clearTimer(timer);
  if(visible())timer=setTimer(()=>tick(false),interval());
 }
 async function tick(returning){
  if(!visible()||pending)return;
  if(returning&&!needsRefresh&&now()-last<1000){schedule();return;}
  pending=true;
  needsRefresh=false;
  last=now();
  try{await run();}catch{/* callers own their error UI */}
  finally{
   pending=false;
   // If a read straddled an outage, follow it with one fresh read.
   if(needsRefresh&&visible())void tick(false);
   else schedule();
  }
 }
 function disconnect(){
  clearTimer(timer);
  needsRefresh=true;
 }
 function resume(){
  if(needsRefresh)void tick(true);
 }
 function visibility(){
  clearTimer(timer);
  if(doc.visibilityState==='visible')void tick(true);
 }
 const focus=()=>void tick(true);
 if(reconnect){
  win.addEventListener('offline',disconnect);
  win.addEventListener('online',resume);
 }
 doc.addEventListener('visibilitychange',visibility);
 win.addEventListener('focus',focus);
 void tick(false);
 return ()=>{
  stopped=true;
  clearTimer(timer);
  win.removeEventListener('offline',disconnect);
  win.removeEventListener('online',resume);
  doc.removeEventListener('visibilitychange',visibility);
  win.removeEventListener('focus',focus);
 };
}

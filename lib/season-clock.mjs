// Keep calendar boundaries independent of network polling. Align every tick
// to wall time so a delayed callback never shifts the January or July cutoff.
export function watchSeasonClock(update,{doc=document,win=window,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}={}){
 let timer;
 function refresh(){
  clearTimer(timer);
  if(doc.visibilityState==='hidden')return;
  const time=now();
  update(time);
  timer=setTimer(refresh,60000-time%60000);
 }
 doc.addEventListener('visibilitychange',refresh);
 win.addEventListener('focus',refresh);
 win.addEventListener('pageshow',refresh);
 refresh();
 return ()=>{
  clearTimer(timer);
  doc.removeEventListener('visibilitychange',refresh);
  win.removeEventListener('focus',refresh);
  win.removeEventListener('pageshow',refresh);
 };
}

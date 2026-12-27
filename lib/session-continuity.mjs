// Build a same-origin destination at the instant the sign-in modal opens.
// Never carry provider callbacks, arbitrary redirects or form contents forward.
export function signInDestination(route,hash){
 const {view,league,bird,invite}=route;
 const params=new URLSearchParams({view});
 let fragment='';
 if(view==='leagues'&&/^[0-9]{6}$/.test(invite))params.set('invite',invite);
 else if(view==='leagues'&&league){
  params.set('league',league);
  const proposal=new URLSearchParams(hash.slice(1)).get('proposal');
  if(proposal?.startsWith(league+':trade:'))fragment='#'+new URLSearchParams({proposal});
 }
 if(bird&&(view==='map'||params.has('league')))params.set('bird',bird);
 return '/?'+params+fragment;
}

// The SDK may switch sessions during token acquisition. A token from the
// new session must never complete an action started by the previous one.
export function scopedToken(getToken,current){
 return async options=>{
  if(!current())return null;
  // HTTP timeouts start after authentication. Give a stalled SDK its own
  // deadline, before the caller is allowed to dispatch any request.
  let timer;
  try{
   const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),10000);});
   const token=await Promise.race([getToken(options),deadline]);
   return current()?token:null;
  }finally{clearTimeout(timer);}
 };
}

// Keep the SDK in charge of authentication. A connectivity error is not a
// sign-out. Recheck only on return, with one delayed retry and no page reload.
export function watchSession({verify,refresh,failed,win=window,doc=document}){
 let stopped=false,pending=false,generation=0,retryTimer,timeout,last=-Infinity;
 const visible=()=>!stopped&&doc.visibilityState==='visible'&&win.navigator.onLine!==false;
 function cancel(){
  generation++;
  pending=false;
  last=-Infinity;
  clearTimeout(timeout);
  clearTimeout(retryTimer);
 }
 function check(retrying=false,force=false){
  if(!visible()||pending||(!force&&Date.now()-last<1000))return;
  clearTimeout(retryTimer);
  const id=++generation;
  pending=true;
  last=Date.now();
  function finish(ok){
   if(id!==generation)return;
   generation++;
   pending=false;
   clearTimeout(timeout);
   if(!visible())return;
   if(ok){failed(false);void refresh();return;}
   if(!retrying)retryTimer=setTimeout(()=>check(true,true),3000);
   else failed(true);
  }
  timeout=setTimeout(()=>finish(false),10000);
  Promise.resolve().then(verify).then(value=>finish(!!value),()=>finish(false));
 }
 const resume=()=>check();
 const visibility=()=>doc.visibilityState==='visible'?resume():cancel();
 const restored=event=>{if(event.persisted)resume();};
 // Switching windows can generate many focus events without suspension.
 const focus=()=>{if(Date.now()-last>=60000)resume();};
 const events={online:resume,offline:cancel,pageshow:restored,pagehide:cancel,focus};
 for(const [name,handler] of Object.entries(events))win.addEventListener(name,handler);
 doc.addEventListener('visibilitychange',visibility);
 const interval=setInterval(()=>{if(visible()&&!pending)void refresh();},60000);
 return {
  retry:()=>check(false,true),
  stop(){
   stopped=true;cancel();clearInterval(interval);
   for(const [name,handler] of Object.entries(events))win.removeEventListener(name,handler);
   doc.removeEventListener('visibilitychange',visibility);
  }
 };
}

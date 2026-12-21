export function createMapPriority(now=()=>Date.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms))){
 // Startup and automatic fitting defer rendering only. Real interaction
 // blocks both prefetch and rendering, including the post-gesture quiet time.
 let until=now()+1200,downloadUntil=0,active=0;
 const listeners=new Set();
 const state=()=>({until,downloadUntil,active});
 const notify=()=>listeners.forEach(fn=>fn(state()));
 function hold(ms=1200){
  const next=now()+ms;
  if(next<=downloadUntil)return;
  downloadUntil=next;until=Math.max(until,next);notify();
 }
 function fit(ms){
  const next=now()+ms;
  if(next>until){until=next;notify();}
 }
 function begin(){
  active++;notify();let done=false;
  return ()=>{
   if(done)return;
   done=true;active--;
   downloadUntil=Math.max(downloadUntil,now()+1200);
   until=Math.max(until,downloadUntil);notify();
  };
 }
 async function wait(signal,download=false){
  const deadline=()=>download?downloadUntil:until;
  while(active||now()<deadline()){
   if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
   await sleep(active?100:Math.min(100,Math.max(16,deadline()-now())));
  }
  if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
 }
 return {state,hold,fit,begin,wait,waitForDownload:signal=>wait(signal,true),
  subscribe(fn){listeners.add(fn);fn(state());return()=>listeners.delete(fn);}};
}
export const mapPriority=createMapPriority();

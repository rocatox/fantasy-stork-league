const minute=60000, hour=60*minute;

// No polling in the background. The document we just loaded is our baseline.
export function watchUpdates(current,notify,win=window,doc=document){
  if(!current)return ()=>{};
  let last=Date.now(), pending, stopped=false;
  async function check(force=false){
    if(stopped||pending||doc.visibilityState!=='visible'||win.navigator.onLine===false)return;
    if(!force&&Date.now()-last<5*minute)return;
    last=Date.now();
    const request=pending=new AbortController();
    const timer=setTimeout(()=>request.abort(),8000);
    try{
      const res=await win.fetch('/app-version.json',{cache:'no-store',mode:'same-origin',
        credentials:'omit',referrerPolicy:'no-referrer',signal:request.signal});
      if(!res.ok||!res.headers.get('content-type')?.includes('application/json'))return;
      const {version}=await res.json();
      if(!stopped&&!request.signal.aborted&&typeof version==='string'&&/^[a-f0-9]{20}$/.test(version))
        notify(version===current?null:version);
    }catch{ /* Unavailable release metadata must never block gameplay. */ }
    finally{clearTimeout(timer);if(pending===request)pending=null;}
  }
  function resume(){void check();}
  function retry(){last=0;void check(true);}
  function offline(){pending?.abort();pending=null;last=0;}
  const interval=win.setInterval(resume,hour);
  win.addEventListener('online',retry);
  win.addEventListener('offline',offline);
  win.addEventListener('vite:preloadError',retry);
  win.addEventListener('stork:refresh',retry);
  win.addEventListener('pageshow',resume);
  doc.addEventListener('visibilitychange',resume);
  return ()=>{
    stopped=true;
    offline();
    win.clearInterval(interval);
    win.removeEventListener('online',retry);
    win.removeEventListener('offline',offline);
    win.removeEventListener('vite:preloadError',retry);
    win.removeEventListener('stork:refresh',retry);
    win.removeEventListener('pageshow',resume);
    doc.removeEventListener('visibilitychange',resume);
  };
}

// The worker handles only offline navigation. Its activation never reloads a
// player’s session, and a client release can change without any worker change.
export function maintainWorker(win=window,doc=document){
  if(!win.navigator.serviceWorker)return;
  let registration, pending=false, last=0;
  async function update(){
    if(pending||win.navigator.onLine===false||doc.visibilityState!=='visible'||Date.now()-last<hour)return;
    pending=true;
    last=Date.now();
    try{
      if(registration)await registration.update();
      else registration=await win.navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'});
    }catch{last=0;}
    finally{pending=false;}
  }
  void update();
  win.addEventListener('online',update);
  win.addEventListener('pageshow',update);
  doc.addEventListener('visibilitychange',update);
  win.setInterval(update,hour);
}

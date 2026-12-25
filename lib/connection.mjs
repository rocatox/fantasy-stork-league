// Browser reachability is only a hint. Resume gameplay after current reads succeed.
export function watchConnection({invalidate, refresh, change, win=window, doc=document}) {
  let state='online', generation=0, timer, stopped=false;
  function transition(next) {
    state=next;
    change(next);
  }
  function disconnect() {
    if (state==='offline') return;
    clearTimeout(timer);
    generation++;
    invalidate();
    transition('offline');
  }
  async function retry() {
    if (stopped || state==='checking' || state==='online') return;
    if (win.navigator.onLine===false) return disconnect();
    if (doc.visibilityState!=='visible') return;
    clearTimeout(timer);
    const attempt=++generation;
    transition('checking');
    // A stalled token or response body must not lock the controls indefinitely.
    timer=setTimeout(()=>{generation++;invalidate();failed();},25000);
    let ok=false;
    try { ok=await refresh(); } catch { /* Keep the retry control available. */ }
    if (attempt!==generation) return;
    clearTimeout(timer);
    if (ok) transition('online');
    else failed();
  }
  function failed() {
    transition('failed');
    timer=setTimeout(retry,30000);
  }
  function resume() {
    if (win.navigator.onLine===false) disconnect();
    else if (state!=='online') void retry();
  }
  win.addEventListener('offline',disconnect);
  win.addEventListener('online',resume);
  win.addEventListener('pageshow',resume);
  doc.addEventListener('visibilitychange',resume);
  resume();
  return {
    retry,
    // A click delayed by token acquisition must not cross a connection loss.
    writeGuard() {
      const atClick=generation;
      return ()=>!stopped && state==='online' && atClick===generation && win.navigator.onLine!==false;
    },
    stop() {
      stopped=true;
      generation++;
      clearTimeout(timer);
      win.removeEventListener('offline',disconnect);
      win.removeEventListener('online',resume);
      win.removeEventListener('pageshow',resume);
      doc.removeEventListener('visibilitychange',resume);
    }
  };
}

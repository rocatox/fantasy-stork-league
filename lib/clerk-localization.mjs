// Merge only selected branches. Preserve provider defaults, interpolation
// helpers and unrelated profile strings without modifying the imported pack.
export function withClerkLabels(pack, labels) {
  const merged = {...pack};
  for (const [key,value] of Object.entries(labels)) {
    merged[key] = typeof value === 'string' ? value : withClerkLabels(pack?.[key], value);
  }
  return merged;
}

// One delayed retry after a failed download, then wait for connectivity.
// Only translation imports are retried. Never replay an authentication action.
export function watchClerkLanguage(load, labels, apply, win=window) {
  let stopped=false, pending=false, timer;
  function stop() {
    stopped=true;
    win.clearTimeout(timer);
    win.removeEventListener('online', reconnect);
  }
  function reconnect() {
    win.clearTimeout(timer);
    attempt(false);
  }
  async function attempt(retry) {
    if (stopped || pending) return;
    pending=true;
    let pack;
    try {
      pack=await load();
      if (pack?.locale!==labels.locale) throw Error('Unexpected Clerk locale');
    } catch {
      if (!stopped && retry) timer=win.setTimeout(reconnect,2000);
      return;
    } finally {
      pending=false;
    }
    if (stopped) return;
    stop();
    apply(withClerkLabels(pack,labels));
  }
  win.addEventListener('online',reconnect);
  attempt(true);
  return stop;
}

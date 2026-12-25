import {fetchWithTimeout} from './request-timeout.mjs';

// Keep the timeout active until the JSON body is read, including on slow connections.
export function readConfig(fetcher=fetch) {
  return fetchWithTimeout('/api/config', {cache:'no-store'}, async (url, options) => {
    const response = await fetcher(url, options);
    if (!response.ok) throw Error('Configuration unavailable');
    const config = await response.json();
    const key = config?.clerkPublishableKey;
    // Local deployments can explicitly disable authentication with null.
    if (key !== null && (typeof key !== 'string' || !key.trim())) throw Error('Invalid configuration');
    return {publishableKey:key, accountDeletionEnabled:config.accountDeletionEnabled === true};
  }, 8000);
}

const delays = [2000, 5000, 15000];

export function startConfig(onState, load=readConfig, win=window) {
  let stopped=false, pending=false, timer, failures=0;
  async function attempt() {
    if (stopped || pending) return;
    clearTimeout(timer);
    pending=true;
    onState({status:'loading'});
    try {
      const config = await load();
      if (stopped) return;
      stop();
      onState({status:'ready', config});
    } catch {
      if (stopped) return;
      const delay=delays[failures++];
      if (delay) timer=setTimeout(attempt, delay);
      onState({status:'failed', retrying:!!delay});
    } finally {
      pending=false;
    }
  }
  function retry() {
    if (pending || stopped) return;
    failures=0;
    return attempt();
  }
  function stop() {
    stopped=true;
    clearTimeout(timer);
    win.removeEventListener('online', retry);
  }
  win.addEventListener('online', retry);
  void attempt();
  return {retry, stop};
}

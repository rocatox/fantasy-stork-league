import {visiblePoll} from './visible-poll.mjs';

// Keep freshness metadata in the mounted app only. The UI owns the data.
// A failed or superseded load returns null and never makes a view fresh.
export function navigationRead(load, reuseMs, now = Date.now) {
  let pending, completed;
  function invalidate() {
    pending = completed = undefined;
  }
  function refresh() {
    if (pending) return pending;
    completed = undefined;
    const request = load().then(value => {
      if (pending === request && value != null) completed = now();
      return value;
    }).finally(() => {
      if (pending === request) pending = undefined;
    });
    pending = request;
    return request;
  }
  function watch(interval, options = {}) {
    // Only the initial visible tick is navigation. Focus and timer ticks
    // always revalidate, even when a view was recently reused.
    let initial = (options.document ?? document).visibilityState === 'visible';
    return visiblePoll(() => {
      const age = now() - completed;
      const reuse = initial && age >= 0 && age < reuseMs;
      initial = false;
      if (!reuse) return refresh();
    }, {
      ...options, now,
      // Switching views must not push the next scheduled read back.
      interval: () => {
        const period = interval();
        return completed == null ? period : Math.max(0, period - Math.max(0, now() - completed));
      }
    });
  }
  return {refresh, invalidate, watch};
}

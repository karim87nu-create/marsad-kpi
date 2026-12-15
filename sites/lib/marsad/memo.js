// Karim 12-12 (slow pages): a short per-copy memory of a heavy read. Same key within the time → the same answer; a failed read is never kept.
// Finished days change rarely (a longer time); a period that includes today is kept for a short time only.
// An admin's or employee's own action (a shift ended, a break decided, a complaint saved…) clears it at once, so the page never shows the state
// from before the click; the collector's pushes are not in that list and show up within the time.
const CLEARS = /^\/api\/(session|shifts|break-requests|events|employees|roster|cs|qa|reviews|call-assignments|cancels|call-reasons|exception-reviews|punches)(\/|$)/;
export function memo(app, cap = 24) {
  const store = new Map();
  if (app && app.afterRequest) app.afterRequest((now, method, path) => { if (method !== 'GET' && CLEARS.test(String(path || ''))) store.clear(); });
  return (key, ttl, now, build) => {
    const hit = store.get(key);
    if (hit && now - hit.at < ttl) return hit.p;
    const p = Promise.resolve().then(build);
    store.set(key, { at: now, p });
    p.catch(() => store.delete(key));
    if (store.size > cap) store.delete(store.keys().next().value);
    return p;
  };
}

'use strict';
// Connector background: the only place that talks to the server and to the Arabicss reports.
// - server clock (from the HTTPS Date header) so every event carries server time
// - durable outbox: events are saved first, then delivered in order, retried until accepted
// - which tab holds which employee session, so a closed tab or browser ends it properly
// - notifications, and the history / live-queue collector on the supervisor's PC
const { VERSION, REPORTS_ROOT, IVR_ROOT } = globalThis.MARSAD;
let API = globalThis.MARSAD.API;
// The server's address follows server.json on the GitHub page (Karim 11-17: the move to Cloudflare without stopping
// work): checked every 5 minutes, kept for the next start; anything not a Marsad address is ignored.
const serverSwitch = (async () => {
  try { const o = await browser.storage.local.get('marsadApi'); if (globalThis.MARSAD.isServer(o?.marsadApi)) API = o.marsadApi.replace(/\/$/, ''); } catch {}
})();
async function followSwitch() {
  try {
    const r = await fetch(globalThis.MARSAD.SWITCH_URL + '?t=' + Date.now(), { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!r.ok) return;
    const u = String((await r.json())?.api || '').replace(/\/$/, '');
    if (globalThis.MARSAD.isServer(u) && u !== API) { API = u; await browser.storage.local.set({ marsadApi: u }); }
  } catch {}
}
serverSwitch.then(followSwitch);
setInterval(followSwitch, 5 * 60000);
const OUTBOX = 'outbox', REJECTED = 'rejected', TABS = 'tabs', COLLECTOR = 'collector', ENDED = 'endedTokens';

// ---------- small helpers ----------
const store = {
  async get(key, fallback) { const v = (await browser.storage.local.get(key))[key]; return v === undefined ? fallback : v; },
  set: (key, value) => browser.storage.local.set({ [key]: value }),
};
let lock = Promise.resolve();
const locked = fn => { const job = lock.then(fn, fn); lock = job.catch(() => {}); return job; };
const fromArabicss = sender => { try { return !!sender.tab && new URL(sender.url).hostname === globalThis.MARSAD.ARABICSS_HOST; } catch { return false; } };

async function request(url, { method = 'GET', headers = {}, body, timeout = 20000, credentials } = {}) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), timeout);
  const sent = performance.now();
  try {
    const r = await fetch(url, { method, headers, body, signal: ctrl.signal, cache: 'no-store', credentials });
    const text = await r.text();
    if (url.startsWith(API)) clock.sample(r.headers.get('date'), sent, performance.now());
    return { ok: r.ok, status: r.status, url: r.url, text, json() { try { return JSON.parse(text); } catch { return {}; } } };
  } finally { clearTimeout(timer); }
}
const api = (path, opts = {}) => request(API + path, opts);

// ---------- server clock ----------
// HTTP Date has one-second precision: keep the sample with the smallest round trip, refresh it every 10 minutes.
const clock = {
  offset: null, rtt: Infinity, at: 0,
  sample(header, sent, done) {
    const server = Date.parse(header || ''), rtt = done - sent;
    if (!Number.isFinite(server) || rtt > 5000) return;
    const fresh = performance.now() - this.at > 600000;
    if (this.offset !== null && !fresh && rtt >= this.rtt) return;
    this.offset = server + 500 - (Date.now() - rtt / 2);
    this.rtt = rtt; this.at = performance.now();
  },
  now() { return this.offset === null ? null : Date.now() + this.offset; },
  async ensure() { if (this.offset === null) { try { await api('/api/employees/list'); } catch {} } return this.offset !== null; },
};

// ---------- outbox ----------
let flushing = null, retryAt = 0;
async function enqueue(event, token) {
  return locked(async () => {
    const q = await store.get(OUTBOX, []);
    if (!q.some(e => e.token === token && e.event.eventKey === event.eventKey)) q.push({ token, event, tries: 0 });
    // Long offline stretches: the outbox stays bounded by dropping the oldest periodic heartbeats first (real events are kept).
    for (let i = 0; q.length > 5000 && (i = q.findIndex(e => e.event.eventType === 'heartbeat')) >= 0;) q.splice(i, 1);
    await store.set(OUTBOX, q);
    return q.length;
  });
}
function flush() {
  if (flushing) return flushing;
  flushing = (async () => {
    while (Date.now() >= retryAt) {
      const q = await store.get(OUTBOX, []);
      if (!q.length) return;
      const item = q[0];
      let r;
      try {
        r = await api('/api/events', { method: 'POST', headers: { 'content-type': 'application/json', 'x-device-token': globalThis.MARSAD.DEVICE_TOKEN, 'x-employee-session': item.token }, body: JSON.stringify(item.event) });
      } catch { r = null; }
      if (r && r.status === 409 && item.event.eventType === 'break_start') {
        // The server did not accept the break permission: the break still happened, record it as observed.
        const { permissionId, ...rest } = item.event; void permissionId;
        await locked(async () => { const now = await store.get(OUTBOX, []); const i = now.findIndex(e => e.token === item.token && e.event.eventKey === item.event.eventKey);
          if (i >= 0) now[i] = { ...item, event: { ...rest, eventType: 'break_observed', eventKey: rest.eventKey + ':observed', payload: { ...rest.payload, breakAuthorizationFailed: true } } }; await store.set(OUTBOX, now); });
        continue;
      }
      if (r && !r.ok && r.status < 500 && r.status !== 429) {
        // A permanent refusal (bad event, closed session, unauthorized break): set it aside so the rest keeps flowing.
        const kept = await store.get(REJECTED, []);
        kept.push({ ...item, status: r.status, reason: r.text.slice(0, 300), at: new Date().toISOString() });
        await store.set(REJECTED, kept.slice(-300));
      } else if (!r || !r.ok) { retryAt = Date.now() + Math.min(30000, 2000 * 2 ** Math.min(item.tries, 4)); await bump(item); return; }
      await locked(async () => { const now = await store.get(OUTBOX, []); await store.set(OUTBOX, now.filter(e => !(e.token === item.token && e.event.eventKey === item.event.eventKey))); });
      notifyTabs({ type: 'DELIVERED', eventKey: item.event.eventKey, token: item.token, ok: r.ok, status: r.status });
    }
  })().finally(() => { flushing = null; });
  return flushing;
}
const bump = item => locked(async () => { const q = await store.get(OUTBOX, []); for (const e of q) if (e.token === item.token && e.event.eventKey === item.event.eventKey) e.tries++; await store.set(OUTBOX, q); });
setInterval(() => flush().catch(() => {}), 3000);

// ---------- tabs holding employee sessions ----------
async function endSession(entry, reason) {
  try {
    const r = await api('/api/session/end', { method: 'POST', headers: { 'content-type': 'application/json', 'x-device-token': globalThis.MARSAD.DEVICE_TOKEN, 'x-employee-session': entry.token }, body: JSON.stringify({ reason }) });
    return r.ok || [401, 403].includes(r.status);
  } catch { return false; }
}
// A session that ended (tab or browser closed, logout) never comes back, even when Firefox restores the tab
// with its saved page state: the employee enters the password again.
const markEnded = token => token && locked(async () => { const list = await store.get(ENDED, []); if (!list.includes(token)) await store.set(ENDED, [...list, token].slice(-300)); });
async function closeTab(tabId, reason) {
  const entry = await locked(async () => { const tabs = await store.get(TABS, {}); const e = tabs[tabId]; if (e) { e.closing = reason; await store.set(TABS, tabs); } return e; });
  if (!entry) return;
  await markEnded(entry.token);
  await flush().catch(() => {});
  if (await endSession(entry, reason)) await locked(async () => { const tabs = await store.get(TABS, {}); if (tabs[tabId]?.token === entry.token) delete tabs[tabId]; await store.set(TABS, tabs); });
}
browser.tabs.onRemoved.addListener(tabId => closeTab(String(tabId), 'tab_closed'));
// After a browser restart no tab survives: end what was left open (and retry later if offline).
const startup = (async () => {
  await serverSwitch;
  const tabs = await store.get(TABS, {}), open = await browser.tabs.query({}).catch(() => null);
  for (const [id, e] of Object.entries(tabs)) if (!e.closing && open && !open.some(t => String(t.id) === id)) e.closing = 'browser_restarted';
  await store.set(TABS, tabs);
})();
setInterval(async () => {
  await startup;
  for (const [id, e] of Object.entries(await store.get(TABS, {}))) if (e.closing) await closeTab(id, e.closing);
}, 15000);

function notifyTabs(message) {
  store.get(TABS, {}).then(tabs => { for (const id of Object.keys(tabs)) browser.tabs.sendMessage(Number(id), message).catch(() => {}); });
}

// ---------- messages from the Arabicss page ----------
browser.runtime.onMessage.addListener(async (m, sender) => {
  if (m?.type?.startsWith('COLLECTOR_')) return collectorMessage(m, sender);
  if (m?.type === 'NATIVE_LIVE') {
    if (!fromArabicss(sender) || !/^\/themes\/arabicssReportsInclude\//i.test(new URL(sender.url).pathname) || typeof m.html !== 'string' || m.html.length > 1000000) throw Error('invalid_sender');
    return nativeLive(m.html);
  }
  if (m?.type?.startsWith('TALABAT_')) return talabatMessage(m, sender);
  if (m?.type === 'SITE_PANEL') return siteMessage(m, sender);
  if (m?.type === 'SITE_RATINGS') return siteRatings(m, sender);
  if (!fromArabicss(sender)) throw Error('invalid_sender');
  const tabId = String(sender.tab.id);
  await startup;
  switch (m.type) {
    case 'CLOCK': await clock.ensure(); return { offset: clock.offset };
    case 'API': {
      if (!/^\/api\/(employees\/list|session\/start|session\/call-reasons|break-requests|messages)(\?.*)?$/.test(m.path)) throw Error('invalid_path');
      const r = await api(m.path, { method: m.method || 'GET', headers: { 'content-type': 'application/json', 'x-device-token': globalThis.MARSAD.DEVICE_TOKEN, ...(m.token ? { 'x-employee-session': m.token } : {}) }, body: m.body ? JSON.stringify(m.body) : undefined });
      return { ok: r.ok, status: r.status, data: r.json(), offset: clock.offset };
    }
    case 'EVENT': { const pending = await enqueue(m.event, m.token); flush().catch(() => {}); return { ok: true, pending }; }
    case 'REGISTER': return locked(async () => {
      const tabs = await store.get(TABS, {});
      if ((await store.get(ENDED, [])).includes(m.token) || Object.values(tabs).some(e => e.token === m.token && e.closing)) return { ok: false, closed: true };
      const other = Object.entries(tabs).find(([id, e]) => id !== tabId && e.token === m.token && !e.closing);
      if (other) return { ok: false, otherTab: true };
      if (tabs[tabId]?.closing && tabs[tabId].token === m.token) return { ok: false, closed: true };
      if (tabs[tabId] && tabs[tabId].token !== m.token && !tabs[tabId].closing) tabs[tabId].closing = 'session_replaced';
      if (tabs[tabId]?.closing) tabs['old-' + crypto.randomUUID()] = tabs[tabId];
      tabs[tabId] = { token: m.token, identity: m.identity, version: VERSION };
      await store.set(TABS, tabs);
      return { ok: true };
    });
    case 'UPDATE': return locked(async () => { const tabs = await store.get(TABS, {}); if (tabs[tabId]?.token === m.token) { tabs[tabId].identity = m.identity; await store.set(TABS, tabs); } return { ok: true }; });
    case 'RECOVER': { const e = (await store.get(TABS, {}))[tabId]; return e && !e.closing ? { token: e.token, identity: e.identity } : null; }
    case 'END': {
      const tabs = await store.get(TABS, {});
      if (tabs[tabId]?.token !== m.token) { if (m.token) { await markEnded(m.token); await endSession({ token: m.token }, m.reason); } return { ok: true }; }
      await closeTab(tabId, m.reason);
      return { ok: true };
    }
    case 'NOTIFY': {
      const shown = await store.get('notified', []);
      if (shown.includes(m.key)) return { ok: true, duplicate: true };
      await browser.notifications.create('marsad-' + m.key.slice(0, 80), { type: 'basic', iconUrl: browser.runtime.getURL('icon.svg'), title: m.title, message: m.message });
      await store.set('notified', [...shown, m.key].slice(-300));
      return { ok: true };
    }
    case 'STATUS': return { pending: (await store.get(OUTBOX, [])).filter(e => e.token === m.token).length, rejected: (await store.get(REJECTED, [])).length };
  }
});

// ---------- شاشة مراقبة طلبات: only on the PC linked from the admin page ----------
const TALABAT = 'talabatMonitor', talabatTabs = {};
// One id per Firefox profile, so admin can tell the Talabat screens apart (random; nothing about the PC).
const screenId = async () => { let v = await store.get('talabatScreenId', null); if (!v) { v = Math.random().toString(36).slice(2, 10); await store.set('talabatScreenId', v); } return v; };
const adminSender = sender => { try { const u = new URL(sender.url); return (globalThis.MARSAD.ADMIN_ORIGINS.includes(u.origin) || u.origin === API) && (u.hostname !== 'karim87nu-create.github.io' || u.pathname.startsWith('/marsad-kpi/')); } catch { return false; } };
const talabatSender = sender => { try { return !!sender.tab && ['partner-app.talabat.com', 'web.whatsapp.com'].includes(new URL(sender.url).hostname); } catch { return false; } };
const waSender = sender => { try { return new URL(sender.url).hostname === 'web.whatsapp.com'; } catch { return false; } };
// The website's central panel / branch boards (site-panel.js): what the panel itself loaded, to the Marsad. Signed with
// this PC's Talabat link when it has one, else the extension's device key. Nothing goes to the website.
let siteRejectedLink = null;
// The website's customer ratings, read from its own page while someone has it open (site-ratings.js).
async function siteRatings(m, sender) {
  let u = null; try { u = new URL(sender.url); } catch {}
  if (!sender.tab || u?.hostname !== 'eldahan.com.eg' || u.pathname !== '/wp-admin/admin.php') throw Error('invalid_sender');
  const rows = Array.isArray(m.rows) ? m.rows.slice(0, 200) : [];
  const r = await api('/api/site/ratings', { method: 'POST', headers: { 'content-type': 'application/json', 'x-device-token': globalThis.MARSAD.DEVICE_TOKEN }, body: JSON.stringify({ rows }), timeout: 30000 });
  return { ok: r.ok, status: r.status };
}
async function siteMessage(m, sender) {
  let host = ''; try { host = new URL(sender.url).hostname; } catch {}
  if (!sender.tab || host !== 'eldahan.com.eg') throw Error('invalid_sender');
  const dispatchFromApex = m.board === 'branch' && m.dispatchFromApex === true && new URL(sender.url).pathname.replace(/\/$/, '') === '/eldahan-branch-board';
  const t = await store.get(TALABAT, null);
  const branch = new URL(sender.url).searchParams.get('branch');
  const dispatchEvents = dispatchFromApex && SITE_BRANCHES.includes(branch) && Array.isArray(m.dispatchEvents) ? m.dispatchEvents.slice(0, 20) : [];
  const body = JSON.stringify({ board: m.board === 'central' ? 'central' : 'branch', dispatchFromApex, orders: Array.isArray(m.orders) ? m.orders.slice(0, 300) : [], ...(dispatchEvents.length ? { dispatchEvents } : {}), ...(dispatchFromApex && SITE_BRANCHES.includes(branch) ? { branch } : {}), ...(dispatchFromApex && m.dispatchSkips && typeof m.dispatchSkips === 'object' ? { dispatchSkips: Object.fromEntries(Object.entries(m.dispatchSkips).filter(([k, v]) => /^[A-Za-z]{2,20}$/.test(k) && Number.isSafeInteger(v) && v >= 0).slice(0, 16)) } : {}), serverTime: m.serverTime || null });
  const push = auth => api('/api/site/panel', { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body, timeout: 30000 });
  const deviceAuth = { 'x-device-token': globalThis.MARSAD.DEVICE_TOKEN };
  const linkedToken = t?.token && t.token !== siteRejectedLink ? t.token : null;
  let r = await push(linkedToken ? { 'x-talabat-token': linkedToken } : deviceAuth);
  if (r.status === 401 && linkedToken) {
    r = await push(deviceAuth);
    if (r.ok) siteRejectedLink = linkedToken;
  }
  if (!r.ok) return { ok: false, status: r.status };
  if (m.board === 'central' && !sender.tab.incognito && siteBoardKey(sender.url) === 'central') {
    // A signed-in central board also designates an unlinked Firefox profile as a website monitor.
    ensureSiteBoards().catch(() => {});
  }
  const d = r.json() || {};
  // Only the central panel may be told to send an order to a branch, and only to the panel's own branch keys.
  const assign = m.board === 'central' && Array.isArray(d.assign) ? d.assign.filter(a => Number.isInteger(a?.orderId) && /^[a-z0-9-]{2,40}$/.test(a?.branchId || '')).map(a => ({ orderId: a.orderId, branchId: a.branchId, ...(a.change === true ? { change: true } : {}) })).slice(0, 20) : [];
  const dispatch = dispatchFromApex && Array.isArray(d.dispatch) ? d.dispatch.filter(a =>
    Number.isSafeInteger(a?.orderId) && a.orderId > 0 && (a.pickup === true || typeof a.driver === 'string' && a.driver.length <= 80))
    .map(a => a.pickup === true ? { orderId: a.orderId, pickup: true } : { orderId: a.orderId, driver: a.driver }).slice(0, 20) : [];
  return { ok: true, assign, dispatch, ...(d.dispatchEventAck === true ? { dispatchEventAck: true } : {}) };
}
browser.tabs.onRemoved.addListener(id => {
  for (const role of Object.keys(talabatTabs)) if (talabatTabs[role] === id) delete talabatTabs[role];
  if (historyJob?.tabId === id) { clearTimeout(historyJob.timer); historyJob = null; }
});
// Karim 12-24 («الالغاءات انا عايزها من طلبات»): Order History was read only on days someone kept it open on the linked PC, so most days had no
// cancellation from Talabat. The Marsad now asks a branch's live screen for them: its own Order History opens in a tab in the background, the
// period and the «cancelled» filter are chosen there, the list and the reasons are read, and the tab closes. One at a time, 14 minutes at most.
let historyJob = null;
function openHistoryJob(job, windowId) {
  if (historyJob || !['last_7_days', 'last_30_days', 'today'].includes(job?.range)) return;
  const mine = historyJob = { range: job.range, tabId: null };
  mine.ready = browser.tabs.create({ url: 'https://partner-app.talabat.com/orders', active: false, windowId })
    .then(tab => { mine.tabId = tab.id; mine.timer = setTimeout(() => closeHistoryJob(mine), (mine.range === 'today' ? 4 : 14) * 60000); }, () => { if (historyJob === mine) historyJob = null; });
}
function closeHistoryJob(job) {
  if (!job) return;
  clearTimeout(job.timer);
  if (historyJob === job) historyJob = null;
  if (job.tabId != null) browser.tabs.remove(job.tabId).catch(() => {});
}
const isHistoryJob = async sender => { if (!historyJob) return false; await historyJob.ready; return historyJob?.tabId != null && historyJob.tabId === sender.tab?.id; };
let openingTalabatTabs;
function ensureTalabatTabs(windowId) {
  if (openingTalabatTabs) return openingTalabatTabs;
  openingTalabatTabs = (async () => {
    const tabs = (await browser.tabs.query({ url: 'https://partner-app.talabat.com/*' })).filter(t => !t.incognito && t.id !== historyJob?.tabId);
    for (const [role, path] of Object.entries({ history: '/orders', live: '/live-orders', menu: '/menu-management-tb/menu-availability', reviews: '/reviews' })) {
      if (talabatTabs[role] != null) continue;
      const open = tabs.find(t => { const p = new URL(t.url).pathname; return p === path || p.startsWith(path + '/'); });
      const tab = open || await browser.tabs.create({ url: 'https://partner-app.talabat.com' + path, active: false, windowId });
      talabatTabs[role] ??= tab.id;
    }
  })().finally(() => { openingTalabatTabs = null; });
  return openingTalabatTabs;
}

async function talabatMessage(m, sender) {
  if (m.type === 'TALABAT_LINK' && adminSender(sender)) {
    if (typeof m.token !== 'string' || !/^tal_[a-f0-9]{48}$/.test(m.token)) throw Error('invalid_link');
    await store.set(TALABAT, { token: m.token, linkedAt: new Date().toISOString(), extra: m.extra === true });
    if (m.extra !== true) { await ensureTalabatTabs(sender.tab.windowId).catch(() => {}); ensureSiteBoards().catch(() => {}); }
    return { ok: true };
  }
  if (m.type === 'TALABAT_STATUS' && adminSender(sender)) { const l = await store.get(TALABAT, null); return { linked: !!l, extra: !!l?.extra, version: VERSION }; }
  if (m.type === 'TALABAT_UNLINK' && adminSender(sender)) { await store.set(TALABAT, null); return { ok: true }; }
  if (!talabatSender(sender)) throw Error('invalid_sender');
  // Not linked from admin: a Live Orders tab still works by itself on any PC with the extension (Karim 31-10), as one more
  // branch live screen (its own live tab only: no Order History, no WhatsApp), signed with the extension's device key.
  const linked = await store.get(TALABAT, null), job = await isHistoryJob(sender);
  const t = linked || (job || /\/live-orders/.test((() => { try { return new URL(sender.url).pathname; } catch { return ''; } })()) ? { device: true, extra: true } : null);
  const deviceAuth = { 'x-device-token': globalThis.MARSAD.DEVICE_TOKEN };
  const auth = x => x.device ? deviceAuth : { 'x-talabat-token': x.token };
  const sendReading = async (path, body) => {
    const send = (headers, payload) => api(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(payload), timeout: 30000 });
    const result = await send(auth(t), body);
    if (result.status !== 401 || !t.token || t.extra) return result;
    return send(deviceAuth, body.screen ? { ...body, screen: { ...body.screen, kind: 'device' } } : body);
  };
  if (m.type === 'TALABAT_CLOCK') {
    if (!t || new URL(sender.url).hostname !== 'partner-app.talabat.com') throw Error('invalid_sender');
    await clock.ensure();
    return { offset: clock.offset };
  }
  if (m.type === 'TALABAT_ACTIVE') {
    if (!t) return { active: false };
    if (job) return { active: true, role: 'historyJob', job: { range: historyJob.range } };
    // Two tabs on the monitor: Order History (the times) and Live Orders (the short #codes). The second opens by itself.
    const alive = id => browser.tabs.get(id).then(() => true, () => false), tabId = sender.tab.id;
    const u = new URL(sender.url), path = u.pathname.replace(/\/$/, '');
    for (const r of ['history', 'live', 'menu', 'reviews']) {
      if (talabatTabs[r] != null && talabatTabs[r] !== tabId && !(await alive(talabatTabs[r]))) delete talabatTabs[r];
    }
    // An extra profile (one branch's Live Orders): only its live tab works; no Order History, no new tabs, no WhatsApp.
    if (t.extra) {
      if (talabatTabs.live != null && talabatTabs.live !== tabId && !(await alive(talabatTabs.live))) delete talabatTabs.live;
      if (talabatTabs.live == null && /\/live-orders/.test(new URL(sender.url).pathname)) talabatTabs.live = tabId;
      return { active: true, role: talabatTabs.live === tabId ? 'live' : 'extra' };
    }
    const roles = { history: '/orders', live: '/live-orders', menu: '/menu-management-tb/menu-availability', reviews: '/reviews' };
    const here = Object.keys(roles).find(role => path === roles[role] || path.startsWith(roles[role] + '/'));
    if (!here) return { active: false };
    talabatTabs[here] ??= tabId;
    await ensureTalabatTabs(sender.tab.windowId).catch(() => {});
    const role = talabatTabs[here] === tabId ? here : 'extra';
    return { active: true, role };
  }
  if (m.type === 'TALABAT_PUSH') {
    if (!t) return { ok: false, error: 'not_linked' };
    const r = await sendReading('/api/talabat/push', { orders: Array.isArray(m.orders) ? m.orders.slice(0, 800) : [], codes: Array.isArray(m.codes) ? m.codes.slice(0, 200) : [],
      ...(m.diag ? { screen: { id: await screenId(), version: VERSION, kind: t.device ? 'device' : t.extra ? 'extra' : 'main', ...m.diag } } : {}),
      ...(Array.isArray(m.availability) ? { availability: m.availability.slice(0, 10) } : {}),
      ...(job ? { history: { range: historyJob?.range, screen: await screenId(), ...(m.history || {}) } } : {}) });
    const d = r.json();
    // WhatsApp messages on: keep one WhatsApp Web tab open on this PC (it sends them).
    if (r.ok && d.phones && !t.extra && !(talabatTabs.wa != null && await browser.tabs.get(talabatTabs.wa).then(() => true, () => false))) {
      const open = (await browser.tabs.query({ url: 'https://web.whatsapp.com/*' }).catch(() => []))[0];
      talabatTabs.wa = open ? open.id : (await browser.tabs.create({ url: 'https://web.whatsapp.com/', active: false })).id;
    }
    if (job && m.history?.done) closeHistoryJob(historyJob);
    else if (r.ok && d.historyJob && m.diag) openHistoryJob(d.historyJob, sender.tab.windowId);
    return r.ok ? { ok: true, need: d.need || [], want: d.want || [], phones: !!d.phones, reload: d.reload === true } : { ok: false, status: r.status, error: d.error };
  }
  // Live screen orders (per branch, set in admin): what to do, what was done, and a sample of the screen's buttons.
  if (m.type === 'TALABAT_ACTIONS') {
    if (!t || !/^\/live-orders(?:\/|$)/.test(new URL(sender.url).pathname) || (talabatTabs.live != null && talabatTabs.live !== sender.tab.id)) return { ok: false, status: 403 };
    const mode = ['accept', 'onTheWay'].includes(m.mode) ? m.mode : '';
    const r = await api('/api/talabat/actions' + (mode ? '?mode=' + mode : ''), { headers: { ...auth(t) }, timeout: mode === 'accept' ? 6500 : 20000 });
    return r.ok ? { ok: true, ...r.json() } : { ok: false, status: r.status };
  }
  if (m.type === 'TALABAT_STOCK') {
    if (!t) return { ok: false };
    const r = await api('/api/talabat/stock', { headers: { ...auth(t) }, timeout: 20000 });
    return r.ok ? { ok: true, ...r.json() } : { ok: false };
  }
  // 12-16: our and the rival's public rating pages, read here because Talabat refuses the server. The server hands out the list
  // (at most every 3 hours) and takes the numbers back; nothing is sent from the page but the rating and its count.
  if (m.type === 'TALABAT_RATINGS') {
    if (!t || t.device || t.extra) return { ok: false };
    const jobs = await api('/api/talabat/rating-jobs', { headers: { ...auth(t) }, timeout: 20000 });
    const list = jobs.ok && Array.isArray(jobs.json().jobs) ? jobs.json().jobs.slice(0, 12) : [];
    const reads = [];
    for (const j of list) {
      if (!/^https:\/\/www\.talabat\.com\/ar\/egypt\/restaurant\/\d+\/x\?aid=\d+$/.test(String(j.url))) continue;
      try {
        const html = await (await fetch(j.url, { credentials: 'omit', headers: { accept: 'text/html' } })).text();
        const data = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] || '', at = data.indexOf('"restaurant":{'), part = at >= 0 ? data.slice(at, at + 20000) : '';
        const rate = Number(/"rate":([\d.]+)/.exec(part)?.[1]), ratings = Number(/"totalRatings":(\d+)/.exec(part)?.[1]);
        if (rate > 0 && rate <= 5) reads.push({ branch: j.branch, side: j.side, rate, ratings: Number.isFinite(ratings) ? ratings : null });
      } catch {}
    }
    if (reads.length) await sendReading('/api/talabat/rating-read', { reads });
    return { ok: true, read: reads.length };
  }
  if (m.type === 'TALABAT_REVIEWS') {
    if (!t || t.device || t.extra) return { ok: false };
    const r = await sendReading('/api/talabat/reviews', m.body || {});
    return { ok: r.ok, status: r.status };
  }
  if (m.type === 'TALABAT_STOCK_REPORT') {
    if (!t) return { ok: false };
    const r = await api('/api/talabat/stock/report', { method: 'POST', headers: { 'content-type': 'application/json', ...auth(t) }, body: JSON.stringify(m.body || {}), timeout: 20000 });
    return { ok: r.ok };
  }
  if (m.type === 'TALABAT_ACTION_RESULT' || m.type === 'TALABAT_UI') {
    if (!t) return { ok: false };
    const r = await api(m.type === 'TALABAT_UI' ? '/api/talabat/ui' : '/api/talabat/actions/result', { method: 'POST', headers: { 'content-type': 'application/json', ...auth(t) },
      body: JSON.stringify(m.body || {}), timeout: 20000 });
    return { ok: r.ok };
  }
  if (m.type === 'TALABAT_WA_ACTIVE') {
    if (!t || !waSender(sender)) return { active: false };
    if (talabatTabs.wa != null && talabatTabs.wa !== sender.tab.id && await browser.tabs.get(talabatTabs.wa).then(() => true, () => false)) return { active: false };   // one sender tab
    talabatTabs.wa = sender.tab.id; return { active: true };
  }
  if ((m.type === 'TALABAT_WA_NEXT' || m.type === 'TALABAT_WA_RESULT') && t && waSender(sender) && talabatTabs.wa === sender.tab.id) {
    const body = m.type === 'TALABAT_WA_NEXT' ? { protocol: 2 } : { id: m.id, kind: m.kind, claimToken: m.claimToken, ok: !!m.ok, error: m.error || null, invalid: !!m.invalid };
    const r = await api(m.type === 'TALABAT_WA_NEXT' ? '/api/whatsapp/next' : '/api/whatsapp/result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-talabat-token': t.token }, body: JSON.stringify(body), timeout: 20000 });
    const d = r.json();
    return r.ok ? { ok: true, ...d } : { ok: false, status: r.status, error: d.error };
  }
  throw Error('invalid_type');
}

// ---------- collector: Arabicss history and live queue (supervisor's PC only) ----------
let collectorState = { message: '', lastHistory: null, lastLive: null, historyError: null, liveError: null, historyDays: [] };
const setState = patch => { collectorState = { ...collectorState, ...patch }; };
async function collectorPost(body) {
  let c = await store.get(COLLECTOR, null);
  if (!c) throw Error('الموصل غير مربوط');
  if (Number(String(c.token).split('.')[0]) < (clock.now() ?? Date.now()) + 3600000) c = await refreshCollector(c);   // server clock, not the PC's
  const send = () => api('/api/history', { method: 'POST', headers: { 'content-type': 'application/json', 'x-history-token': c.token }, body: JSON.stringify(body), timeout: body.rows && !body.action ? 90000 : 20000 });
  let r = await send();
  if (r.status === 401) { c = await refreshCollector(c); r = await send(); }
  if (!r.ok) { const e = Error('الخادم رفض: ' + (r.json().error || ('HTTP ' + r.status))); e.status = r.status; throw e; }
  return r.json();
}
async function refreshCollector(c) {
  const r = await api('/api/history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'refresh', refreshToken: c.refreshToken }) });
  // Only a refusal of the refresh itself ends the link. A server error / busy answer (5xx, 429) is a passing fault: keep the link and try again at the next round.
  if (!r.ok && ![400, 401, 403].includes(r.status)) throw Error('الخادم مش بيرد دلوقتي (HTTP ' + r.status + ')، هيعيد المحاولة');
  if (!r.ok) { await store.set(COLLECTOR, null); setState({ message: 'انتهى ربط الموصل؛ اربطه من صفحة الإدارة (' + r.status + ' ' + String(r.json().error || '').slice(0, 40) + ')' }); throw Error(collectorState.message); }
  const next = { ...c, ...r.json() };
  await store.set(COLLECTOR, next);
  return next;
}
// Arabicss keeps one PHP session per login: our own report requests go one at a time.
let reportsFlight = Promise.resolve();
function reports(path, options = {}) {
  const run = reportsFlight.catch(() => {}).then(async () => {
    let r;
    try { r = await request(REPORTS_ROOT + path, { ...options, credentials: 'include' }); }
    catch (e) { throw Error(e.name === 'AbortError' ? 'أرابيكس ما ردش في الوقت (' + Math.round((options.timeout || 20000) / 1000) + ' ث)' : 'تعذر الاتصال بأرابيكس: ' + e.message); }
    if (!r.ok) throw Error('أرابيكس رد بخطأ HTTP ' + r.status);
    if (/login\.php/i.test(r.url) || /<input[^>]+type=["']password/i.test(r.text)) throw Error('سجّل دخول تقارير أرابيكس على هذا الجهاز مرة واحدة');
    return r.text;
  });
  reportsFlight = run;
  return run;
}
const cairoDate = (ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const nextDate = d => new Date(Date.parse(d + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
const HISTORY_NEXT = 'historyNext';
function parseHistory(html, date) {
  const doc = new DOMParser().parseFromString(html, 'text/html'), table = doc.querySelector('#example23');
  if (!table) throw Error('لم يتم التعرف على جدول السجل في رد أرابيكس');
  let header = [...table.querySelectorAll('thead th')].map(c => c.textContent.trim());
  const all = [...table.querySelectorAll('tbody tr')].map(r => [...r.querySelectorAll('td')].map(c => c.textContent.trim()));
  let rows = all.filter(r => r.length === header.length);
  // An extra header cell (a numbering column, say) must not drop the whole day: rows are matched on their own width.
  if (!rows.length && all.length) {
    const width = all.map(r => r.length).sort((a, b) => all.filter(r => r.length === b).length - all.filter(r => r.length === a).length)[0];
    const di = all.find(r => r.length === width).indexOf(date), at = header.indexOf('Call Date') - di;
    if (di >= 0 && at >= 0 && header.length >= at + width) { header = header.slice(at, at + width); rows = all.filter(r => r.length === width); }
  }
  const label = [...doc.querySelectorAll('h5')].find(e => e.textContent.trim() === 'All Inbound Calls'), count = Number(label?.previousElementSibling?.textContent.trim());
  const info = ' (أعمدة ' + header.length + '، صفوف ' + rows.length + ' من ' + all.length + '، العدد المعلن ' + (label ? count : 'غير موجود') + ')';
  if (!Number.isInteger(count) || count !== rows.length) throw Error('السجل ناقص؛ ستُعاد المحاولة' + info);
  const di = header.indexOf('Call Date');
  if (di < 0 || rows.some(r => r[di] !== date)) throw Error('تاريخ السجل لا يطابق المطلوب' + info);
  return { header, rows, count };
}
const historyGapTries = {};
let historyBusy = false, liveBusy = false, lastHistoryRun = 0, historyRetry = false;
async function collectHistory() {
  if (historyBusy || !(await store.get(COLLECTOR, null))) return;
  historyBusy = true; lastHistoryRun = Date.now();
  setState({ message: 'جارٍ سحب سجل أرابيكس…' });
  try {
    // Every calendar date since the last one fully read (up to a week), plus yesterday until 09:00 (it is still in the data day).
    const today = cairoDate(), yesterday = cairoDate(Date.now() - 9 * 3600000);
    let from = await store.get(HISTORY_NEXT, null);
    if (!from || from > yesterday) from = yesterday;
    const weekAgo = cairoDate(Date.now() - 7 * 86400000); if (from < weekAgo) from = weekAgo;
    const dates = []; for (let d = from; d <= today; d = nextDate(d)) dates.push(d);
    const done = []; let missing = [];
    const pull = async date => {
      let got = null, source = 'new';
      if (newSiteUp()) {
        try { got = await historyFromNewSite(date); } catch (e) { newSiteDown(e); }
      }
      if (!got) {
        source = 'old';   // the old report: only while the new site is not answering
        const [y, m, d] = date.split('-'), v = m + '/' + d + '/' + y;
        const html = await reports('0002_inbound_calls.php', { method: 'POST', timeout: 90000, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ start_date: v, end_date: v }).toString() });
        got = parseHistory(html, date);
      }
      const { header, rows, count } = got;
      const said = await collectorPost({ rows: [header, ...rows], expectedCount: count, reportDate: date });
      if (Array.isArray(said?.missing)) missing = said.missing;
      setState({ historySource: source });
      done.push(date + ': ' + rows.length);
      setState({ lastHistory: new Date().toISOString(), historyError: null, historyDays: done, message: 'السجل محدث — ' + done.join(' · ') + ' مكالمة' });
    };
    for (const date of dates) { await pull(date); if (date < today) await store.set(HISTORY_NEXT, nextDate(date)); }
    // Karim 12-29: dates Marsad says were never read to their end (12-28 stayed at 6:18 PM after the connector was linked again): newest first, two tries each.
    for (const date of [...missing].filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < today && !dates.includes(d)).sort().reverse().slice(0, 6)) {
      if ((historyGapTries[date] || 0) >= 2) continue;
      historyGapTries[date] = (historyGapTries[date] || 0) + 1;
      try { await pull(date); } catch {}
    }
    historyRetry = false;
  } catch (e) {
    setState({ historyError: e.message || String(e), message: '' });
    historyRetry = true;   // tried again in 3 minutes instead of waiting for the next 15-minute round
  } finally { historyBusy = false; reportStatus(); }
}
// ---------- Arabicss new reports site: the calls that left the voice menu before a queue (Karim 12-11) ----------
// «Not Queued» lists them with the last step each call reached. The page carries its rows as a script variable (ROWS), read as text,
// nothing on the page is run. One page per read (today's, and yesterday's too until 09:00, which is still the same business day),
// every 15 minutes in operating hours and hourly at night, so Arabicss is asked for very little.
function ivrRows(html) {
  const m0 = /\bvar\s+ROWS\s*=\s*/.exec(html), s = m0 ? m0.index + m0[0].length : -1;
  if (s < 0) throw Error('شكل صفحة أرابيكس الجديدة اتغير (مفيش بيانات المكالمات)');
  let depth = 0, end = -1, inStr = false, esc = false;
  for (let i = s; i < html.length; i++) {
    const c = html[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  let rows;
  try { rows = JSON.parse(html.slice(s, end)); } catch { throw Error('بيانات المكالمات في صفحة أرابيكس الجديدة مش مقروءة'); }
  if (!Array.isArray(rows)) throw Error('بيانات المكالمات في صفحة أرابيكس الجديدة مش مقروءة');
  return rows.filter(r => r && r.id != null && r.time).map(r => ({ id: String(r.id), time: String(r.time), caller: String(r.caller ?? ''), dur: Number(r.dur) || 0, app: String(r.lastapp ?? ''), data: String(r.lastdata ?? ''), outcome: String(r.outcome ?? '') }));
}
let ivrBusy = false, lastIvrRun = 0, ivrRetry = false;
async function collectIvr() {
  if (ivrBusy || !IVR_ROOT || !(await store.get(COLLECTOR, null))) return;
  ivrBusy = true; lastIvrRun = Date.now();
  try {
    const dates = cairoHour() < 9 ? [cairoDate(Date.now() - 86400000), cairoDate()] : [cairoDate()];
    for (const date of dates) {
      let r;
      try { r = await request(IVR_ROOT + 'call_history.php?tab=notqueued&from=' + date + '&to=' + date, { credentials: 'include', timeout: 60000 }); }
      catch (e) { throw Error(e.name === 'AbortError' ? 'أرابيكس الجديد ما ردش في الوقت' : 'تعذر الاتصال بأرابيكس الجديد: ' + e.message); }
      if (!r.ok) throw Error('أرابيكس الجديد رد بخطأ HTTP ' + r.status);
      if (/type=["']password/i.test(r.text)) throw Error('سجّل دخول تقارير أرابيكس الجديدة على هذا الجهاز مرة واحدة');
      await collectorPost({ action: 'ivr', date, rows: ivrRows(r.text) });
    }
    ivrRetry = false;
    setState({ lastIvr: new Date().toISOString(), ivrError: null });
  } catch (e) { ivrRetry = true; setState({ ivrError: e.message || String(e) }); }
  finally { ivrBusy = false; }
}
// ---------- Arabicss new site as the main source of the call log and the live queue (Karim 12-11: «عايز الشغل من الجديد») ----------
// The pages are turned into the same rows the old report gave, so the server and the admin pages are unchanged. The old report is
// read only while the new site does not answer (down, signed out, or a page that changed), and the new site is not asked again
// for 2 minutes after a failure, so a broken site costs one request, not one every 3 seconds.
let newDownUntil = 0;
const newSiteUp = () => !!IVR_ROOT && Date.now() >= newDownUntil;
const newSiteDown = e => { newDownUntil = Date.now() + 120000; setState({ newSiteError: (e && e.message) || String(e) }); };
async function newGet(path, timeout) {
  let r;
  try { r = await request(IVR_ROOT + path, { credentials: 'include', timeout }); }
  catch (e) { throw Error(e.name === 'AbortError' ? 'أرابيكس الجديد ما ردش في الوقت' : 'تعذر الاتصال بأرابيكس الجديد: ' + e.message); }
  if (!r.ok) throw Error('أرابيكس الجديد رد بخطأ HTTP ' + r.status);
  if (/type=["']password/i.test(r.text)) throw Error('سجّل دخول تقارير أرابيكس الجديدة على هذا الجهاز مرة واحدة');
  return r;
}
// Where a script variable's value starts, whatever spaces the page puts around the «=» («var AD_ROWS     = [» on the Agent Data pages): -1 when it is not there.
function varStart(html, name) {
  const m = new RegExp('\\bvar\\s+' + name + '\\s*=\\s*').exec(html);
  return m ? m.index + m[0].length : -1;
}
function scanVar(html, name, what) {
  const s = varStart(html, name);
  if (s < 0) throw Error('شكل صفحة أرابيكس الجديدة اتغير (مفيش ' + what + ')');
  let depth = 0, end = -1, inStr = false, esc = false;
  for (let i = s; i < html.length; i++) {
    const c = html[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  let rows;
  try { rows = JSON.parse(html.slice(s, end)); } catch { throw Error('بيانات ' + what + ' في صفحة أرابيكس الجديدة مش مقروءة'); }
  if (!Array.isArray(rows)) throw Error('بيانات ' + what + ' في صفحة أرابيكس الجديدة مش مقروءة');
  return rows;
}
const scanRows = html => scanVar(html, 'ROWS', 'بيانات المكالمات');
const two = n => String(n).padStart(2, '0');
const hmsOf = s => (s == null || s === '' || !Number.isFinite(Number(s)) ? '' : two(Math.floor(s / 3600)) + ':' + two(Math.floor(s % 3600 / 60)) + ':' + two(s % 60));
function clock12(secs) { const t = ((Math.round(secs) % 86400) + 86400) % 86400, h = Math.floor(t / 3600); return two(h % 12 || 12) + ':' + two(Math.floor(t % 3600 / 60)) + ':' + two(t % 60) + (h >= 12 ? ' PM' : ' AM'); }
const secOfDay = full => { const m = /(\d{2}):(\d{2}):(\d{2})\s*$/.exec(String(full || '')); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null; };
function historyRowsFromNew(rows, date) {
  if (rows.some(r => !r || r.date !== date)) throw Error('تاريخ السجل لا يطابق المطلوب');
  const header = ['Queue', 'Agent ID', 'Agent Name', 'Call Date', 'Start', 'End', 'Duration', 'Waiting', 'Phone', 'Status'];
  const out = rows.map(x => {
    const answered = x.status === 'answered';
    if (!answered && x.status !== 'abandoned') throw Error('حالة مكالمة غير معروفة في أرابيكس الجديد: ' + x.status);
    const start = secOfDay(x.startFull || x.enterFull), end = secOfDay(x.endFull);
    if (!x.qnum || start == null) throw Error('صف مكالمة ناقص في أرابيكس الجديد');
    return [String(x.qnum), answered && x.aid ? String(x.aid) : 'N/A', answered && x.aname ? String(x.aname) : 'N/A', date, clock12(start), end == null ? '' : clock12(end),
      answered ? hmsOf(x.dur) : '', hmsOf(x.wait), String(x.phone ?? ''), answered ? 'Success' : 'Abandoned'];
  });
  return { header, rows: out, count: out.length };
}
async function historyFromNewSite(date) {
  const r = await newGet('call_history.php?tab=all&from=' + date + '&to=' + date, 90000);
  return historyRowsFromNew(scanRows(r.text), date);
}
// The live monitor's small JSON answer (4 KB): talking calls are «Live Call», callers still in the queue (or ringing) are «On Wait».
function liveRowsFromNew(j) {
  if (!j || j.ok !== true || !Array.isArray(j.calls) || !Array.isArray(j.agents) || typeof j.time !== 'string') throw Error('رد المراقبة الحية في أرابيكس الجديد غير معروف');
  const names = new Map(j.agents.map(a => [String(a.ext), String(a.name || '')]));
  const now = secOfDay(j.time), date = j.time.slice(0, 10);
  if (now == null || !/^\d{4}-\d{2}-\d{2}/.test(date)) throw Error('رد المراقبة الحية في أرابيكس الجديد غير معروف');
  const rows = [], ringAgents = new Map(); let waiting = 0;
  for (const c of j.calls) {
    if (c.dir !== 'in' || !c.queue) continue;
    const dur = Math.max(0, Number(c.dur) || 0), q = String(c.queue), phone = String(c.party ?? '');
    if (c.state === 'Talking') rows.push([q, String(c.agent ?? ''), names.get(String(c.agent)) || String(c.agent ?? ''), date, clock12(now - dur), 'N/A', '00:00:00', clock12(now - dur), '00:00:00', phone, 'Live Call']);
    else if (c.state === 'Ringing' || c.state === 'Waiting') { if (c.state === 'Ringing' && c.agent) ringAgents.set(String(c.agent), { dur, party: phone }); waiting++; rows.push([q, 'N/A', 'N/A', date, '12:00:00 AM', '', '', clock12(now - dur), hmsOf(dur), phone, 'On Wait']); }
    else throw Error('حالة مكالمة حية غير معروفة في أرابيكس الجديد: ' + c.state);
  }
  // Karim 12-12 «بترن عند مين»: Arabicss's live page marks the agent whose phone is ringing (activity «ringing»); kept as its own status so the waiting counts are untouched.
  // (and a «Ringing» call that names its agent, in case that is where Arabicss puts it)
  for (const a of j.agents) if (a && a.activity === 'ringing' && a.ext != null) ringAgents.set(String(a.ext), { dur: Math.max(0, Number(a.dur) || 0), party: String(a.party ?? '') });
  for (const [ext, r] of ringAgents) if (/^\d{1,8}$/.test(ext)) rows.push(['', ext, (names.get(ext) || '').slice(0, 80), date, '12:00:00 AM', '', '', clock12(now - r.dur), hmsOf(r.dur), r.party.slice(0, 40), 'Ringing']);
  // The queues say how many are waiting: a caller missing from the list would be a missed alert, so the old report takes over instead.
  const said = Object.entries(j.queues || {}).filter(([q]) => /^\d+$/.test(q)).reduce((n, [, v]) => n + (Number(v && v.waiting) || 0), 0);
  if (said > waiting) throw Error('عدد المنتظرين في الطوابير أكبر من المكالمات المعروضة');
  return rows;
}
// Karim 12-12: each queue's available / waiting / active counts (from the same live answer), so Marsad can say «طابور مفيهوش متاحين».
let lastQueues = null;
function queueSummary(j) {
  const out = {};
  for (const [q, v] of Object.entries((j && j.queues) || {}).slice(0, 20)) {
    if (!/^\d{1,8}$/.test(q) || !v || typeof v !== 'object') continue;
    out[q] = { a: Math.max(0, Number(v.avail) || 0), w: Math.max(0, Number(v.waiting) || 0), n: Math.max(0, Number(v.active) || 0) };
  }
  return Object.keys(out).length ? out : null;
}
// Karim 12-12 «بترن عند مين»: while a customer is waiting, keep what Arabicss's live page said about the calls and the busy agents (the last 8, one every 8 s),
// so the way it marks «ringing» can be read from real data instead of guessed. Sent with the pages the collector already posts.
let liveSamples = [], lastSampleAt = 0, sampleDirty = false, fastUntil = 0;
function noteLiveSample(j) {
  if (!j.calls.some(c => c && c.state !== 'Talking')) return;
  fastUntil = Date.now() + 12000;   // a caller is waiting: read faster for a few seconds, because a phone rings for only a second or two
  if (Date.now() - lastSampleAt < 8000) return;
  lastSampleAt = Date.now();
  const flat = o => { const r = {}; for (const k of Object.keys(o || {}).slice(0, 20)) if (['string', 'number', 'boolean'].includes(typeof o[k])) r[k] = typeof o[k] === 'string' ? o[k].slice(0, 60) : o[k]; return r; };
  liveSamples.push({ at: j.time, calls: j.calls.filter(c => c && c.state !== 'Talking').slice(0, 5).map(flat), agents: j.agents.filter(a => a && a.activity !== 'idle').slice(0, 10).map(flat) });
  liveSamples = liveSamples.slice(-8); sampleDirty = true;
}
function sendLiveSamples() {
  if (!sampleDirty) return; sampleDirty = false;
  const day = cairoHour() < 9 ? cairoDate(Date.now() - 86400000) : cairoDate();
  collectorPost({ action: 'pages', date: day, pages: { live_sample: { cols: ['json'], rows: liveSamples.map(x => [JSON.stringify(x)]) } } }).catch(() => {});
}
async function liveFromNewSite() {
  const r = await newGet('livemon.php?action=data', 15000);
  let j; try { j = JSON.parse(r.text); } catch { throw Error('رد المراقبة الحية في أرابيكس الجديد مش مقروء'); }
  const rows = liveRowsFromNew(j);
  lastQueues = queueSummary(j);
  noteLiveSample(j);
  return rows;
}
// The employees' logins and breaks (Arabicss «Agent Data»): two pages of the business day, every 30 minutes in operating hours, hourly at night.
let agentsBusy = false, lastAgentsRun = 0, agentsRetry = false;
async function collectAgents() {
  if (agentsBusy || !IVR_ROOT || !(await store.get(COLLECTOR, null))) return;
  agentsBusy = true; lastAgentsRun = Date.now();
  try {
    const day = cairoHour() < 9 ? cairoDate(Date.now() - 86400000) : cairoDate(), to = cairoDate();
    const page = async view => (await newGet('agent_data.php?view=' + view + '&from=' + day + '&to=' + to, 60000)).text;
    const cells = (html, n) => scanVar(html, 'AD_ROWS', 'بيانات الموظفين').map(r => r && r.cells).filter(c => Array.isArray(c) && c.length >= n);
    const sessions = cells(await page('login'), 5).map(c => [c[0], c[2], c[1], c[3], c[4]]);
    const breaks = cells(await page('breaks'), 6).map(c => [c[0], c[2], c[1], c[3], c[4], c[5]]);
    await collectorPost({ action: 'agents', date: day, sessions, breaks });
    agentsRetry = false;
    setState({ lastAgents: new Date().toISOString(), agentsError: null });
    await catchUpAgents(cells).catch(() => {});
    // Karim 12-12 «كل حاجة»: the other Agent Data pages and the outbound / transfer call lists, kept as they are (their own failure never stops the above).
    try {
      const pages = {};
      for (const v of ['summary', 'agent_total', 'inbound', 'outbound', 'softphone']) {
        const html = await page(v);
        let cols = []; try { cols = scanVar(html, 'AD_COLS', 'أعمدة'); } catch {}
        pages[v] = { cols, rows: scanVar(html, 'AD_ROWS', 'بيانات الموظفين').map(r => r && r.cells).filter(Array.isArray) };
      }
      for (const [name, tab] of [['ch_outbound', 'outbound'], ['ch_transfers', 'transfers']]) {
        const html = (await newGet('call_history.php?tab=' + tab + '&from=' + day + '&to=' + to, 60000)).text;
        pages[name] = { cols: [], rows: scanRows(html).slice(0, 2000).map(r => { const o = {}; for (const k of Object.keys(r || {}).slice(0, 30)) if (['string', 'number'].includes(typeof r[k]) && String(r[k]).length <= 80) o[k] = r[k]; return o; }) };
      }
      await collectorPost({ action: 'pages', date: day, pages });
    } catch (e) { setState({ pagesError: e.message || String(e) }); }
  } catch (e) { agentsRetry = true; setState({ agentsError: e.message || String(e) }); }
  finally { agentsBusy = false; }
}
// Karim 12-29: the supervisor's PC was closed for whole evenings, and a day left half read stayed half read. Each finished business day of the
// last five is read once more after it ended (one day per round, kept in «pastDone»), so a PC opened late fills what it missed by itself.
const PAST_DONE = 'pastDone', PAST_DAYS = 5;
const pastDays = () => { const day = cairoHour() < 9 ? cairoDate(Date.now() - 86400000) : cairoDate(); return Array.from({ length: PAST_DAYS }, (_, i) => new Date(Date.parse(day + 'T12:00:00Z') - (i + 1) * 86400000).toISOString().slice(0, 10)); };
const pastDone = async () => (await store.get(PAST_DONE, null)) || {};
async function markPast(kind, day) {
  const all = await pastDone(), keep = new Set([...pastDays(), cairoDate(), cairoDate(Date.now() - 86400000)]);
  await store.set(PAST_DONE, { ...Object.fromEntries(Object.entries(all).filter(([k]) => keep.has(k.split('|')[1]))), [kind + '|' + day]: 1 });
}
async function catchUpAgents(cells) {
  const done = await pastDone(), day = pastDays().find(d => !done['agents|' + d]);
  if (!day) return;
  const to = nextDate(day), page = async view => (await newGet('agent_data.php?view=' + view + '&from=' + day + '&to=' + to, 60000)).text;
  // The next calendar date is read only for its hours before 09:00, the end of the same business day.
  const own = r => r[0] === day || (r[0] === to && (secOfDay(r[r.length - 2]) ?? 86400) < 9 * 3600);
  const sessions = cells(await page('login'), 5).map(c => [c[0], c[2], c[1], c[3], c[4]]).filter(own);
  const breaks = cells(await page('breaks'), 6).map(c => [c[0], c[2], c[1], c[3], c[4], c[5]]).filter(own);
  if (sessions.length) await collectorPost({ action: 'agents', date: day, sessions, breaks });
  await markPast('agents', day);
}
// Arabicss's «Missed Follow-up» list (missed calls, and whether the customer came back): one small JSON of the business day, every 15 minutes
// in operating hours and hourly at night.
let followBusy = false, lastFollowRun = 0, followRetry = false;
async function collectFollow() {
  if (followBusy || !IVR_ROOT || !(await store.get(COLLECTOR, null))) return;
  followBusy = true; lastFollowRun = Date.now();
  try {
    const day = cairoHour() < 9 ? cairoDate(Date.now() - 86400000) : cairoDate(), to = cairoDate();
    const r = await newGet('missed_notify.php?action=list&from=' + day + '&to=' + to + '&status=', 60000);
    let j; try { j = JSON.parse(r.text); } catch { throw Error('رد لوحة متابعة الفايت في أرابيكس الجديد مش مقروء'); }
    if (!j || j.ok !== true || !Array.isArray(j.items)) throw Error('رد لوحة متابعة الفايت في أرابيكس الجديد غير معروف');
    const items = j.items.map(x => ({ id: x.id, caller: x.caller, count: x.count, queue: x.queue, qname: x.qname, entered: x.entered, ended: x.ended, last: x.last, at: x.at, wait: x.wait,
      status: x.status, how: x.how, byL: x.byL, ownerL: x.ownerL, assignedL: x.assignedL, attempts: x.attempts, note: x.note, oow: x.oow }));
    await collectorPost({ action: 'follow', date: day, items });
    followRetry = false;
    setState({ lastFollow: new Date().toISOString(), followError: null });
  } catch (e) { followRetry = true; setState({ followError: e.message || String(e) }); }
  finally { followBusy = false; }
}
// Arabicss keeps each call's trace (who ended it, how long it rang, who was free) for about two days only: every few minutes the calls of the
// business day that Marsad has no trace for yet are read, one small answer each, newest first, a limited batch per round.
let traceBusy = false, lastTraceRun = 0, traceRetry = false;
async function collectTraces() {
  if (traceBusy || !IVR_ROOT || !(await store.get(COLLECTOR, null))) return;
  traceBusy = true; lastTraceRun = Date.now();
  try {
    const today = cairoDate(), days = cairoHour() < 9 ? [cairoDate(Date.now() - 86400000)] : [today];
    // Then the days before it, the newest first, until each is complete: a PC that was closed in the evening catches up at any hour (Karim 12-29).
    const done = await pastDone();
    days.push(...pastDays().filter(d => !days.includes(d) && !done['traces|' + d]));
    let left = 60, more = false;
    for (const day of days) {
      const past = day !== days[0];
      const log = scanRows((await newGet('call_history.php?tab=all&from=' + day + '&to=' + day, 90000)).text);
      const ids = log.map(r => r && r.uniqueid).filter(Boolean).reverse();
      if (past) ids.sort((a, b) => parseFloat(b) - parseFloat(a));   // the newest first: the oldest are the ones Arabicss has already dropped
      if (!ids.length) { if (past) await markPast('traces', day); continue; }
      // The business day starts at 09:00: of this calendar date, the calls before 09:00 belong to the day before (the number is kept in two parts).
      const am = log.filter(r => r && r.uniqueid && secOfDay(r.enterFull || r.startFull) != null && secOfDay(r.enterFull || r.startFull) < 9 * 3600).length;
      const missing = (await collectorPost({ action: 'trace_missing', date: day, ids, am, pm: ids.length - am })).missing || [];
      const batch = [], asked = missing.slice(0, left); let gone = 0, tried = 0;
      for (const id of asked) {
        const r = await newGet('call_history.php?action=trace&uniqueid=' + encodeURIComponent(id), 20000);
        let j; try { j = JSON.parse(r.text); } catch { throw Error('رد تتبع المكالمة في أرابيكس الجديد مش مقروء'); }
        if (j && j.ok && j.found && j.call && Array.isArray(j.steps)) batch.push({ ok: true, found: true, call: j.call, steps: j.steps.slice(0, 40), team: (j.team || []).slice(0, 80) }), gone = 0;
        else gone++;
        tried++;
        await new Promise(res => setTimeout(res, 120));
        if (past && gone >= 25) break;   // 25 in a row with no trace: Arabicss no longer keeps that part of the day
      }
      for (let i = 0; i < batch.length; i += 50) await collectorPost({ action: 'traces', date: day, items: batch.slice(i, i + 50) });
      left -= past ? tried : batch.length;
      if (past) { if (gone >= 25 || missing.length <= tried) await markPast('traces', day); else more = true; }
      else if (missing.length > batch.length) more = true;
      if (left <= 0) break;
    }
    traceRetry = more;   // a backlog is worked off every minute, not every five
    setState({ lastTrace: new Date().toISOString(), traceError: null });
  } catch (e) { traceRetry = true; setState({ traceError: e.message || String(e) }); }
  finally { traceBusy = false; }
}
let lastStatusSent = 0, lastStatusKey = '';
async function reportStatus() {
  const s = collectorState, key = [s.lastHistory, s.historyError, s.liveError].join('|');
  // At most one per minute — except when the history read has just finished or failed (a changed state goes at once), and a post that failed is tried again at the next round.
  if (Date.now() - lastStatusSent < 60000 && key === lastStatusKey) return;
  lastStatusSent = Date.now(); lastStatusKey = key;
  collectorPost({ action: 'status', state: { version: VERSION, recordingsRoot: IVR_ROOT || '', at: new Date().toISOString(), lastHistory: s.lastHistory, historyError: s.historyError, liveError: s.liveError, historyDays: s.historyDays, lastIvr: s.lastIvr, ivrError: s.ivrError, lastAgents: s.lastAgents, agentsError: s.agentsError, lastFollow: s.lastFollow, followError: s.followError, lastTrace: s.lastTrace, traceError: s.traceError, liveSource: s.liveSource, historySource: s.historySource, newSiteError: s.newSiteError } }).catch(() => { lastStatusSent = 0; });
}
let lastLiveSignature = '', lastQueuesSignature = '', lastLiveSent = 0, lastNative = 0;
// The live queue is taken from the report page's own refreshes when it is open on this PC (no extra request
// to Arabicss, and as live as the report itself); otherwise the collector reads it every 3 seconds.
async function sendLive(html, observedAt) {
  const doc = new DOMParser().parseFromString('<table><tbody>' + html + '</tbody></table>', 'text/html');
  const rows = [...doc.querySelectorAll('tr')].map(r => [...r.querySelectorAll('td')].map(c => c.textContent.trim())).filter(r => r.length === 11);
  if (html.trim() && !rows.length) throw Error('رد اللايف غير معروف');
  await sendLiveRows(rows, observedAt);
}
async function sendLiveRows(rows, observedAt) {
  // Waiting times tick every second (and the times worked out from them): an unchanged queue is resent every 3 s only (12-31: was 10 s, so a waiting call showed late).
  const signature = JSON.stringify(rows.map(r => r.filter((_, i) => i !== 4 && i !== 6 && i !== 7 && i !== 8)));
  const qsig = JSON.stringify(lastQueues);
  if (signature === lastLiveSignature && qsig === lastQueuesSignature && Date.now() - lastLiveSent < 3000) return;
  lastLiveSignature = signature; lastQueuesSignature = qsig; lastLiveSent = Date.now();
  const reply = await collectorPost({ action: 'live', rows, ...(lastQueues ? { queues: lastQueues } : {}), capture: { id: crypto.randomUUID(), kind: 'native_report_snapshot', changed: true, observedAt: new Date(observedAt).toISOString(), timeBasis: 'server-clock-v1' } });
  setState({ lastLive: reply.observedAt, liveError: null });
}
async function collectLive() {
  // While the day's log is being read, the 3-second reader waits (the report page's own refreshes still arrive).
  if (liveBusy || historyBusy || Date.now() - lastNative < 2000 || !(await store.get(COLLECTOR, null)) || !(await clock.ensure())) return;
  liveBusy = true;
  try {
    let rows = null, fell = '';
    if (newSiteUp()) {
      try { rows = await liveFromNewSite(); }
      catch (e) { newSiteDown(e); fell = 'أرابيكس الجديد: ' + (e.message || e); }
    }
    if (rows) { await sendLiveRows(rows, clock.now()); setState({ liveSource: 'new' }); sendLiveSamples(); return; }
    lastQueues = null;
    const html = await reports('get_inbound_calls_real_time.php');   // the old report: only while the new site is not answering
    await sendLive(html, clock.now()); setState({ liveSource: 'old', liveError: fell || null });
  } catch (e) { setState({ liveError: e.message }); } finally { liveBusy = false; }
}
async function nativeLive(html) {
  if (!(await store.get(COLLECTOR, null)) || !(await clock.ensure())) return { ok: false };
  lastNative = Date.now();
  try { await sendLive(html, clock.now()); } catch (e) { setState({ liveError: e.message }); }
  return { ok: true };
}
// The day's call log is a heavy report: it is read every 15 minutes during operating hours, hourly at night.
const cairoHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
const operating = () => { const h = cairoHour(); return h >= 9 || h < 3; };
setInterval(() => {
  const every = historyRetry ? 180000 : operating() ? 900000 : 3600000;
  if (Date.now() - lastHistoryRun >= every) collectHistory();
  if (Date.now() - lastIvrRun >= (ivrRetry ? 300000 : operating() ? 900000 : 3600000)) collectIvr();
  if (Date.now() - lastAgentsRun >= (agentsRetry ? 300000 : operating() ? 1800000 : 3600000)) collectAgents();
  if (Date.now() - lastFollowRun >= (followRetry ? 300000 : operating() ? 900000 : 3600000)) collectFollow();
  if (Date.now() - lastTraceRun >= (traceRetry ? 60000 : operating() ? 300000 : 1800000)) collectTraces();
  reportStatus();
}, 60000);
setInterval(() => { if (operating()) collectLive(); }, 3000);
setInterval(() => { if (Date.now() < fastUntil && operating()) collectLive(); }, 800);   // only while a caller waits; collectLive never overlaps itself
collectHistory(); collectLive();
setTimeout(collectIvr, 25000);   // after the first history read, not with it
setTimeout(collectAgents, 45000);
setTimeout(collectFollow, 65000);
setTimeout(collectTraces, 85000);

async function collectorMessage(m, sender) {
  const page = browser.runtime.getURL('collector.html');
  // Only the Marsad admin pages themselves (not any other page on the same github.io account).
  const adminPage = (() => { try { const u = new URL(sender.url); return (globalThis.MARSAD.ADMIN_ORIGINS.includes(u.origin) || u.origin === API) && (u.hostname !== 'karim87nu-create.github.io' || u.pathname.startsWith('/marsad-kpi/')); } catch { return false; } })();
  if (sender.url !== page && !adminPage) throw Error('invalid_sender');
  if (m.type === 'COLLECTOR_LINK' && adminPage) {
    if (typeof m.token !== 'string' || typeof m.refreshToken !== 'string') throw Error('invalid_link');
    await store.set(COLLECTOR, { token: m.token, refreshToken: m.refreshToken, linkedAt: new Date().toISOString() });
    setState({ message: 'تم ربط الموصل على هذا الجهاز', historyError: null, liveError: null });
    collectHistory(); collectLive();
    return { ok: true };
  }
  if (m.type === 'COLLECTOR_STATUS') return { ...collectorState, linked: !!(await store.get(COLLECTOR, null)), version: VERSION, pending: (await store.get(OUTBOX, [])).length };
  if (m.type === 'COLLECTOR_STOP' && sender.url === page) {
    const c = await store.get(COLLECTOR, null);
    if (c) api('/api/history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'revoke', refreshToken: c.refreshToken }) }).catch(() => {});
    await store.set(COLLECTOR, null);
    collectorState = { message: 'الموصل متوقف على هذا الجهاز', lastHistory: null, lastLive: null, historyError: null, liveError: null, historyDays: [] };
    return { ok: true };
  }
  if (m.type === 'COLLECTOR_SYNC' && sender.url === page) { await collectHistory(); await collectLive(); return { ok: true }; }
}
// After an update Firefox stops the old version's scripts in pages that are already open, so an Arabicss tab
// would stop reporting until it is reloaded. The new version puts its scripts back into those tabs itself
// (the page and the agent's session are untouched; the panel picks up the same session).
browser.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install') return ensureSiteBoards().catch(() => {});
  if (reason !== 'update') return;
  for (const t of await browser.tabs.query({}).catch(() => [])) {
    let u; try { u = new URL(t.url); } catch { continue; }
    // Karim 11-19 review: after an update the website panels and the branches' Live Orders tabs (no link needed) stopped
    // feeding the Marsad until someone reloaded them. They get their scripts back like the linked screens.
    if (u.hostname === 'eldahan.com.eg' && SITE_LIVE.test(t.url || '')) {
      try { await browser.tabs.executeScript(t.id, { file: 'config.js' }); await browser.tabs.executeScript(t.id, { file: 'site-panel.js' }); }
      catch { browser.tabs.reload(t.id).catch(() => {}); }
      continue;
    }
    if (u.hostname === 'partner-app.talabat.com' && (await store.get(TALABAT, null) || u.pathname.startsWith('/live-orders'))) {
      try {
        await browser.tabs.executeScript(t.id, { file: 'config.js' });
        await browser.tabs.executeScript(t.id, { file: 'names.js' });   // the names the monitor writes in Arabic (3.1.50)
        await browser.tabs.executeScript(t.id, { file: 'talabat-monitor.js' });
      } catch {}
      continue;
    }
    if (u.hostname === 'web.whatsapp.com' && await store.get(TALABAT, null)) {
      try {
        await browser.tabs.executeScript(t.id, { file: 'config.js' });
        await browser.tabs.executeScript(t.id, { file: 'whatsapp-sender.js' });
      } catch {}
      continue;
    }
    if (u.hostname !== globalThis.MARSAD.ARABICSS_HOST) continue;
    try {
      if (/^\/themes\/arabicssReportsInclude\//i.test(u.pathname)) await browser.tabs.executeScript(t.id, { file: 'report-bridge.js', allFrames: true });
      else { await browser.tabs.insertCSS(t.id, { file: 'panel.css' }).catch(() => {}); await browser.tabs.executeScript(t.id, { file: 'config.js' }); await browser.tabs.executeScript(t.id, { file: 'agent.js' }); }
    } catch {}
  }
  await openSiteBoards().catch(() => {});
});
// The website's central panel and branch boards must keep running (Karim 11-19): Firefox may unload a tab left in the
// background; such a tab is loaded again at once.
const SITE_LIVE = /^https:\/\/eldahan\.com\.eg\/(eldahan-operations-central|eldahan-branch-board)\//;
const SITE_BOARDS = 'siteBoardsMonitor';
const SITE_ORIGIN = 'https://eldahan.com.eg';
const SITE_CENTRAL = '/eldahan-operations-central/';
const SITE_BRANCH = '/eldahan-branch-board/';
const SITE_BRANCHES = ['tagamoa-cloud', 'nasr-city', 'madinaty-craft-zone'];
function siteBoardKey(url) {
  try {
    const u = new URL(url);
    if (u.origin !== SITE_ORIGIN) return null;
    const page = u.pathname.replace(/\/?$/, '/');
    if (page === SITE_CENTRAL) return 'central';
    const branch = u.searchParams.get('branch');
    if (page === SITE_BRANCH && SITE_BRANCHES.includes(branch)) return branch;
  } catch {}
  return null;
}
let openingSiteBoards;
function ensureSiteBoards() {
  if (openingSiteBoards) return openingSiteBoards;
  openingSiteBoards = (async () => {
    const monitor = await store.get(TALABAT, null);
    if (monitor?.extra) return;
    const tabs = (await browser.tabs.query({})).filter(tab => !tab.incognito);
    const existing = new Set(tabs.flatMap(tab => [siteBoardKey(tab.url), siteBoardKey(tab.pendingUrl)]));
    const central = tabs.find(tab => [tab.url, tab.pendingUrl].some(url => siteBoardKey(url) === 'central'));
    if (!central && !monitor?.token && !(await store.get(SITE_BOARDS, false))) return;
    if (central) await store.set(SITE_BOARDS, true);
    // Wait for an ordinary window on profiles that have only private windows open.
    if (!tabs.length) return;
    const windowId = central?.windowId ?? tabs[0].windowId;
    const destinations = [['central', SITE_CENTRAL], ...SITE_BRANCHES.map(branch => [branch, SITE_BRANCH + '?branch=' + branch])];
    for (const [key, path] of destinations) {
      if (existing.has(key)) continue;
      await browser.tabs.create({ url: SITE_ORIGIN + path, active: false, windowId });
    }
    // Recheck actual tabs on the next central-panel update: a branch may have been closed.
  })().finally(() => { openingSiteBoards = null; });
  return openingSiteBoards;
}
const openSiteBoards = async () => {
  await ensureSiteBoards().catch(() => {});
  const monitor = await store.get(TALABAT, null);
  if (monitor?.token && !monitor.extra) await ensureTalabatTabs().catch(() => {});
};
browser.runtime.onStartup?.addListener(openSiteBoards);
browser.windows?.onCreated.addListener(window => { if (!window.incognito) openSiteBoards(); });

const wakeSite = t => { if (t?.discarded && SITE_LIVE.test(t.url || '')) browser.tabs.reload(t.id).catch(() => {}); };
try { browser.tabs.onUpdated.addListener((id, change, t) => { if (change.discarded) wakeSite(t); }, { properties: ['discarded'] }); } catch {}
setInterval(() => { browser.tabs.query({ url: 'https://eldahan.com.eg/*' }).then(ts => ts.forEach(wakeSite)).catch(() => {}); }, 60000);
browser.browserAction?.onClicked.addListener(() => browser.tabs.create({ url: browser.runtime.getURL('collector.html') }));

// ---------- Updates (Karim 01-11: the staff PCs stayed on 3.1.19/3.1.20 while 3.1.33 was out) ----------
// Firefox looks for a new version about once a day; ask every 30 minutes, and install it as soon as it is downloaded —
// but not in the middle of a call or a break: then wait until the employee is free (checked every minute).
let updateWaiting = false;
const busyNow = async () => { try { const tabs = await store.get(TABS, {}); return Object.values(tabs).some(t => /call|break|بريك|مكالمة/i.test(String(t?.identity?.state || t?.state || ''))); } catch { return false; } };
try { browser.runtime.onUpdateAvailable?.addListener(() => { updateWaiting = true; }); } catch {}
setInterval(async () => { if (updateWaiting && !(await busyNow())) browser.runtime.reload?.(); }, 60000);
const askUpdate = () => { try { browser.runtime.requestUpdateCheck?.()?.catch?.(() => {}); } catch {} };
setTimeout(askUpdate, 2 * 60000);
setInterval(askUpdate, 30 * 60000);

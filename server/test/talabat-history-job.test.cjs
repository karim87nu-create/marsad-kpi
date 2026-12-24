'use strict';
// Karim 12-24 «الالغاءات انا عايزها من طلبات»: a branch's live screen reads a day of Talabat's Order History when the Marsad asks.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const ext = path.join(__dirname, '../../extension-3'), read = f => fs.readFileSync(path.join(ext, f), 'utf8');

test('server: yesterday first, one reader per branch, cancelled orders asked for, and the day marked only when whole', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 24, 13, 0, 0) });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body, store = 'الدهان، التجمع الخامس - البنفسج';
    const push = body => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [], ...body } }).then(r => r.body);
    const live = (id, version) => push({ codes: [{ id: '39500001', code: '11', store }], screen: { id, version, kind: 'device', live: 1 } });
    assert.equal((await live('screen0o', '3.1.99')).historyJob, undefined, 'an older extension is not asked');
    assert.deepEqual((await live('screen0a', '3.1.100')).historyJob, { day: '2026-12-23' });
    assert.equal((await live('screen0b', '3.1.100')).historyJob, undefined, 'the same branch is being read');
    const row = (n, status) => ({ id: '3949000' + n, status, store, listAt: '2026-12-23T1' + n + ':00:00Z' }), history = { day: '2026-12-23', screen: 'screen0a' };
    const r = await push({ orders: [row(1, 'مكتمل'), row(2, 'مُلغى'), row(3, 'COMPLETED')], history });
    assert.deepEqual([r.need, r.want], [['39490002'], []]);
    await push({ orders: [{ id: '39490002', status: 'CANCELLED', store, detail: { cancelledAt: '2026-12-23T13:00:00Z', cancelOwner: 'المطعم', cancelReason: 'الصنف غير متوفر' } }], history });
    const before = (await admin('GET', '/api/reports/platform-cancels?from=2026-12-23&to=2026-12-23')).body;
    assert.deepEqual(before.list.map(x => [x.platform, x.owner, x.reason]), [['Talabat', 'Vendor', 'الصنف غير متوفر']]);
    assert.ok(before.talabatUnread[0].branches.includes('التجمع'));
    await push({ history: { ...history, done: true, ok: true, rows: 3, cancelled: 1, read: 1 } });
    const after = (await admin('GET', '/api/reports/platform-cancels?from=2026-12-23&to=2026-12-23')).body;
    assert.equal(after.talabatUnread[0].branches.includes('التجمع'), false);
    assert.deepEqual((await live('screen0a', '3.1.100')).historyJob, { day: '2026-12-24' }, 'then today, then the older days');
    await push({ history: { day: '2026-12-24', screen: 'screen0a', done: true, ok: true, rows: 1 } });
    assert.deepEqual((await live('screen0a', '3.1.100')).historyJob, { day: '2026-12-22' });
    await push({ history: { day: '2026-12-22', screen: 'screen0a', done: true, ok: false, rows: 0 } });
    assert.deepEqual((await live('screen0a', '3.1.100')).historyJob, { day: '2026-12-21' }, 'a day that failed waits, the next goes on');
    t.advance(5 * 3600000);
    assert.equal((await live('screen0a', '3.1.100')).historyJob, undefined, 'nothing old in the rush');
  } finally { await t.close(); }
});

test('extension: the history tab opens in the background for the asked day, works unlinked, and closes when done', async () => {
  const listeners = [], created = [], removed = [], requests = [], tabs = [], data = {};
  const ctx = { URL, URLSearchParams, Date, Intl, performance, AbortController, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, console, crypto: globalThis.crypto, structuredClone,
    fetch: async (url, o) => { requests.push({ url, body: o?.body && JSON.parse(o.body), headers: o?.headers }); return new Response(JSON.stringify({ ok: true, want: [], need: ['12345678'], historyJob: { day: '2026-12-23' } }), { status: 200, headers: { date: new Date().toUTCString() } }); },
    browser: { storage: { local: { get: async k => ({ [k]: data[k] }), set: async x => Object.assign(data, x) } },
      runtime: { onMessage: { addListener: f => listeners.push(f) }, onInstalled: { addListener() {} }, onStartup: { addListener() {} }, getURL: p => p },
      tabs: { query: async () => tabs, onRemoved: { addListener() {} }, executeScript: async () => {}, get: async () => ({}), remove: async id => { removed.push(id); }, create: async o => { created.push(o); return { id: 50 }; } }, browserAction: { onClicked: { addListener() {} } } } };
  vm.createContext(ctx); for (const f of ['config.js', 'background.js']) vm.runInContext(read(f), ctx);
  const send = (tab, url, m) => listeners[0](m, { tab: { id: tab, windowId: 3 }, url });
  const LIVE = 'https://partner-app.talabat.com/live-orders', HIST = 'https://partner-app.talabat.com/orders?from=x';
  await send(7, LIVE, { type: 'TALABAT_ACTIVE' });
  await send(7, LIVE, { type: 'TALABAT_PUSH', orders: [], codes: [], diag: { live: 0 } });
  await send(7, LIVE, { type: 'TALABAT_PUSH', orders: [], codes: [], diag: { live: 0 } });
  assert.equal(created.length, 1); assert.equal(created[0].active, false); assert.equal(created[0].windowId, 3);
  assert.equal(created[0].url, 'https://partner-app.talabat.com/orders?from=2026-12-23&to=2026-12-24');
  const a = await send(50, HIST, { type: 'TALABAT_ACTIVE' });
  assert.equal(a.role, 'historyJob'); assert.equal(a.job.day, '2026-12-23');
  const r = await send(50, HIST, { type: 'TALABAT_PUSH', orders: [{ id: '12345678' }], history: {} });
  assert.deepEqual([...r.need], ['12345678']);
  assert.equal(requests.at(-1).body.history.day, '2026-12-23'); assert.ok(requests.at(-1).body.history.screen);
  assert.deepEqual(removed, []);
  await send(50, HIST, { type: 'TALABAT_PUSH', orders: [], history: { done: true, ok: true, rows: 1 } });
  assert.deepEqual(removed, [50]);
  await assert.rejects(send(9, HIST, { type: 'TALABAT_CLOCK' }), /invalid_sender/, 'any other history tab on an unlinked PC stays off');
});

test('extension: a past day is read whole from the page (Arabic dates), and the owner is found by its label', async () => {
  const src = read('talabat-monitor.js').replace(/const sleep = ms => new Promise\(r => setTimeout\(r, ms\)\);/, 'const sleep = () => new Promise(r => setTimeout(r, 0));');
  const dom = new JSDOM('<div class="MuiDataGrid-virtualScroller"><div id="rows"></div></div><div id="drawer"></div>', { url: 'https://partner-app.talabat.com/orders?from=2026-12-05&to=2026-12-06', runScripts: 'outside-only' });
  const w = dom.window, sent = [];
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { const walk = n => n.nodeType === 3 ? n.data : [...n.childNodes].map(walk).join('\n'); return walk(this); } });
  const RealDate = w.Date, fixed = Date.parse('2026-12-24T11:00:00Z');
  w.eval('{const D=Date;window.Date=class extends D{constructor(...a){a.length?super(...a):super(' + fixed + ')}static now(){return ' + fixed + '}}}');
  const add = (id, when, status) => { const r = w.document.createElement('div'); r.className = 'MuiDataGrid-row'; r.dataset.id = 'x|' + id; r.innerHTML = '<p>' + id + '</p><p>' + when + '</p><p>' + status + '</p><p>الدهان, مدينتي - ساوث بارك</p><p>E£100</p>';
    r.onclick = () => { w.document.getElementById('drawer').innerHTML = '<b data-testid="details-order-id">' + id + '</b><b data-testid="details-order-status-holder">مُلغى</b><div data-testid="milestone-for__CANCELLED"><p>تم الإلغاء</p><p>21:30</p></div><p>المالك</p><p>المطعم</p><p>السبب: الصنف غير متوفر</p><button data-testid="close-button">x</button>'; w.document.querySelector('[data-testid="close-button"]').onclick = () => { w.document.getElementById('drawer').innerHTML = ''; }; };
    w.document.getElementById('rows').append(r); };
  add('90000001', '6 ديسمبر، 01:10', 'مكتمل'); add('90000002', '5 ديسمبر، 21:00', 'مُلغى'); add('90000003', '5 ديسمبر، 02:00', 'مكتمل');
  let finish; const over = new Promise(r => { finish = r; });
  w.browser = { runtime: { sendMessage: async m => {
    if (m.type === 'TALABAT_ACTIVE') return { active: true, role: 'historyJob', job: { day: '2026-12-05' } };
    if (m.type === 'TALABAT_CLOCK') return { offset: 0 };
    if (m.type === 'TALABAT_PUSH') { sent.push(JSON.parse(JSON.stringify(m))); if (m.history?.done) finish(); return { ok: true, need: m.orders.length > 1 ? ['90000002'] : [] }; }
    return {};
  } } };
  w.MARSAD = { VERSION: '3.1.100' };
  w.eval(src);
  await over;
  assert.deepEqual(sent[0].orders.map(o => [o.id, o.listAt]), [['90000001', '2026-12-05T23:10:00.000Z'], ['90000002', '2026-12-05T19:00:00.000Z']], 'the operating day only');
  assert.deepEqual([sent[1].orders[0].detail.cancelOwner, sent[1].orders[0].detail.cancelReason], ['المطعم', 'الصنف غير متوفر']);
  assert.deepEqual(sent.at(-1).history, { ok: true, rows: 2, cancelled: 1, read: 1, done: true });
  w.close();
});

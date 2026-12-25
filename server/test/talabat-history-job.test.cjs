'use strict';
// Karim 12-24 «الالغاءات انا عايزها من طلبات»: a branch's live screen reads a day of Talabat's Order History when the Marsad asks.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const ext = path.join(__dirname, '../../extension-3'), read = f => fs.readFileSync(path.join(ext, f), 'utf8');

test('server: one reader per branch, the restaurant\'s own reasons first, and a day counts as read only when its list was whole', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 24, 17, 30, 0) });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body, store = 'الدهان، التجمع الخامس - البنفسج';
    const push = body => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [], ...body } }).then(r => r.body);
    const live = (id, version = '3.1.101') => push({ codes: [{ id: '39500001', code: '11', store }], screen: { id, version, kind: 'device', live: 1 } }).then(r => r.historyJob);
    assert.equal(await live('screen0o', '3.1.99'), undefined, 'an older extension is not asked');
    assert.deepEqual(await live('screen0a'), { range: 'last_30_days' });
    assert.equal(await live('screen0b'), undefined, 'the same branch is being read');
    // An order the live screen last saw as completed, cancelled afterwards: the cancelled list wins.
    t.app.db.raw.prepare("INSERT INTO talabat_orders (id, day, store, status, first_seen, updated_at) VALUES ('39490003','2026-12-23',?,'COMPLETED',1,1)").run(store);
    const row = (n, owner, earnings) => ({ id: '3949000' + n, status: 'CANCELLED', owner, earnings, total: 100, store, listAt: '2026-12-23T1' + n + ':00:00Z' }), history = { range: 'last_30_days', screen: 'screen0a', from: '2026-11-25' };
    const list = [row(1, 'Customer'), row(2, 'Vendor', -12.5), row(3, 'Vendor', -9)];
    assert.deepEqual((await push({ orders: list, history })).need, ['39490003', '39490002', '39490001']);
    await push({ orders: [{ id: '39490002', status: 'CANCELLED', store, owner: 'Vendor', earnings: -12.5, detail: { cancelledAt: '2026-12-23T13:00:00Z', cancelOwner: 'Vendor', cancelReason: 'Customer cancelled; due to order delay' } }], history });
    const q = '?from=2026-12-23&to=2026-12-23', cancels = async () => (await admin('GET', '/api/reports/platform-cancels' + q)).body;
    // Past days being read do not have today's match worked out again; an order of today does.
    const first = await t.app.talabat.matchDay('2026-12-24'); await push({ orders: [row(4, 'Vendor', -5)], history });
    assert.equal(await t.app.talabat.matchDay('2026-12-24'), first);
    await push({ orders: [{ ...row(5, 'Customer'), listAt: '2026-12-24T12:00:00Z' }], history }); assert.notEqual(await t.app.talabat.matchDay('2026-12-24'), first);
    t.app.db.raw.exec("DELETE FROM talabat_orders WHERE id IN ('39490004','39490005')");
    let r = await cancels();
    assert.deepEqual(r.list.map(x => [x.orderNo, x.owner, x.reason]).sort(), [['39490001', 'customer', null], ['39490002', 'Vendor', 'تأخير الأوردر (العميل لغى)'], ['39490003', 'Vendor', null]]);
    assert.ok(r.talabatUnread[0].branches.includes('التجمع'));
    await push({ history: { ...history, done: true, ok: true, rows: 3, read: 1, left: 2, stores: [store] } });
    r = await cancels();
    assert.equal(r.talabatUnread[0].branches.includes('التجمع'), false); assert.ok(r.talabatUnread[0].branches.includes('مدينتي'), 'a branch not in the list is not counted as read');
    const m = (await admin('GET', '/api/reports/cancel-match' + q)).body.rows.find(x => x.orderNo === '39490002');
    assert.deepEqual([m.owner, m.deducted, m.result], ['Vendor', 12.5, 'never']);
    assert.equal(await live('screen0a'), undefined);
    t.advance(4 * 60000);
    assert.deepEqual(await live('screen0a'), { range: 'last_30_days' }, 'reasons left: again soon');
    assert.deepEqual((await push({ orders: list, history })).need, ['39490003', '39490001'], 'a reason read once is not asked for again');
    await push({ history: { ...history, done: true, ok: true, rows: 3, read: 2, left: 0, stores: [store] } });
    t.advance(3600000); assert.equal(await live('screen0a'), undefined);
    t.advance(3700000); assert.deepEqual(await live('screen0a'), { range: 'last_7_days' }, 'then the last week every two hours');
    await push({ history: { ...history, from: '2026-12-18', done: true, ok: false, note: 'x' } });
    t.advance(5 * 60000); assert.equal(await live('screen0a'), undefined, 'a failed reading waits');
    t.advance(20 * 60000); assert.deepEqual(await live('screen0a'), { range: 'last_7_days' });
    await push({ history: { ...history, from: '2026-12-18', done: true, ok: true, left: 0, stores: [store] } });
    assert.equal((await admin('GET', '/api/reports/platform-cancels?from=2026-12-01&to=2026-12-01')).body.talabatUnread[0].branches.includes('التجمع'), false, 'a short reading keeps what the long one covered');
  } finally { await t.close(); }
});

test('extension: the history tab opens in the background for the asked period, works unlinked, and closes when done', async () => {
  const listeners = [], created = [], removed = [], requests = [], tabs = [], data = {};
  const ctx = { URL, URLSearchParams, Date, Intl, performance, AbortController, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, console, crypto: globalThis.crypto, structuredClone,
    fetch: async (url, o) => { requests.push({ url, body: o?.body && JSON.parse(o.body), headers: o?.headers }); return new Response(JSON.stringify({ ok: true, want: [], need: ['12345678'], historyJob: { range: 'last_30_days' } }), { status: 200, headers: { date: new Date().toUTCString() } }); },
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
  assert.equal(created[0].url, 'https://partner-app.talabat.com/orders');
  const a = await send(50, HIST, { type: 'TALABAT_ACTIVE' });
  assert.equal(a.role, 'historyJob'); assert.equal(a.job.range, 'last_30_days');
  const r = await send(50, HIST, { type: 'TALABAT_PUSH', orders: [{ id: '12345678' }], history: {} });
  assert.deepEqual([...r.need], ['12345678']);
  assert.equal(requests.at(-1).body.history.range, 'last_30_days'); assert.ok(requests.at(-1).body.history.screen);
  assert.deepEqual(removed, []);
  await send(50, HIST, { type: 'TALABAT_PUSH', orders: [], history: { done: true, ok: true, rows: 1 } });
  assert.deepEqual(removed, [50]);
  await assert.rejects(send(9, HIST, { type: 'TALABAT_CLOCK' }), /invalid_sender/, 'any other history tab on an unlinked PC stays off');
});

// The page as it is on the live portal (seen 24 December): the address's dates are ignored, the period and the filter are chosen by their marks,
// «Load more» stays after the last order, and what is charged to the restaurant is written on top of the order, not under the step.
for (const lang of ['en', 'ar']) test('extension: the cancelled orders of 30 days are read as the live portal shows them (' + lang + ')', async () => {
  const src = read('talabat-monitor.js').replace(/const sleep = ms => new Promise\(r => setTimeout\(r, ms\)\);/, 'const sleep = () => new Promise(r => setTimeout(r, 0));');
  const dom = new JSDOM('<div data-testid="chip">storefront All stores (3)</div><div data-testid="chip">calendar_today Last 7 days</div><button data-testid="open-filters-drawer-btn">Filters</button><div id="pop"></div><div class="MuiDataGrid-virtualScroller"><div id="rows"></div></div><button id="more"></button><div id="drawer"></div>', { url: 'https://partner-app.talabat.com/orders?from=2026-12-18&to=2026-12-24', runScripts: 'outside-only' });
  const w = dom.window, d = w.document, sent = [], $ = id => d.getElementById(id), en = lang === 'en';
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { const walk = n => n.nodeType === 3 ? n.data : [...n.childNodes].map(walk).join('\n'); return walk(this); } });
  let clock = Date.parse('2026-12-24T14:00:00Z'); w.__now = () => (clock += 40);
  w.eval('{const D=Date;window.Date=class extends D{constructor(...a){a.length?super(...a):super(__now())}static now(){return __now()}}}');
  const T = en ? { a: 'AVOIDABLE CANCELLATION', c: 'CANCELED BY CUSTOMER', top: 'Avoidable cancellation: Customer received spilled food', st: 'CANCELLED', at: ['Yesterday, 16:35', 'Thursday, December 10 at 23:12', 'Wednesday, November 25 at 10:46'], more: 'Load more' }
    : { a: 'نص مش معروف', c: 'ملغي من العميل', top: 'إلغاء كان يمكن تجنبه: العميل استلم أكل مسكوب', st: 'مُلغى', at: ['أمس، 16:35', 'الخميس، ١٠ ديسمبر في الساعة ٢٣:١٢', 'الأربعاء، ٢٥ نوفمبر في الساعة ١٠:٤٦'], more: 'عرض المزيد' };
  const all = [['394000001', 0, 'a', '-E£97.61'], ['394000002', 1, 'c', '–'], ['394000003', 2, 'a', '-E£10.00'], ['394000004', 2, 'c', 'E£5.00']];
  let filter = 'none', shown = 2, period = 7, presses = 0; const draft = { CANCELLED: false, REJECTED: false };
  $('more').textContent = T.more;
  const draw = () => { $('rows').innerHTML = ''; const list = filter === 'none' ? [['394999999', 0, '', '–']] : all.filter(x => (period === 30 || x[1] === 0) && (filter === 'CANCELLED' || x[2] === 'a'));
    for (const [id, at, k, e] of list.slice(0, shown)) { const r = d.createElement('div'); r.className = 'MuiDataGrid-row'; r.dataset.id = 'HF_EG|' + id;
      r.innerHTML = `<div data-field="status"><p>${T.st}</p></div><div data-field="orderId"><p>${id}</p><p>${T.at[at]}</p></div><div data-field="vendorName"><p>الدهان، التجمع الخامس - البنفسج</p></div><div data-field="orderIssues"><p>${T[k] || ''}</p></div><div data-field="subtotal"><p>E£1,100.00</p></div><div data-field="earnings"><p>${e}</p></div>`;
      r.onclick = () => { $('drawer').innerHTML = `<div data-testid="order-details-drawer__content"><b data-testid="details-order-id">${id}</b><b data-testid="details-order-status-holder">${T.st}</b><p>الدهان، التجمع</p>` + (k === 'a' ? `<div><p>${T.top}</p><p>This order was cancelled</p></div>` : '') +
        `<div data-testid="order-timeline"><div data-testid="milestone-for__CANCELLED_originally_CANCELLED"><p>x</p><p>18:34</p>${k === 'a' ? '' : '<p>Owner: Customer</p><p>Change of mind</p>'}</div></div><button data-testid="close-button">x</button></div>`; d.querySelector('[data-testid="close-button"]').onclick = () => { $('drawer').innerHTML = ''; }; };
      $('rows').append(r); } };
  draw();
  $('more').onclick = () => { presses++; shown += 2; draw(); };
  d.querySelectorAll('[data-testid="chip"]')[1].onclick = () => { $('pop').innerHTML = '<div data-testid="chip_global.days.last_30_days"></div><button data-testid="close-date-range-popup"></button>'; $('pop').firstChild.onclick = () => { period = 30; w.history.replaceState(null, '', '/orders?from=2026-11-25&to=2026-12-24'); draw(); }; $('pop').lastChild.onclick = () => { $('pop').innerHTML = ''; }; };
  d.querySelector('[data-testid="open-filters-drawer-btn"]').onclick = () => { $('pop').innerHTML = ['REJECTED', 'CANCELLED'].map(n => `<li data-testid="option-${n}"><input type="checkbox" ${draft[n] ? 'checked' : ''}></li>`).join('') + '<button data-testid="apply-filters-btn">x</button>';
    d.querySelector('[data-testid="apply-filters-btn"]').onclick = () => { for (const n of ['REJECTED', 'CANCELLED']) draft[n] = d.querySelector(`[data-testid="option-${n}"] input`).checked; filter = draft.REJECTED ? 'REJECTED' : 'CANCELLED'; shown = 2; $('pop').innerHTML = ''; draw(); }; };
  let finish; const over = new Promise(r => { finish = r; });
  w.browser = { runtime: { sendMessage: async m => {
    if (m.type === 'TALABAT_ACTIVE') return { active: true, role: 'historyJob', job: { range: 'last_30_days' } };
    if (m.type === 'TALABAT_CLOCK') return { offset: 0 };
    if (m.type === 'TALABAT_PUSH') { sent.push(JSON.parse(JSON.stringify(m))); if (m.history?.done) finish(); return { ok: true, need: m.orders.length > 1 ? ['394000001', '394000004'] : [] }; }
    return {};
  } } };
  w.MARSAD = { VERSION: '3.1.101' };
  w.eval(src); await over;
  const times = ['2026-12-23T14:35:00.000Z', '2026-12-10T21:12:00.000Z', '2026-11-25T08:46:00.000Z'];
  assert.deepEqual(sent[0].orders.map(o => [o.id, o.listAt, o.status, o.owner, o.total, o.earnings]), [['394000001', times[0], 'CANCELLED', 'Vendor', 1100, -97.61], ['394000002', times[1], 'CANCELLED', 'Customer', 1100, undefined],
    ['394000003', times[2], 'CANCELLED', 'Vendor', 1100, -10], ['394000004', times[2], 'CANCELLED', 'Customer', 1100, 5]]);
  assert.equal(sent[0].history.from, '2026-11-25');
  assert.deepEqual(sent.slice(1, 3).map(m => [m.orders[0].id, m.orders[0].owner, m.orders[0].detail.cancelOwner, m.orders[0].detail.cancelReason]), [
    ['394000001', 'Vendor', 'Vendor', en ? 'Customer received spilled food' : 'العميل استلم أكل مسكوب'], ['394000004', 'Customer', 'Customer', 'Change of mind']]);
  const end = sent.at(-1).history;
  assert.deepEqual([end.ok, end.rows, end.read, end.left, end.stores.length, end.done], [true, 4, 2, 0, 1, true]);
  assert.ok(presses < 20, 'the button that never goes away does not keep it pressing');
  w.close();
});

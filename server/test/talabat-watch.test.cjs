'use strict';
// Karim 12-31, #2045: Madinaty's first order of the day never reached the Marsad (its live page was away until 11:34) and nobody was told.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { JSDOM } = require('jsdom');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const MAD = 'الدهان، مدينتي', TAG = 'الدهان، التجمع الخامس - البنفسج', B = 'مدينتي';
const at = (d, h, m) => cairoToUtc(2026, 12, d, h, m, 0);

test('the numbers: first of the day, the turn at 9999, orders seen without a number, a new numbering', async () => {
  const { missingNumbers } = require('../src/talabat-watch.js');
  const o = (id, code, day, t, store = 'a') => ({ id: String(id), code, day, store, placed_at: t, first_seen: t }), T = at(31, 11, 0), day = '2026-12-31';
  const run = (rows, now = T + 3600000) => missingNumbers(rows, { day, now, branchOf: s => s }).map(g => [g.branch, g.code, g.known || null]);
  const y = o(1, '2044', '2026-12-30', T - 43200000);
  assert.deepEqual(run([y, o(3, '2046', day, T)]), [['a', '2045', null]]);
  assert.deepEqual(run([y, o(3, '2046', day, T)], T + 60000), [], 'it may still be coming');
  assert.deepEqual(run([y, o(2, null, day, T - 60000), o(3, '2046', day, T)]), [['a', '2045', '2']], 'the order without a number is that one');
  assert.deepEqual(run([y, o(2, null, day, T - 60000, null), o(3, '2046', day, T)]), [], 'an order of an unknown branch may be it');
  assert.deepEqual(run([y, o(2, null, day, T - 60000, 'b'), o(3, '2046', day, T)]), [['a', '2045', null]], 'another branch\'s is not');
  assert.deepEqual(run([o(1, '9998', '2026-12-30', T - 9e6), o(3, '1', day, T)]), [['a', '9999', null]]);
  assert.deepEqual(run([o(1, '9999', '2026-12-30', T - 9e6), o(3, '19', day, T)]), [], 'numbering again is not lost orders');
  assert.deepEqual(run([y, o(3, '2045', day, T), o(4, '2046', day, T + 1)]), []);
});

test('live pages: the missing number and the silent branch are shown there, not on Telegram; the branch\'s screen reads today\'s list', async () => {
  const t = await start({ at: at(30, 22, 0) });
  try {
    const admin = async (...a) => (await t.admin())(...a), { token } = (await admin('POST', '/api/talabat/token')).body;
    const push = body => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [], ...body } }).then(r => r.body);
    const live = (id, store, codes, version = '3.1.105') => push({ codes: codes.map(([i, code]) => ({ id: i, code, store })), screen: { id, version, kind: 'device', live: codes.length } });
    const watch = async () => (await admin('GET', '/api/transfer/live')).body.watch;
    const to = ms => t.advance(ms - t.app.now());
    await live('scr0mad', MAD, [['39500044', '2044']]); await live('scr0tag', TAG, [['39500100', '5000']]);
    to(at(31, 9, 10)); await live('scr0tag', TAG, []);
    assert.deepEqual((await watch()).screens, [], 'time to open the pages');
    to(at(31, 9, 40)); const r0 = await live('scr0tag', TAG, []);
    assert.equal(r0.reload, undefined, 'the page is opened again only right after its first push of the day');
    let w = await watch();
    assert.deepEqual(w.screens.map(s => s.branch), [B], 'the other branch\'s screen being alive does not hide it');
    const now = async () => (await admin('GET', '/api/home')).body.attention;
    assert.ok((await now()).some(a => a.key === 'live:screen:' + B && a.view === 'transferLive'));
    to(at(31, 11, 34)); const back = await live('scr0mad', MAD, [['39500046', '2046']]);
    assert.equal(back.reload, true, 'a page left open since yesterday is opened again');
    assert.deepEqual(back.historyJob, { range: 'today' }, 'it was away: today\'s orders are read');
    t.advance(4 * 60000); await live('scr0mad', MAD, [['39500046', '2046']]);
    w = await watch(); assert.deepEqual(w.gaps.map(g => [g.branch, g.code, g.before, g.after]), [[B, '2045', '2044', '2046']]); assert.deepEqual(w.screens.map(s => s.branch), ['التجمع']);
    assert.ok((await now()).some(a => a.key === 'live:gap:2026-12-31:' + B + ':2045'));
    t.app.db.raw.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('telegram_manager_chat_id', '-1')").run(); await t.app.managerTick(t.app.now(), { force: true });
    assert.equal(t.app.db.raw.prepare("SELECT COUNT(*) n FROM telegram_log WHERE key LIKE '%live:%' OR text LIKE '%2045%'").get().n, 0);
    // The order comes from the branch's own Order History, without its number: it takes the missing one.
    const history = { range: 'today', screen: 'scr0mad' }, row = (id, status, h, m) => ({ id, status, store: MAD, total: 434, listAt: new Date(at(31, h, m)).toISOString(), observedAt: new Date(t.app.now()).toISOString() });
    const need = (await push({ orders: [row('39500045', 'ACCEPTED', 11, 13), row('39500046', 'ACCEPTED', 11, 30), row('39500040', 'CANCELLED', 11, 10)], history })).need;
    assert.deepEqual(need.sort(), ['39500045', '39500046'], 'a cancelled one is not opened');
    t.app.db.raw.exec("DELETE FROM talabat_orders WHERE id = '39500040'");
    await push({ history: { ...history, done: true, ok: true, rows: 3, read: 2 } });
    t.advance(30000); assert.deepEqual((await watch()).gaps, []);
    assert.equal(t.app.db.raw.prepare("SELECT code FROM talabat_orders WHERE id = '39500045'").get().code, '2045');
    const read = JSON.parse(t.app.db.raw.prepare("SELECT value FROM settings WHERE key = 'talabat_cancels_read'").get().value);
    assert.equal(read.today[B].ok, true); assert.equal(read.branches[B], undefined, 'not counted as a reading of the cancellations');
    // A number that is really gone: tried twice, then left; «راجعته» removes it.
    await live('scr0mad', MAD, [['39500048', '2048']]); let asked = 0;
    for (let i = 0; i < 12; i++) { t.advance(3 * 60000); if ((await live('scr0mad', MAD, [['39500048', '2048']])).historyJob?.range === 'today') { asked++; await push({ history: { ...history, done: true, ok: true, rows: 3 } }); } }
    assert.equal(asked, 2);
    const g = (await watch()).gaps[0]; assert.equal(g.code, '2047');
    assert.equal((await admin('POST', '/api/talabat/gap-seen', { key: 'x' })).status, 400);
    assert.equal((await admin('POST', '/api/talabat/gap-seen', { key: g.key })).status, 200); assert.deepEqual((await watch()).gaps, []);
    assert.equal((await t.call('POST', '/api/talabat/gap-seen', { body: { key: g.key } })).status, 401);
    await live('scr0mad', MAD, [['39500050', '2050']], '3.1.104'); t.advance(4 * 60000);
    assert.notEqual((await live('scr0mad', MAD, [['39500050', '2050']], '3.1.104')).historyJob?.range, 'today', 'an older extension is not asked');
  } finally { await t.close(); }
});

test('the number entered by hand on Apex is not missing', async () => {
  const t = await start({ at: at(31, 12, 0) });
  try {
    const put = (id, code, day, ms) => t.app.db.raw.prepare('INSERT INTO talabat_orders (id, code, day, store, placed_at, first_seen, updated_at) VALUES (?,?,?,?,?,?,?)').run(id, code, day, MAD, ms, ms, ms);
    put('39500044', '2044', '2026-12-30', at(30, 22, 0)); put('39500046', '2046', '2026-12-31', at(31, 11, 30));
    const real = t.app.talabat.matchDay; let calls = 0;
    const m = { apexTags: [], unmatchedApex: [{ no: 9, sn: 77, at: new Date(at(31, 11, 40)).toISOString(), user: 'روان', branch: MAD, amount: 350 }, { no: 8, sn: 5, at: new Date(at(31, 11, 41)).toISOString(), branch: TAG, amount: 1 }] };
    t.app.talabat.matchDay = async () => { calls++; return m; };
    let w = await t.app.talabatWatch(t.app.now(), { fresh: true });
    assert.deepEqual(w.gaps[0].apex.map(a => [a.sn, a.user, a.amount]), [[77, 'روان', 350]]);
    await t.app.talabatWatch(t.app.now()); assert.equal(calls, 1, 'not worked out again for every page');
    m.apexTags = [{ tag: '2045', branch: MAD }];
    w = await t.app.talabatWatch(t.app.now(), { fresh: true }); assert.deepEqual(w.gaps, []);
    t.app.talabat.matchDay = real;
  } finally { await t.close(); }
});

test('extension: today\'s orders are read from Order History, and only those asked for are opened', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../../extension-3/talabat-monitor.js'), 'utf8').replace(/const sleep = ms => new Promise\(r => setTimeout\(r, ms\)\);/, 'const sleep = () => new Promise(r => setTimeout(r, 0));');
  const dom = new JSDOM('<div class="MuiDataGrid-virtualScroller"><div id="rows"></div></div><button id="more">Load more</button><div id="drawer"></div>', { url: 'https://partner-app.talabat.com/orders', runScripts: 'outside-only' });
  const w = dom.window, d = w.document, sent = [], opened = [];
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { const walk = n => n.nodeType === 3 ? n.data : [...n.childNodes].map(walk).join('\n'); return walk(this); } });
  let clock = Date.parse('2026-12-31T09:40:00Z'); w.__now = () => (clock += 40);
  w.eval('{const D=Date;window.Date=class extends D{constructor(...a){a.length?super(...a):super(__now())}static now(){return __now()}}}');
  const all = [['39500046', 'Today, 11:30', 'ACCEPTED'], ['39500045', 'Today, 11:13', 'ACCEPTED'], ['39500044', 'Yesterday, 23:10', 'COMPLETED'], ['39500043', 'Yesterday, 22:10', 'COMPLETED']]; let shown = 1, presses = 0;
  const draw = () => { d.getElementById('rows').innerHTML = ''; for (const [id, time, st] of all.slice(0, shown)) { const r = d.createElement('div'); r.className = 'MuiDataGrid-row'; r.dataset.id = 'HF_EG|' + id;
    r.innerHTML = `<div data-field="status"><p>${st}</p></div><div><p>${id}</p><p>${time}</p></div><div><p>${MAD}</p></div><div><p>E£434.00</p></div>`;
    r.onclick = () => { opened.push(id); d.getElementById('drawer').innerHTML = `<b data-testid="details-order-id">${id}</b><b data-testid="details-order-status-holder">${st}</b><div data-testid="milestone-for__ACCEPTED"><p>x</p><p>11:14</p></div><button data-testid="close-button">x</button>`; d.querySelector('[data-testid="close-button"]').onclick = () => { d.getElementById('drawer').innerHTML = ''; }; };
    d.getElementById('rows').append(r); } };
  draw(); d.getElementById('more').onclick = () => { presses++; shown++; draw(); };
  let finish; const over = new Promise(r => { finish = r; });
  w.browser = { runtime: { sendMessage: async m => {
    if (m.type === 'TALABAT_ACTIVE') return { active: true, role: 'historyJob', job: { range: 'today' } };
    if (m.type === 'TALABAT_CLOCK') return { offset: 0 };
    if (m.type === 'TALABAT_PUSH') { sent.push(JSON.parse(JSON.stringify(m))); if (m.history?.done) finish(); return { ok: true, need: m.orders.length > 1 ? ['39500045'] : [] }; }
    return {};
  } } };
  w.MARSAD = { VERSION: '3.1.105' }; w.eval(src); await over;
  assert.deepEqual(sent[0].orders.map(o => [o.id, o.listAt]), [['39500046', '2026-12-31T09:30:00.000Z'], ['39500045', '2026-12-31T09:13:00.000Z']]);
  assert.equal(presses, 2, 'stops at yesterday\'s orders'); assert.deepEqual(opened, ['39500045']);
  const end = sent.at(-1).history; assert.deepEqual([end.done, end.ok, end.rows, end.read], [true, true, 2, 1]);
  w.close();
});

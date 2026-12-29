'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

test('closing report: cancellations on the restaurant come from what the server knows, not only Apex\'s code', async () => {
  const t = await start({ at: cairoToUtc(2026, 11, 8, 2, 20, 0) });
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/orders/token')).body;
    t.app.db.raw.prepare("INSERT INTO cancel_owners (key, day, source, ref, owner, name, reason_key, by_name, at) VALUES ('apex:504', '2026-11-07', 'apex', '504', 'employee', 'سارة', NULL, 'كريم', ?)").run(t.clock.now);
    const at = (h, m) => new Date(cairoToUtc(2026, 11, 7, h, m, 0)).toISOString();
    const text = '📊 التقرير الختامي — التجمع | 2026-11-07\n📦 الأوردرات: 100 (منها 4 ملغي)\n🛵 خرج مع الطيار: 90\n\nℹ️ إلغاء من العميل أو خارج المطعم: 4\n• بناء على طلب العميل: 4\n\n🔚 آخر خروج: 77 الساعة 01:40 ص';
    const cancels = [
      { no: 501, sn: 11, reasonNo: 6, amount: 300, entry: at(20, 0), out: at(21, 0), at: at(21, 10) },  // left the branch after an hour
      { no: 505, sn: 15, reasonNo: 6, amount: 80, entry: at(20, 0), out: null, at: at(21, 30) },      // cancelled before a pilot took it: never a delay
      { no: 502, sn: 12, reasonNo: 6, amount: 200, entry: at(20, 0), out: null, at: at(20, 10) },     // the customer, early
      { no: 503, sn: 13, reasonNo: 183, amount: 150, entry: at(19, 0), out: at(19, 15), at: at(19, 20) },   // Apex says quality
      { no: 504, sn: 14, reasonNo: 6, amount: 100, entry: at(18, 0), out: at(18, 4), at: at(18, 5) },      // a supervisor said: the employee
    ];
    const r = await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': token }, body: { v: 1, day: '2026-11-07',
      alerts: [{ key: 'dayend2:2', kind: 'ordersLate', text, branch: 'التجمع', cancels, orders: 100 }] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const sent = t.app.db.raw.prepare("SELECT text, target FROM telegram_log WHERE key = 'orders:2026-11-07:dayend2:2'").get();
    assert.equal(sent.target, 'branches');
    assert.match(sent.text, /❌ على الفرع: 2 — 2%/);
    assert.match(sent.text, /• 11 — خرج من الفرع بعد 60 دقيقة \| 300 ج/);
    assert.match(sent.text, /• 13 \| 150 ج/);
    assert.match(sent.text, /📦 الأوردرات: 98 \(منها 3 ملغي بعد التحميل\)/);
    assert.doesNotMatch(sent.text, /• 12|• 15|ماخرجش|من العميل/, 'cancelled before a pilot took them: counted nowhere (Karim 12-29)');
    assert.doesNotMatch(sent.text, /الكول سنتر|مش محدد|سبب تاني|على الطيار|المنصة/, 'only what is on the branch');
    assert.match(sent.text, /^🖥️ Apex \| 📊 التقرير الختامي — التجمع/); assert.match(sent.text, /🔚 آخر خروج: 77/);
    // What is on the call center goes to the call center's group, on its own.
    const cc = t.app.db.raw.prepare("SELECT text, target FROM telegram_log WHERE key = 'orders:2026-11-07:dayend2:2:center'").get();
    assert.equal(cc.target, 'online');
    assert.match(cc.text, /^🖥️ Apex \| 📋 إلغاءات تخص الكول سنتر — التجمع \| 2026-11-07/);
    assert.match(cc.text, /☎️ على الكول سنتر.*: 1/); assert.match(cc.text, /• 14 — اتأكد من كريم/);
    // The monitor repeats it until acknowledged: nothing more is sent.
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': token }, body: { v: 1, day: '2026-11-07',
      alerts: [{ key: 'dayend2:2', kind: 'ordersLate', text, branch: 'التجمع', cancels, orders: 100 }] } });
    assert.equal(t.app.db.raw.prepare("SELECT COUNT(*) n FROM telegram_log WHERE key LIKE 'orders:2026-11-07:dayend2:2%' OR reply_to LIKE 'orders:2026-11-07:dayend2:2%'").get().n, 2);
  } finally { await t.close(); }
});

test('closing report: an order cancelled before it was loaded is counted nowhere, on Talabat or the website (Karim 12-29)', async () => {
  const t = await start({ at: cairoToUtc(2026, 11, 8, 2, 20, 0) });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/orders/token')).body, raw = t.app.db.raw;
    const put = (table, row) => { const cols = raw.prepare('PRAGMA table_info(' + table + ')').all(), o = {}; for (const c of cols) if (row[c.name] !== undefined) o[c.name] = row[c.name]; else if (c.notnull && c.dflt_value == null && !(c.pk && /INT/i.test(c.type))) o[c.name] = /INT|REAL/i.test(c.type) ? 0 : ''; raw.prepare('INSERT INTO ' + table + ' (' + Object.keys(o).join(',') + ') VALUES (' + Object.keys(o).map(() => '?').join(',') + ')').run(...Object.values(o)); };
    const placed = cairoToUtc(2026, 11, 7, 20, 0, 0);
    put('talabat_orders', { id: '900001', code: '4886', day: '2026-11-07', store: 'التجمع', status: 'CANCELLED', placed_at: placed, accepted_at: placed + 60000, cancelled_at: placed + 240000, cancel_owner: 'Owner: Customer', cancel_reason: 'Changed mind', subtotal: 323, total: 323 });
    put('site_orders', { id: 35457, day: '2026-11-07', branch: 'التجمع', status: 'cancelled', total: 210, created_at: placed, gone_at: placed + 60000, modified_at: placed + 60000 });
    const r = await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': token }, body: { v: 1, day: '2026-11-07', alerts: [{ key: 'dayend2:2', kind: 'ordersLate', text: '📊 التقرير الختامي — التجمع | 2026-11-07\n\nx', branch: 'التجمع', cancels: [], orders: 100 }] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(raw.prepare("SELECT COUNT(*) n FROM telegram_log WHERE key LIKE '%:center'").get().n, 0, 'nothing was loaded: nothing is told');
    assert.deepEqual((await admin('GET', '/api/cancels/owners?from=2026-11-07')).body.list, []);
    assert.equal((await admin('GET', '/api/talabat/day?day=2026-11-07')).body.orders[0].notLoaded, true);
    const kpi = async () => (await admin('GET', '/api/kpi?from=2026-11-07&to=2026-11-07')).body.branches?.find(b => b.name === 'التجمع');
    assert.ok(!(await kpi())?.talabatCancelPct);
    raw.prepare('UPDATE talabat_orders SET picked_up_at = accepted_at + 60000').run(); await t.app.talabat.matchDay('2026-11-07', { fresh: true });
    assert.equal((await admin('GET', '/api/cancels/owners?from=2026-11-07')).body.list.length, 1, 'cancelled after the rider took it: counted');
    assert.equal((await admin('GET', '/api/talabat/day?day=2026-11-07')).body.orders[0].notLoaded, false);
  } finally { await t.close(); }
});

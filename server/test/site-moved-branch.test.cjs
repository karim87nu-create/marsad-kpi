'use strict';
// Karim 01-01: website orders moved to another branch on Apex, and orders closed on the website while on «لاغي» on Apex.
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveOrders } = require('../src/order-match.js');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const anchor = Date.UTC(2026, 11, 31, 12), customer = { name: 'منى', phone: '01012345678' };
const row = (id, extra = {}) => ({ id, source: 'site', anchor, amount: 400, branch: 'التجمع', customer, items: [{ name: 'كفتة', qty: 2, price: 400 }], ...extra });
const apex = (no, extra = {}) => ({ no, t: anchor + 20 * 60000, amount: 400, branch: 'مدينة نصر', customer, items: [{ no: '1', name: 'صنف تاني', qty: 2, price: 150 }], ...extra });
const opts = { branchOk: (a, b) => a === b, windowFor: () => 90 * 60000 };

test('a website number links in another branch; a Talabat code still does not', () => {
  assert.equal(resolveOrders([row(35707)], [apex(1, { tag: '35707', amount: 900, customer: {} })], opts).matches.get(35707)?.no, 1);
  assert.equal(resolveOrders([row('9', { source: 'talabat', code: '35707' })], [apex(1, { tag: '35707' })], opts).matches.size, 0);
});
test('without its number: only the same phone, dishes count and value, in time', () => {
  const linked = (a, r = {}) => resolveOrders([row(35749, r)], [apex(1, a)], opts).matches.size;
  assert.equal(linked({ amount: 400.4 }), 1);
  assert.equal(linked({ amount: 440 }), 0, 'another value');
  assert.equal(linked({ customer: { name: 'منى', phone: '01112345678' } }), 0, 'another phone');
  assert.equal(linked({ items: [{ no: '1', name: 'صنف تاني', qty: 3, price: 150 }] }), 0, 'another count');
  assert.equal(linked({ t: anchor + 3 * 3600000 }), 0, 'late');
  assert.equal(linked({ amount: 0 }, { amount: 0 }), 0, 'two zero values alone');
  assert.equal(linked({ amount: 0, tag: '3574' }, { amount: 0 }), 1, 'two zero values and the cut number');
});
test('the day page: the moved order, the void one, and nothing learned from a move', async () => {
  const at = cairoToUtc(2026, 12, 31, 20, 0, 0), iso = m => new Date(at + m * 60000).toISOString(), t = await start({ at: at + 3600000 });
  try {
    const admin = await t.admin(), db = t.app.db.raw;
    const add = db.prepare("INSERT INTO site_orders (id, day, status, fulfillment, total, created_at, received_at, transfer_at, branch, out_at, driver, delivered_at, scheduled, transfers) VALUES (?, '2026-12-31', 'completed', 'delivery', ?, ?, ?, ?, ?, ?, 'طيار', ?, 0, 1)");
    for (const [id, total, branch] of [[35711, 207, 'التجمع الخامس'], [35776, 1931, 'مدينتي'], [35800, 210, 'مدينة نصر']]) add.run(id, total, at, at, at, branch, at + 1200000, at + 2400000);
    db.prepare("INSERT INTO transfer_jobs (source, ref, day, state, payload, result, at) VALUES ('site', '35776', '2026-12-31', 'auto_done', '{}', '{\"orderNo\":659}', ?)").run(at);
    const o = (no, tag, branch, pilot, amount) => ({ no, sn: no, kind: 'الموقع', at: iso(2), out: iso(20), tag, branch, pilot, amount, user: 'x', items: [] });
    const data = { day: '2026-12-31', online: [o(206, '35711', 'التجمع', 'لاغي التجمع', 207), o(355, '35711', 'مدينتى', 'عمرو', 207), o(908, '35800', 'مدينة نصر', 'رامي', 210)],
      cancels: [{ no: 659, sn: 659, branch: 'مدينتى', pilot: 'لاغي مدينتي', at: iso(50), out: iso(20), amount: 1931 }] };
    db.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?,?,?)').run('2026-12-31', JSON.stringify(data), at);
    const d = (await admin('GET', '/api/site/day?day=2026-12-31')).body, by = id => d.orders.find(x => x.id === id);
    assert.equal(by(35711).apex.no, 355); assert.equal(by(35711).apex.moved, true); assert.equal(by(35711).apexVoid, null);
    assert.equal(by(35776).apexVoid.sn, 659); assert.match(by(35776).apexVoid.pilot, /لاغي/);
    assert.equal(by(35800).apex.no, 908); assert.equal(by(35800).apex.moved, undefined); assert.equal(by(35800).apexVoid, null);
    await admin('POST', '/api/site/link', { siteId: 35800, apexNo: null });
    assert.deepEqual(db.prepare("SELECT a, b FROM learned WHERE kind = 'match-v2:branch:site'").all().map(x => ({ ...x })), [{ a: 'مدينة نصر', b: 'مدينة نصر' }]);
  } finally { await t.close(); }
});

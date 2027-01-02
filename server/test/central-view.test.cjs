'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs'), { cairoToUtc } = require('../src/time.js');

test('the dashboard and the orders list: figures by branch, what needs a hand, administrator only, nothing written', async () => {
  const t = await start({ at: cairoToUtc(2027, 1, 2, 20, 0, 0) });
  try {
    const a = await t.admin(), raw = t.app.db.raw, now = t.clock.now, U = '/api/system/central', iso = m => new Date(now - m * 60000).toISOString();
    for (const p of ['/overview', '/orders']) assert.equal((await t.call('GET', U + p)).status, 401);
    const empty = (await a('GET', U + '/overview')).body; assert.equal(empty.missing, 1); assert.equal(empty.branches[0].orders, 0);
    const S = (branch, kind, orders, sales) => ({ branch, kind, pay: 'Cash', trans: 'Delivery', orders, sales });
    const put = (day, d, at = now) => raw.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?,?,?) ON CONFLICT(day) DO UPDATE SET data = excluded.data, received_at = excluded.received_at').run(day, JSON.stringify(d), at);
    put('2027-01-02', { sales: [S('التجمع', 'طلبات', 3, 300.5), S('مدينتى', 'Hotline', 2, 900)], branches: [{ name: 'مدينتى', open: 2, late: 1, veryLate: 1 }], open: [{ no: 9, sn: 9, branch: 'مدينتى', kind: 'Hotline', at: iso(70), wait: 70, late: true, amount: 450 }], issues: [{ type: 'تكرار', no: 1, branch: 'التجمع', detail: 'x' }],
      online: [{ no: 1, sn: 1, branch: 'التجمع', kind: 'طلبات', at: iso(60), out: iso(30), user: 'u', pilot: 'p', amount: 100, tag: '77', customer: { name: 'منى', phone: '01000000000' } }, { no: 2, sn: 2, branch: 'التجمع', kind: 'طلبات', at: iso(50), out: null, amount: 100 }, { no: 3, sn: 3, branch: 'التجمع', kind: 'طلبات', at: iso(50), out: iso(20), pilot: 'لاغي التجمع', amount: 100 }], lateOut: [{ no: 1, wait: 50 }], cancels: [{ no: 4, sn: 4, branch: 'مدينتى', kind: 'طلبات', entry: iso(40), at: iso(10), amount: 80, reasonName: 'تأخير' }] });
    t.advance(30000); const d = (await a('GET', U + '/overview')).body, B = n => d.branches.find(b => b.name === n);
    assert.deepEqual([B('التجمع').orders, B('التجمع').sales, B('مدينتي').orders, B('مدينتي').cancels, B('مدينة نصر').orders], [3, 300.5, 2, 1, 0]); assert.equal(B('التجمع').before, null, 'a running day is not compared');
    assert.deepEqual(d.now.branches['مدينتي'], { open: 2, late: 1, veryLate: 1 }); assert.equal(d.now.late.length, 1); assert.equal(d.needs[0].level, 'bad'); assert.ok(d.needs.some(x => /تكرار/.test(x.text) && x.branch === 'التجمع'));
    const o = Object.fromEntries((await a('GET', U + '/orders')).body.orders.map(x => [x.no, x]));
    assert.deepEqual(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.state])), { 1: 'left', 2: 'open', 3: 'void', 4: 'cancelled', 9: 'open' });
    assert.deepEqual([o[1].late, o[1].wait, o[1].phone, o[1].issue, o[4].note, o[4].branch, o[9].kind], [true, 50, '01000000000', 'تكرار: x', 'تأخير', 'مدينتي', 'هوتلاين']);
    // Finished days: the kept report where there is one, Apex's day where there is not; compared with the same number of days before.
    raw.prepare('INSERT INTO report_days (day, data, at) VALUES (?,?,?)').run('2027-01-01', JSON.stringify({ branches: [{ name: 'التجمع', sales: [S('', 'طلبات', 10, 1000)], cancels: { 'طلبات': 2 } }] }), now);
    put('2026-12-31', { sales: [S('التجمع', 'طلبات', 8, 800)], cancels: [{ branch: 'التجمع' }] });
    const y = (await a('GET', U + '/overview?from=2027-01-01&to=2027-01-01')).body.branches[0]; assert.deepEqual([y.orders, y.sales, y.cancels, y.before], [10, 1000, 2, { orders: 8, sales: 800, cancels: 1 }]);
    const two = (await a('GET', U + '/overview?from=2026-12-31&to=2027-01-01')).body; assert.equal(two.branches[0].orders, 18); assert.equal(two.branches[0].before, null, 'no comparison with days that are not there'); assert.equal(two.days.length, 2);
    for (const q of ['from=2027-01-02&to=2027-01-01', 'to=2027-01-03', 'from=2026-11-01']) assert.equal((await a('GET', U + '/overview?' + q)).status, 400, q); assert.equal((await a('GET', U + '/orders?from=2026-12-20')).status, 400);
  } finally { await t.close(); }
});

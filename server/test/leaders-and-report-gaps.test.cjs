'use strict';
// Karim 12-24: the evaluation of team leaders and supervisors, and the gaps found in the Excel reports on December's real days.
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

test('leaders: team result and own work, weighted; quality is judged on a week or more', async () => {
  const { leaderRows, leaderConfig } = await import('../src/kpi.js');
  const emp = [{ id: 1, name: 'أ', calls: 10, occupancy: 50, breakPerDay: 20 }, { id: 2, name: 'ب', calls: 10, occupancy: 10, breakPerDay: 60 }, { id: 3, name: 'ليدر', calls: 5, occupancy: 50 }];
  const sup = [{ name: 'حساب', breaks: 2, breakReplyMin: 1, reviews: 1, reviewMin: 40, approvals: 0, approvalMin: null, qaDone: 3, qaPerWeek: 3 }];
  const c = leaderConfig({ people: [{ name: 'ليدر', role: 'leader', account: 'حساب', team: [1] }, { name: 'سوبر', role: 'supervisor' }, { name: '' }] });
  assert.equal(c.people.length, 2);
  const [a, b] = leaderRows(c, emp, sup, 1);
  assert.deepEqual([a.teamSize, a.teamScore, a.ownScore, a.score], [1, 100, 50, 85]);
  assert.deepEqual([b.teamSize, b.teamScore, b.ownScore, b.score], [3, 67, null, 67]);
  assert.equal(leaderRows(c, emp, sup, 7)[0].ownScore, 33, 'three quality reviews in a week are under the target of ten');
  assert.equal(leaderRows(leaderConfig({ ...c, targets: { ...c.targets, qaDone: 3 } }), emp, sup, 7)[0].ownScore, 67);
});

test('leaders are saved from admin only and come back with the numbers', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 23, 12, 0) });
  try {
    const admin = await t.admin();
    assert.equal((await t.call('PUT', '/api/kpi/leaders', { body: { people: [] } })).status, 401);
    assert.equal((await admin('PUT', '/api/kpi/leaders', { people: [{ name: 'س' }, { name: 'س' }] })).status, 400);
    assert.equal((await admin('PUT', '/api/kpi/leaders', { people: [{ name: 'س', role: 'supervisor' }], targets: { breakReplyMin: 4 } })).status, 200);
    const d = (await admin('GET', '/api/kpi?from=2026-12-23&to=2026-12-23')).body;
    assert.deepEqual([d.leaders[0].name, d.leaders[0].role, d.targets.breakReplyMin.max], ['س', 'supervisor', 4]);
  } finally { await t.close(); }
});

test('reports: empty baskets do not wipe the day, and every Apex cancellation is listed once on its real platform', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 23, 20, 0) });
  try {
    const admin = await t.admin(), raw = t.app.db.raw, day = '2026-12-23';
    const token = (await admin('POST', '/api/orders/token')).body.token;
    const push = body => t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': token }, body: { day, branches: [{ name: 'التجمع', orders: 3, kinds: { 'طلبات': 2 } }], ...body } });
    const o = (no, kind, items, name) => ({ no, kind, branch: 'التجمع', at: '2026-12-23T18:00:00+02:00', items, customer: { name } });
    await push({ generatedAt: '2026-12-23T18:00:00+02:00', online: [o(1, 'طلبات', [{ name: 'عرض نصف فراخ طلبات', qty: 2 }], 'أ'), o(5, 'Hotline', [{ name: 'x', qty: 1 }], 'منى واتساب')], details: { 5: { loc: 'الرحاب' } }, locations: [{ no: 9, name: 'النرجس' }] });
    const cancel = (no, kind, extra) => ({ no, kind, branch: 'التجمع', amount: 100, reasonNo: null, reasonName: 'تأخير', customer: { name: '' }, items: [null], ...extra });
    raw.prepare("INSERT INTO transfer_jobs (source, ref, day, state, at, payload, result) VALUES ('site','77',?,'auto_done',1,?,?), ('talabat','3941',?,'auto_done',1,?,?)")
      .run(day, JSON.stringify({ locationNo: 9 }), JSON.stringify({ orderNo: 3 }), day, JSON.stringify({ locationNo: 9 }), JSON.stringify({ orderNo: 4 }));
    raw.prepare("INSERT INTO talabat_orders (id, day, store, status, total, first_seen, updated_at) VALUES ('3941',?,'الدهان، التجمع الخامس - البنفسج','CANCELLED',100,1,1)").run(day);
    await push({ generatedAt: '2026-12-23T19:00:00+02:00', online: [o(1, 'طلبات', [null], 'أ')], cancels: [cancel(3, 'Hotline'), cancel(4, 'طلبات'), cancel(5, 'Hotline'), cancel(6, 'طلبات', { amount: 250 })] });
    const rep = (await admin('GET', '/api/reports/days?from=' + day + '&to=' + day)).body.days[0];
    assert.equal(rep.branches[0].offers.talabat, 2);
    const { list } = (await admin('GET', '/api/reports/platform-cancels?from=' + day + '&to=' + day)).body;
    const got = list.map(x => [x.orderNo, x.platform, x.area, x.reason]).sort((a, b) => a[0].localeCompare(b[0]));
    assert.deepEqual(got, [['3941', 'Talabat', 'النرجس', null], ['5', 'Whatsapp', 'الرحاب', 'تأخير'], ['77', 'WEB', 'النرجس', 'تأخير']], 'a Talabat cancellation is Talabat\'s own, never Apex\'s reason');
    const m = (await admin('GET', '/api/reports/cancel-match?from=' + day + '&to=' + day)).body;
    assert.deepEqual(m.rows.map(x => [x.orderNo, x.result, x.apexNo]), [['3941', 'both', 4], [null, 'unknown', 6]]);
    assert.equal(m.unread[0].branches.length, 3);
  } finally { await t.close(); }
});

test('reports: a website cancellation known only from Apex keeps its app / web, and an order of unknown source is said, not hidden', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 23, 20, 0) });
  try {
    const admin = await t.admin(), raw = t.app.db.raw, day = '2026-12-23';
    const token = (await admin('POST', '/api/orders/token')).body.token;
    const job = raw.prepare("INSERT INTO transfer_jobs (source, ref, day, state, at, payload, result) VALUES ('site',?,?,'auto_done',1,'{}',?)");
    for (const [ref, no] of [['35001', 11], ['35002', 12], ['35003', 13], ['35004', 14]]) job.run(ref, day, JSON.stringify({ orderNo: no }));
    for (const [id, via] of [[35001, 'app'], [35002, 'checkout'], [35004, 'app']]) raw.prepare('INSERT INTO site_channels (id, via) VALUES (?, ?)').run(id, via);
    const c = (no, kind) => ({ no, kind, branch: 'التجمع', amount: 100 + no, reasonName: 'تأخير', customer: { name: '' }, items: [null] });
    const o = (no, tag) => ({ no, tag, kind: 'الموقع', branch: 'التجمع', at: '2026-12-23T18:00:00+02:00', items: [{ name: 'x', qty: 1 }], customer: { name: 'أ' } });
    const r = await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': token }, body: { day, generatedAt: '2026-12-23T19:00:00+02:00', branches: [{ name: 'التجمع', orders: 3, kinds: { 'الموقع': 3 } }],
      online: [o(14, null), o(15, '35002'), o(16, null)], cancels: [c(11, 'Hotline'), c(12, 'الموقع'), c(13, 'Hotline')] } });
    assert.equal(r.status, 200);
    const d = (await admin('GET', '/api/reports/platform-cancels?from=' + day + '&to=' + day)).body;
    assert.deepEqual(d.list.map(x => [x.orderNo, x.platform, !!x.platformUnknown]).sort(), [['35001', 'APP', false], ['35002', 'WEB', false], ['35003', 'WEB', true]]);
    const of = p => d.platformTotals.find(x => x.platform === p && x.branch === 'التجمع');
    assert.deepEqual([of('APP').orders, of('WEB').orders, of('WEB').unknown], [1, 2, 1], 'an order without its number takes it from our own record; the total stays Apex\'s');
    const b = (await admin('GET', '/api/reports/days?calls=0&from=' + day + '&to=' + day)).body.days[0].branches.find(x => x.name === 'التجمع');
    assert.deepEqual(b.site, { app: 1, web: 1, other: 1 });
  } finally { await t.close(); }
});

test('Talabat: the Arabic «مُلغى» is a cancelled order, with its owner taken out of the reason', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 23, 20, 0) });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body;
    t.app.db.raw.prepare("INSERT INTO talabat_orders (id, day, status, first_seen, updated_at) VALUES ('39400001','2026-12-05','مُلغى',1,1)").run();
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id: '39400002', store: 'الدهان، التجمع الخامس - البنفسج', status: 'مُلغى', placedAt: '2026-12-23T17:00:00Z', detail: { cancelledAt: '2026-12-23T17:20:00Z', cancelReason: 'المالك: المنصة — تعديل الطلب غير ممكن' } }] } });
    const rows = t.app.db.raw.prepare('SELECT status, cancel_owner, cancel_reason FROM talabat_orders ORDER BY id').all().map(r => ({ ...r }));
    assert.deepEqual(rows, [{ status: 'CANCELLED', cancel_owner: null, cancel_reason: null }, { status: 'CANCELLED', cancel_owner: 'Platform', cancel_reason: 'تعديل الطلب غير ممكن' }]);
  } finally { await t.close(); }
});

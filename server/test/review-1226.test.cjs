'use strict';
// 12-26: the review report's findings, each one shown first and kept from coming back.
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const at = cairoToUtc(2026, 12, 26, 16, 0), day = '2026-12-26';

test('site: an older reading neither reopens a cancelled order nor empties its dishes', async () => {
  const t = await start({ at });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body, raw = t.app.db.raw, s = m => Math.floor((at + m * 60000) / 1000);
    const push = (board, o) => t.call('POST', '/api/site/panel', { headers: { 'x-talabat-token': token }, body: { board, orders: [{ id: 35500, number: '35500', stage: 0, status: 'app-preparing', fulfillment: 'delivery', createdAt: s(-30),
      branchId: 'nasr-city', branchName: 'مدينة نصر', total: 200, paymentMethod: 'كاش عند الاستلام', customer: { name: 'نور', phone: '01097159082' }, financial: { due: 200, rows: [] }, items: [{ name: 'كفتة', quantity: 1, total: '200' }], ...o }] } });
    const now = () => [raw.prepare('SELECT status FROM site_orders WHERE id = 35500').get().status, JSON.parse(raw.prepare("SELECT data FROM match_profiles WHERE source = 'site' AND ref = '35500'").get().data).items.length];
    assert.equal((await push('central', { lastActionAt: s(-10) })).status, 200);
    await push('central', { lastActionAt: s(-9), items: [] });
    assert.deepEqual(now(), ['app-preparing', 1], 'no dishes in a reading: the known ones stay');
    await push('central', { lastActionAt: s(-1), status: 'cancelled', statusLabel: 'ملغي' });
    await push('branch', { lastActionAt: s(-6), items: [] });
    assert.deepEqual(now(), ['cancelled', 1]);
    await push('central', { lastActionAt: s(0) });
    assert.equal(now()[0], 'app-preparing', 'a newer action of the website itself still counts');
  } finally { await t.close(); }
});

test('talabat: a details reading taken for the phone keeps the dishes', async () => {
  const t = await start({ at });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body, raw = t.app.db.raw, iso = m => new Date(at + m * 60000).toISOString();
    const push = o => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id: '39600001', ...o }] } });
    const got = () => [JSON.parse(raw.prepare("SELECT items FROM talabat_orders WHERE id = '39600001'").get().items).map(x => x.name), JSON.parse(raw.prepare("SELECT data FROM match_profiles WHERE ref = '39600001'").get()?.data || '{}').phone];
    await push({ status: 'ACCEPTED', observedAt: iso(-5), placedAt: iso(-20), detail: { items: [{ name: 'Kofta', qty: 1, price: 100 }, { name: 'Rice', qty: 1, price: 20 }] } });
    await push({ detail: { items: [], customer: { name: 'Nour', phone: '01097159082' } } });
    assert.deepEqual(got(), [['Kofta', 'Rice'], '1097159082']);
    raw.prepare("UPDATE match_profiles SET data = '{}' WHERE ref = '39600001'").run();
    await push({ detail: { items: [{ name: 'Kofta', qty: 1, price: 100 }], customer: { phone: '01097159082' } } });
    assert.deepEqual(got(), [['Kofta', 'Rice'], '1097159082'], 'a part of the dishes does not replace them all');
  } finally { await t.close(); }
});

test('matching: a short code hours away, with an unknown branch and nothing else agreeing, is not a match', async () => {
  const { resolveOrders } = await import('../src/order-match.js');
  const o = { id: '39600002', source: 'talabat', code: '4128', anchor: at, amount: 300, branch: 'x', customer: { phone: '01097159082' } }, a = { no: 7, kind: 'طلبات', tag: '4128', at: new Date(at - 4 * 3600000).toISOString() };
  const state = (apex, branch) => resolveOrders([o], [apex], { branchOk: () => branch }).states.get(o.id).state;
  assert.notEqual(state(a, null), 'confirmed');
  assert.equal(state({ ...a, customer: { phone: '01097159082' } }, null), 'confirmed', 'the phone agrees');
  assert.equal(state(a, true), 'confirmed', 'its own branch, as before');
  assert.equal(state({ ...a, at: new Date(at + 5 * 60000).toISOString() }, null), 'confirmed', 'in its time, as before');
});

test('writer: one PC holds a job; another gets nothing until 5 silent minutes; the mode is read again at hand-out', async () => {
  const t = await start({ at });
  try {
    const admin = await t.admin(), raw = t.app.db.raw, token = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token;
    await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'live', confirm: 'LIVE' });
    raw.prepare("INSERT INTO talabat_orders (id,day,status,first_seen,updated_at) VALUES ('39600003',?,'ACCEPTED',?,?)").run(day, at, at);
    raw.prepare("INSERT INTO transfer_jobs (source,ref,day,state,employee_name,at,payload) VALUES ('talabat','39600003',?,'auto_pending','المرصد آلي',?,?)").run(day, at - 1000, JSON.stringify({ source: 'talabat', ref: '39600003', db: 'live' }));
    const next = id => t.call('POST', '/api/apex-writer/next', { body: {}, headers: { 'x-apex-writer': token, ...(id ? { 'x-apex-writer-id': id } : {}) } }).then(r => r.body.job);
    const both = await Promise.all([next('PC-A'), next('PC-B')]);
    assert.equal(both.filter(Boolean).length, 1);
    const [mine, other] = both[0] ? ['PC-A', 'PC-B'] : ['PC-B', 'PC-A'];
    assert.equal((await next(mine)).resume, true); assert.equal(await next(other), null);
    t.advance(6 * 60000); assert.equal((await next(other)).resume, true, 'its marker check on Apex stops a second write');
    const { handoffPending } = await import('../src/transfer-cancellation.js');
    raw.exec("UPDATE transfer_jobs SET state = 'auto_pending'");
    assert.equal((await handoffPending(t.app.db, 'talabat', '39600003', 'auto_pending', t.clock.now, { mode: 'test' })).changes, 0);
  } finally { await t.close(); }
});

test('reports: a period over 62 days is refused, a day corrected on Apex is built again, orders without lines count as unknown', async () => {
  const t = await start({ at });
  try {
    const admin = await t.admin(), raw = t.app.db.raw, d = '2026-12-20', token = (await admin('POST', '/api/orders/token')).body.token;
    assert.equal((await admin('GET', '/api/reports/days?from=2026-09-01&to=2026-12-23')).status, 400);
    const push = (n, m) => t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': token }, body: { day: d, generatedAt: new Date(at + m * 60000).toISOString(), totals: { orders: n, kinds: {} }, branches: [{ name: 'التجمع', orders: n, kinds: { 'الموقع': n } }], online: [{ no: 1, kind: 'الموقع', tag: null, branch: 'التجمع', at: d + 'T18:00:00+02:00', customer: { name: 'أ' } }] } });
    const read = async () => (await admin('GET', '/api/reports/days?from=' + d + '&to=' + d)).body.days[0];
    await push(3, 0); const first = await read();
    raw.prepare('INSERT OR REPLACE INTO report_days (day, data, at) VALUES (?,?,?)').run(d, JSON.stringify({ ...first, calls: { recordedCalls: 7 } }), t.clock.now);
    t.advance(60000); await push(4, 1);
    const again = await read(); assert.deepEqual([again.orders, again.calls.recordedCalls], [4, 7]);
    assert.deepEqual(again.branches[0].site, { app: 0, web: 0, other: 4 });
    const p = (await admin('GET', '/api/reports/platform-cancels?from=' + d + '&to=' + d)).body.platformTotals.find(x => x.platform === 'WEB');
    assert.deepEqual([p.orders, p.unknown], [4, 4]);
  } finally { await t.close(); }
});

test('calls: a ring is not «nobody», and a ring with no known state is no refusal', async () => {
  const { missCause, passedOn } = await import('../src/call-insights.js'), when = cairoToUtc(2026, 12, 26, 15, 0);
  assert.equal(missCause({ at: when, gave: 40, rang: ['4344'], team: {} }), 'ringedNoAnswer');
  assert.equal(missCause({ at: when, gave: 40, rang: [], team: {} }), 'nobody');
  const c = { ext: '4346', rang: ['4344', '4346'], path: [{ kind: 'ring', ext: '4344' }] };
  assert.equal(passedOn({ ...c, team: {} }), false); assert.equal(passedOn({ ...c, team: { available: 1 } }), true);
  assert.equal(passedOn({ ...c, team: {}, path: [{ kind: 'ring', ext: '4344', st: 'available' }] }), true);
  const { perHour } = await import('../src/kpi.js');
  assert.deepEqual([perHour([{ calls: 14, workSeconds: 0 }])[0]].map(e => [e.calls, e.callsPerHour, e.callsVsTeam]), [[14, null, null]]);
});

test('the error log: the admin and the cashier PC\'s key, not a reports-only account; the send log says what really happened; a sent message is copied again', async () => {
  const t = await start({ at });
  try {
    const admin = await t.admin(), raw = t.app.db.raw, token = (await admin('POST', '/api/orders/token')).body.token;
    assert.equal((await t.call('GET', '/api/health/errors')).status, 401);
    assert.equal((await t.call('GET', '/api/health/errors', { headers: { 'x-orders-token': 'x' } })).status, 401);
    assert.equal((await t.call('GET', '/api/health/errors', { headers: { 'x-orders-token': token } })).status, 200);
    assert.equal((await admin('GET', '/api/health/errors')).status, 200);
    assert.equal((await admin('POST', '/api/admin-access', { action: 'create', name: 'تقارير', password: 'reports-pass', confirmation: 'reports-pass', perms: ['reports'] })).status, 200);
    const who = await t.login('reports-pass'); assert.ok(who);
    assert.equal((await t.call('GET', '/api/health/errors', { headers: { 'x-admin-password': who } })).status, 403);
    const add = raw.prepare("INSERT INTO telegram_log (key, kind, text, created_at, sent_at, tries, error, message_id) VALUES (?, 'ordersLate', 'x', ?, ?, ?, ?, ?)");
    add.run('a', at, at, 1, null, 5); add.run('b', at + 1, at, 1, 'delivery_unconfirmed', null); add.run('c', at + 2, at, 0, 'skipped:no_apex_reference', null); add.run('d', at + 3, null, 5, 'chat not found', null); add.run('e', at + 4, null, 0, null, null);
    assert.deepEqual((await admin('GET', '/api/telegram?log=1&date=' + day)).body.log.map(x => x.state).reverse(), ['sent', 'unconfirmed', 'skipped', 'failed', 'waiting']);
    const copy = body => t.call('POST', '/api/backup', { headers: { 'x-orders-token': token }, body: { table: 'telegram_log', ...body } }).then(r => r.body.rows.length);
    add.run('old', at - 5 * 86400000, at, 1, null, 4);
    assert.deepEqual([await copy({}), await copy({ sinceDays: 2 })], [6, 5]);
  } finally { await t.close(); }
});

test('site: a 6 o\'clock order sent to the branch at noon is warned about from 5:30, with the time since its prep began', async () => {
  const noon = cairoToUtc(2026, 12, 26, 12, 0), t = await start({ at: noon });
  try {
    const raw = t.app.db.raw;
    raw.prepare("INSERT INTO site_orders (id, day, status, fulfillment, total, created_at, received_at, transfer_at, branch, scheduled, scheduled_at, transfers) VALUES (35600, ?, 'app-preparing', 'delivery', 200, ?, ?, ?, 'مدينة نصر', 1, ?, 1)").run(day, noon, noon, noon, cairoToUtc(2026, 12, 26, 18, 0));
    const warned = async (h, m) => { t.clock.now = cairoToUtc(2026, 12, 26, h, m); await t.app.siteAlerts(t.clock.now); return raw.prepare("SELECT text FROM telegram_log WHERE key LIKE 'site:prep:35600%'").all().map(x => x.text); };
    assert.equal((await warned(17, 20)).length, 0);
    const [text] = await warned(17, 32); assert.ok(text, 'before its time comes');
    assert.match(text, /وبقاله 32 دقيقة/);
  } finally { await t.close(); }
});

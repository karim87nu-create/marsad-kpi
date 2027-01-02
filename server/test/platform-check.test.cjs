'use strict';
// The central page's comparison of a platform with Apex: real orders only, and it changes nothing.
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs'), { cairoToUtc } = require('../src/time.js');

test('each difference is named by its own order; the counts add up', async () => {
  const { comparePlatform } = await import('../src/platform-check.js');
  const T = Date.parse('2027-01-01T18:00:00Z'), at = new Date(T).toISOString(), N = 'الدهان، مدينة نصر', o = (id, status = 'COMPLETED', x = {}) => ({ id, code: id, store: N, status, accepted_at: T, ...x });
  const a = (no, tag, x = {}) => ({ no, sn: no, tag, branch: 'مدينة نصر', at, amount: 100, ...x });
  const rows = [o('1'), o('2'), o('3', 'CANCELLED'), o('4', 'CANCELLED', { picked_up_at: T }), o('5'), o('6'), o('7'), o('8'), o('9', 'ACCEPTED', { accepted_at: T + 3600000 }), o('10')];
  const apex = [a(11, '1'), a(13, '3'), a(14, '4'), a(15, '5', { amount: 90 }), a(17, '7', { branch: 'التجمع' }), a(21, '1'), a(22, null), a(23, '2', { pilot: 'لاغي' })];
  const m = Object.fromEntries([['1', 11], ['3', 13], ['4', 14], ['5', 15], ['7', 17], ['10', 99]]);
  const r = comparePlatform({ source: 'talabat', rows, apexList: apex, now: T + 3600000 + 60000, review: [{ no: 30, ref: '6', branch: 'مدينة نصر', sales: 70, at: T }],
    match: { matches: new Map(Object.entries(m).map(([k, no]) => [k, { no, branch: 'مدينة نصر', at }])), states: new Map([['8', { state: 'ambiguous' }]]) }, targets: new Map([['1', { no: '11', target: 100.4 }], ['5', { no: '15', target: 100 }]]) });
  const by = {}; for (const x of r.items) (by[x.type] ||= []).push(x.ref ?? x.apexNo);
  assert.deepEqual(by, { missing: ['2'], cancelled: ['3'], cancelledOut: ['4'], value: ['5'], platform: ['6'], branch: ['7'], unsure: ['8'], waiting: ['9'], apexCancelled: ['10'], twice: [21], unlinked: [22] });
  const n = k => (by[k] || []).length;
  assert.deepEqual([r.total.platform, r.total.apex, r.total.diff], [8, 7, -1]);
  assert.equal(r.total.diff, n('cancelled') + n('cancelledOut') + n('twice') + n('unlinked') - n('missing') - n('platform') - n('unsure') - n('waiting') - n('apexCancelled'));
  assert.equal(r.items.find(x => x.type === 'twice').firstNo, 11);
});

test('the page\'s route: admin only, both platforms, no write to the database', async () => {
  const t = await start({ at: cairoToUtc(2027, 1, 1, 22, 0, 0) });
  try {
    const admin = await t.admin(), raw = t.app.db.raw, T = t.clock.now - 7200000, url = '/api/system/platform-check?day=2027-01-01&source=';
    assert.equal((await t.call('GET', url + 'talabat')).status, 401);
    await admin('POST', '/api/admin-access', { name: 'V', role: 'viewer', password: '0987654321', confirmation: '0987654321', perms: ['ops', 'reports'] });
    assert.equal((await t.call('GET', url + 'talabat', { headers: { 'x-admin-password': await t.login('0987654321') } })).status, 403);
    assert.equal((await admin('GET', url + 'talabat')).body.hasApex, false);
    assert.equal((await admin('GET', url + 'x')).status, 400); assert.equal((await admin('GET', '/api/system/platform-check?day=2027-01-05')).status, 400);
    const iso = new Date(T + 120000).toISOString();
    raw.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?,?,?)').run('2027-01-01', JSON.stringify({ online: [{ no: 1, sn: 5, kind: 'طلبات', branch: 'التجمع', tag: '9753', at: iso, amount: 300 }, { no: 2, sn: 6, kind: 'الموقع', branch: 'التجمع', tag: '35900', at: iso, amount: 200 }] }), T);
    for (const [id, code] of [['397512129011616512', '9753'], ['397512129011616513', '9754']]) raw.prepare("INSERT INTO talabat_orders (id, day, store, status, placed_at, accepted_at, code, first_seen, updated_at) VALUES (?, '2027-01-01', 'الدهان، التجمع الخامس', 'COMPLETED', ?, ?, ?, ?, ?)").run(id, T, T, code, T, T);
    for (const id of [35900, 35901]) raw.prepare("INSERT INTO site_orders (id, day, status, total, created_at, branch) VALUES (?, '2027-01-01', 'completed', 200, ?, 'التجمع')").run(id, T);
    const dump = () => Object.fromEntries(raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%'").all().map(x => [x.name, JSON.stringify(raw.prepare('SELECT * FROM "' + x.name + '"').all().filter(r => !String(r.key || '').startsWith('learn_')))]));   // learn_*: the matcher's own kept sums
    await new Promise(r => setTimeout(r, 300)); const before = dump();
    const a = (await admin('GET', url + 'talabat')).body, b = (await admin('GET', url + 'site')).body;
    assert.deepEqual([a.total.platform, a.total.apex, a.items.map(x => x.type + x.code)], [2, 1, ['missing9754']]);
    assert.deepEqual([b.total.platform, b.total.apex, b.items.map(x => x.type + x.ref)], [2, 1, ['missing35901']]);
    const after = dump(); assert.deepEqual(Object.keys(after).filter(k => after[k] !== before[k]), []);
  } finally { await t.close(); }
});

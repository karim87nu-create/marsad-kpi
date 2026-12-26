// Karim 12-26: «أهم حاجة أخطاء السيرفر وقت الضغط، ولا صفحة التحويلات تتعطل ثانية». What made the database busy in the evening, and what the server does when it is.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, DEVICE } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

// Counts what goes to the database.
function count(db) {
  const c = { batches: 0, statements: 0, sql: [] }, prepare = db.prepare, batch = db.batch;
  db.prepare = s => { const p = prepare(s), n = f => async (...a) => { c.statements++; c.sql.push(s); return f(...a); }; return { ...p, all: n(p.all), get: n(p.get), run: n(p.run) }; };
  db.batch = async l => { c.batches++; c.statements += l.length; return batch(l); };
  c.reset = () => { c.batches = c.statements = 0; c.sql.length = 0; };
  return c;
}

test('what the orders taught is written only when it changed, and counted the same', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 26, 20, 0, 0) });
  try {
    const K = 'match-v2:item:talabat', learn = t.app.learn, c = count(t.app.db);
    const day = Array.from({ length: 400 }, (_, i) => ['o' + i, [{ kind: K, a: 'kofta', b: i % 2 ? '1' : '2', value: null }, { kind: 'match-v2:ratio:talabat', a: '-', b: 'kofta', value: 1 + i / 1000 }]]);
    await learn.replaceMany('talabat', day);
    const n = async () => [...((await learn.pairs(K)).get('kofta') || [])].sort();
    assert.deepEqual(await n(), [['1', 200], ['2', 200]]);
    c.reset();
    t.advance(30000); await learn.replaceMany('talabat', day);
    assert.equal(c.statements, 0, 'nothing changed: nothing asked, nothing written');
    // One order corrected: one write, the count follows, and its old value is gone.
    day[1][1] = [{ kind: K, a: 'kofta', b: '3', value: null }];
    await learn.replaceMany('talabat', day);
    assert.equal(c.batches, 1); assert.ok(c.statements <= 2);
    assert.deepEqual(await n(), [['1', 199], ['2', 200], ['3', 1]]);
    assert.ok(!(await learn.values('match-v2:ratio:talabat', '-')).includes(1.001));
    // Ten minutes later it is counted again from the evidence: the same.
    t.advance(11 * 60000);
    assert.deepEqual(await n(), [['1', 199], ['2', 200], ['3', 1]]);
    assert.equal((await learn.values('match-v2:ratio:talabat', '-')).length, 200);
    // A pair the admin forgets is forgotten at once.
    const admin = await t.admin();
    await admin('POST', '/api/learned', { kind: K, a: 'kofta', b: '1' });
    assert.deepEqual(await n(), [['2', 200], ['3', 1]]);
  } finally { await t.close(); }
});

test('a new copy of the server reads one row, not all the evidence', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 26, 20, 0, 0) });
  try {
    const K = 'match-v2:item:talabat';
    await t.app.learn.replaceMany('talabat', Array.from({ length: 50 }, (_, i) => ['o' + i, [{ kind: K, a: 'kofta', b: '1', value: null }]]));
    assert.equal((await t.app.learn.pairs(K)).get('kofta').get('1'), 50);
    const { setup } = require('../src/learn.js');
    const other = setup({ db: t.app.db, now: t.app.now, route() {}, requireAdmin() {}, audit() {} }), c = count(t.app.db);
    assert.equal((await other.pairs(K)).get('kofta').get('1'), 50);
    assert.deepEqual(c.sql, ['SELECT value FROM settings WHERE key = ?']);
  } finally { await t.close(); }
});

test('the Talabat screens: the day is matched only when a live order waits, and the transfer list already knows its Apex order', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 26, 20, 0, 0) });
  try {
    const admin = await t.admin(), raw = t.app.db.raw, day = '2026-12-26', store = 'El Dahan, El Banafseg';
    raw.prepare("INSERT INTO talabat_orders (id,day,store,status,accepted_at,received_at,placed_at,first_seen,updated_at) VALUES (?,?,?,'ACCEPTED',1,1,1,1,1)").run('100001', day, store);
    for (const id of ['100002', '100003']) raw.prepare("INSERT INTO talabat_orders (id,day,store,status,first_seen,updated_at) VALUES (?,?,?,'ACCEPTED',1,1)").run(id, day, store);
    const name = (await admin('GET', '/api/talabat/actions-config')).body.branches[0].store;
    await admin('POST', '/api/talabat/actions-config', { branches: { [name]: { accept: false, minutes: null, onTheWay: true } } });
    const put = (k, v) => raw.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run(k, JSON.stringify(v));
    let matched = 0; const real = t.app.talabat.matchDay; t.app.talabat.matchDay = (...a) => { matched++; return real(...a); };
    const ask = async () => { t.advance(16000); return (await t.call('GET', '/api/talabat/actions?mode=onTheWay', { headers: { 'x-device-token': DEVICE } })).body.onTheWay.map(o => o.id); };
    assert.deepEqual(await ask(), []); assert.equal(matched, 0, 'nothing live: nothing matched');
    const out = new Date(t.clock.now - 60000).toISOString();
    raw.prepare('INSERT OR REPLACE INTO orders_days (day, data, received_at) VALUES (?,?,?)').run(day, JSON.stringify({ online: [{ no: 71, out }, { no: 72, out }, { no: 73 }], cancels: [{ no: 72 }] }), t.clock.now);
    const live = () => put('talabat_live_now', Object.fromEntries(['100001', '100002', '100003', '_screen'].map(id => [id, t.clock.now])));
    raw.prepare('INSERT OR REPLACE INTO transfer_cache (day, at, data) VALUES (?,?,?)').run(day, t.clock.now, JSON.stringify({ list: [['100001', 71], ['100002', 72], ['100003', 73]].map(([ref, no]) => ({ source: 'talabat', ref, apex: { no } })) }));
    live(); assert.deepEqual(await ask(), ['100001'], 'out on Apex; a cancelled one and one still in the branch are not pressed');
    assert.equal(matched, 0);
    // An old list is not trusted: the day is matched.
    t.advance(3 * 60000); live(); await ask(); assert.equal(matched, 1);
  } finally { await t.close(); }
});

test('a busy database: a read is asked again, and only the transfer work goes on behind the requests', async () => {
  const { d1Adapter } = require('../src/db.js');
  let fail = 2; const meta = { changes: 0 };
  const d1 = { prepare: () => ({ bind: () => ({ all: async () => { if (fail-- > 0) throw Error('D1_ERROR: D1 DB is overloaded. Requests queued for too long.'); return { results: [{ a: 1 }], meta }; }, run: async () => { throw Error('D1_ERROR: D1 DB is overloaded.'); } }) }) };
  const db = d1Adapter(d1);
  assert.equal(db.underPressure(), false);
  assert.deepEqual(await db.prepare('SELECT 1').all(), [{ a: 1 }]);
  assert.equal(db.underPressure(), true);
  await assert.rejects(db.prepare('UPDATE x').run(), /overloaded/, 'a write is never repeated');
  const t = await start();
  try {
    let busy = true, calm = 0, urgent = 0; t.app.db.underPressure = () => busy;
    t.app.afterRequest(() => { calm++; }); t.app.afterRequest(() => { urgent++; }, { urgent: true });
    await t.call('POST', '/api/transfer/login', { body: { pin: '0000' } });
    assert.deepEqual([calm, urgent], [0, 1]);
    busy = false; await t.call('POST', '/api/transfer/login', { body: { pin: '0000' } });
    assert.deepEqual([calm, urgent], [1, 2]);
  } finally { await t.close(); }
});

test('12-26 evening: the learned list is made once for everybody, and a day of transfers is read by its day', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 26, 20, 0, 0) });
  try {
    const admin = await t.admin();
    await t.app.learn.record('branch:site', 'x', '1', 'r1');
    const first = (await admin('GET', '/api/learned')).body;
    assert.ok(first.facts.some(f => f.kind === 'branch:site'));
    const c = count(t.app.db);
    assert.deepEqual((await admin('GET', '/api/learned')).body, first);
    assert.ok(!c.sql.some(s => /FROM (learned|learning_evidence)/.test(s)));
    await admin('POST', '/api/learned', { kind: 'branch:site', a: 'x', b: '1' });
    assert.ok(!(await admin('GET', '/api/learned')).body.facts.some(f => f.kind === 'branch:site'), 'what is forgotten leaves at once');
    const plan = t.app.db.raw.prepare("EXPLAIN QUERY PLAN SELECT source, state, employee_name FROM transfer_jobs WHERE day = ? AND +state = 'auto_done'").all('2026-12-26').map(r => r.detail).join();
    assert.match(plan, /transfer_jobs_day/);
  } finally { await t.close(); }
});

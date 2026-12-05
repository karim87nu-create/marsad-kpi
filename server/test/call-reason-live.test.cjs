'use strict';
// Karim 12-05: the employee records the reason of each finished call; a break waits until every finished call has one.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('call reasons live: pending list, reason events, break gate, corrections, admin switch, per-employee numbers', async () => {
  const t = await start();
  try {
    const admin = await t.admin(), e = await t.employee(admin), s = await t.session();
    const dev = (m, p, b) => t.device(s.token, m, p, b);
    await t.event(s.token, 'heartbeat', { state: 'ready' });
    const call = async (id, secs, phone = '01012345678') => {
      await t.event(s.token, 'agentlinked', { callId: id, phone, state: 'on_call' });
      t.advance(secs * 1000);
      await t.event(s.token, 'agentunlinked', { callId: id, phone, state: 'ready', durationSeconds: secs });
    };
    await call('1001', 40); await call('1002', 2); await call('1003', 75);
    let r = (await dev('GET', '/api/session/call-reasons')).body;
    assert.equal(r.required, true); assert.ok(r.reasons.length >= 10);
    assert.deepEqual(r.pending.map(x => x.callId), ['1001', '1003'], 'a 2-second call needs no reason');
    assert.equal(r.pending[0].phoneEnd, '5678');
    // The break waits.
    let b = await dev('POST', '/api/break-requests', { action: 'regular_start' });
    assert.equal(b.status, 409); assert.equal(b.body.error, 'call_reasons_pending');
    // A reason event; a wrong reason or a missing detail is refused; the same event twice is stored once.
    assert.equal((await t.event(s.token, 'call_reason', { callId: '1001', phone: '01012345678', payload: { reasonKey: 'nope' } })).status, 400);
    assert.equal((await t.event(s.token, 'call_reason', { callId: '1001', payload: { reasonKey: 'out_zone' } })).status, 400);
    const ok = await t.event(s.token, 'call_reason', { callId: '1001', eventKey: 'k1', payload: { reasonKey: 'out_zone', detail: 'اكتوبر' } });
    assert.equal(ok.status, 200);
    assert.equal((await t.event(s.token, 'call_reason', { callId: '1001', eventKey: 'k1', payload: { reasonKey: 'out_zone', detail: 'اكتوبر' } })).body.duplicate, true);
    assert.equal((await dev('GET', '/api/session/call-reasons')).body.pending.length, 1);
    // The latest reason of a call wins (a correction).
    await t.event(s.token, 'call_reason', { callId: '1003', payload: { reasonKey: 'order_nasr' } });
    await t.event(s.token, 'call_reason', { callId: '1003', payload: { reasonKey: 'order_tagamoa' } });
    assert.equal((await dev('GET', '/api/session/call-reasons')).body.pending.length, 0);
    b = await dev('POST', '/api/break-requests', { action: 'regular_start' });
    assert.equal(b.status, 200);
    const g = (await admin('GET', '/api/call-reasons?from=2026-10-22&to=2026-10-22')).body;
    assert.equal(g.total, 2);
    assert.equal(g.reasons.find(x => x.reason === 'أوردر').branch, 'التجمع');
    assert.deepEqual(g.zones, [{ area: 'اكتوبر', n: 1 }]);
    const p = g.people.find(x => x.id === e.id);
    assert.deepEqual([p.tagged, p.calls, p.orders, p.zone], [2, 2, 1, 1]);
    // The admin can switch the rule off: no gate.
    await t.event(s.token, 'break_end', { state: 'ready' }).catch(() => {});
    await call('1004', 30);
    assert.equal((await admin('PUT', '/api/call-reasons/setting', { required: false })).status, 200);
    assert.equal((await dev('GET', '/api/session/call-reasons')).body.required, false);
    assert.equal(await t.app.callReasonsPending(e.id, t.clock.now), 0);
    assert.equal((await t.call('PUT', '/api/call-reasons/setting', { body: { required: true } })).status, 401);
  } finally { await t.close?.(); }
});

test('report includes 0% staff and pages missing call details, without imported rows or phone disclosure', async () => {
  const { cairoToUtc } = require('../src/time.js');
  const t = await start();
  try {
    const admin = await t.admin();
    const a = await t.employee(admin);
    const b = await t.employee(admin, { name: 'Agent B', code: 'E2', pin: '5678' });
    const raw = t.app.db.raw;
    const end = raw.prepare("INSERT INTO events (session_id, employee_id, event_key, event_type, occurred_at, received_at, call_id, duration_seconds, phone, extension) VALUES (?, ?, ?, 'agentunlinked', ?, ?, ?, ?, ?, '101')");
    const at = cairoToUtc(2026, 10, 23, 8, 59, 0);
    const put = (id, key, call, seconds, when=at) => end.run(id, id, key, when, when, call, seconds, '01012345678');
    put(a.id, 'a-end', 'shared', 12);
    put(b.id, 'b-end', 'shared', 17);
    put(b.id, 'b-end-retry', 'shared', 17);
    put(b.id, 'short', 'short', 2);
    put(b.id, 'next-day', 'next-day', 8, at + 60000);
    for (let n = 0; n < 100; n++) put(b.id, 'end-' + n, String(n), 20);
    const add = raw.prepare('INSERT INTO call_reasons (day, reason, ext_key, created_at, employee_id, call_id, source) VALUES (?, ?, ?, ?, ?, ?, ?)');
    add.run('2026-10-23', 'أوردر', 'e|' + a.id + '|shared', at + 60001, a.id, 'shared', 'live');
    add.run('2026-10-22', 'رقم خطأ', 'imported', at, null, null, null);
    const q = '?from=2026-10-22&to=2026-10-22';
    const report = await admin('GET', '/api/call-reasons' + q);
    assert.equal(report.status, 200);
    assert.equal(report.body.total, 1, 'the historic breakdown still uses the reason day');
    assert.deepEqual(report.body.liveCoverage, { calls: 102, tagged: 1, missing: 101 });
    assert.deepEqual(report.body.people.map(x => [x.id, x.calls, x.tagged, x.missing]), [[b.id, 101, 0, 101], [a.id, 1, 1, 0]]);
    const route = '/api/call-reasons/missing' + q;
    assert.equal((await t.call('GET', route)).status, 401);
    assert.equal((await admin('GET', route + '&employee=nope')).status, 400);
    const first = (await admin('GET', route + '&employee=' + b.id)).body;
    assert.equal(first.rows.length, 100);
    assert.deepEqual(first.rows[0], { employeeId: b.id, name: 'Agent B', day: '2026-10-22', endedAt: at, seconds: 17, extension: '101', phoneEnd: '5678' });
    assert.ok(!JSON.stringify(first).includes('01012345678'));
    const second = (await admin('GET', route + '&employee=' + b.id + '&cursor=' + first.nextCursor)).body;
    assert.equal(second.rows.length, 1);
    assert.equal(second.nextCursor, null);
    assert.deepEqual((await admin('GET', route + '&employee=' + a.id)).body.rows, []);
  } finally { await t.close(); }
});

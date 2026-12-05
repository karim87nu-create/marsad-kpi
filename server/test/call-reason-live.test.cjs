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

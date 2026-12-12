const test = require('node:test'), assert = require('node:assert/strict');
test('missed calls get a cause, staffing follows Erlang C, order delays and review picks are found', async () => {
  const m = await import('../src/call-insights.js'), { phoneHash } = await import('../src/call-traces.js');
  const T = o => ({ u: 'x', who: phoneHash('01001112222'), at: 1e12, ext: '', by: 'abandoned', rang: [], team: { available: 0, onCall: 0, onBreak: 0, out: 3, other: 0 }, gave: 30, refused: 0, declined: 0, ...o });
  assert.equal(m.missCause(T({ gave: 3 })), 'quick'); assert.equal(m.missCause(T({})), 'nobody');
  assert.equal(m.missCause(T({ team: { available: 0, onCall: 2, onBreak: 0 } })), 'busy'); assert.equal(m.missCause(T({ team: { available: 0, onCall: 0, onBreak: 2 } })), 'breaks');
  assert.equal(m.missCause(T({ team: { available: 1, onCall: 0, onBreak: 0 }, rang: ['4344'] })), 'ringedNoAnswer'); assert.equal(m.missCause(T({ team: { available: 1, onCall: 0, onBreak: 0 } })), 'freeNotRung');
  const s = m.summarizeMisses([T({}), T({ gave: 2 }), T({ ext: '1', by: 'agent' })]); assert.equal(s.missed, 2); assert.equal(s.causes.length, 2);
  assert.equal(m.agentsNeeded(40, 180), 7); assert.equal(m.agentsNeeded(0, 180), 0);
  const st = m.staffing({ records: [{ startMs: 1000, status: 'Success', durationSeconds: 120 }], sessions: [{ from: 0, to: 1800000 }], breaks: [{ from: 0, to: 900000 }], from: 0, to: 1800000 });
  assert.equal(st.slots.length, 1); assert.equal(st.slots[0].have, 0.5); assert.ok(st.slots[0].need >= 1);
  const order = { who: T({}).who, createdAt: 1e12 - 2 * 3600000, deliveredAt: null, branch: 'التجمع', cancelled: false };
  const c = m.callCauses([T({})], [order], { lateMin: 60 }); assert.equal(c.late, 1); assert.equal(c.branches[0].branch, 'التجمع');
  assert.equal(m.callCauses([T({})], [{ ...order, cancelled: true }]).cancelled, 1);
  const picks = m.qaPicks([T({ ext: '4338', by: 'agent', talk: 5, ringMs: 20000, u: 'a' }), T({ ext: '4338', by: 'caller', talk: 90, u: 'b', who: 'z' })], { names: { 4338: 'Ali' } });
  assert.equal(picks.length, 1); assert.equal(picks[0].u, 'a'); assert.ok(picks[0].why.length >= 2);
});
test('trace keeps how long a caller waited before giving up', async () => {
  const { cleanTrace } = await import('../src/call-traces.js');
  const t = cleanTrace({ call: { uniqueid: '9', queue: '7671 · Orders', enteredAt: '2026-12-12 00:51:51', endedBy: 'abandoned', answeredBy: '' }, steps: [{ kind: 'abandon', dur: '1m 5s' }], team: [] });
  assert.equal(t.gave, 65);
});

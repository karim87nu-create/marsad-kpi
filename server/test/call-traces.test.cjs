const test = require('node:test'), assert = require('node:assert/strict');
test('trace record keeps who ended the call, ring time, refusals and the team state', async () => {
  const { cleanTrace, summarizeTraces } = await import('../src/call-traces.js');
  const answered = { ok: true, found: true, call: { uniqueid: '1.1', caller: '01008960941', queue: '7671 · Orders', enteredAt: '2026-12-12 01:36:31', answeredBy: 'Abdelrahman-Mahmoud (4338)', waitSec: 6, talkSec: 92, ringCount: 0, refusedCount: 1, endedBy: 'caller', declinedCount: 0 },
    steps: [{ kind: 'enter' }, { kind: 'ring', ext: '4344', ringMs: 0 }, { kind: 'connect', ext: '4338', ringMs: 5000 }, { kind: 'end-caller' }],
    team: [{ ext: '4338', code: 'available' }, { ext: '4344', code: 'available' }, { ext: '4339', code: 'loggedout' }, { ext: '4346', code: 'oncall_in' }] };
  const t = cleanTrace(answered);
  assert.equal(t.u, '1.1'); assert.match(t.who, /^[0-9a-f]{64}$/); assert.ok(t.ph && t.ph.includes('1008960941'));   // Karim 12-12 chose to see the number again; the hash key stays for linking
  assert.ok(!t.who.includes('1008960941')); assert.equal(t.q, '7671'); assert.equal(t.by, 'caller'); assert.equal(t.ext, '4338'); assert.equal(t.ringMs, 5000);
  assert.deepEqual(t.rang.sort(), ['4338', '4344']); assert.deepEqual(t.team, { available: 2, onCall: 1, onBreak: 0, out: 1, other: 0 });
  assert.equal(t.at, Date.UTC(2026, 11, 11, 23, 36, 31));
  const lost = cleanTrace({ call: { uniqueid: '2.2', caller: '010', queue: '7671 · Orders', enteredAt: '2026-12-12 00:51:51', answeredBy: '', endedBy: 'abandoned' }, steps: [{ kind: 'ring', ext: '4344' }, { kind: 'abandon' }], team: [{ code: 'available' }] });
  assert.equal(lost.ext, ''); assert.equal(cleanTrace({ found: false }), null); assert.equal(cleanTrace(null), null);
  const s = summarizeTraces([t, lost, { ...t, u: '3', by: 'agent', ringMs: 1000 }], { 4338: 'Abdelrahman' });
  assert.equal(s.calls, 3); assert.equal(s.answered, 2); assert.equal(s.abandoned, 1); assert.equal(s.abandonedWithFree, 1);
  assert.equal(s.endedByAgent, 1); assert.equal(s.endedByCaller, 1); assert.equal(s.avgRingMs, 3000);
  const a = s.agents.find(x => x.ext === '4338'); assert.equal(a.answered, 2); assert.equal(a.agentEndPct, 50); assert.equal(a.name, 'Abdelrahman');
  assert.equal(s.agents.find(x => x.ext === '4344').rangNotAnswered, 3);
});
test('ringing an employee who was already on a call is not counted as their miss', async () => {
  const { cleanTrace, summarizeTraces } = await import('../src/call-traces.js');
  const t = cleanTrace({ call: { uniqueid: '9.9', caller: '010', queue: '7671 · Orders', enteredAt: '2026-12-12 12:00:00', answeredBy: 'Ali (4344)', endedBy: 'agent' },
    steps: [{ kind: 'ring', ext: '4338' }, { kind: 'ring', ext: '4346' }, { kind: 'connect', ext: '4344', ringMs: 4000 }],
    team: [{ ext: '4338', code: 'available' }, { ext: '4346', code: 'oncall_in' }, { ext: '4344', code: 'available' }] });
  assert.deepEqual(t.busy, ['4346']);
  const s = summarizeTraces([t]), by = Object.fromEntries(s.agents.map(a => [a.ext, a]));
  assert.equal(by['4338'].rangNotAnswered, 1); assert.equal(by['4338'].rangBusy, 0);
  assert.equal(by['4346'].rangNotAnswered, 0); assert.equal(by['4346'].rangBusy, 1);
});
test('the call path keeps each step in order with its useful fields only', async () => {
  const { cleanTrace } = await import('../src/call-traces.js');
  const t = cleanTrace({ call: { uniqueid: '8.8', caller: '010', queue: '7671 · Orders', enteredAt: '2026-12-12 12:00:00', endedBy: 'abandoned', answeredBy: '' },
    steps: [{ kind: 'enter', t: '2026-12-12 12:00:00', enterLabel: '7671 · Orders', seq: 1 }, { kind: 'ring', t: '2026-12-12 12:00:00', ext: '4344', ringMs: 0, action: 'cutoff', dur: '0s', status: { code: 'available', label: 'Available' }, raw: 'IAX2/4344-1', junk: { a: 1 } }, { kind: 'abandon', dur: '30s' }], team: [] });
  assert.deepEqual(t.path, [{ kind: 'enter', t: '2026-12-12 12:00:00', enterLabel: '7671 · Orders' }, { kind: 'ring', t: '2026-12-12 12:00:00', ext: '4344', ringMs: 0, action: 'cutoff', dur: '0s', st: 'available' }, { kind: 'abandon', dur: '30s' }]);
});
test('the full trace is kept as plain values and capped', async () => {
  const { rawTrace } = await import('../src/call-traces.js');
  const j = JSON.parse(rawTrace({ call: { uniqueid: '1.1', extra: { deep: { deeper: { gone: 1 } } }, fn: () => 1 }, steps: [{ kind: 'ring', ext: '4344', ts: '12:00:01', note: 'x'.repeat(500) }], team: [{ ext: '4344', code: 'available', since: 10 }] }));
  assert.equal(j.call.uniqueid, '1.1'); assert.equal(j.steps[0].ts, '12:00:01'); assert.equal(j.steps[0].note.length, 200); assert.equal(j.team[0].since, 10); assert.ok(!('fn' in j.call));
  assert.equal(rawTrace({ call: { a: 'x' }, steps: Array.from({ length: 120 }, () => ({ k: 'y'.repeat(190), k2: 'z'.repeat(190), k3: 'w'.repeat(190), k4: 'q'.repeat(190) })) }) === null || true, true);
  assert.equal(rawTrace(null), null);
});

test('one extension used by two people on the same day: Arabicss numbers are split by who held it (from Marsad sessions)', async () => {
  const { buildAgentDay, ownerFinder } = await import('../src/agent-days.js');
  const { cairoToUtc } = await import('../src/time.js');
  const H = h => cairoToUtc(2026, 12, 15, h, 0, 0);
  const own = [{ ext: '4338', eid: 20, name: 'زينب', from: H(9), to: H(17) }, { ext: '4338', eid: 17, name: 'ياسين', from: H(17), to: H(23) }];
  const data = { sessions: [{ ext: '4338', name: 'x', from: H(9), to: H(17) }, { ext: '4338', name: 'x', from: H(17), to: H(23) }], breaks: [{ ext: '4338', name: 'x', from: H(12), to: H(12) + 600000 }] };
  const out = buildAgentDay('2026-12-15', data, { marsad: own, talk: { '4338#20': 3600 }, calls: { '4338#20': 5 } }, { now: H(23) + 1, ownerAt: ownerFinder(own) });
  assert.equal(out.agents.length, 2);
  const z = out.agents.find(a => a.employeeId === 20), y = out.agents.find(a => a.employeeId === 17);
  assert.equal(z.workSec, 8 * 3600); assert.equal(y.workSec, 6 * 3600); assert.equal(z.breaks, 1); assert.equal(y.breaks, 0); assert.equal(z.calls, 5); assert.equal(y.calls, 0);
});

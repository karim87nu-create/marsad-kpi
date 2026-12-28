const test = require('node:test'), assert = require('node:assert/strict');
test('missed calls get a cause and order delays are found', async () => {
  const m = await import('../src/call-insights.js'), { phoneHash } = await import('../src/call-traces.js');
  const T = o => ({ u: 'x', who: phoneHash('01001112222'), at: 1e12 + 43200000, ext: '', by: 'abandoned', rang: [], team: { available: 0, onCall: 0, onBreak: 0, out: 3, other: 0 }, gave: 30, refused: 0, declined: 0, ...o });
  assert.equal(m.missCause(T({ gave: 3 })), 'quick'); assert.equal(m.missCause(T({})), 'nobody');
  assert.equal(m.missCause(T({ team: { available: 0, onCall: 2, onBreak: 0 } })), 'busy'); assert.equal(m.missCause(T({ team: { available: 0, onCall: 0, onBreak: 2 } })), 'breaks');
  assert.equal(m.missCause(T({ team: { available: 1, onCall: 0, onBreak: 0 }, rang: ['4344'] })), 'ringedNoAnswer'); assert.equal(m.missCause(T({ team: { available: 1, onCall: 0, onBreak: 0 } })), 'freeNotRung');
  const s = m.summarizeMisses([T({}), T({ gave: 2 }), T({ ext: '1', by: 'agent' })]); assert.equal(s.missed, 2); assert.equal(s.causes.length, 2);
  const order = { who: T({}).who, createdAt: 1e12 - 2 * 3600000, deliveredAt: null, branch: 'التجمع', cancelled: false };
  const c = m.callCauses([T({})], [order], { lateMin: 60 }); assert.equal(c.late, 1); assert.equal(c.branches[0].branch, 'التجمع');
  assert.equal(m.callCauses([T({})], [{ ...order, cancelled: true }]).cancelled, 1);
});
test('trace keeps how long a caller waited before giving up', async () => {
  const { cleanTrace } = await import('../src/call-traces.js');
  const t = cleanTrace({ call: { uniqueid: '9', queue: '7671 · Orders', enteredAt: '2026-12-12 00:51:51', endedBy: 'abandoned', answeredBy: '' }, steps: [{ kind: 'abandon', dur: '1m 5s' }], team: [] });
  assert.equal(t.gave, 65);
});
test('a lost call someone refused is counted as a refusal, not as missed', async () => {
  const m = await import('../src/call-insights.js');
  const base = { ext: '', by: 'abandoned', gave: 30, team: { available: 1, onCall: 0, onBreak: 0 } };
  const r = m.summarizeMisses([{ ...base, refused: 1, rang: ['4344'] }, { ...base, rang: ['4344'] }, { ...base }]);
  assert.equal(r.lost, 3); assert.equal(r.refused, 1); assert.equal(r.missed, 2);
});
test('lost calls list shows who each call rang at', async () => {
  const m = await import('../src/call-insights.js');
  const l = m.lostCalls([{ ext: '', by: 'abandoned', gave: 30, at: 1e12 + 43200000, rang: ['4344', '4346'], busy: ['4346'], refused: 1, team: { available: 1 } }], { 4344: 'Ali' });
  assert.equal(l.length, 1); assert.equal(l[0].kind, 'refused'); assert.deepEqual(l[0].rang, [{ ext: '4344', name: 'Ali', busy: false }, { ext: '4346', name: '', busy: true }]);
});
test('a lost call outside opening hours is after-hours, not an employee absence', async () => {
  const m = await import('../src/call-insights.js'), { cairoToUtc } = await import('../src/time.js');
  const night = cairoToUtc(2026, 12, 12, 5, 0, 0), day = cairoToUtc(2026, 12, 12, 15, 0, 0);
  assert.equal(m.missCause({ ext: '', by: 'abandoned', gave: 60, at: night, team: {} }), 'afterHours');
  assert.equal(m.missCause({ ext: '', by: 'abandoned', gave: 60, at: day, team: {} }), 'nobody');
});
test('each lost call says who closed the line and how sure the cause is', async () => {
  const m = await import('../src/call-insights.js'), at = 1e12 + 43200000;
  const l = m.lostCalls([{ ext: '', by: 'abandoned', gave: 30, at, rang: ['4344'], refused: 1, team: { available: 1 } }, { ext: '', by: '', gave: 40, at, rang: [], path: [{ kind: 'abandon' }], team: { available: 1 } }, { ext: '', by: 'other', gave: 40, at, rang: [], team: { onBreak: 1 } }]);
  const by = k => l.find(x => x.cause === k);
  assert.equal(by('refused').sure, 'sure'); assert.equal(by('refused').endedBy.key, 'caller');
  assert.equal(by('freeNotRung').sure, 'team'); assert.equal(by('freeNotRung').endedBy.key, 'caller');
  assert.equal(by('breaks').endedBy.key, 'system');
  assert.ok(m.summarizeMisses([{ ext: '', by: 'abandoned', gave: 30, at, rang: ['1'], team: { available: 1 } }]).causes[0].sureLabel);
});
test('lost calls are cross-checked against the roster and Marsad sessions', async () => {
  const m = await import('../src/call-insights.js'), { cairoToUtc } = await import('../src/time.js');
  const at = cairoToUtc(2026, 12, 12, 15, 0, 0), day = '2026-12-12';
  const lost = [{ at, cause: 'nobody', sure: 'team', team: {} }, { at, cause: 'freeNotRung', sure: 'team', team: { available: 1 } }];
  const absent = m.corroborate(lost, { day, roster: [{ start: '12:00', end: '20:00', off: 0 }], sessions: [] });
  assert.equal(absent[0].sure, 'both'); assert.match(absent[0].cross.note, /غياب/); assert.equal(absent[1].sure, 'clash');
  const none = m.corroborate(lost, { day, roster: [], sessions: [{ from: at - 1000, to: at + 1000 }] });
  assert.equal(none[0].sure, 'clash'); assert.equal(none[1].sure, 'both');
  assert.equal(m.corroborate([{ at, cause: 'nobody', sure: 'team', team: {} }], { day, roster: [{ start: '12:00', end: '20:00', off: 1 }], sessions: [] })[0].cross.scheduled, 0);
});
test('a call that rang a free employee and was answered by someone else is listed as refused; busy ones are not', async () => {
  const m = await import('../src/call-insights.js');
  const base = { u: 'a', at: 1e12 + 43200000, by: 'caller', team: { available: 2, onCall: 0, onBreak: 0, out: 0, other: 0 }, refused: 0, declined: 0, path: [] };
  const free = { ...base, ext: '2', rang: ['1', '2'], busy: [] }, busy = { ...base, u: 'b', ext: '2', rang: ['1', '2'], busy: ['1'] }, mine = { ...base, u: 'c', ext: '1', rang: ['1'], busy: [] };
  const l = m.lostCalls([free, busy, mine], { 2: 'منى' });
  assert.equal(l.length, 1); assert.equal(l[0].kind, 'refused'); assert.equal(l[0].cause, 'passedOn'); assert.equal(l[0].answeredBy.name, 'منى');
  assert.equal(m.summarizeMisses([free, busy, mine]).passedOn, 1); assert.equal(m.summarizeMisses([free, busy, mine]).refused, 0);
});
test('names on a call follow who held the shared extension at that moment', async () => {
  const m = await import('../src/call-insights.js');
  const t = { u: 'a', at: 1000, ext: '', by: 'abandoned', rang: ['4338'], busy: [], team: { available: 1 }, gave: 30, refused: 1, declined: 0, path: [{ kind: 'ring', ext: '4338' }] };
  const l = m.lostCalls([t], { 4338: 'ياسين' }, { nameAt: (e, at) => (at < 2000 ? 'زينب' : 'ياسين') });
  assert.equal(l[0].rang[0].name, 'زينب'); assert.equal(l[0].path[0].name, 'زينب');
});

test('a call whose rung employees were all on calls at each ring is not a refusal, even if the team snapshot says otherwise (Karim 12-16)', async () => {
  const { passedOn } = await import('../src/call-insights.js');
  const path = [{ kind: 'ring', ext: '11', st: 'oncall_in' }, { kind: 'ring', ext: '12', st: 'oncall_out' }, { kind: 'connect', ext: '13' }];
  assert.equal(passedOn({ ext: '13', rang: ['11', '12', '13'], busy: [], path }), false);
  assert.equal(passedOn({ ext: '13', rang: ['11', '12', '13'], busy: ['11', '12'], path: [{ kind: 'ring', ext: '11', st: 'available' }, ...path.slice(1)] }), true, 'free at his ring');
});

test('Arabicss counted a refusal but every employee rung was on a call: the call is missed (busy), not a refusal (Karim 12-18)', async () => {
  const m = await import('../src/call-insights.js');
  const base = { ext: '', by: 'abandoned', gave: 120, at: 1e12 + 43200000, refused: 1, team: { available: 0, onCall: 2 } };
  const path = [{ kind: 'ring', ext: '11', st: 'oncall_in' }, { kind: 'ring', ext: '12', st: 'oncall_out' }];
  const l = m.lostCalls([{ ...base, rang: ['11', '12'], path }, { ...base, rang: ['11', '12'], path: [{ kind: 'ring', ext: '11', st: 'available' }, path[1]] }]);
  assert.equal(l.length, 2);
  const by = u => l.find(x => x.path.some(p => p.st === u));
  assert.equal(l.filter(x => x.kind === 'missed').length, 1); assert.equal(l.filter(x => x.kind === 'refused').length, 1);
  assert.equal(l.find(x => x.kind === 'missed').cause, 'busy');
});

test('two calls reached one phone at the same moment: she answered one, the other is not her refusal (May, 28-12 15:49:45)', async () => {
  const { cleanTrace, linkRings, summarizeTraces, callPaths } = await import('../src/call-traces.js'), m = await import('../src/call-insights.js');
  const mk = (u, caller, enteredAt, answeredBy, talkSec, steps) => cleanTrace({ call: { uniqueid: u, caller, queue: '7671 · Orders', enteredAt, answeredBy, talkSec, endedBy: 'agent', refusedCount: answeredBy.includes('4340') ? 1 : 0 }, steps, team: [{ ext: '4346', code: 'available' }, { ext: '4340', code: 'available' }] });
  const lost = mk('1.1', '01001112222', '2026-12-28 15:49:44', 'Malak (4340)', 99, [{ kind: 'enter', t: '2026-12-28 15:49:44' }, { kind: 'ring', t: '2026-12-28 15:49:45', ext: '4346', action: 'reject', status: { code: 'available' } }, { kind: 'connect', t: '2026-12-28 15:49:49', ext: '4340', ringMs: 4000 }]);
  const taken = mk('1.2', '01500177552', '2026-12-28 15:49:42', 'May (4346)', 41, [{ kind: 'enter', t: '2026-12-28 15:49:42' }, { kind: 'connect', t: '2026-12-28 15:49:46', ext: '4346', ringMs: 3000 }]);
  const both = linkRings([lost, taken]), names = { 4346: 'مي', 4340: 'ملك' };
  const l = m.lostCalls(both, names);
  assert.equal(l.length, 1); assert.equal(l[0].kind, 'two'); assert.equal(l[0].ph, '01001112222'); assert.equal(l[0].path[1].other.ph, '01500177552'); assert.equal(l[0].path[1].other.talking, false);
  assert.equal(m.summarizeMisses(both).passedOn, 0);
  const may = summarizeTraces(both).agents.find(a => a.ext === '4346'); assert.equal(may.rangNotAnswered, 0); assert.equal(may.rangBusy, 1);
  const p = callPaths(both, e => names[e]).find(x => x.ext === '4346'); assert.equal(p.p, '1500177552'); assert.deepEqual(p.also, [{ ph: '01001112222', to: 'ملك' }]);
  assert.equal(lost.path[1].other, undefined, 'the stored records are not changed');
  // Her other call came a minute later: nothing explains the refusal, it stays hers, and what she took next is said.
  const later = linkRings([lost, mk('1.3', '01500177552', '2026-12-28 15:50:40', 'May (4346)', 41, [{ kind: 'connect', t: '2026-12-28 15:50:46', ext: '4346', ringMs: 3000 }])]), x = m.lostCalls(later, names)[0];
  assert.equal(x.kind, 'refused'); assert.equal(x.path[1].other, undefined); assert.equal(x.path[1].next.ph, '01500177552');
});
test('a lost call says what became of the customer', async () => {
  const m = await import('../src/call-insights.js'), at = Date.UTC(2026, 11, 28, 12), base = { who: 'h', by: 'abandoned', ext: '', gave: 20, rang: [], team: { available: 1 } };
  const l = m.lostCalls([{ ...base, u: 'a', at }, { ...base, u: 'b', at: at + 60000 }, { u: 'c', who: 'h', at: at + 120000, ext: '5', by: 'agent', wait: 3, rang: ['5'] }], { 5: 'منه' });
  const a = l.find(x => x.u === 'a').after; assert.equal(a.name, 'منه'); assert.equal(a.tries, 1); assert.equal(a.answeredAt, at + 123000);
});

test('an employee who answers and hangs up within the set seconds is listed, with what became of the customer', async () => {
  const m = await import('../src/call-insights.js'), { summarizeTraces } = await import('../src/call-traces.js'), at = Date.UTC(2026, 11, 28, 12);
  const t = o => ({ u: 'a', who: 'h', ph: '01001112222', at, ext: '4346', by: 'agent', talk: 4, wait: 3, rang: ['4346'], team: { available: 1 }, path: [{ kind: 'connect', ext: '4346' }], ...o });
  const day = [t({}), t({ u: 'b', who: 'x', talk: 11 }), t({ u: 'c', who: 'y', by: 'caller' }), t({ u: 'd', who: 'z', talk: null }), t({ u: 'e', at: at + 60000, ext: '4340', talk: 90, rang: ['4340'] })], o = { hangSec: 10 };
  const l = m.lostCalls(day, { 4340: 'ملك' }, o); assert.deepEqual(l.map(x => x.u), ['a']); assert.equal(l[0].kind, 'hung'); assert.equal(l[0].after.name, 'ملك');
  assert.equal(m.summarizeMisses(day, o).hung, 1); assert.equal(m.summarizeMisses(day, o).missed, 0); assert.equal(m.lostCalls(day, {}, { hangSec: 0 }).length, 0);
  assert.equal(summarizeTraces(day, {}, () => null, o).agents.find(a => a.ext === '4346').hung, 1);
  assert.equal(m.lostCalls([t({ rang: ['4344', '4346'], path: [{ kind: 'ring', ext: '4344', st: 'available' }, { kind: 'connect', ext: '4346' }] })], {}, o)[0].kind, 'refused', 'the refusal before it is still shown'); 
});

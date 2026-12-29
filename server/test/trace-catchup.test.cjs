'use strict';
// Karim 12-29: the supervisor's PC opened late fills the calls and logins of the days it was closed.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../../extension-3/background.js'), 'utf8');
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return src.slice(i, j); };
function make({ now, log, found, agents }) {
  const st = {}, posts = [], asked = [], env = {
    store: { get: async (k, d) => k === 'collector' ? { t: 1 } : st[k] ?? d, set: async (k, v) => { st[k] = structuredClone(v); } }, COLLECTOR: 'collector', IVR_ROOT: 'x/',
    cairoDate: (ms = now()) => new Date(ms).toISOString().slice(0, 10), cairoHour: () => new Date(now()).getUTCHours(), setState: s => { env.state = { ...env.state, ...s }; }, state: {},
    nextDate: d => new Date(Date.parse(d + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10), secOfDay: v => { const m = /(\d\d):(\d\d):(\d\d)$/.exec(v || ''); return m ? m[1] * 3600 + m[2] * 60 + +m[3] : null; },
    scanRows: x => JSON.parse(x), setTimeout: f => f(), Date: class extends Date { static now() { return now(); } },
    collectorPost: async b => { posts.push(b); return b.action === 'trace_missing' ? { missing: b.ids.filter(i => !posts.some(p => p.action === 'traces' && p.items.some(x => x.call === i))) } : {}; },
    newGet: async p => { const q = new URLSearchParams(p.split('?')[1]); if (q.get('action') === 'trace') { const id = q.get('uniqueid'); asked.push(id); return { text: JSON.stringify(found(id) ? { ok: true, found: true, call: id, steps: [] } : { ok: true, found: false }) }; }
      return { text: p.startsWith('agent') ? JSON.stringify(agents(q)) : JSON.stringify(log(q.get('from'))) }; } };
  const body = cut('const PAST_DONE', '// Arabicss\'s «Missed Follow-up»') + cut('let traceBusy', 'let lastStatusSent') + '\nreturn { collectTraces, catchUpAgents, pastDays, error: () => state.traceError };';
  return { ...new Function(...Object.keys(env), body)(...Object.values(env)), st, posts, asked, env };
}
test('a PC opened at 18:00 completes yesterday, gives up quickly on what Arabicss dropped, and asks for a finished day once', async () => {
  const now = () => Date.UTC(2026, 11, 29, 18), at = (d, i) => (Date.parse(d + 'T10:00:00Z') / 1000 + i * 60) + '.' + i;
  const n = { '2026-12-29': 20, '2026-12-28': 150, '2026-12-27': 100, '2026-12-26': 100, '2026-12-25': 100 };
  const t = make({ now, log: d => Array.from({ length: n[d] || 0 }, (_, i) => ({ uniqueid: at(d, i), enterFull: d + ' 10:00:00' })), found: id => parseFloat(id) >= parseFloat(at('2026-12-27', 90)) });
  for (let i = 0; i < 12; i++) await t.collectTraces();
  assert.equal(t.env.state.traceError, null);
  const got = d => t.posts.filter(p => p.action === 'traces' && p.date === d).reduce((s, p) => s + p.items.length, 0);
  assert.deepEqual([got('2026-12-29'), got('2026-12-28'), got('2026-12-27'), got('2026-12-26')], [20, 150, 10, 0]);
  assert.ok(t.asked.length <= 20 + 150 + 10 + 3 * 50, 'the dropped part is not asked call by call: ' + t.asked.length);
  assert.deepEqual(Object.keys(t.st.pastDone).sort(), ['24', '25', '26', '27', '28'].map(d => 'traces|2026-12-' + d));
  const pages = t.posts.length; await t.collectTraces(); assert.equal(t.posts.length, pages + 1, 'only today is read again');
});
test('a past business day\'s logins: its own rows and the next date before 09:00, one day a round, never an empty overwrite', async () => {
  const t = make({ now: () => Date.UTC(2026, 11, 29, 18), log: () => [], found: () => false, agents: q => q.get('from') === '2026-12-28'
    ? (q.get('view') === 'login' ? [['2026-12-28', 'A', '4340', '09:01:00', '17:00:00'], ['2026-12-29', 'B', '4341', '00:10:00', '02:00:00'], ['2026-12-29', 'A', '4340', '09:05:00', 'ongoing']] : [['2026-12-29', 'A', '4340', 'Break', '14:00:00', '14:10:00']]) : [] });
  const cells = x => JSON.parse(x);
  await t.catchUpAgents(cells); await t.catchUpAgents(cells);
  assert.deepEqual(t.posts.map(p => [p.date, p.sessions.map(s => s[1] + s[3]), p.breaks.length]), [['2026-12-28', ['434009:01:00', '434100:10:00'], 0]]);
  assert.deepEqual(Object.keys(t.st.pastDone), ['agents|2026-12-28', 'agents|2026-12-27']);
});

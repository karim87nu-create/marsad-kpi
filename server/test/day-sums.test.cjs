'use strict';
const test = require('node:test'), assert = require('node:assert');
const { start } = require('./helpers.cjs');

const HEAD = ['Queue', 'Agent', 'Call Date', 'Start Time', 'End Time', 'Duration', 'Wait Time', 'Phone', 'Status'];
const call = (d, at, wait, ok, phone = '01000000001') => ['101', ok ? 'Agent 101' : '', d, at, at, ok ? '00:01:00' : '00:00:00', '00:00:' + wait, phone, ok ? 'Success' : 'Abandoned'];
async function log(t, d, rows, id) {
  const raw = t.app.db.raw;
  raw.prepare('INSERT INTO history_reports (id, date, imported_at, source, verified_total, expected_count, header, fingerprint) VALUES (?,?,?,?,1,?,?,?)').run(id, d, t.clock.now, 'collector', rows.length, JSON.stringify(HEAD), 'f' + id);
  rows.forEach((r, i) => raw.prepare('INSERT INTO history_calls (report_id, idx, raw) VALUES (?,?,?)').run(id, i, JSON.stringify(r)));
}
async function setup() {
  const { cairoToUtc, addDays } = await import('../src/time.js');
  const t = await start({ at: cairoToUtc(2026, 10, 25, 12, 0, 0) });
  for (let i = 0; i < 12; i++) { const d = addDays('2026-10-14', i); await log(t, d, [call(d, '12:00:00', '05', true), call(d, '13:00:00', '15', true), call(d, '14:00:00', '30', false)], i + 1); }
  return t;
}

test('a period adds the kept days: the same numbers, one row a day kept, and the running days are not kept', async () => {
  const t = await setup(), a = await t.admin();
  const r = (await a('GET', '/api/day?from=2026-10-14&to=2026-10-25')).body, rep = r.history.report;
  assert.equal(r.lean, true); assert.equal(r.days, 12); assert.equal(r.calls.length, 0);
  assert.equal(rep.calls, 36); assert.equal(rep.answered, 24); assert.equal(rep.abandoned, 12);
  assert.equal(rep.asa, 10); assert.ok(Math.abs(rep.sla - 100 / 3) < 1e-9); assert.ok(Math.abs(rep.abandonmentRate - 100 / 3) < 1e-9);
  assert.equal(r.history.missed.length, 12); assert.equal(r.history.queues[0].calls, 36);
  const noon = r.slots.filter(s => s.calls); assert.equal(noon.length, 3); assert.equal(noon[0].calls, 12);
  const kept = t.app.db.raw.prepare('SELECT day FROM day_sums ORDER BY day').all().map(x => x.day);
  assert.equal(kept.length, 10); assert.equal(kept.at(-1), '2026-10-23');   // the 24th and the 25th may still change
  const k = (await a('GET', '/api/kpi?from=2026-10-14&to=2026-10-25')).body;
  assert.equal(k.team.calls, 36); assert.equal(k.team.missedCounted, 12);
  await t.close();
});

test('a log that arrives late replaces the kept day', async () => {
  const t = await setup(), a = await t.admin();
  await a('GET', '/api/day?from=2026-10-14&to=2026-10-25');
  t.advance(200000);
  await log(t, '2026-10-16', [call('2026-10-16', '12:00:00', '05', true), call('2026-10-16', '13:00:00', '05', true), call('2026-10-16', '15:00:00', '05', true), call('2026-10-16', '16:00:00', '05', true)], 50);
  const r = (await a('GET', '/api/day?from=2026-10-14&to=2026-10-25')).body.history.report;
  assert.equal(r.calls, 37); assert.equal(r.answered, 26);
  await t.close();
});

test('a comparison with a period not kept yet never starts the work, and long periods say the limit', async () => {
  const t = await setup(), a = await t.admin();
  const n = () => t.app.db.raw.prepare("SELECT COUNT(*) n FROM day_sums WHERE day < '2026-10-17'").get().n;
  assert.deepEqual((await a('GET', '/api/day?from=2026-10-14&to=2026-10-20&ready=1')).body, { notReady: true });
  assert.equal(n(), 0);
  for (const p of ['/api/day', '/api/kpi', '/api/trend', '/api/reports/days']) { const r = await a('GET', p + '?from=2026-07-01&to=2026-10-25'); assert.equal(r.status, 400, p); assert.match(r.body.error, /93/); }
  const rows = (await a('GET', '/api/day?from=2026-10-14&to=2026-10-16&rows=1')).body; assert.ok(Array.isArray(rows.calls) && Array.isArray(rows.states));
  assert.equal((await a('GET', '/api/day?from=2026-10-14&to=2026-10-24&rows=1')).status, 400);
  await t.close();
});

test('at night the missing days are prepared one a minute, never by day', async () => {
  const { cairoToUtc } = await import('../src/time.js');
  const t = await setup(), a = await t.admin(), n = () => t.app.db.raw.prepare('SELECT COUNT(*) n FROM day_sums').get().n, settle = () => new Promise(r => setTimeout(r, 150));
  await a('GET', '/api/employees'); await settle(); const was = n();
  t.clock.now = cairoToUtc(2026, 10, 26, 4, 0, 0);
  await a('GET', '/api/employees'); await settle(); assert.equal(n(), was + 1);
  await a('GET', '/api/employees'); await settle(); assert.equal(n(), was + 1);
  t.advance(61000); await a('GET', '/api/employees'); await settle(); assert.equal(n(), was + 2);
  await t.close();
});

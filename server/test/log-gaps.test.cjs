'use strict';
// Karim 12-29: the log of 12-28 stopped at 6:18 PM and was never completed after the connector was linked again.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { start } = require('./helpers.cjs'), { cairoToUtc } = require('../src/time.js');
test('days whose log stopped early are told to the page and to the supervisor PC; a kept day is worked out again when its log arrives', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 29, 19, 0, 0) });
  try {
    const admin = await t.admin(), raw = t.app.db.raw, put = (date, at) => raw.prepare("INSERT INTO history_reports (date, imported_at, source, verified_total, expected_count, header, fingerprint) VALUES (?,?,'collector',1,0,'[]',?)").run(date, at, date + at);
    put('2026-12-26', cairoToUtc(2026, 12, 27, 1, 0, 0)); put('2026-12-28', cairoToUtc(2026, 12, 28, 18, 18, 0)); put('2026-12-29', t.clock.now);
    const g = (await admin('GET', '/api/log-gaps?from=2026-12-20&to=2026-12-29')).body.gaps;
    assert.deepEqual(g.map(x => [x.day, x.until && x.until.slice(11, 16)]), [['2026-12-27', null], ['2026-12-28', '16:18']]);
    put('2026-12-27', t.clock.now); put('2026-12-28', t.clock.now);
    assert.deepEqual((await admin('GET', '/api/log-gaps?from=2026-12-20&to=2026-12-29')).body.gaps, []);
    raw.prepare('INSERT INTO daily_kpi (day, data, at) VALUES (?,?,?)').run('2026-12-28', JSON.stringify({ calls: { sla: 11 }, orders: { orders: 1 } }), t.clock.now - 3600000);
    const day = async () => (await admin('GET', '/api/trend?from=2026-12-28&to=2026-12-28')).body.days[0].values.sla;
    assert.notEqual(await day(), 11, 'the log came after it was kept');
    raw.prepare('DELETE FROM daily_kpi').run(); raw.prepare('INSERT INTO daily_kpi (day, data, at) VALUES (?,?,?)').run('2026-12-28', JSON.stringify({ calls: { sla: 11 }, orders: { orders: 1 } }), t.clock.now + 1);
    assert.equal(await day(), 11, 'nothing newer: kept');
  } finally { await t.close(); }
});
test('the collector reads the dates Marsad says are missing, newest first, twice at most, and one that fails does not stop the rest', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../../extension-3/background.js'), 'utf8'), i = src.indexOf('const historyGapTries'), j = src.indexOf('// ---------- Arabicss new reports site', i), st = { historyNext: '2026-12-29' }, asked = [];
  const cairo = ms => new Date(ms ?? Date.UTC(2026, 11, 29, 18)).toISOString().slice(0, 10);
  const env = { store: { get: async (k, d) => k === 'c' ? {} : st[k] ?? d, set: async (k, v) => { st[k] = v; } }, COLLECTOR: 'c', HISTORY_NEXT: 'historyNext', setState() {}, cairoDate: cairo, nextDate: d => cairo(Date.parse(d + 'T12:00:00Z') + 864e5), newSiteUp: () => true, newSiteDown(e) { throw e; },
    historyFromNewSite: async d => { asked.push(d); if (d === '2026-12-27') throw Error('x'); return { header: ['a'], rows: [['1']], count: 1 }; }, reports: async () => { throw Error('x'); }, parseHistory() {}, reportStatus() {},
    collectorPost: async b => b.reportDate === '2026-12-29' ? { ok: true, missing: ['2026-12-26', '2026-12-27', '2026-12-28'] } : { ok: true }, Date: class extends Date { static now() { return Date.UTC(2026, 11, 29, 18); } } };
  const run = new Function(...Object.keys(env), src.slice(i, j) + '\nreturn collectHistory;')(...Object.values(env));
  await run(); assert.deepEqual(asked, ['2026-12-29', '2026-12-28', '2026-12-27', '2026-12-26']); assert.equal(st.historyNext, '2026-12-29');
  await run(); await run(); assert.equal(asked.filter(d => d === '2026-12-28').length, 2);
});

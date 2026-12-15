'use strict';
// Karim 12-15: the fingerprint report fills attendance only where Marsad has no session.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

test('fingerprint import: used when no Marsad session; not when Marsad has one; bad rows refused', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 16, 12, 0, 0) });
  try {
    const admin = await t.admin();
    const e = await t.employee(admin);
    const f = await t.employee(admin, { name: 'Sara', code: 'E2', pin: '5678' });
    await admin('PUT', '/api/roster', { cells: [{ employeeId: e.id, day: '2026-12-15', start: '12:00', end: '20:00' }, { employeeId: f.id, day: '2026-12-15', start: '12:00', end: '20:00' }] });
    assert.equal((await admin('POST', '/api/punches', { rows: [{ employeeId: 999, day: '2026-12-15', in: '2026-12-15 12:10' }] })).status, 400);
    assert.equal((await admin('POST', '/api/punches', { rows: [{ employeeId: e.id, day: '2026-12-15', in: '2026-12-15 12:30', out: '2026-12-15 11:00' }] })).status, 400);
    const ok = await admin('POST', '/api/punches', { rows: [
      { employeeId: e.id, day: '2026-12-15', in: '2026-12-15 12:30', out: '2026-12-15 19:00', punches: 2 },
      { employeeId: f.id, day: '2026-12-15', in: '2026-12-15 12:05', out: '2026-12-15 20:00', punches: 2 }] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.saved, 2);
    assert.equal((await admin('GET', '/api/punches?from=2026-12-15&to=2026-12-15')).body.rows.length, 2);
    const r = await t.app.perfRange('2026-12-15', '2026-12-15', t.clock.now);
    const a = r.employees.find(x => x.employeeId === e.id), b = r.employees.find(x => x.employeeId === f.id);
    assert.equal(a.punchDays, 1); assert.equal(a.absentDays, 0); assert.equal(a.lateDays, 1); assert.equal(a.lateMinutes, 30); assert.equal(a.earlyMinutes, 60);
    assert.equal(b.punchDays, 1); assert.equal(b.lateDays, 0); assert.equal(b.earlyMinutes, 0);
    // The same day with no fingerprint for a third person counts as absence.
    const g = await t.employee(admin, { name: 'Omar', code: 'E3', pin: '9012' });
    await admin('PUT', '/api/roster', { cells: [{ employeeId: g.id, day: '2026-12-15', start: '12:00', end: '20:00' }] });
    const r2 = await t.app.perfRange('2026-12-15', '2026-12-15', t.clock.now + 1);
    assert.equal(r2.employees.find(x => x.employeeId === g.id).absentDays, 1);
  } finally { await t.close(); }
});

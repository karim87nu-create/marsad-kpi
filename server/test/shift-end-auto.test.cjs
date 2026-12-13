'use strict';
// Karim 12-13: who finished the shift is read from the shift table when the supervisor has not decided.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

async function run(endHour, shiftEnd, setup) {
  const t = await start({ at: cairoToUtc(2026, 10, 22, 12, 0, 0) });
  try {
    const admin = await t.admin();
    const e = await t.employee(admin);
    if (setup) await setup(admin, t);
    await admin('PUT', '/api/roster', { cells: [{ employeeId: e.id, day: '2026-10-22', start: '12:00', end: shiftEnd }] });
    const s = await t.session('1234');
    await t.event(s.token, 'session_login', { state: 'bound' });
    t.advance(5000); await t.event(s.token, 'heartbeat', { state: 'ready' });
    t.advance((endHour - 12) * 3600000);
    await t.event(s.token, 'heartbeat', { state: 'ready' });
    await t.device(s.token, 'POST', '/api/session/end', { reason: 'manual' });
    const d = (await admin('GET', '/api/day?date=2026-10-22')).body;
    return d.sessions.find(x => x.employeeId === e.id);
  } finally { await t.close(); }
}

test('ended at the shift end → finished; ended well before → counted on him; supervisor decision and switch win', async () => {
  const done = await run(20, '20:00');
  assert.equal(done.decision?.action, 'exclude'); assert.equal(done.decision.auto, true);
  const early = await run(15, '20:00');
  assert.equal(early.decision?.action, 'include'); assert.equal(early.decision.auto, true);
  const off = await run(15, '20:00', async admin => { await admin('PUT', '/api/ops-settings/tune', { key: 'shiftEndAuto', value: 0 }); });
  assert.equal(off.decision, null);
});

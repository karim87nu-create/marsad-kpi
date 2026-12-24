'use strict';
const test = require('node:test'), assert = require('node:assert/strict');

// Karim 12-24, the real day 12-23: 17 calls in 1.4 hours was «28% من متوسط الفريق», and روان (1.1 h, no calls, entering orders) 0%.
test('calls are compared per worked hour, and who took no calls is not judged on them', async () => {
  const { perHour } = await import('../src/kpi.js'), h = 3600;
  const [a, b, c, d] = perHour([{ id: 1, calls: 80, workSeconds: 8 * h, occupancy: 30 }, { id: 2, calls: 14, workSeconds: 1.4 * h, occupancy: 56 }, { id: 3, calls: 0, workSeconds: 1.1 * h, occupancy: 0 }, { id: 4, calls: 0, rosterDays: 1 }]);
  assert.deepEqual([a.callsPerHour, a.callsVsTeam, b.callsPerHour, b.callsVsTeam], [10, 100, 10, 100]);
  assert.deepEqual([c.callsPerHour, c.callsVsTeam, c.occupancy], [null, null, null]);
  assert.deepEqual([d.callsVsTeam, d.rosterDays], [null, 1]);
  assert.equal('workSeconds' in a, false);
  assert.equal(perHour([{ calls: 20, workSeconds: 4 * h }, { calls: 60, workSeconds: 4 * h }])[0].callsVsTeam, 50);
  assert.deepEqual(perHour([]), []);
});

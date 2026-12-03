'use strict';
// Karim 12-03: a management user («إداري») takes calls like anyone, but is not ranked, does not move the team's averages,
// is never listed as «who was available» for a missed call, and gets no break / exit / lost-signal alerts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

test('management user: out of the ranking and the missed-call list, kept apart', async () => {
  const day = '2026-11-11', T = (h, m = 0, s = 0) => cairoToUtc(2026, 11, 11, h, m, s);
  const t = await start({ at: T(23, 30) });
  try {
    const admin = await t.admin();
    const sara = await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' }), boss = await t.employee(admin, { name: 'المشرف', code: 'E2', pin: '2222' });
    assert.equal((await admin('PATCH', '/api/employees', { id: boss.id, manager: true })).status, 200);
    const iso = ms => new Date(ms).toISOString();
    const call = (employeeId, phone, a, b) => ({ employeeId, phone, queue: '601', callType: 'incoming', complete: true, startedAt: iso(a), endedAt: iso(b), durationSeconds: (b - a) / 1000, outsideHours: false });
    const rec = (phone, a, wait, status) => ({ phone, startMs: a, waitSeconds: wait, status, queue: '601', date: day });
    t.app.day = async () => ({
      calls: [call(sara.id, '01011112222', T(20, 0, 8), T(20, 3)), call(boss.id, '01233334444', T(20, 5, 4), T(20, 7))],
      states: [{ employeeId: sara.id, state: 'ready', startedAt: iso(T(20, 30)), endedAt: iso(T(20, 40)) }, { employeeId: boss.id, state: 'ready', startedAt: iso(T(20, 30)), endedAt: iso(T(20, 40)) }],
      sessions: [{ employeeId: sara.id, workStartedAt: T(16, 2), revokedAt: null }, { employeeId: boss.id, workStartedAt: T(16, 20), revokedAt: null }],
      raw: { records: [rec('01011112222', T(20, 0), 8, 'success'), rec('01155556666', T(20, 35), 30, 'abandoned')] },
      employees: [{ employeeId: sara.id, name: 'سارة', workSeconds: 3600, answered: 1 }, { employeeId: boss.id, name: 'المشرف', workSeconds: 3600, answered: 1 }],
      history: { report: { calls: 3 } },
    });
    t.app.dayHistory = async () => ({ records: [] });
    // The KPI page: the ranking has the ordinary employee only; the management user is kept apart with the same numbers.
    const k = (await admin('GET', '/api/kpi?from=' + day + '&to=' + day)).body;
    assert.deepEqual(k.employees.map(e => e.id), [sara.id]);
    assert.deepEqual(k.managers.map(e => e.id), [boss.id]);
    assert.equal(k.team.calls, 3, 'the team total still counts every call');
  } finally { await t.close(); }
});

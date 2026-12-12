'use strict';
// Karim 12-12 (screen map, «اختبار يمسك التكرار»): the same day's call numbers on every screen that shows them must be equal.
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const HEADER = ['Queue', 'Agent', 'Call Date', 'Start Time', 'End Time', 'Duration', 'Wait Time', 'Caller ID', 'Status', 'Trunk'];

test('12-12: calls, answered and abandoned are the same on the day, daily and range screens', async () => {
  const t = await start({ at: cairoToUtc(2026, 10, 22, 23, 0, 0) });
  try {
    const admin = await t.admin(), tok = (await admin('POST', '/api/history', { action: 'token' })).body;
    const rows = [
      ['2001', 'SIP/101', '2026-10-22', '22:10:00', '22:12:00', '00:02:00', '00:00:05', '01000000001', 'Success', 'T'],
      ['2001', 'SIP/101', '2026-10-22', '22:14:00', '22:15:00', '00:01:00', '00:00:03', '01000000005', 'Success', 'T'],
      ['2001', '', '2026-10-22', '22:20:00', '22:20:30', '00:00:00', '00:00:30', '01000000002', 'Abandoned', 'T'],
      ['2002', '', '2026-10-22', '22:30:00', '22:30:05', '00:00:00', '00:00:05', '01000000003', 'Abandoned', 'T'],
    ];
    assert.equal((await t.call('POST', '/api/history', { body: { rows: [HEADER, ...rows], expectedCount: 4, reportDate: '2026-10-22' }, headers: { 'x-history-token': tok.token } })).body.ok, true);
    const day = (await admin('GET', '/api/day?from=2026-10-22&to=2026-10-22')).body, daily = (await admin('GET', '/api/daily?day=2026-10-22')).body;
    const a = day.history.report, b = daily.cur.calls;
    assert.ok(a && b, 'both screens have calls');
    for (const k of ['calls', 'answered', 'abandoned']) assert.equal(a[k], b[k], k + ' differs between the day and daily screens');
    const one = (await admin('GET', '/api/day?day=2026-10-22')).body.history.report;
    for (const k of ['calls', 'answered', 'abandoned']) assert.equal(a[k], one[k], k + ' differs between a day and a one-day range');
  } finally { await t.close(); }
});

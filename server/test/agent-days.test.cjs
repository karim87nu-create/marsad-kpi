'use strict';
// Karim 12-12: the employees' logins and breaks as Arabicss records them, cut to the 09:00 business day, with occupancy and the flags.
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

const sessions = [
  ['2026-12-10', '4338', 'Abdelrahman-Mahmoud', '10:00:00', '14:00:00'],            // 4 h
  ['2026-12-10', '4338', 'Abdelrahman-Mahmoud', '23:23:08', '11/12 02:03:25'],      // 2h40m, ends after midnight (day/month)
  ['2026-12-10', '4340', 'Ahmed-Amr', '17:00:00', 'ongoing'],
  ['2026-12-09', '4338', 'Abdelrahman-Mahmoud', '22:00:00', '08:00:00'],            // night before: only the hour after 09:00 does not count, it ends before it
  ['2026-12-10', '4399', 'Spy', '12:00:00', '12:10:00'],
];
const breaks = [
  ['2026-12-10', '4338', 'Abdelrahman-Mahmoud', 'Break or Lunch', '12:00:00', '12:30:00'],
  ['2026-12-10', '4338', 'Abdelrahman-Mahmoud', 'Break or Lunch', '16:00:00', '17:45:00'],   // 105 min: longer than 90
  ['2026-12-10', '4340', 'Ahmed-Amr', 'Break or Lunch', '18:00:00', 'ongoing'],
];

test('12-12: times are read as Cairo wall time, the next-day logout is the next day, "ongoing" is open, bad rows are skipped', async () => {
  const { cleanAgentRows, stamp } = await import('../src/agent-days.js');
  const c = cleanAgentRows({ sessions: [...sessions, ['x', 'abc', 'n', 'bad', 'bad'], ['2026-12-10', '4338', 'dup', '10:00:00', '14:00:00']], breaks });
  assert.equal(c.sessions.length, 5); assert.equal(c.breaks.length, 3); assert.equal(c.skipped, 1);   // the duplicate login time is dropped silently
  const night = c.sessions.find(s => s.from === stamp('2026-12-10', '23:23:08'));
  assert.equal(new Date(night.to).toISOString(), '2026-12-11T00:03:25.000Z');                        // 02:03:25 Cairo (UTC+2)
  assert.equal(c.sessions.find(s => s.ext === '4340').to, null);
  assert.equal(stamp('2026-12-10', '23:00:00') < stamp('2026-12-10', '01:00:00', stamp('2026-12-10', '23:00:00')), true);   // a bare earlier time is after midnight
  assert.equal(stamp('2026-12-31', '01/01 00:30:00') > stamp('2026-12-31', '23:00:00'), true);       // New Year's night
});

test('12-12: hours, breaks, net time and occupancy per extension, and the flags', async () => {
  const { cleanAgentRows, buildAgentDay } = await import('../src/agent-days.js');
  const { cairoToUtc } = await import('../src/time.js');
  const now = cairoToUtc(2026, 12, 11, 3, 0, 0);   // 03:00 on the 11th, still the 10th's business day
  const data = cleanAgentRows({ sessions, breaks });
  const marsad = [{ ext: '4338', name: 'A', from: cairoToUtc(2026, 12, 10, 10), to: cairoToUtc(2026, 12, 10, 14) }, { ext: '4350', name: 'B', from: cairoToUtc(2026, 12, 10, 10), to: cairoToUtc(2026, 12, 10, 12) }];
  const d = buildAgentDay('2026-12-10', data, { talk: { 4338: 3600 }, calls: { 4338: 20 }, marsad }, { now, breakFlagMin: 90, openBreakMin: 180 });
  const a = d.agents.find(x => x.ext === '4338'), b = d.agents.find(x => x.ext === '4340');
  assert.equal(a.workSec, 4 * 3600 + 2 * 3600 + 40 * 60 + 17);                                       // 10→14 plus 23:23:08→02:03:25 (the night before ends before 09:00)
  assert.equal(a.breakSec, 30 * 60 + 105 * 60); assert.equal(a.longestBreakSec, 105 * 60); assert.ok(a.flags.includes('longBreak'));
  assert.equal(a.netSec, a.workSec - a.breakSec); assert.equal(a.calls, 20);
  assert.ok(Math.abs(a.occupancy - 3600 / a.netSec) < 1e-9);
  assert.equal(a.marsadSec, 4 * 3600); assert.ok(a.flags.includes('hoursDiffer'));               // Arabicss 6h40m vs Marsad 4h
  assert.equal(b.stillIn, true); assert.equal(b.workSec, 10 * 3600);                              // 17:00 → 03:00 (now)
  assert.ok(b.flags.includes('openBreak'));                                                       // a break open since 18:00 (9 h)
  assert.ok(b.flags.includes('arabicssOnly'));
  assert.ok(d.agents.find(x => x.ext === '4350').flags.includes('marsadOnly'));
  assert.ok(d.totals.flagged >= 3);
});

test('12-12: the collector sends the two pages, the admin reads the day back, the break flag follows the admin setting', async () => {
  const t = await start({ at: Date.UTC(2026, 11, 11, 3, 0) });   // 05:00 Cairo on the 11th: still the 10th's business day
  try {
    const admin = await t.admin(), token = (await admin('POST', '/api/history', { action: 'token' })).body.token;
    const push = body => t.call('POST', '/api/history', { headers: { 'x-history-token': token }, body });
    assert.equal((await t.call('POST', '/api/history', { body: { action: 'agents', date: '2026-12-10', sessions: [], breaks: [] } })).status, 401);
    assert.equal((await push({ action: 'agents', date: 'bad', sessions: [], breaks: [] })).status, 400);
    const r = await push({ action: 'agents', date: '2026-12-10', sessions, breaks });
    assert.equal(r.status, 200); assert.equal(r.body.sessions, 5); assert.equal(r.body.breaks, 3);
    const g = await admin('GET', '/api/agent-day?day=2026-12-10');
    assert.equal(g.status, 200); assert.ok(g.body.agents.length >= 3); assert.equal(g.body.breakFlagMin, 90);
    assert.equal((await t.call('GET', '/api/agent-day?day=2026-12-10')).status, 401);
    const empty = await admin('GET', '/api/agent-day?day=2026-12-09');
    assert.equal(empty.status, 200); assert.equal(empty.body.receivedAt, null);
  } finally { await t.close(); }
});

test('Karim 12-29: a login still open in the last reading counts until that reading, not until the end of the day', () => {
  const { buildAgentDay } = require('../src/agent-days.js'), { dayWindow } = require('../src/time.js');
  const w = dayWindow('2026-12-28'), h = 3600000, data = { sessions: [{ ext: '4340', name: 'x', from: w.start + 2 * h, to: null }], breaks: [{ ext: '4340', name: 'x', type: 'Break', from: w.start + 8 * h, to: null }] };
  const run = readAt => buildAgentDay('2026-12-28', data, {}, { now: w.end + h, readAt }).agents[0];
  const a = run(w.start + 9 * h); assert.deepEqual([a.workSec, a.breakSec, a.flags.includes('openBreak'), a.stillIn], [7 * 3600, 3600, false, true]);
  assert.equal(run(null).workSec, 22 * 3600);
});

test('Karim 12-29: hours are set against Marsad only up to the last Arabicss reading', () => {
  const { buildAgentDay } = require('../src/agent-days.js'), { dayWindow } = require('../src/time.js');
  const w = dayWindow('2026-12-28'), h = 3600000, data = { sessions: [{ ext: '1', name: 'x', from: w.start + 2 * h, to: null }], breaks: [] };
  const marsad = [{ ext: '1', name: 'x', from: w.start + 2 * h, to: w.start + 12 * h }, { ext: '2', name: 'y', from: w.start + 10 * h, to: w.start + 14 * h }];
  const day = readAt => buildAgentDay('2026-12-28', data, { marsad }, { now: w.end + h, readAt }).agents;
  const [x, y] = day(w.start + 9 * h);
  assert.deepEqual([x.flags, x.marsadSec, y.flags, y.marsadSec], [[], 10 * 3600, [], 4 * 3600]);
  assert.deepEqual(day(null).map(a => a.flags), [['hoursDiffer'], ['marsadOnly']]);
});

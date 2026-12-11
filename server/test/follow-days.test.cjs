'use strict';
// Karim 12-12: Arabicss's «Missed Follow-up» list as Marsad shows it: did the customer come back, and how fast.
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

const item = (id, entered, extra = {}) => ({ id, caller: '0112' + id, count: 1, queue: 'notq', qname: 'Not Queued', entered, ended: entered.slice(0, 17) + '10', last: entered.slice(0, 17) + '10', at: '', wait: 6, status: 'new', how: '', byL: '', ownerL: '', assignedL: '', attempts: 0, note: '', oow: 0, ...extra });
const items = [
  item(1, '2026-12-11 14:00:00'),                                                                                      // nobody came back
  item(2, '2026-12-11 14:10:00', { status: 'returned', how: 'inbound', byL: 'Auto', at: '2026-12-11 14:10:50' }),        // back after 40 s
  item(3, '2026-12-11 15:00:00', { status: 'returned', how: 'inbound', byL: 'Auto', at: '2026-12-11 15:20:10', qname: 'Orders', queue: '7671' }),   // back after 20 min
  item(4, '2026-12-11 16:00:00', { count: 3, qname: 'Orders', queue: '7671' }),                                          // called 3 times, still open
  item(5, '2026-12-12 02:00:00'),                                                                                        // after midnight: still the 11th
  item(6, '2026-12-12 10:00:00'),                                                                                        // the 12th's business day
  { id: 'x', entered: 'bad' }, null,
];

test('12-12: items are cleaned, the day is cut at 09:00, returns and the time to return are counted', async () => {
  const { cleanFollowItems, buildFollowDay } = await import('../src/follow-days.js');
  const { cairoToUtc } = await import('../src/time.js');
  const clean = cleanFollowItems([...items, items[0]]);
  assert.equal(clean.length, 6);                                                                                        // bad rows and the duplicate id are gone
  const d = buildFollowDay('2026-12-11', clean, { now: cairoToUtc(2026, 12, 12, 3), fastSec: 300 });
  assert.equal(d.total, 5); assert.equal(d.back, 2); assert.equal(d.open, 3); assert.equal(d.backPct, 40);
  assert.deepEqual({ ...d.queued }, { total: 2, back: 1, open: 1 }); assert.deepEqual({ ...d.notQueued }, { total: 3, back: 1, open: 2 });
  assert.equal(d.returnSec.n, 2); assert.equal(d.returnSec.median, 1200); assert.equal(d.returnSec.fastPct, 50);          // 40 s and 1200 s, only the first within 5 min
  assert.equal(d.repeatedCallers, 1); assert.equal(d.staffHandled, 0);
  assert.equal(d.list.length, 3); assert.equal(d.list[0].caller.length > 0, true); assert.equal(d.list[0].entered > d.list[2].entered, true);   // newest first
  assert.equal(buildFollowDay('2026-12-11', clean, { now: cairoToUtc(2026, 12, 12, 3), fastSec: 30 }).returnSec.fastPct, 0);   // the limit is the admin setting
});

test('12-12: the collector sends the list, the admin reads the day back with the setting, a second read replaces it', async () => {
  const t = await start({ at: Date.UTC(2026, 11, 12, 1, 0) });
  try {
    const admin = await t.admin(), token = (await admin('POST', '/api/history', { action: 'token' })).body.token;
    const push = body => t.call('POST', '/api/history', { headers: { 'x-history-token': token }, body });
    assert.equal((await t.call('POST', '/api/history', { body: { action: 'follow', date: '2026-12-11', items: [] } })).status, 401);
    assert.equal((await push({ action: 'follow', date: 'bad', items: [] })).status, 400);
    const r = await push({ action: 'follow', date: '2026-12-11', items });
    assert.equal(r.status, 200); assert.equal(r.body.items, 6);
    let g = await admin('GET', '/api/follow-day?day=2026-12-11');
    assert.equal(g.status, 200); assert.equal(g.body.total, 5); assert.equal(g.body.returnSec.fastSec, 300);
    await push({ action: 'follow', date: '2026-12-11', items: items.slice(0, 2) });
    g = await admin('GET', '/api/follow-day?day=2026-12-11');
    assert.equal(g.body.total, 2);
    assert.equal((await t.call('GET', '/api/follow-day?day=2026-12-11')).status, 401);
    assert.equal((await admin('GET', '/api/follow-day?day=2026-12-01')).body.receivedAt, null);
  } finally { await t.close(); }
});

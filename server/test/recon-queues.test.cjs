'use strict';
// Karim 12-12 (screen map): the day's call count at Arabicss against Marsad's own, and queues with callers waiting and nobody available.
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('12-12: Arabicss day count is kept and compared with Marsad, within the admin tolerance', async () => {
  const t = await start({ at: Date.UTC(2026, 11, 12, 12, 0) });
  try {
    const admin = await t.admin(), token = (await admin('POST', '/api/history', { action: 'token' })).body.token;
    const push = body => t.call('POST', '/api/history', { headers: { 'x-history-token': token }, body });
    assert.equal((await admin('GET', '/api/recon-day?day=2026-12-12')).body.known, false);
    const ids = Array.from({ length: 10 }, (_, i) => 'u' + i);
    // 4 of the 10 calls of the 12th are before 09:00: they belong to the 11th, so today's number is the other 6.
    assert.equal((await push({ action: 'trace_missing', date: '2026-12-12', ids, am: 4, pm: 6 })).status, 200);
    const r = (await admin('GET', '/api/recon-day?day=2026-12-12')).body;
    assert.equal(r.known, true); assert.equal(r.arabicss, 6); assert.equal(r.marsad, 0); assert.equal(r.diff, 6);
    assert.equal(r.ok, false); assert.equal(typeof r.tolerance, 'number');
    assert.equal((await t.call('GET', '/api/recon-day?day=2026-12-12')).status, 401);
  } finally { await t.close(); }
});

test('12-12: queue state: waiting with nobody available is flagged, and it is stale when the live feed stops', async () => {
  const t = await start({ at: Date.UTC(2026, 11, 12, 12, 0) });
  try {
    const admin = await t.admin(), token = (await admin('POST', '/api/history', { action: 'token' })).body.token;
    assert.equal((await admin('GET', '/api/queue-state')).body.known, false);
    const live = await t.call('POST', '/api/history', { headers: { 'x-history-token': token }, body: { action: 'live', rows: [], queues: { 7671: { a: 0, w: 2, n: 1 }, 7672: { a: 3, w: 0, n: 0 }, bad: { a: 1 } },
      capture: { id: '11111111-1111-4111-8111-111111111111', kind: 'native_report_snapshot', changed: true, observedAt: new Date(Date.UTC(2026, 11, 12, 12, 0)).toISOString(), timeBasis: 'server-clock-v1' } } });
    assert.equal(live.status, 200, JSON.stringify(live.body));
    const q = (await admin('GET', '/api/queue-state')).body;
    assert.equal(q.known, true); assert.equal(q.queues.length, 2);
    assert.equal(q.queues.find(x => x.queue === '7671').nobody, true); assert.equal(q.queues.find(x => x.queue === '7672').nobody, false);
  } finally { await t.close(); }
});

test('12-12: the quality screen gets the recordings page address from the collector PC, and only a safe https address', async () => {
  const t = await start({ at: Date.UTC(2026, 11, 12, 12, 0) });
  try {
    const admin = await t.admin(), token = (await admin('POST', '/api/history', { action: 'token' })).body.token;
    const push = body => t.call('POST', '/api/history', { headers: { 'x-history-token': token }, body });
    assert.equal((await admin('GET', '/api/qa')).body.recordingsRoot, null);
    await push({ action: 'status', state: { version: '3.1.85', recordingsRoot: 'javascript:alert(1)' } });
    assert.equal((await admin('GET', '/api/qa')).body.recordingsRoot, null);
    await push({ action: 'status', state: { version: '3.1.85', recordingsRoot: 'https://f.arabicss.com:11594/modules/arabicss_recordings/' } });
    assert.equal((await admin('GET', '/api/qa')).body.recordingsRoot, 'https://f.arabicss.com:11594/modules/arabicss_recordings/');
  } finally { await t.close(); }
});

test('12-12: the other Arabicss pages and the full call trace are kept and read back', async () => {
  const t = await start({ at: Date.UTC(2026, 11, 12, 12, 0) });
  try {
    const admin = await t.admin(), token = (await admin('POST', '/api/history', { action: 'token' })).body.token;
    const push = body => t.call('POST', '/api/history', { headers: { 'x-history-token': token }, body });
    const r = await push({ action: 'pages', date: '2026-12-12', pages: { agent_total: { cols: ['Agent'], rows: [['Ali', '4344']] }, 'bad view!': { rows: [] } } });
    assert.equal(r.status, 200); assert.equal(r.body.stored, 1);
    const raw = await t.app.db.prepare("SELECT data FROM arabicss_pages WHERE day = '2026-12-12' AND view = 'agent_total'").get();
    assert.deepEqual(JSON.parse(raw.data).rows, [['Ali', '4344']]);
    const tr = await push({ action: 'traces', date: '2026-12-12', items: [{ found: true, call: { uniqueid: '55.5', caller: '01001112222', queue: '7671 · Orders', enteredAt: '2026-12-12 12:00:00', endedBy: 'abandoned', answeredBy: '' }, steps: [{ kind: 'enter', t: '2026-12-12 12:00:00' }, { kind: 'abandon', dur: '3s' }], team: [{ ext: '4344', code: 'available', rang: 'Not rung' }] }] });
    assert.equal(tr.body.stored, 1);
    const back = (await admin('GET', '/api/trace-raw?u=55.5')).body;
    assert.equal(back.found, true); assert.equal(back.team[0].rang, 'Not rung'); assert.equal(back.steps.length, 2);
    assert.equal((await admin('GET', '/api/trace-raw?u=nope')).status, 400);
  } finally { await t.close(); }
});

test('12-12: the Arabicss pages screen reads a kept page back and says when there is none', async () => {
  const t = await start({ at: Date.UTC(2026, 11, 12, 12, 0) });
  try {
    const admin = await t.admin(), token = (await admin('POST', '/api/history', { action: 'token' })).body.token;
    const push = body => t.call('POST', '/api/history', { headers: { 'x-history-token': token }, body });
    assert.equal((await admin('GET', '/api/arabicss-page?day=2026-12-12&view=inbound')).body.found, false);
    await push({ action: 'pages', date: '2026-12-12', pages: { inbound: { cols: ['Agent', 'Ext'], rows: [['Ali', '4344']] } } });
    const r = (await admin('GET', '/api/arabicss-page?day=2026-12-12&view=inbound')).body;
    assert.equal(r.found, true); assert.deepEqual(r.rows, [['Ali', '4344']]); assert.deepEqual(r.cols, ['Agent', 'Ext']);
    assert.equal((await admin('GET', '/api/arabicss-page?day=2026-12-12&view=BAD!')).status, 400);
    assert.equal((await t.call('GET', '/api/arabicss-page?day=2026-12-12&view=inbound')).status, 401);
  } finally { await t.close(); }
});

// Karim 12-24: at 00:57 the day page said «أرابيكس 763 ومرصد 780» — the calls after midnight, which Arabicss's list is not read for before 09:00.
test('12-24: calls newer than Arabicss\'s own reading are not counted as a difference', async () => {
  const { cairoToUtc } = require('../src/time.js');
  const t = await start({ at: cairoToUtc(2026, 12, 23, 23, 50, 0) });
  try {
    const admin = await t.admin(), token = (await admin('POST', '/api/history', { action: 'token' })).body.token;
    const push = body => t.call('POST', '/api/history', { headers: { 'x-history-token': token }, body });
    const HEADER = ['Queue', 'Agent', 'Call Date', 'Start Time', 'End Time', 'Duration', 'Wait Time', 'Caller ID', 'Status', 'Trunk'];
    const row = (d, h, i) => ['7671', '4347', d, h + ':' + String(i % 60).padStart(2, '0') + ':05', h + ':' + String(i % 60).padStart(2, '0') + ':45', '00:00:40', '00:00:03', '0100000' + (1000 + i), 'Answered', 'T'];
    const eve = Array.from({ length: 12 }, (_, i) => row('2026-12-23', '20', i)), night = Array.from({ length: 17 }, (_, i) => row('2026-12-24', '00', i));
    assert.equal((await push({ rows: [HEADER, ...eve], expectedCount: 12, reportDate: '2026-12-23' })).body.ok, true);
    await push({ action: 'trace_missing', date: '2026-12-23', ids: eve.map((_, i) => 'u' + i), am: 0, pm: 12 });
    const recon = async () => (await admin('GET', '/api/recon-day?day=2026-12-23')).body;
    assert.deepEqual([(await recon()).marsad, (await recon()).ok], [12, true]);
    t.advance(67 * 60000);
    assert.equal((await push({ rows: [HEADER, ...night], expectedCount: 17, reportDate: '2026-12-24' })).body.ok, true);
    assert.deepEqual([(await recon()).arabicss, (await recon()).marsad, (await recon()).ok], [12, 12, true], 'the night calls wait for their own reading');
    t.advance(10 * 3600000);
    await push({ action: 'trace_missing', date: '2026-12-24', ids: Array.from({ length: 30 }, (_, i) => 'n' + i), am: 25, pm: 5 });
    const r = await recon(); assert.deepEqual([r.arabicss, r.marsad, r.diff, r.ok], [37, 29, 8, false], 'a real gap is still said');
  } finally { await t.close(); }
});

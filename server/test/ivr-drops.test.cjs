// Karim 12-11: calls that left Arabicss's voice menu before a queue (its «Not Queued» page).
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const row = (id, time, dur, app, data, caller = '01011111111', outcome = 'In IVR menu') => ({ id, time, dur, app, data, caller, outcome });

test('12-11: each kind of voice-menu drop is told apart, and only the ones that tried to get through go to the follow-up', async () => {
  const { ivrKind, cleanIvrRows } = await import('../src/ivr-drops.js');
  assert.equal(ivrKind({ app: 'WaitExten', data: '10,', dur: 34, outcome: '' }, 15), 'timeout');       // heard it all, pressed nothing
  assert.equal(ivrKind({ app: 'BackGround', data: 'custom/no-valid-responce-pls-try-again', dur: 20 }, 15), 'invalid');
  assert.equal(ivrKind({ app: 'BackGround', data: 'custom/Main-IVR', dur: 30 }, 15), 'menu');
  assert.equal(ivrKind({ app: 'BackGround', data: 'custom/Main-IVR', dur: 6 }, 15), 'short');
  assert.equal(ivrKind({ app: 'Wait', data: '1', dur: 1 }, 15), 'instant');                              // «Wait(1)» is a one-second pause, not a customer waiting
  assert.equal(ivrKind({ app: 'Answer', data: '', dur: 0, outcome: 'Answered, no queue' }, 15), 'other');
  assert.equal(ivrKind({ app: 'BackGround', data: 'x', dur: 15 }, 15), 'menu');                          // exactly the limit counts
  const rows = cleanIvrRows([row('a', '9:05', 4, 'Wait', '1'), row('a', '9:06', 4, 'Wait', '1'), { id: '', time: '09:00' }, row('b', 'bad', 1), null, row('c', '14:20:07', 33.4, 'WaitExten', '10,', '+20 101-111-1111')]);
  assert.deepEqual(rows.map(r => r.id), ['a', 'c']);                                                       // a repeat, a row with no id and a row with a bad time are dropped
  assert.equal(rows[0].time, '09:05:00'); assert.equal(rows[1].dur, 33); assert.equal(rows[1].caller, '+201011111111');
});

test('12-11: a business day starts at 09:00 — the after-midnight calls belong to the day before', async () => {
  const { buildIvrDay } = await import('../src/ivr-drops.js');
  const by = {
    '2026-12-10': [row('1', '08:50:00', 40, 'BackGround', 'x'), row('2', '09:10:00', 40, 'BackGround', 'x'), row('3', '23:59:00', 40, 'WaitExten', '10,')],
    '2026-12-11': [row('4', '00:30:00', 40, 'BackGround', 'x'), row('5', '08:59:59', 3, 'BackGround', 'x'), row('6', '09:00:00', 40, 'BackGround', 'x')],
  };
  const d = buildIvrDay('2026-12-10', by, { minSec: 15 });
  assert.equal(d.total, 4);                       // 2, 3, 4, 5 — 1 is the day before, 6 is the next day
  assert.equal(d.counts.menu, 2); assert.equal(d.counts.timeout, 1); assert.equal(d.counts.short, 1);
  assert.equal(d.followUp, 3);
});

test('12-11: one line per number, and a caller who was answered afterwards is marked', async () => {
  const { buildIvrDay, ivrAt } = await import('../src/ivr-drops.js');
  const by = { '2026-12-10': [row('1', '12:00:00', 30, 'WaitExten', '10,', '01011111111'), row('2', '12:30:00', 20, 'BackGround', 'x', '01011111111'), row('3', '13:00:00', 25, 'BackGround', 'x', '01022222222')] };
  const answered = [{ phone: '1011111111', at: ivrAt('2026-12-10', '12:10:00') }];   // answered after the first drop, before the second
  const d = buildIvrDay('2026-12-10', by, { minSec: 15, answered });
  assert.equal(d.numbers.length, 2);
  const a = d.numbers.find(n => n.caller === '01011111111');
  assert.equal(a.times, 2); assert.equal(a.answeredLater, true);   // being answered after any one drop marks the number
  assert.equal(d.numbers.find(n => n.caller === '01022222222').answeredLater, false);
  assert.equal(d.open, 1);
  // the limit is the admin setting: a higher one leaves the 20-second drop out of the list
  assert.equal(buildIvrDay('2026-12-10', by, { minSec: 30 }).followUp, 1);
});

test('12-11: the collector sends the page, the admin reads it back, a second read replaces the first', async () => {
  const t = await start();
  try {
    const admin = await t.admin(), token = (await admin('POST', '/api/history', { action: 'token' })).body.token;
    const push = (date, rows) => t.call('POST', '/api/history', { headers: { 'x-history-token': token }, body: { action: 'ivr', date, rows } });
    assert.equal((await t.call('POST', '/api/history', { body: { action: 'ivr', date: '2026-12-10', rows: [] } })).status, 401);   // no collector link, no write
    assert.equal((await push('bad', [])).status, 400);
    const r = await push('2026-12-10', [row('1', '15:00:00', 31, 'BackGround', 'x'), row('2', '15:05:00', 3, 'Wait', '1')]);
    assert.equal(r.status, 200); assert.equal(r.body.rows, 2);
    let g = await admin('GET', '/api/ivr-drops?day=2026-12-10');
    assert.equal(g.status, 200); assert.equal(g.body.total, 2); assert.equal(g.body.followUp, 1); assert.equal(g.body.minSec, 15);
    await push('2026-12-10', [row('1', '15:00:00', 31, 'BackGround', 'x')]);
    g = await admin('GET', '/api/ivr-drops?day=2026-12-10');
    assert.equal(g.body.total, 1);
    assert.equal((await t.call('GET', '/api/ivr-drops?day=2026-12-10')).status, 401);                       // the list is for admins
  } finally { await t.close(); }
});

test('12-11: the connector reads the «Not Queued» page rows as text, never runs the page, and asks for permission on the new site only', () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const EXT = path.join(__dirname, '..', '..', 'extension-3');
  const src = fs.readFileSync(path.join(EXT, 'background.js'), 'utf8');
  const fn = src.slice(src.indexOf('function ivrRows(html)'), src.indexOf('let ivrBusy'));
  const ivrRows = vm.runInNewContext(fn + '; ivrRows', { JSON, Error, String, Number, Array });
  const page = '<html><script>var A = 1;\nvar ROWS = [{"id":"1796998456.54860","cdFull":"x","date":"2026-12-11","time":"16:14:16","caller":"01144922177","dur":4,"durs":"0:04","lastapp":"BackGround","lastdata":"custom/Main-IVR","outcome":"In IVR menu","disp":"ANSWERED"},'
    + '{"id":"2","time":"00:06:42","caller":"010","dur":"33","lastapp":"WaitExten","lastdata":"10,","outcome":"x ] } [ \\" tricky"},{"id":null,"time":"1:00:00"}];\nvar OB_CLOSED_T = [{"a":1}];</script></html>';
  const rows = ivrRows(page);
  assert.equal(rows.length, 2);                                  // the row with no id is dropped, the script after ROWS is not read
  assert.deepEqual({ ...rows[0] }, { id: '1796998456.54860', time: '16:14:16', caller: '01144922177', dur: 4, app: 'BackGround', data: 'custom/Main-IVR', outcome: 'In IVR menu' });
  assert.equal(rows[1].dur, 33); assert.equal(rows[1].app, 'WaitExten');
  assert.equal(ivrRows('<script>var ROWS = [];</script>').length, 0);   // an empty day is a real answer
  assert.throws(() => ivrRows('<html>a page that is not the report</html>'), /اتغير/);   // a changed page is an error, not an empty day
  assert.throws(() => ivrRows('<script>var ROWS = [{"id":1,</script>'), /مش مقروءة/);
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8')), config = fs.readFileSync(path.join(EXT, 'config.js'), 'utf8');
  assert.ok(manifest.permissions.includes('https://f.arabicss.com/*'));
  assert.ok(/IVR_ROOT: 'https:\/\/f\.arabicss\.com:11594\/modules\/arabicss_recordings\/'/.test(config));
  assert.ok(!manifest.content_scripts.some(c => (c.matches || []).some(m => /f\.arabicss\.com/.test(m))), 'no script is injected into the new site');
});

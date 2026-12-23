'use strict';
// Karim 12-23 (#3644, #3645): Apex had no open day; the page said «بيتكتب» for half an hour.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { start } = require('./helpers.cjs');

test('a closed Apex day: told on the job, one Telegram message, no «write it by hand», and the result still lands', async () => {
  const t = await start();
  try {
    const admin = await t.admin();
    const wt = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token;
    const w = (p, body) => t.call('POST', p, { body: body || {}, headers: { 'x-apex-writer': wt } });
    const db = t.app.db.raw, now = t.clock.now, day = new Date(now).toISOString().slice(0, 10);
    const add = (ref, state, at) => db.prepare("INSERT INTO transfer_jobs (source, ref, day, state, employee_name, at, payload) VALUES ('talabat', ?, ?, ?, 'المرصد آلي', ?, ?)").run(ref, day, state, at, JSON.stringify({ source: 'talabat', ref, db: 'live', code: ref.slice(-4), branchNo: 1 }));
    add('394041603643653120', 'auto_sending', now); add('394047083816160512', 'auto_pending', now);
    assert.equal((await t.call('POST', '/api/apex-writer/waiting', { body: {}, headers: { 'x-apex-writer': 'bad' } })).status, 401);
    assert.equal((await w('/api/apex-writer/waiting', { source: 'talabat', ref: '394041603643653120', why: 'x' })).status, 400);
    assert.equal((await w('/api/apex-writer/waiting', { source: 'talabat', ref: '394047083816160512', why: 'day' })).body.ok, false, 'only the order in the writer\'s hands');
    t.advance(6 * 60000);
    assert.equal((await w('/api/apex-writer/waiting', { source: 'talabat', ref: '394041603643653120', why: 'day' })).body.ok, true);
    t.advance(61000); await w('/api/apex-writer/next'); await w('/api/apex-writer/next');
    await new Promise(r => setTimeout(r, 50));
    const msgs = () => db.prepare("SELECT key, text FROM telegram_log WHERE kind = 'transferFailed'").all();
    assert.deepEqual(msgs().map(m => m.key.split(':')[1]), ['dayClosed'], 'one message, not one per order');
    assert.match(msgs()[0].text, /يوم Apex لسه ما اتفتحش/); assert.doesNotMatch(msgs()[0].text, /مارد/);
    const done = await w('/api/apex-writer/result', { source: 'talabat', ref: '394041603643653120', ok: true, db: 'live', orderNo: 7028652, shiftSerial: 2, total: 138.57 });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const j = db.prepare("SELECT state, result FROM transfer_jobs WHERE ref = '394041603643653120'").get();
    assert.equal(j.state, 'auto_done'); assert.equal(JSON.parse(j.result).dayClosedAt, undefined);
  } finally { await t.close(); }
});

test('the writer reads customer cards even when an order cannot be written', () => {
  const s = fs.readFileSync(path.join(__dirname, '../../apex-writer/marsad_apex_writer.ps1'), 'utf8');
  const c = s.slice(s.lastIndexOf('$failures++'), s.lastIndexOf('} finally { if ($c)'));
  assert.match(c, /Sync-CustomerNotes/); assert.match(c, /apex-writer\/waiting/);
});

'use strict';
// Karim 12-29: what the call traces know is used in the messages: who a missed call rang at, that the customer came back, and who answered and hung up at once.
const test = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

test('a missed call says who it rang at, and its customer coming back is answered under it; an answer hung up at once is told', async () => {
  const sent = [], fake = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { const m = req.url.split('/').pop(), x = JSON.parse(b || '{}'); if (m === 'sendMessage') sent.push(x);
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, result: m === 'getMe' ? { username: 'marsad_bot' } : { message_id: sent.length } })); }); });
  await new Promise(r => fake.listen(0, r));
  const t = await start({ at: cairoToUtc(2026, 10, 22, 14, 0, 0), config: { telegramApi: 'http://127.0.0.1:' + fake.address().port } });
  try {
    const admin = await t.admin();
    await admin('POST', '/api/telegram', { action: 'token', token: '123456:' + 'a'.repeat(35) }); await admin('POST', '/api/telegram', { action: 'chat', chatId: '-100123', title: 'g' });
    await t.employee(admin); const s = await t.session('1234'); await t.event(s.token, 'heartbeat', { state: 'ready' });
    const tok = (await admin('POST', '/api/history', { action: 'token' })).body.token, push = body => t.call('POST', '/api/history', { headers: { 'x-history-token': tok }, body });
    const trace = (uniqueid, caller, time, answeredBy, talkSec, endedBy, steps) => ({ found: true, call: { uniqueid, caller, queue: '7671 · Orders', enteredAt: '2026-10-22 ' + time, answeredBy, talkSec, waitSec: 3, endedBy }, steps, team: [] });
    const header = ['Queue', 'Agent', 'Call Date', 'Start Time', 'End Time', 'Duration', 'Wait Time', 'Caller ID', 'Status', 'Trunk'];
    const lost = ['7671', '', '2026-10-22', '14:00:10', '14:00:40', '00:00:00', '00:00:30', '1001234567', 'Abandoned', 'T'];
    t.advance(60000);
    // Paths are arriving, this call's has not yet: it waits for it, then is told once with it.
    await push({ action: 'traces', date: '2026-10-22', items: [trace('1.0', '01055555555', '13:59:00', 'Ahmed (101)', 60, 'caller', [])] });
    const h = await push({ rows: [header, lost], expectedCount: 1, reportDate: '2026-10-22' }); assert.equal(h.status, 200, JSON.stringify(h.body));
    sent.length = 0; await t.app.telegramTick(); assert.ok(!sent.some(x => /مكالمة فائتة/.test(x.text)));
    await push({ action: 'traces', date: '2026-10-22', items: [trace('1.1', '01001234567', '14:00:10', '', null, 'abandoned', [{ kind: 'ring', t: '2026-10-22 14:00:30', ext: '101', dur: '15s', action: 'noanswer', status: { code: 'available' } }, { kind: 'abandon', dur: '30s' }])] });
    await t.app.telegramTick();
    const missed = sent.find(x => /مكالمة فائتة/.test(x.text)); assert.ok(missed, JSON.stringify(sent)); assert.match(missed.text, /01001234567/); assert.match(missed.text, /رنّت على: Ahmed \(15 ث، مردّش\)/);
    // He calls again; Ahmed answers and hangs up after 4 seconds: told. Then he is answered properly: said under it.
    t.advance(120000);
    await push({ action: 'traces', date: '2026-10-22', items: [trace('1.2', '01001234567', '14:02:00', 'Ahmed (101)', 4, 'agent', [{ kind: 'connect', t: '2026-10-22 14:02:03', ext: '101', ringMs: 2000 }])] });
    await push({ action: 'traces', date: '2026-10-22', items: [trace('1.2', '01001234567', '14:02:00', 'Ahmed (101)', 4, 'agent', [])] });
    await t.app.telegramTick();
    const hung = sent.filter(x => /وقفل المكالمة بعد 4 ث/.test(x.text)); assert.equal(hung.length, 1); assert.match(hung[0].text, /^📞 أرابيكس \| ⚠️ Ahmed رد على العميل 01001234567/);
    t.advance(240000);
    await push({ action: 'traces', date: '2026-10-22', items: [trace('1.3', '01001234567', '14:05:00', 'Ahmed (101)', 90, 'caller', [])] });
    await push({ rows: [header, lost, ['7671', 'Agent 101', '2026-10-22', '14:05:00', '14:06:40', '00:01:30', '00:00:03', '1001234567', 'Success', 'T']], expectedCount: 2, reportDate: '2026-10-22' });
    await t.app.telegramTick();
    assert.ok(sent.some(x => /✅ العميل 01001234567 رجع اتصل ورد عليه Ahmed بعد 3 دقيقة/.test(x.text) && x.reply_parameters), JSON.stringify(sent.map(x => x.text)));
    assert.ok(sent.some(x => /✅ العميل 01001234567 رجع اتصل واترد عليه بعد 5 دقيقة/.test(x.text) && x.reply_parameters), JSON.stringify(sent.map(x => x.text)));
    const n = await t.app.callsDayNotes('2026-10-22', t.clock.now); assert.equal(n.lost, 0); assert.deepEqual(n.hung, [{ name: 'Ahmed', n: 1 }]); assert.deepEqual(n.rang, [{ name: 'Ahmed', n: 1 }]);
  } finally { await t.close(); fake.close(); }
});

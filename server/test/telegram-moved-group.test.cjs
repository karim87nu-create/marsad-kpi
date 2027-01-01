'use strict';
// Karim 2027-01-01: a group Telegram turned into a supergroup refused every message since 31-12; the new id comes with the refusal.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

test('a group that became a supergroup is followed to its new id, and the message arrives once', async () => {
  const got = [], fake = http.createServer((req, res) => { let body = ''; req.on('data', c => body += c); req.on('end', () => {
    const method = req.url.split('/').pop(), b = JSON.parse(body || '{}'); res.setHeader('content-type', 'application/json');
    if (method === 'getMe') return res.end(JSON.stringify({ ok: true, result: { username: 'marsad_bot' } }));
    if (method === 'sendMessage') {
      if (String(b.chat_id) === '-5551') { got.push('refused'); res.statusCode = 400; return res.end(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: group chat was upgraded to a supergroup chat', parameters: { migrate_to_chat_id: -1009990001 } })); }
      got.push(String(b.chat_id)); return res.end(JSON.stringify({ ok: true, result: { message_id: got.length } }));
    }
    res.end(JSON.stringify({ ok: true, result: [] }));
  }); });
  await new Promise(r => fake.listen(0, r));
  const t = await start({ at: cairoToUtc(2027, 1, 1, 14, 0, 0), config: { telegramApi: 'http://127.0.0.1:' + fake.address().port } });
  try {
    const admin = await t.admin(), db = t.app.db.raw;
    await admin('POST', '/api/telegram', { action: 'token', token: '123456:' + 'a'.repeat(35) });
    await admin('POST', '/api/telegram', { action: 'chat', chatId: '-100123', title: 'calls' });
    const put = (k, v) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)').run(k, v), get = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k).value;
    put('telegram_online_chat_id', '-5551'); put('telegram_manager_chat_id', '-5129');
    put('telegram_branch_groups', JSON.stringify({ 'التجمع': { id: '-5372', title: 'a' }, 'مدينتى': { id: '-5551', title: 'b' } }));
    got.length = 0;
    const r = await t.app.telegramCall('sendMessage', { chat_id: '-5551', text: 'x', reply_parameters: { message_id: 9 } });
    assert.ok(r.message_id); assert.deepEqual(got, ['refused', '-1009990001']);
    assert.equal(get('telegram_online_chat_id'), '-1009990001'); assert.equal(get('telegram_manager_chat_id'), '-5129', 'the other groups stay');
    const g = JSON.parse(get('telegram_branch_groups')); assert.equal(g['مدينتى'].id, '-1009990001'); assert.equal(g['التجمع'].id, '-5372');
    assert.equal(db.prepare('SELECT chat_id FROM telegram_config').get().chat_id, '-100123');
  } finally { await t.close(); fake.close(); }
});

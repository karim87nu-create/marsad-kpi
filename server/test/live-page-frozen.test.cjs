'use strict';
// Karim 12-23 (Nasr City 10:53, 11:06): the live page was open and «alive» but received no new orders.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = { cairoToUtc: (y, m, d, h, mi) => Date.UTC(y, m - 1, d, h - 2, mi) };

test('a live page that receives nothing is named with its branch, told to reload, and cleared when orders come again', async () => {
  const t0 = cairoToUtc(2026, 12, 23, 11, 0), t = await start({ at: t0 });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body;
    const push = body => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body });
    const nasr = 'الدهان سيتي ستار مول، مكرم عبيد', tag = 'الدهان، التجمع الخامس - البنفسج 9,10,11,12';
    const iso = ms => new Date(ms).toISOString();
    const beat = (id, store) => push({ orders: [], codes: [], availability: [{ outlet: '1', name: store, state: 'OPEN' }], screen: { id, version: '3.1.99', kind: 'main', live: 1, readAt: iso(t.clock.now), readCode: '674', readOk: true } });
    await push({ orders: [{ id: '394049738009732864', store: nasr, status: 'ACCEPTED', placedAt: iso(t0), total: 299 }] });
    assert.equal((await beat('aaaa1111', nasr)).body.reload, undefined, 'not at once: the live page may be a few seconds behind');
    t.advance(4 * 60000);
    assert.equal((await beat('aaaa1111', nasr)).body.reload, true);
    assert.equal((await beat('bbbb2222', tag)).body.reload, undefined, 'another branch is left alone');
    let s = await t.app.talabatScreensStalled(t.clock.now);
    assert.deepEqual(s.map(x => [x.branch, x.frozen, x.minutes]), [['مدينة نصر', true, 4]]);
    t.advance(31000);
    await push({ codes: [{ id: '394052885989827072', code: '675', store: nasr }], orders: [{ id: '394052885989827072', store: nasr, status: 'ACCEPTED', placedAt: iso(t.clock.now), total: 264 }] });
    t.advance(31000);
    assert.deepEqual(await t.app.talabatScreensStalled(t.clock.now), []);
    assert.equal((await beat('aaaa1111', nasr)).body.reload, undefined);
  } finally { await t.close(); }
});

test('the nightly copy sends the heavy days a few at a time, none missed', async () => {
  const t = await start();
  try {
    const admin = await t.admin(), key = (await admin('POST', '/api/orders/token')).body.token, db = t.app.db.raw;
    const cols = db.prepare('PRAGMA table_info(orders_days)').all();
    for (let i = 1; i <= 14; i++) {
      const row = cols.map(c => c.name === 'day' ? '2026-11-' + String(i).padStart(2, '0') : c.name === 'data' ? '{}' : c.notnull ? 0 : null);
      db.prepare('INSERT INTO orders_days (' + cols.map(c => c.name).join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')').run(...row);
    }
    let after = 0, days = [], n = 0;
    do { const r = (await t.call('POST', '/api/backup', { headers: { 'x-orders-token': key }, body: { table: 'orders_days', after } })).body; assert.ok(r.rows.length <= 6); days.push(...r.rows.map(x => x.day)); after = r.next; n++; } while (after);
    assert.equal(new Set(days).size, 14); assert.equal(n, 3);
  } finally { await t.close(); }
});

test('the writer never writes an order that somebody entered by hand', () => {
  const s = fs.readFileSync(path.join(__dirname, '../../apex-writer/marsad_apex_writer.ps1'), 'utf8');
  assert.match(s, /PosNo <> @Pos[\s\S]{0,400}@DupTag \+ '\[\^0-9\]%'/); assert.match(s, /'@DupTag' = /);
  assert.ok(s.indexOf('THROW 51041') < s.indexOf('BEGIN TRANSACTION;'), 'before anything is written');
});

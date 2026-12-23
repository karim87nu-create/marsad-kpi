'use strict';
// Karim 12-24 (Talabat #3848): «ساندويتش طرب كومبو» was written on Apex as «ساندوتش كفتة كومبو».
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('«Tarab Sandwich Combo» is Apex tarb combo, and no menu entry is another dish', async () => {
  const { itemRule } = await import('../src/transfer-rules.js'), { knownNos, SEED, otherDish, compareItems } = await import('../src/items.js');
  for (const n of ['Tarab Sandwich Combo', 'Tarb Sandwich Combo', 'ساندويتش طرب كومبو']) assert.equal(itemRule({ name: n }, 'talabat'), '0104024', n);
  assert.deepEqual(knownNos('Tarab Sandwich Combo', new Map([['tarab sandwich combo', new Map([['0104003', 9]])]])), ['0104024'], 'what was learned wrongly is dropped');
  assert.deepEqual(knownNos('Lamb Shank'), ['0105001']); assert.deepEqual(knownNos('Plain Fattah'), ['0103006']); assert.deepEqual(knownNos('Yogurt Salad'), ['0101010']);
  for (const [n, nos] of Object.entries(SEED)) for (const no of nos) assert.equal(otherDish(n, no), false, n + ' ' + no);
  assert.equal(otherDish('Lamb Kebab and Kofta', '0108009'), false); assert.equal(otherDish('Large mixed grill platter', '0109020'), false);
  assert.equal(compareItems([{ name: 'Tarab Sandwich Combo', qty: 2, price: 398 }], [{ no: '0104003', name: 'ساندوتش كفتة كومبو', qty: 2 }]).ok, false, 'the wrong dish is reported');
});

test('transfer page: a wrong dish learned from staff is not offered, and cannot be chosen', async () => {
  const time = Date.parse('2026-12-23T19:35:00Z'), t = await start({ at: time });
  try {
    const admin = await t.admin(); await t.employee(admin, { name: 'عبده', code: 'E1', pin: '1111' });
    const session = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const { token } = (await admin('POST', '/api/talabat/token')).body, id = '394211378080392704', store = 'الدهان، التجمع الخامس - البنفسج 9,10,11,12';
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { codes: [{ id, code: '3848', store }],
      orders: [{ id, store, status: 'ACCEPTED', placedAt: new Date(time).toISOString(), total: 782, detail: { subtotal: 774, items: [{ name: 'Tarab Sandwich Combo', nameShown: 'ساندويتش طرب كومبو', qty: 2, price: 398 }] } }] } });
    const headers = { 'x-transfer-session': session };
    const line = async () => (await t.call('GET', '/api/transfer/queue?day=2026-12-23', { headers })).body.orders.find(o => o.ref === id).items[0];
    t.advance(9000);
    const l = await line(); assert.deepEqual(l.apex.map(a => a.no), ['0104024']);
    const bad = await t.call('POST', '/api/transfer/selection', { headers, body: { source: 'talabat', ref: id, line: 0, choiceKey: l.choiceKey, itemNo: '0104003' } });
    assert.equal(bad.status, 409); assert.match(bad.body.error, /طبق تاني/);
  } finally { await t.close(); }
});

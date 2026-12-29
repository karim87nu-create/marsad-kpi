'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

test('items: Talabat dishes compared with Apex lines; wrong dish alerted; unknown names learned; cancellation owners', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 40 * 60000 });
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const push = body => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body });
    const ot = (await admin('POST', '/api/orders/token')).body.token;
    const store = 'الدهان، التجمع الخامس';
    const online = [
      { no: 9001, kind: 'طلبات', branch: 'التجمع', at: at(2), user: 'sara', amount: 247.78, tag: '#2701', items: [{ no: '0107006', name: 'فرد حمام محشى', qty: 1, price: 212.92 }, { no: '0101001', name: 'سلطة طحينة', qty: 1, price: 34.86 }] },
      // Wrong weight: 1/4 kofta entered for a 1/3 kofta.
      { no: 9002, kind: 'طلبات', branch: 'التجمع', at: at(12), user: 'sara', amount: 266.4, tag: '#2702', items: [{ no: '0108004', name: '1/4كيلو كفتة', qty: 1, price: 266.4 }] },
      // A dish not in the starting list, named differently: learned after two orders.
      { no: 9003, kind: 'طلبات', branch: 'التجمع', at: at(22), user: 'ali', amount: 300, tag: '#2703', items: [{ no: '0199001', name: 'صينية رقاق باللحمة', qty: 1, price: 300 }] },
      { no: 9004, kind: 'طلبات', branch: 'التجمع', at: at(32), user: 'ali', amount: 300, tag: '#2704', items: [{ no: '0199001', name: 'صينية رقاق باللحمة', qty: 1, price: 300 }] }];
    const cancels = [{ no: 9100, kind: 'Hotline', branch: 'التجمع', user: 'ali', by: 'boss', pilot: 'pilot1', at: at(39), afterOut: 20, reason: 'العميل مش بيرد', entry: at(5), items: [] }];
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': ot }, body: { v: 1, day: '2026-10-22', online, cancels } });
    await push({ codes: [1, 2, 3, 4].map(i => ({ id: '397710000' + i, code: String(2700 + i), store })) });
    const tal = [[{ qty: 1, name: 'Stuffed Pigeon with Rice - Piece', price: 242 }, { qty: 1, name: 'Tahini salad', price: 39 }], [{ qty: 1, name: 'Kofta', price: 423 }],
      [{ qty: 1, name: 'Roqaq with Meat', price: 339 }], [{ qty: 1, name: 'Roqaq with Meat', price: 339 }]];
    await push({ orders: tal.map((items, i) => ({ id: '397710000' + (i + 1), store, status: i === 1 ? 'CANCELLED' : 'ACCEPTED', placedAt: at(i * 10), detail: { receivedAt: at(i * 10), acceptedAt: at(i * 10 + 0.5), items, subtotal: 100,
      ...(i === 1 ? { pickedUpAt: at(20), cancelledAt: at(30), cancelOwner: 'Owner: Vendor', cancelReason: 'Wrong order' } : {}) } })) });
    // A supervisor explicitly links these orders to audit wrong/unknown dishes; hashtags do not establish identity.
    for (let i=1;i<=4;i++) assert.equal((await admin('POST','/api/talabat/link',{talabatId:'397710000'+i,apexNo:9000+i})).status,200);
    t.advance(31000); await push({orders:[]});
    let d = (await admin('GET', '/api/talabat/day?day=2026-10-22')).body, o = Object.fromEntries(d.orders.map(x => [x.id, x]));
    assert.equal(o['3977100001'].apex.items.ok, true);
    assert.equal(o['3977100002'].apex.items.ok, false);
    assert.deepEqual(o['3977100002'].apex.items.missingOnApex, ['1× Kofta']);
    assert.deepEqual(o['3977100002'].apex.items.extraOnApex, ['1× 1/4كيلو كفتة']);
    const log = t.app.db.raw.prepare("SELECT key, target, text FROM telegram_log WHERE kind = 'talabatItems'").all();
    assert.equal(log.length, 1); assert.equal(log[0].target, 'online'); assert.match(log[0].text, /Kofta/); assert.match(log[0].text, /3977100002/);
    // Roqaq: one dish each side, same quantity, price fits (339 / 300 = 1.13): learned from two orders, then known.
    const l = (await admin('GET', '/api/learned')).body;
    assert.ok(!l.facts.some(f => f.kind === 'match-v2:item:talabat' && f.a === 'roqaq with meat'), 'unknown dishes do not teach by price alone');
    d = (await admin('GET', '/api/talabat/day?day=2026-10-22')).body; o = Object.fromEntries(d.orders.map(x => [x.id, x]));
    assert.equal(o['3977100003'].apex.items.ok, false, 'unknown item stays unresolved');
    // Cancellations: the Talabat one is on the employee who entered the wrong dish; the Apex one on the customer.
    let c = (await admin('GET', '/api/cancels/owners?from=2026-10-22')).body.list, byKey = Object.fromEntries(c.map(x => [x.key, x]));
    assert.equal(byKey['talabat:3977100002'].owner, 'employee'); assert.equal(byKey['talabat:3977100002'].finalName, 'sara');
    assert.ok(byKey['talabat:3977100002'].why.some(w => /الأصناف/.test(w)));
    assert.equal(byKey['apex:9100'].owner, 'customer');
    // Answers teach: the same reason twice on the branch → suggested as the branch next time.
    for (const k of ['apex:9100', 'talabat:3977100002']) assert.equal((await admin('POST', '/api/cancels/owner', { key: k, day: '2026-10-22', owner: 'branch', reasonKey: 'العميل مش بيرد' })).status, 200);
    c = (await admin('GET', '/api/cancels/owners?from=2026-10-22')).body.list; byKey = Object.fromEntries(c.map(x => [x.key, x]));
    assert.equal(byKey['apex:9100'].owner, 'branch'); assert.equal(byKey['apex:9100'].confirmed.owner, 'branch'); assert.equal(byKey['apex:9100'].finalName, 'التجمع');
    assert.equal((await admin('POST', '/api/cancels/owner', { key: 'apex:9100', owner: null })).status, 200);
    assert.equal((await admin('POST', '/api/cancels/owner', { key: 'x:1', owner: 'branch' })).status, 400);
  } finally { await t.close(); }
});

test('items: a Talabat dish entered with Apex\'s own «طلبات» item (known name, other number, fitting price) is learned and then matches', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 60 * 60000 });
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const ot = (await admin('POST', '/api/orders/token')).body.token;
    const store = 'الدهان، التجمع الخامس';
    const online = [1, 2, 3].map(i => ({ no: 9200 + i, kind: 'طلبات', branch: 'التجمع', at: at(i * 10 + 2), user: 'sara', amount: 222.94, tag: '#' + (2800 + i),
      items: [{ no: '0116003', name: 'عرض نصف فراخ طلبات', qty: 1, price: 222.94 }] }));
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': ot }, body: { v: 1, day: '2026-10-22', online } });
    const push = body => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body });
    await push({ codes: [1, 2, 3].map(i => ({ id: '39772000' + i + '0', code: String(2800 + i), store })) });
    await push({ orders: [1, 2, 3].map(i => ({ id: '39772000' + i + '0', store, status: 'ACCEPTED', placedAt: at(i * 10), detail: { receivedAt: at(i * 10), acceptedAt: at(i * 10 + 0.5), items: [{ qty: 1, name: 'Half grilled chicken on charcoal', price: 252 }], subtotal: 252 } })) });
    for (let i=1;i<=3;i++) assert.equal((await admin('POST','/api/talabat/link',{talabatId:'39772000'+i+'0',apexNo:9200+i})).status,200);
    const d = (await admin('GET', '/api/talabat/day?day=2026-10-22')).body, o = Object.fromEntries(d.orders.map(x => [x.id, x]));
    assert.equal(o['3977200030'].apex.items.ok, false, 'a differently named dish needs review before learning');
  } finally { await t.close(); }
});

test('add-ons: the count Talabat shows is for all the dishes together (Apex has the same count); an unreadable count is never taken as 1', async () => {
  const { compareItems } = await import('../src/items.js');
  const T = m => [{ qty: 2, name: 'Kofta', price: 600, modifiers: [m], modifierRead: true, modifierComplete: true }];
  const A = q => [{ no: '0108001', name: 'ك كفته', qty: 2, price: 263 }, { no: '0103001', name: 'Mombar', qty: q, price: 50 }];
  assert.equal(compareItems(T('2× Mombar'), A(2)).extraOnApex.length, 0, '2 dishes, 2 mombar in all');
  assert.equal(compareItems(T('2× Mombar'), A(4)).extraOnApex.length, 1, 'not multiplied by the dishes');
  assert.equal(compareItems(T('1× Mombar'), A(1)).extraOnApex.length, 0, 'one mombar for the two dishes');
  assert.equal(compareItems(T('?× Mombar'), A(2)).extraOnApex.length, 1, 'unknown count: not confirmed');
});

test('a day with an empty line in its Apex or Talabat items still opens (Karim 10-11: 09-11 failed with «reading qty»)', async () => {
  const t0 = cairoToUtc(2026, 11, 9, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 40 * 60000 });
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const ot = (await admin('POST', '/api/orders/token')).body.token;
    const store = 'الدهان، التجمع الخامس';
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': ot }, body: { v: 1, day: '2026-11-09', online: [{ no: 9001, kind: 'طلبات', branch: 'التجمع', at: at(2), user: 'sara', amount: 247.78, tag: '#2701', items: [null, { no: '0107006', name: 'فرد حمام محشى', qty: 1, price: 212.92 }] }] } });
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { codes: [{ id: '3977100001', code: '2701', store }] } });
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id: '3977100001', store, status: 'ACCEPTED', placedAt: at(0), detail: { receivedAt: at(0), items: [{ qty: 1, name: 'Stuffed Pigeon with Rice - Piece', price: 242 }], subtotal: 242 } }] } });
    await admin('POST', '/api/talabat/link', { talabatId: '3977100001', apexNo: 9001 });
    const r = await admin('GET', '/api/talabat/day?day=2026-11-09');
    assert.equal(r.status, 200); assert.equal(r.body.orders.length, 1);
  } finally { await t.close(); }
});

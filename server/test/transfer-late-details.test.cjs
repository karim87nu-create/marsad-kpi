'use strict';
// Karim 12-24 (#4124…#4130, التجمع): orders whose details did not come were left with nobody told.
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs'), { cairoToUtc } = require('../src/time.js');
const store = 'الدهان، التجمع الخامس - البنفسج 9,10,11,12', id = '394543815977161216';
const setup = async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 24, 19, 36, 0) }), admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body;
  const push = body => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [], ...body } });
  const beat = (screen = 'aaaa1111') => push({ codes: [{ id, code: '4124', store, pay: 'CASH' }], screen: { id: screen, version: '3.1.99', kind: 'main', live: 1 } });
  return { t, admin, push, beat, iso: () => new Date(t.clock.now).toISOString() };
};
test('a live page showing an order without its details is opened again, then left alone once they come', async () => {
  const { t, push, beat, iso } = await setup();
  try {
    assert.equal((await beat()).body.reload, undefined, 'not at once');
    t.advance(2 * 60000);
    assert.equal((await beat()).body.reload, true);
    await push({ orders: [{ id, store, detail: { receivedAt: iso(), customer: { name: 'أحمد', phone: '01000000000' }, items: [{ qty: 1, name: 'كفتة', productId: '1', price: 10 }] } }] });
    assert.equal((await beat()).body.reload, undefined);
    const other = '394543815977161299'; await push({ codes: [{ id: other, code: '4199', store }] });
    t.advance(31 * 60000);
    assert.equal((await push({ codes: [{ id: other, code: '4199', store }], screen: { id: 'aaaa1111', version: '3.1.99', live: 1 } })).body.reload, undefined, 'not for ever');
  } finally { await t.close(); }
});
test('the call center is told about an order that came without details, once', async () => {
  const { t, admin, push, beat, iso } = await setup();
  try {
    const key = (await admin('POST', '/api/orders/token')).body.token;
    const apex = () => t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': key }, body: { day: '2026-12-24', online: [], orders: [], types: [] } });
    await apex();
    await push({ orders: [{ id, status: 'ACCEPTED', store, listAt: iso(), observedAt: iso() }] }); await beat();
    const row = () => t.app.db.raw.prepare('SELECT text FROM telegram_log WHERE key = ?').get('talabat:notEntered:' + id);
    t.app.db.raw.prepare("UPDATE orders_days SET data = ?").run(JSON.stringify({ online: [{ no: '1', kind: 'طلبات', at: iso() }] }));
    t.app.talabat.invalidate('2026-12-24');
    t.advance(5 * 60000); await t.app.talabat.alerts(t.clock.now);
    assert.equal(row(), undefined, 'not before the minutes set in admin');
    t.advance(6 * 60000);
    await t.app.talabat.alerts(t.clock.now);
    assert.match(row()?.text || '', /من غير تفاصيل[\s\S]*4124[\s\S]*أنا هسجله بإيدي/);
  } finally { await t.close(); }
});
test('details that come late still go by themselves, even after a possible match or a message to staff', async () => {
  const { decide } = await import('../src/autotransfer.js'), now = Date.now(), at = new Date(now - 28 * 60000).toISOString();
  const bare = { source: 'talabat', ref: '1', code: '4129', at, items: [], matching: { state: 'tentative' } };
  assert.deepEqual(decide(bare, { now, waitedOnSystem: () => true }).why, ['تفاصيل الأوردر لسه ماوصلتش'], 'no possible match judged without dishes');
  const full = { ...bare, items: [{ name: 'x', qty: 1, apex: [], modifiersComplete: true }] };
  assert.ok(decide(full, { now, waitedOnSystem: () => true }).why.some(w => /أوردر محتمل/.test(w)), 'with its dishes a possible match still stops it');
  const { t, push, beat, iso } = await setup();
  try {
    const db = t.app.db.raw;
    await t.admin().then(a => a('POST', '/api/auto-transfer', { mode: 'on', confirm: 'ON' }));
    await push({ orders: [{ id, status: 'ACCEPTED', store, listAt: iso(), observedAt: iso() }] }); await beat();
    t.advance(60000); await t.app.transferQueue('2026-12-24', { now: t.clock.now }); await t.app.autoTransfer.tick(t.clock.now, { force: true });
    const log = () => db.prepare('SELECT * FROM auto_transfer_log WHERE ref = ?').get(id);
    assert.equal(log()?.reasons, 'تفاصيل الأوردر لسه ماوصلتش');
    db.prepare('UPDATE auto_transfer_log SET alerted = 1').run();
    t.advance(27 * 60000); await beat();
    await push({ orders: [{ id, store, detail: { receivedAt: iso(), customer: { name: 'أحمد', phone: '01000000000', address: 'شارع 9' }, items: [{ qty: 1, name: 'صنف غريب', productId: '1', price: 10, modifierRead: true, modifierComplete: true }], bill: [] } }] });
    t.advance(10000); await t.app.transferQueue('2026-12-24', { now: t.clock.now }); await t.app.autoTransfer.tick(t.clock.now, { force: true });
    assert.ok(log().reasons && !/أوردر قديم|تفاصيل/.test(log().reasons), log().reasons);
  } finally { await t.close(); }
});

test('12-26 (#4430): an order Order History read only by its look is completed by the live screen, and goes on by itself', async () => {
  const { t, push, beat, iso } = await setup();
  try {
    const db = t.app.db.raw;
    await t.admin().then(a => a('POST', '/api/auto-transfer', { mode: 'on', confirm: 'ON' }));
    await push({ orders: [{ id, status: 'ACCEPTED', store, listAt: iso(), observedAt: iso(), phone: '01000000000', detail: { customer: { name: 'أحمد', phone: '01000000000', address: 'بلوك 36، فيلا 40' }, items: [{ qty: 1, name: 'صنف غريب', price: null, modifierRead: true, modifierComplete: true }] } }] }); await beat();
    t.advance(60000); await t.app.transferQueue('2026-12-24', { now: t.clock.now }); await t.app.autoTransfer.tick(t.clock.now, { force: true });
    const log = () => db.prepare('SELECT * FROM auto_transfer_log WHERE ref = ?').get(id), order = () => db.prepare('SELECT * FROM talabat_orders WHERE id = ?').get(id);
    assert.match(log().reasons, /اتقرا ناقص/);
    db.prepare('UPDATE auto_transfer_log SET alerted = 1').run();
    t.advance(20 * 60000); await beat();
    await push({ orders: [{ id, store, detail: { subtotal: 90, customer: { name: 'أحمد', phone: '01000000000', address: 'بلوك 36، فيلا 40', area: 'التجمع الخامس' }, items: [{ qty: 1, name: 'صنف غريب', productId: '1', price: 90, modifierRead: true, modifierComplete: true }], bill: [{ k: 'مجموع', text: 'مجموع | 120' }, { k: 'payment', text: 'تم الدفع بواسطة card' }] } }] });
    assert.equal(JSON.parse(order().items)[0].productId, '1'); assert.equal(order().status, 'ACCEPTED');
    const profile = JSON.parse(db.prepare('SELECT data FROM match_profiles WHERE ref = ?').get(id).data);
    assert.equal(profile.area, 'التجمع الخامس'); assert.equal(profile.bill.length, 2);
    t.advance(10000); await t.app.transferQueue('2026-12-24', { now: t.clock.now }); await t.app.autoTransfer.tick(t.clock.now, { force: true });
    assert.ok(log().reasons && !/أوردر قديم|اتقرا ناقص|منطقة العميل مش ظاهرة|كاش ولا مدفوع/.test(log().reasons), log().reasons);
  } finally { await t.close(); }
});

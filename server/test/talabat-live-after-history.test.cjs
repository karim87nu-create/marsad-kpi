const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs'), { cairoToUtc } = require('../src/time.js');
test('live details fill an order Order History saw first, and change nothing else', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 24, 19, 40, 0) });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body;
    const push = orders => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders } });
    const row = id => t.app.db.raw.prepare('SELECT * FROM talabat_orders WHERE id=?').get(id);
    const profile = id => JSON.parse(t.app.db.raw.prepare("SELECT data FROM match_profiles WHERE source='talabat' AND ref=?").get(id)?.data || '{}');
    const at = new Date(t.clock.now).toISOString(), store = 'الدهان، التجمع الخامس - البنفسج 9,10,11,12', id = '394540000000000001';
    const live = (name, phone = '01000000000') => ({ id, store, detail: { receivedAt: at, customer: { name: 'أحمد', phone, address: 'شارع 9' }, items: [{ qty: 1, name, productId: '1', price: 10 }], bill: [] } });
    await push([{ id, status: 'ACCEPTED', store, listAt: at, observedAt: at }]);
    assert.equal((await push([live('كفتة')])).status, 200);
    assert.equal(JSON.parse(row(id).items)[0].nameShown, 'كفتة');
    assert.equal(profile(id).phone, '1000000000');
    assert.equal(row(id).status, 'ACCEPTED');
    await push([live('حاجة تانية', '01111111111')]);                 // complete already: an undated reading does not replace it
    assert.equal(JSON.parse(row(id).items)[0].nameShown, 'كفتة');
    assert.equal(profile(id).phone, '1000000000');
    // Order History goes on updating it, and an older reading is still refused.
    t.clock.now += 60000;
    await push([{ id, status: 'READY', store, observedAt: new Date(t.clock.now).toISOString() }]);
    assert.equal(row(id).status, 'READY');
    const bad = '394540000000000002';
    assert.equal((await push([{ id: bad, store, detail: { items: [null, { qty: 1, name: 'رز' }] } }])).status, 200);
    assert.equal(JSON.parse(row(bad).items).length, 1);
  } finally { await t.close(); }
});

test('hundreds of older cancellations never take the place of a live order waiting for its details', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 24, 19, 40, 0) });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body;
    const push = body => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body });
    const at = new Date(t.clock.now).toISOString(), store = 'الدهان، التجمع الخامس - البنفسج 9,10,11,12';
    const old = Array.from({ length: 300 }, (_, i) => ({ id: '3944' + String(10000000000000 + i), status: 'CANCELLED', store, owner: 'Vendor', listAt: new Date(t.clock.now - (2 + i % 25) * 864e5).toISOString(), observedAt: at }));
    await push({ orders: old, history: { range: 'last_30_days', from: '2026-11-25' } });
    const today = Array.from({ length: 5 }, (_, i) => ({ id: '3945' + String(10000000000000 + i), status: 'CANCELLED', store, listAt: at, observedAt: at }));
    const id = '394543815977161216';
    const r = await push({ orders: [...today, { id, status: 'ACCEPTED', store, listAt: at, observedAt: at }] });
    assert.equal(r.body.want[0], id);
    assert.equal(r.body.want.length, 4);
    assert.ok(r.body.want.every(x => !x.startsWith('3944')), r.body.want.join());
  } finally { await t.close(); }
});

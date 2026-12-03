'use strict';
// Karim 12-03 (plan stage 1): a courier is one record — approved name, branch, active — and his Apex / website names point to it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('couriers: add, tie names, merge, rename once; the cancellation list uses the approved name', async () => {
  const t = await start();
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/orders/token')).body;
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': token }, body: { v: 1, day: '2026-10-22', users: ['MARSAD'], staff: [], cancels: [{ no: 7001, kind: 'afterOut', pilot: 'دياب التجمع', afterOut: 40, branch: 'التجمع', at: '2026-10-22T10:00:00Z', user: 'MARSAD' }] } });
    let d = (await admin('GET', '/api/couriers')).body;
    assert.deepEqual(d.unlinked.map(x => [x.name, x.source]), [['دياب التجمع', 'apex']]);

    const a = (await admin('POST', '/api/couriers', { name: 'دياب', branch: 1, alias: 'دياب التجمع' })).body.id;
    assert.equal((await admin('POST', '/api/couriers', { name: 'دياب' })).status, 409, 'the same name twice');
    assert.equal((await admin('POST', '/api/couriers', { name: 'س', branch: 9 })).status, 400, 'unknown branch');
    d = (await admin('GET', '/api/couriers')).body;
    assert.deepEqual(d.unlinked, [], 'a tied name is no longer unlinked');
    assert.equal(d.couriers[0].orders, 1);

    // The same person written another way on the website: tie it, then merge a second record into the first.
    assert.equal((await admin('PUT', '/api/couriers/alias', { alias: 'Diab T', source: 'site', courierId: a })).status, 200);
    const b = (await admin('POST', '/api/couriers', { name: 'دياب 2' })).body.id;
    assert.equal((await admin('POST', '/api/couriers/merge', { into: a, from: b })).status, 200);
    assert.equal((await admin('POST', '/api/couriers/merge', { into: a, from: a })).status, 400);
    d = (await admin('GET', '/api/couriers')).body;
    assert.deepEqual(d.couriers.map(c => c.name), ['دياب']);
    assert.deepEqual(d.couriers[0].aliases.map(x => x.name).sort(), ['Diab T', 'دياب 2', 'دياب التجمع'].sort());
    assert.equal(await t.app.courierName('diab t'), 'دياب');
    assert.equal(await t.app.courierName('مجهول'), 'مجهول', 'an untied name stays as written');

    // One rename shows everywhere.
    assert.equal((await admin('PATCH', '/api/couriers', { id: a, name: 'دياب محمد', active: false })).status, 200);
    assert.equal(await t.app.courierName('دياب التجمع'), 'دياب محمد');
    d = (await admin('GET', '/api/couriers')).body;
    assert.equal(d.couriers[0].active, false);
    const list = (await admin('GET', '/api/cancels/owners?from=2026-10-22')).body.list;
    assert.equal(list.find(x => x.key === 'apex:7001').pilot, 'دياب محمد', 'the cancellation shows the approved name');
    // Taking a name off sends it back to the unlinked list.
    await admin('PUT', '/api/couriers/alias', { alias: 'دياب التجمع', courierId: null });
    assert.equal(await t.app.courierName('دياب التجمع'), 'دياب التجمع');
  } finally { await t.close(); }
});

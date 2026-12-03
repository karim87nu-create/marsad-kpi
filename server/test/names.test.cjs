'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('apex names: seen from the monitor, tied to an employee, used by the order views', async () => {
  const t = await start();
  try {
    const admin = await t.admin();
    const a = await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1' });
    const { token } = (await admin('POST', '/api/orders/token')).body;
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': token }, body: { v: 1, day: '2026-10-22', users: ['sara.m', 'ahmed'], staff: [{ name: 'sara.m', orders: 2 }], cancels: [] } });
    assert.deepEqual((await admin('GET', '/api/apex-names')).body.apexSeen, ['ahmed', 'sara.m']);
    assert.equal((await admin('PUT', '/api/apex-names', { apexName: 'sara.m', employeeId: a.id })).status, 200);
    assert.deepEqual((await admin('GET', '/api/orders/live?day=2026-10-22')).body.apexNames, { 'sara.m': 'سارة' });
    await admin('PUT', '/api/apex-names', { apexName: 'sara.m', employeeId: null });
    assert.deepEqual((await admin('GET', '/api/orders/live?day=2026-10-22')).body.apexNames, {});
  } finally { await t.close(); }
});

// Karim 12-03: names that are not people (branch / cashier accounts, couriers, unused) are marked, with the orders each one made.
test('apex names: a name can be marked as a branch account, courier or unused; the list shows the orders', async () => {
  const t = await start();
  try {
    const admin = await t.admin();
    const a = await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1' });
    const { token } = (await admin('POST', '/api/orders/token')).body;
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': token }, body: { v: 1, day: '2026-10-22', users: ['sara.m', 'MARSAD', 'diab'], staff: [{ name: 'sara.m', orders: 5 }, { name: 'MARSAD', orders: 40 }], cancels: [] } });
    let d = (await admin('GET', '/api/apex-names')).body;
    assert.deepEqual(d.apexList.find(x => x.name === 'MARSAD'), { name: 'MARSAD', orders: 40, employeeId: null, kind: null });
    assert.equal((await admin('PUT', '/api/apex-names', { apexName: 'MARSAD', kind: 'account' })).status, 200);
    assert.equal((await admin('PUT', '/api/apex-names', { apexName: 'diab', kind: 'courier' })).status, 200);
    assert.equal((await admin('PUT', '/api/apex-names', { apexName: 'x', kind: 'person' })).status, 400);
    assert.equal((await admin('PUT', '/api/apex-names', { apexName: 'x', kind: 'weird' })).status, 400);
    d = (await admin('GET', '/api/apex-names')).body;
    assert.equal(d.apexList.find(x => x.name === 'MARSAD').kind, 'account');
    assert.equal(d.apexList.find(x => x.name === 'diab').kind, 'courier');
    // Tying a marked name to a person makes it a person again; taking the mark off clears it.
    await admin('PUT', '/api/apex-names', { apexName: 'sara.m', employeeId: a.id });
    assert.equal((await admin('GET', '/api/apex-names')).body.apexList.find(x => x.name === 'sara.m').kind, 'person');
    await admin('PUT', '/api/apex-names', { apexName: 'diab', kind: null });
    assert.equal((await admin('GET', '/api/apex-names')).body.apexList.find(x => x.name === 'diab').kind, null);
  } finally { await t.close(); }
});

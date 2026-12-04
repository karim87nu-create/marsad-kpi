'use strict';
// Karim 12-03 (plan stage 2): the data-quality centre lists what is late or missing, in plain words.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('data quality: unlinked Apex names, unsent WhatsApp and unread ratings are listed; a classified name drops out', async () => {
  const t = await start();
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/orders/token')).body;
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': token }, body: { v: 1, day: '2026-10-22', users: ['سامي', 'MARSAD'], staff: [{ name: 'سامي', orders: 5 }, { name: 'MARSAD', orders: 3 }], cancels: [] } });
    let d = (await admin('GET', '/api/data-quality')).body;
    const names = d.items.find(x => x.id === 'apex-names');
    assert.equal(names.state, 'warn');
    assert.equal(names.count, 2);
    assert.match(names.fix, /ربط|صنّف/);
    assert.ok(d.items.find(x => x.id === 'ratings-talabat'), 'Talabat ratings item');
    assert.ok(d.summary.warn >= 2);

    assert.equal((await admin('PUT', '/api/apex-names', { apexName: 'MARSAD', kind: 'account' })).status, 200);
    d = (await admin('GET', '/api/data-quality?fresh=1')).body;
    assert.equal(d.items.find(x => x.id === 'apex-names').count, 1, 'a classified name is no longer counted');
    assert.equal(d.items.find(x => x.id === 'whatsapp').state, 'ok');
    assert.equal((await t.call('GET', '/api/data-quality')).status, 401);
  } finally { await t.close?.(); }
});

'use strict';
// Karim 12-05: the website is read only through the extension on the operations panel. The WooCommerce key (read sync of
// orders, notes, ratings, reviews) was cancelled for good and is gone from the code.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('site: the link is the extension\'s last push; the key actions no longer exist', async () => {
  const t = await start();
  try {
    const admin = await t.admin();
    assert.equal((await admin('GET', '/api/site')).body.linked, false, 'no push yet');
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    assert.equal((await t.call('POST', '/api/site/panel', { headers: { 'x-talabat-token': token }, body: { board: 'central', orders: [{ id: 5, status: 'processing', createdVia: 'app', customer: { name: 'س', phone: '0100' }, items: [] }] } })).status, 200);
    const s = (await admin('GET', '/api/site')).body;
    assert.equal(s.linked, true);
    assert.ok(s.panelAt);
    assert.equal('keyEnd' in s, false);
    assert.ok(s.shape.keys.includes('createdVia'), 'the panel order field names are kept for the channel work');
    assert.equal(s.shape.values.createdVia, 'app');
    assert.equal(JSON.stringify(s.shape).includes('0100'), false, 'no customer value is kept');
    assert.notEqual((await admin('POST', '/api/site', { action: 'key', key: 'ck_' + 'a'.repeat(40), secret: 'cs_' + 'b'.repeat(40) })).status, 200);
  } finally { await t.close(); }
});

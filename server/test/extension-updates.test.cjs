const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

const FEED = '/api/firefox/updates', MANAGE = '/api/admin/extension-rollout';
const items = r => r.body.addons['arabicss-kpi@eldahan.local'].updates;
test('Mozilla feed is public, staging is not exposed there, only authorized admin can pause or resume', async () => {
  const t = await start();
  try {
    await (await t.admin())('PUT', '/api/ops-settings/tune', { key: 'extensionAutoUpdate', value: 0 });
    const initial = await t.call('GET', FEED);
    assert.equal(initial.status, 200);
    assert.equal(initial.headers.get('cache-control'), 'no-store');
    assert.equal(items(initial).length, 1);
    assert.equal(items(initial)[0].version, '3.1.73');
    assert.match(items(initial)[0].update_hash, /^sha256:[0-9a-f]{64}$/);
    assert.equal((await t.call('GET', MANAGE)).status, 401);
    assert.equal((await t.call('PUT', MANAGE, {body:{version:'3.1.73',paused:true,expected:null}})).status, 401);
    const admin = await t.admin();
    const status = await admin('GET', MANAGE);
    assert.equal(status.status, 200);
    assert.ok(status.body.releases.some(r => r.version === '3.1.73'));
    assert.deepEqual(status.body.calls, []);
    assert.equal((await admin('PUT', MANAGE, {version:'0.0.0',paused:false,expected:null})).status, 400);
    const first = await admin('PUT', MANAGE, {version:'3.1.73',paused:true,expected:null});
    assert.equal(first.status, 200);
    assert.deepEqual(items(await t.call('GET', FEED)), []);
    assert.equal((await admin('PUT', MANAGE, {version:'3.1.73',paused:false,expected:null})).status, 409);
    assert.equal((await admin('PUT', MANAGE, {version:'3.1.73',paused:false,expected:first.body.changedAt})).status, 200);
    assert.equal(items(await t.call('GET', FEED))[0].version, '3.1.73');
  } finally { await t.close(); }
});

test('automatic update (Karim 12-12): the newest signed release is served, and pause still stops it', async () => {
  const { RELEASES } = await import('../src/extension-releases.js');
  const t = await start();
  try {
    const newest = RELEASES.map(r => r.version).sort((a, b) => a.split('.').map(Number).reduce((d, n, i) => d || n - b.split('.')[i], 0)).pop();
    assert.equal(items(await t.call('GET', FEED))[0].version, newest);
    const admin = await t.admin();
    const st = (await admin('GET', MANAGE)).body;
    assert.equal((await admin('PUT', MANAGE, { version: st.version, paused: true, expected: st.changedAt })).status, 200);
    assert.deepEqual(items(await t.call('GET', FEED)), []);
  } finally { await t.close(); }
});

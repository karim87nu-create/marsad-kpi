'use strict';
// Karim 12-15: one list of people; what each may do is a permission list.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const { allowed, effectiveRole, permFor } = require('../src/permissions.js');

test('permission rules: view / edit keys, single keys, unmapped routes', () => {
  assert.equal(permFor('/api/roster'), 'roster'); assert.equal(permFor('/api/ops-settings/tune'), 'settings'); assert.equal(permFor('/api/employees'), 'users');
  assert.equal(allowed(['roster'], 'GET', '/api/roster'), true);
  assert.equal(allowed(['roster'], 'PUT', '/api/roster'), false);
  assert.equal(allowed(['roster.edit'], 'GET', '/api/roster'), true);
  assert.equal(allowed(['roster.edit'], 'PUT', '/api/roster'), true);
  assert.equal(allowed(['reports'], 'GET', '/api/roster'), false);
  assert.equal(allowed(['reports'], 'GET', '/api/ops-settings'), false);
  assert.equal(allowed(['live'], 'GET', '/api/employees', 'read'), true);
  assert.equal(allowed(['users'], 'PATCH', '/api/employees', 'admin'), true);
  assert.equal(allowed(['live'], 'POST', '/api/employees', 'admin'), false);
  assert.equal(effectiveRole(['users', 'settings', 'live']), 'admin');
  assert.equal(effectiveRole(['cs', 'cs.edit']), 'cs');
  assert.equal(effectiveRole(['reports', 'roster.edit']), 'supervisor');
  assert.equal(effectiveRole(['reports']), 'viewer');
});

test('a user with a permission list: only what was granted; presets; link to an employee; no self lock-out; old roles unchanged', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 15, 14, 0, 0) });
  try {
    const admin = await t.admin();
    const e = await t.employee(admin);
    const mk = (name, password, extra) => admin('POST', '/api/admin-access', { name, password, confirmation: password, ...extra });
    assert.equal((await mk('سارة', 'sara-pass', { perms: ['reports', 'roster.edit'], employeeId: e.id })).status, 200);
    assert.equal((await mk('هدى', 'hoda-pass', { preset: 'supervisor' })).status, 200);
    assert.equal((await mk('قديم', 'old-pass', { role: 'supervisor' })).status, 200);
    const list = (await admin('GET', '/api/admin-access')).body.accounts;
    const sara = list.find(a => a.name === 'سارة'), hoda = list.find(a => a.name === 'هدى'), old = list.find(a => a.name === 'قديم');
    assert.deepEqual(sara.perms.sort(), ['reports', 'roster.edit']); assert.equal(sara.employeeId, e.id); assert.equal(sara.custom, true);
    assert.equal(hoda.perms.includes('settings'), false); assert.equal(hoda.perms.includes('qa.edit'), true);
    assert.equal(old.custom, false); assert.equal(old.perms.includes('qa.edit'), true);

    const as = async p => { const token = await t.login(p); return (m, path, body) => t.call(m, path, { body, headers: { 'x-admin-password': token } }); };
    const s = await as('sara-pass');
    const who = (await s('GET', '/api/admin-access')).body;
    assert.equal(who.identity.role, 'supervisor'); assert.deepEqual(who.identity.perms.sort(), ['reports', 'roster.edit']); assert.equal(who.accounts, undefined);
    assert.equal((await s('GET', '/api/roster')).status, 200);
    assert.equal((await s('PUT', '/api/roster', { cells: [{ employeeId: e.id, day: '2026-12-15', start: '12:00', end: '20:00' }] })).status, 200);
    assert.equal((await s('GET', '/api/kpi?from=2026-12-15&to=2026-12-15')).status, 200);
    for (const [m, p] of [['GET', '/api/ops-settings'], ['GET', '/api/qa'], ['POST', '/api/shifts'], ['GET', '/api/break-requests'], ['POST', '/api/admin-access'], ['PATCH', '/api/employees'], ['GET', '/api/orders/live']])
      assert.equal((await s(m, p, m === 'GET' ? undefined : {})).status, 403, m + ' ' + p);
    // The old supervisor keeps the old rules.
    const o = await as('old-pass');
    assert.equal((await o('GET', '/api/qa')).status, 200);
    assert.equal((await o('PUT', '/api/ops-settings/tune', { key: 'missQuickSec', value: 5 })).status, 403);

    // Changing permissions takes effect (and signs the person out once); an admin cannot drop his own «users».
    assert.equal((await admin('PATCH', '/api/admin-access', { id: sara.id, perms: ['reports', 'qa'] })).status, 200);
    const s2 = await as('sara-pass');
    assert.equal((await s2('GET', '/api/qa')).status, 200);
    assert.equal((await s2('GET', '/api/roster')).status, 403);
    await mk('مدير', 'boss-pass', { preset: 'admin' });
    const boss = await as('boss-pass'), bossId = (await admin('GET', '/api/admin-access')).body.accounts.find(a => a.name === 'مدير').id;
    assert.equal((await boss('PATCH', '/api/admin-access', { id: bossId, perms: ['reports'] })).status, 400);
    assert.equal((await boss('GET', '/api/ops-settings')).status, 200);
    assert.equal((await s2('GET', '/api/permissions')).body.catalog.length > 5, true);
  } finally { await t.close(); }
});

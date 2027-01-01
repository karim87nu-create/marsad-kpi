'use strict';
// Karim 2027-01-01 (#35832): «مساكن صقر قريش» is his address rule (شيراتون, Madinet Nasr); the customer picked «التجمع الخامس» on the website and it went to Tagamoa.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const { decide } = require('../src/autotransfer.js');
const { setExtraRules } = require('../src/transfer-rules.js');

const locations = [{ no: 218, name: 'التجمع  الخامس', branch: 1, service: 54.15 }, { no: 33, name: 'شيراتون', branch: 2, service: 34.5 }, { no: 331, name: 'الرحاب', branch: 1, service: 34.77 }];

test('a place from the address rules decides the branch and the area over the zone the customer picked', async () => {
  const at = cairoToUtc(2027, 1, 1, 15, 21, 29), day = '2027-01-01', t = await start({ at });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'Fixture employee', code: 'E1', pin: '1111' });
    const s = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const token = (await admin('POST', '/api/talabat/token')).body.token, db = t.app.db.raw;
    db.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?,?,?)').run(day, JSON.stringify({ day, locations, online: [], cancels: [] }), at);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('transfer_rules_extra', ?)").run(JSON.stringify({ areas: [{ words: 'مساكن صقر قريش', source: 'site', no: 33 }], items: [] }));
    setExtraRules({ areas: [{ words: 'مساكن صقر قريش', source: 'site', no: 33 }], items: [] });
    const order = (id, address, branch = {}) => ({ id, number: String(id), status: 'app-new', stage: 0, fulfillment: 'delivery', createdAt: Math.floor(at / 1000) - 7, ...branch, paymentMethod: 'كاش', total: 456.25,
      financial: { due: 456.25, onlinePaid: 0, rows: [] }, items: [{ name: 'أرز بسمتي', quantity: 1, total: 456.25 }], customer: { name: 'كيجال', phone: '01000000001', address } });
    const wrong = 'ش عبدالحميد مساكن صقر قريش، عمارة 115، التجمع الخامس', nasr = { branchId: 'nasr-city', branchName: 'مدينة نصر' }, tag = { branchId: 'tagamoa-cloud', branchName: 'التجمع' };
    const r = await t.call('POST', '/api/site/panel', { headers: { 'x-talabat-token': token }, body: { board: 'central', orders: [
      order(35832, wrong), order(35901, wrong, nasr), order(35902, wrong, tag), order(35903, 'شارع التسعين، عمارة 5، التجمع الخامس'), order(35904, 'مساكن صقر قريش، عمارة 3، الرحاب')] } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.assign, [{ orderId: 35902, branchId: 'nasr-city', change: true }], 'only the one on the wrong branch is moved; the one on Madinet Nasr stays');
    const rows = (await t.call('GET', '/api/transfer/queue?day=' + day, { headers: { 'x-transfer-session': s } })).body.orders, by = id => rows.find(o => o.ref === String(id));
    for (const [id, rule] of [[35832, 2], [35901, undefined], [35902, 2], [35904, 2]]) { assert.equal(by(id).areaGuess?.no, 33, String(id)); assert.equal(by(id).branchRule, rule, String(id)); }
    assert.equal(by(35903).areaGuess?.no, 218); assert.equal(by(35903).branchRule, 1);
    const d = decide(by(35832), { now: at, locations, groups: new Map(), pick: () => null });
    const ready = { ...by(35832), apexCustomerNote: { status: 'none', checkedAt: new Date(at).toISOString() }, items: [{ name: 'أرز بسمتي', qty: 1, price: 456.25, itemNo: '0103012', pick: '0103012', apex: [{ no: '0103012' }], addons: [] }] };
    const sent = decide(ready, { now: at, locations, groups: new Map(), pick: () => '0103012' });
    if (sent.ok) { assert.equal(sent.body.branchNo, 2); assert.equal(sent.body.locationNo, 33); assert.doesNotMatch(sent.body.customer.address, /التجمع/); assert.match(sent.body.customer.address, /صقر قريش/); } else assert.fail(sent.why.join(' | '));
    assert.equal(d.body?.branchNo ?? 2, 2); assert.doesNotMatch(d.why.join(' '), /الفرع|المنطقة/, d.why.join(' | '));
    assert.match(d.warnings.join(' '), /العميل اختار منطقة «التجمع الخامس».*مدينة نصر/);
  } finally { setExtraRules({}); await t.close(); }
});

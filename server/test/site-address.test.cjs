'use strict';
// Karim 2027-01-01 «راجع أسباب توقف الأوردرات … عشان الفروع تتعرف حسب العناوين»: the branch and area of website orders from the pickup note, the address and the customer's earlier orders.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const { decide } = require('../src/autotransfer.js');
const { TUNE } = require('../src/tune.js');
const { pickupBranch, untimedPickup, gardeniaBranch, placeArea, knownAddress } = require('../src/site-address.js');

const locations = [{ no: 353, name: 'استلام فرع التجمع', branch: 1, service: 0 }, { no: 268, name: 'استلام مدينة نصر', branch: 2, service: 0 }, { no: 372, name: 'استلام فرع مدينتي', branch: 3, service: 0 },
  { no: 332, name: 'التجمع الاول', branch: 1, service: 54.15 }, { no: 223, name: 'زهراء مدينة نصر', branch: 2, service: 28.95 }, { no: 213, name: 'الحى الثامن مدينة نصر', branch: 2, service: 34.5 },
  { no: 24, name: 'المرغنــــــي', branch: 2, service: 34.5 }, { no: 19, name: 'مكرم عبيــد', branch: 2, service: 34.5 }, { no: 9, name: 'شارع الطاقة', branch: 2, service: 34.5 }, { no: 136, name: 'الخليفة المامون', branch: 2, service: 34.5 }, { no: 370, name: 'مدنتى', branch: 3, service: 39.47 }];

test('the words that name a branch or an area', () => {
  assert.equal(pickupBranch('فرع الاستلام: مدينة نصر مصدر الطلب: موقع الدهان الجديد'), 2);
  assert.equal(pickupBranch('فرع الاستلام: التجمع الخامس'), 1);
  assert.equal(pickupBranch('فرع الاستلام: كرافت زون مدينتي موعد الاستلام: اليوم - 3:00 مساءً'), 3);
  assert.equal(pickupBranch('فرع الاستلام: مدينتي أو التجمع'), null, 'two branches: staff');
  assert.equal(pickupBranch('الأرز بدون بصل'), null);
  assert.equal(pickupBranch('كلمني من مدينة نصر'), null, 'only the label decides');
  assert.equal(untimedPickup('فرع الاستلام: مدينتي موعد الاستلام: اليوم - 3:00 مساءً'), true);
  assert.equal(untimedPickup('فرع الاستلام: مدينتي'), false);
  assert.equal(gardeniaBranch('كمبوند جاردينيا سيتي، عمارة ٤٤٣، مدينة نصر'), 2);
  assert.equal(gardeniaBranch('جاردينيا هايتس 3 التجمع الخامس، عمارة 107', 'مدينة نصر'), 1);
  assert.equal(gardeniaBranch('كمبوند جاردينيا بوابة 2'), null);
  assert.equal(placeArea('شارع عاصم عبد الحميد، عمارة 16، مدينة نصر'), 213);
  assert.equal(placeArea('١٠٥ شارع الميرغني، مصر الجديدة'), 24);
  assert.equal(placeArea('عمارة 1، مصر الجديدة'), null);
  const rows = [{ address: '9 عبد الفتاح طلعت، عمارة 9', no: 241 }, { address: 'عمارة 3، مدينة نصر', no: 9 }];
  assert.equal(knownAddress(rows, '٩ عبد الفتاح طلعت، عمارة ٩، الدور ٢، شقة ٥، مدينة نصر'), 241, 'floor and flat do not hide it');
  assert.equal(knownAddress(rows, 'عمارة 3، الدور 2، شارع غير معروف، مدينة نصر'), null, 'a building number alone is no address');
  assert.equal(knownAddress(rows, '12 عبد الفتاح طلعت، عمارة 12، مدينة نصر'), null, 'another building');
});

test('website orders that waited for the branch or the area go by themselves', async () => {
  const at = cairoToUtc(2027, 1, 2, 15, 0, 0), day = '2027-01-02', t = await start({ at });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'Fixture employee', code: 'E1', pin: '1111' });
    const s = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const token = (await admin('POST', '/api/talabat/token')).body.token, db = t.app.db.raw;
    db.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?,?,?)').run(day, JSON.stringify({ day, locations, online: [], cancels: [] }), at);
    const order = (id, address, note = '', more = {}) => ({ id, number: String(id), status: 'app-new', stage: 0, fulfillment: 'delivery', createdAt: Math.floor(at / 1000) - 7, paymentMethod: 'كاش', total: 300,
      financial: { due: 300, onlinePaid: 0, rows: [] }, items: [{ name: 'أرز بسمتي', quantity: 1, total: 300 }], customer: { name: 'كيجال', phone: '01000000001', address, note }, ...more });
    const pick = { fulfillment: 'pickup' }, nasr = { branchId: 'nasr-city', branchName: 'مدينة نصر' }, mad = { branchId: 'madinaty-craft-zone', branchName: 'مدينتي' };
    const r = await t.call('POST', '/api/site/panel', { headers: { 'x-talabat-token': token }, body: { board: 'central', orders: [
      order(36001, 'لا يوجد عنوان مسجل', 'فرع الاستلام: مدينة نصر\nمصدر الطلب: موقع الدهان الجديد', pick),
      order(36002, 'لا يوجد عنوان مسجل', 'الأرز بدون بصل', pick),
      order(36003, 'لا يوجد عنوان مسجل', 'فرع الاستلام: مدينتي\nموعد الاستلام: اليوم - 9:00 مساءً', pick),
      order(36004, 'كومباوند تاج سيتي المدخل ع الدائري، عمارة 2، مدينة نصر', '', nasr),
      order(36005, 'كمبوند جاردينيا سيتي، عمارة ٤٤٣، مدينة نصر', '', mad),
      order(36006, 'شارع عاصم عبد الحميد، عمارة 16، مدينة نصر', '', nasr),
      order(36007, 'شارع تالا، عمارة 1، مصر الجديدة', '', nasr), order(36008, 'شارع كابول، عمارة 5، مدينة نصر'), order(36009, 'كمبوند وان، برج 206، مدينة نصر', '', nasr), order(36010, 'عمارة 33، قطعه 152، مدينة نصر', '', nasr)] } });
    assert.equal(r.status, 200);
    const rows = (await t.call('GET', '/api/transfer/queue?day=' + day, { headers: { 'x-transfer-session': s } })).body.orders;
    const go = id => { const o = rows.find(x => x.ref === String(id));
      return decide({ ...o, apexCustomerNote: { status: 'none', checkedAt: new Date(at).toISOString() }, items: [{ name: 'أرز بسمتي', qty: 1, price: 300, itemNo: '0103012', pick: '0103012', apex: [{ no: '0103012' }], addons: [] }] }, { now: at, locations, groups: new Map() }); };
    const sent = id => { const d = go(id); assert.ok(d.ok, id + ': ' + d.why.join(' | ')); return [d.body.branchNo, d.body.locationNo]; };
    assert.deepEqual(sent(36001), [2, 268]);
    assert.doesNotMatch(String(go(36001).body.note || ''), /فرع الاستلام|مصدر الطلب/, 'not for the kitchen');
    assert.match(go(36002).why.join(' '), /الفرع مش واضح/, 'no branch in the note: staff');
    assert.equal(go(36003).ok, false, 'a pickup for a later time is not written now');
    assert.deepEqual(sent(36004), [1, 332]);
    assert.deepEqual(sent(36005), [2, 223]);
    assert.deepEqual(sent(36006), [2, 213]);
    assert.deepEqual(sent(36007), [2, 136]); assert.deepEqual(sent(36008), [2, 9], 'the general area, also without a branch from the website');
    assert.match(go(36007).body.customer.address, /شارع تالا.*مصر الجديدة/, 'the whole address and the district stay');
    assert.match(go(36007).warnings.join(' '), /منطقة عامة/);
    for (const id of [36009, 36010]) assert.match(go(id).why.join(' '), /لسه ما اتعلمتش/, id + ': staff');
    TUNE.autoGeneralArea = 0; try { assert.match(go(36007).why.join(' '), /لسه ما اتعلمتش/, 'off: staff'); } finally { TUNE.autoGeneralArea = 1; }
    assert.deepEqual(r.body.assign.filter(a => a.change).map(a => [a.orderId, a.branchId]).sort(), [[36004, 'tagamoa-cloud'], [36005, 'nasr-city']], 'the website is moved too');
  } finally { await t.close(); }
});

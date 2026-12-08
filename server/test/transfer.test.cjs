'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

// The writer on the cashier PC reports the Apex customer-card note of each open order before it can be sent
// (apex-customer-notes): here every pending order gets «no note», as the writer reports for a customer without one.
async function notesReady(t, admin, writerCall) {
  let w = writerCall;
  if (!w) { const wt = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token; w = (path, body) => t.call('POST', path, { body: body || {}, headers: { 'x-apex-writer': wt } }); }
  const pend = (await w('/api/apex-writer/customer-notes/pending')).body.pending || [];
  const r = await w('/api/apex-writer/customer-notes/result', { results: pend.map(x => ({ ...x, status: 'none' })) });
  return { pending: pend.length, updated: r.body.updated };
}

test('transfer page: employee PIN sign-in, queue with label data, one claim at a time, entered → in Apex', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 10 * 60000 });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    await t.employee(admin, { name: 'علي', code: 'E2', pin: '2222' });
    assert.equal((await t.call('GET', '/api/transfer/queue')).status, 401);
    assert.equal((await t.call('POST', '/api/transfer/login', { body: { pin: '9999' } })).status, 401);
    const login = async pin => (await t.call('POST', '/api/transfer/login', { body: { pin } })).body.token;
    const sara = await login('1111'), ali = await login('2222');
    const as = tok => (method, path, body) => t.call(method, path, { body, headers: { 'x-transfer-session': tok } });

    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const push = body => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body });
    const store = 'الدهان، التجمع الخامس - البنفسج';
    await push({ codes: [{ id: '3977500001', code: '2701', store }] });
    await push({ orders: [{ id: '3977500001', store, status: 'ACCEPTED', placedAt: at(0), total: 300, detail: { receivedAt: at(0), acceptedAt: at(0.5), subtotal: 280,
      items: [{ qty: 2, name: 'Kofta', price: 280, modifiers: ['Extra bread'], modifierRead: true, modifierComplete: true }],
      customer: { name: 'Mona', address: 'Street 9', phone: '01000000000' },
      bill: [{ k: 'Subtotal', text: 'Subtotal | E£280.00' }, { k: 'Talabat-funded discount', text: 'Talabat-funded discount | -E£40.00' }, { k: 'Payment method', text: 'Payment method | Cash' }] } },
      { id: '3977500002', store, status: 'CANCELLED', placedAt: at(1), total: 50 }] });
    t.advance(9000);   // pushes within 8 seconds of the last build are shown with the next one (transfer throttle)

    let q = (await as(sara)('GET', '/api/transfer/queue?day=2026-10-22')).body;
    assert.equal(q.autoTransfer, 'shadow', 'no writing before the bridge is proven: preview only');
    assert.equal(q.orders.length, 1, 'cancelled orders are not in the queue');
    const o = q.orders[0];
    assert.equal(o.code, '2701'); assert.equal(o.payment, 'cash');
    assert.deepEqual(o.discounts, [{ text: 'Talabat-funded discount | -E£40.00', amount: 40, who: 'platform' }]);
    assert.deepEqual(o.customer, { name: 'منى', phone: '01000000000', address: 'شارع 9', original: 'Mona — Street 9', nameEn: 'Mona', addressEn: 'Street 9' });
    assert.deepEqual(o.items[0].modifiers, ['Extra bread']);
    assert.ok(o.items[0].apex.some(a => a.no), 'known Apex item suggested');

    // A deliberate staff selection is durable, audited, source/size scoped and authenticated.
    const pick = { source: 'talabat', ref: o.ref, line: 0, choiceKey: o.items[0].choiceKey, itemNo: o.items[0].apex[0].no };
    assert.equal((await t.call('POST', '/api/transfer/selection', { body: pick })).status, 401);
    assert.equal((await as(sara)('POST', '/api/transfer/selection', { ...pick, choiceKey: 'stale' })).status, 409);
    assert.equal((await as(sara)('POST', '/api/transfer/selection', pick)).status, 200);
    q = (await as(sara)('GET', '/api/transfer/queue?day=2026-10-22')).body;
    assert.deepEqual(q.orders[0].items[0].apex.map(a => a.no), [pick.itemNo]);
    const facts = (await admin('GET', '/api/learned')).body.facts;
    assert.ok(facts.some(f => f.kind === 'transfer-item-choice' && f.a === pick.choiceKey && f.b === pick.itemNo));

    const audit = await t.app.db.prepare("SELECT details FROM audit WHERE action = 'transfer_item_selected' ORDER BY id DESC LIMIT 1").get();
    assert.equal(JSON.parse(audit.details).actor, 'سارة');
    assert.equal(JSON.parse(audit.details).itemNo, pick.itemNo);
    await push({ orders: [{ id: '3977500099', store, status: 'ACCEPTED', placedAt: at(1), total: 300, detail: { receivedAt: at(1), acceptedAt: at(1), items: [{ qty: 2, name: 'Kofta', price: 280, modifierRead: true, modifierComplete: true }] } }] });
    t.advance(9000);
    q = (await as(sara)('GET', '/api/transfer/queue?day=2026-10-22')).body;
    assert.equal(q.orders.length, 2, 'distinct orders with equal values remain separate');
    assert.deepEqual(q.orders.find(x => x.ref === '3977500099').items[0].apex.map(a => a.no), [pick.itemNo], 'future order learns staff choice');

    // One employee at a time.
    assert.equal((await as(sara)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977500001', action: 'claim' })).status, 200);
    const busy = await as(ali)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977500001', action: 'claim' });
    assert.equal(busy.status, 409); assert.match(busy.body.error, /سارة/);
    assert.equal((await as(sara)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977500001', action: 'entered' })).status, 400, 'payment must be chosen');
    // 11-12 (ChatGPT): «entered» names the Apex branch and area too, so the hand entry teaches the area.
    assert.equal((await as(sara)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977500001', action: 'entered', payment: 'cash' })).status, 400, 'branch and area must be chosen');
    const okeyE = (await admin('POST', '/api/orders/token')).body.token;
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': okeyE }, body: { v: 1, day: '2026-10-22', online: [], locations: [{ no: 218, name: 'التجمع الخامس', branch: 1, service: 20 }] } });
    assert.equal((await as(sara)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977500001', action: 'entered', payment: 'cash', branchNo: 1, locationNo: 218 })).status, 200);
    q = (await as(ali)('GET', '/api/transfer/queue?day=2026-10-22')).body;
    assert.equal(q.orders[0].job.state, 'entered'); assert.equal(q.orders[0].job.by, 'سارة'); assert.equal(q.orders[0].job.mine, false);
    assert.equal(q.orders[0].apex, null, '«entered» is the employee’s word; «in Apex» only when the monitor sees it');

    // A stale claim frees up after 10 minutes.
    await push({ orders: [{ id: '3977500003', store, status: 'ACCEPTED', placedAt: at(5), total: 90 }] });
    assert.equal((await as(ali)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977500003', action: 'claim' })).status, 200);
    assert.equal((await as(sara)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977500003', action: 'claim' })).status, 409);
    t.advance(11 * 60000);
    assert.equal((await as(sara)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977500003', action: 'claim' })).status, 200);

    // Supervisors can open it with their admin sign-in; viewers cannot.
    assert.equal((await admin('GET', '/api/transfer/queue?day=2026-10-22')).status, 200);
  } finally { await t.close(); }
});

test('transfer page: payment and discounts only from the source words', () => {
  return import('../src/transfer.js').then(({ talabatPayment, talabatDiscounts, sitePayment }) => {
    assert.equal(talabatPayment([{ k: 'x', text: 'Total | E£ 200' }]), null, 'no payment words → not guessed');
    assert.equal(talabatPayment([{ k: 'Payment method', text: 'Payment method | Online' }]), 'paid', 'real page wording (2026-10-28 order)');
    assert.equal(talabatPayment([{ k: 'Payment method', text: 'Payment method | Cash' }]), 'cash');
    assert.equal(talabatPayment([{ k: 'payment', text: 'CASH' }, { k: 'Wallet discount', text: 'Wallet discount | -30' }]), 'cash');
    assert.equal(talabatPayment([{ k: 'Delivery type', text: 'Delivery type | Vendor delivery' }]), null, 'other lines never decide payment');
    assert.equal(talabatPayment([], 'Paid'), 'paid', 'live card badge');
    assert.equal(talabatPayment([], 'Cash Online'), null, 'conflicting → for review');
    // Karim 10-11 (#655): a discount that does not say who pays is asked, never guessed as Talabat's.
    assert.deepEqual(talabatDiscounts([{ k: 'discount', text: 'Discount | -E£ 30' }]), [{ text: 'Discount | -E£ 30', amount: 30, who: 'platform' }], 'bare «Discount» is Talabat\'s (Karim 11-16)');
    assert.equal(talabatDiscounts([{ k: 'خصم', text: 'خصم 30% على بعض المنتجات | -90.00' }])[0].who, null, 'other unclear lines are still asked');
    assert.deepEqual(talabatDiscounts([{ k: 'Discount', text: 'Discount | -90.00' }, { k: 'خصم ممول من قبلك', text: 'خصم ممول من قبلك | -45.00' }, { k: 'خصم ممول من قبل Talabat', text: 'خصم ممول من قبل Talabat | -45.00' }]).map(d => d.who + d.amount), ['restaurant45', 'platform45'], 'a Discount total beside its funded parts is not counted twice');
    assert.equal(talabatDiscounts([{ k: 'خصم طلبات', text: 'خصم طلبات | -22.00' }])[0].who, 'platform');
    // The total next to its funded parts is the same money (rounded to the piaster).
    assert.deepEqual(talabatDiscounts([{ k: 'خصم', text: 'خصم | -90.27' }, { k: 'خصم ممول من قبلك', text: 'خصم ممول من قبلك | -45.14' }, { k: 'خصم ممول من قبل Talabat', text: 'خصم ممول من قبل Talabat | -45.14' }]).map(d => d.who + d.amount), ['restaurant45.14', 'platform45.14']);
    assert.equal(talabatDiscounts([{ k: 'discount', text: 'Vendor-funded discount | -E£ 15.50' }])[0].who, 'restaurant');
    assert.deepEqual(talabatDiscounts([{ k: 'خصم ممول من قبلك', text: 'خصم ممول من قبلك | -45.14' }, { k: 'خصم على الأصناف', text: 'خصم على الأصناف | -45.13' }]).map(d => [d.who, d.amount]), [['restaurant', 45.14], [null, 45.13]]);
    assert.equal(sitePayment({ method: 'cod' }), 'cash');
    assert.equal(sitePayment({ method: 'paymob', paid: true }), 'paid');
    assert.equal(sitePayment({ method: 'paymob', paid: false }), 'unpaid');
    assert.equal(sitePayment(null), null);
  });
});

test('automatic transfer: off by default, cash only, frozen order handed to the writer once, result recorded', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 10 * 60000 });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const sara = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const as = (method, path, body) => t.call(method, path, { body, headers: { 'x-transfer-session': sara } });
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const store = 'الدهان، التجمع الخامس - البنفسج';
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id: '3977600001', store, status: 'ACCEPTED', placedAt: at(0), total: 300 }] } });
    const q = (await as('GET', '/api/transfer/queue?day=2026-10-22')).body;
    assert.equal(q.autoTransfer, 'shadow', 'until an admin chooses, it only previews'); assert.equal(q.orders[0].apexBranch, 1);
    assert.equal((await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'off' })).status, 200);
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id: '3977600001', store, status: 'ACCEPTED', placedAt: at(0), total: 300, detail: { customer: { name: 'Xavier', phone: '01000000001', area: 'المستقبل', addressDetails: { compoundName: 'تاج سيتي', mainRoad: 'طريق السويس', formattedAddress: 'عمارة 123، شارع Unlisted Road، علامة مميزة: أمام شقة 6، الدور 2، الشقة A-12' } }, items: [], bill: [{ k: 'خصم طلبات', text: 'خصم طلبات | -22.00' }] } }] } });
    const job = { source: 'talabat', ref: '3977600001', action: 'auto', payment: 'cash', branchNo: 1, locationNo: 370, items: [{ itemNo: '0108004', qty: 2 }], customer: { name: 'Xavier', address: 'عمارة 123، شارع Unlisted Road، علامة مميزة: أمام شقة 6، الدور 2، الشقة A-12' }, expectedTotal: 300, code: '2701', label: 'اطلب/كاش #2701' };
    assert.equal((await as('POST', '/api/transfer/job', job)).status, 409, 'off until an admin turns it on');
    t.advance(9000); await as('GET', '/api/transfer/queue?day=2026-10-22'); assert.equal((await notesReady(t, admin)).updated, 1, 'the writer reports the card note');
    assert.equal((await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'live' })).status, 400, 'live needs explicit confirmation');
    assert.equal((await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'test' })).status, 200);
    assert.equal((await as('POST', '/api/transfer/job', { ...job, payment: 'unknown' })).status, 400, 'payment must be stated');
    assert.equal((await as('POST', '/api/transfer/job', { ...job, items: [{ itemNo: 'x', qty: 1 }] })).status, 400);
    // The area decides the branch (Karim 01-11): an area of Madinaty (3) cannot go to Tagamoa (1).
    const okey0 = (await admin('POST', '/api/orders/token')).body.token;
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': okey0 }, body: { v: 1, day: '2026-10-22', online: [], locations: [{ no: 370, name: 'مدنتى', branch: 3, service: 39.47 }, { no: 218, name: 'التجمع الخامس', branch: 1, service: 54.15 }] } });
    const wrong = await as('POST', '/api/transfer/job', job);
    assert.equal(wrong.status, 400); assert.match(wrong.body.error, /المنطقة دي تبع مدينتى/);
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': okey0 }, body: { v: 1, day: '2026-10-22', online: [], locations: [{ no: 370, name: 'مدنتى', branch: 1, service: 39.47 }] } });
    const mixed = await as('POST', '/api/transfer/job', job);
    assert.equal(mixed.status, 200, 'untranslated place names do not stop manual submission');
    assert.equal((await as('POST', '/api/transfer/job', job)).status, 409, 'not sent twice');
    const wtoken = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token;
    const w = (path, body) => t.call('POST', path, { body: body || {}, headers: { 'x-apex-writer': wtoken } });
    assert.equal((await t.call('POST', '/api/apex-writer/next', { body: {}, headers: { 'x-apex-writer': 'bad' } })).status, 401);
    const okey = (await admin('POST', '/api/orders/token')).body.token;
    if (okey) assert.equal((await t.call('POST', '/api/apex-writer/next', { body: {}, headers: { 'x-apex-writer': okey } })).status, 200, 'the monitor key opens the writer too');
    let n = (await w('/api/apex-writer/next')).body;
    assert.equal(n.job.sign, 'خصم طلبات 22.00/أمام شقة 6', 'the server adds the current discount before the landmark');
    assert.equal(n.job.platformDiscount, 22);
    assert.match(n.job.customer.address, /^كمبوند تاج سيتي، طريق السويس، شارع Unlisted.*عمارة 123.*المستقبل/);
    assert.deepEqual([n.job.customer.floor, n.job.customer.flat], ['2', 'A-12']);
    assert.equal(n.job.restaurantDiscount, 0, 'cash does not deduct platform discount');
    assert.equal(n.mode, 'test'); assert.equal(n.job.ref, '3977600001'); assert.equal(n.job.db, 'test'); assert.deepEqual(n.job.items, [{ itemNo: '0108004', qty: 2, note: '' }]);
    n = (await w('/api/apex-writer/next')).body;
    assert.equal(n.job.resume, true, 'the one in flight comes back until answered, never a second one');
    assert.equal((await w('/api/apex-writer/result', { source: 'talabat', ref: '3977600001', ok: true, db: 'test', orderNo: 701, shiftSerial: 5, branchOrderNo: 3496, total: 300 })).status, 200);
    assert.equal((await w('/api/apex-writer/result', { source: 'talabat', ref: '3977600001', ok: true })).status, 409);
    // #5873 (11-19): the written order's answer was lost and a failure reported; the kept answer, sent again, makes it done.
    t.app.db.raw.prepare("UPDATE transfer_jobs SET state = 'auto_failed' WHERE ref = '3977600001'").run();
    assert.equal((await w('/api/apex-writer/result', { source: 'talabat', ref: '3977600001', ok: false, error: 'x' })).status, 409, 'a failure never replaces another state');
    assert.equal((await w('/api/apex-writer/result', { source: 'talabat', ref: '3977600001', ok: true, db: 'test', orderNo: 701, shiftSerial: 5, branchOrderNo: 3496, total: 300 })).status, 200);
    assert.equal((await w('/api/apex-writer/next')).body.job, null);
    const job2 = (await as('GET', '/api/transfer/queue?day=2026-10-22')).body.orders[0].job;
    assert.equal(job2.state, 'auto_done'); assert.equal(job2.result.orderNo, 701);
    assert.equal((await admin('GET', '/api/apex-writer')).body.jobs[0].state, 'auto_done');
    // Shadow mode: the writer only previews; the order stays for manual entry and the preview is kept.
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id: '3977600002', store, status: 'ACCEPTED', placedAt: at(1), total: 120, detail: { customer: { name: 'Y', phone: '01000000002', address: 'شارع 9، عمارة 12' }, bill: [{ k: 'خصم طلبات', text: 'خصم طلبات | -22.00' }, { k: 'خصم ممول من قبلك', text: 'خصم ممول من قبلك | -10.00' }] } }] } });
    assert.equal((await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'shadow' })).status, 200);
    t.advance(9000); await as('GET', '/api/transfer/queue?day=2026-10-22'); await notesReady(t, admin, w);
    assert.equal((await as('POST', '/api/transfer/job', { ...job, ref: '3977600002', payment: 'paid', sign: '', restaurantDiscount: 0 })).status, 200);
    n = (await w('/api/apex-writer/next')).body; assert.equal(n.mode, 'shadow'); assert.equal(n.job.db, 'shadow');
    assert.equal((await w('/api/apex-writer/result', { source: 'talabat', ref: '3977600002', ok: true, preview: true, db: 'shadow', total: 120.5, detail: 'sub=105.7' })).status, 200);
    assert.equal(n.job.sign, 'خصم طلبات 22.00');
    assert.equal(n.job.restaurantDiscount, 32, 'paid deducts restaurant and platform shares');
    const savedDiscount = JSON.parse((await t.app.db.prepare('SELECT payload FROM transfer_jobs WHERE ref = ?').get('3977600002')).payload);
    assert.equal(savedDiscount.sign, 'خصم طلبات 22.00', 'a different returned price never erases the recorded platform discount');
    const pj = (await as('GET', '/api/transfer/queue?day=2026-10-22')).body.orders.find(o => o.ref === '3977600002').job;
    assert.equal(pj.state, 'auto_preview'); assert.equal(pj.result.preview, true); assert.equal(pj.result.detail, 'sub=105.7');

    // Karim 10-11 (#655): a cash order's discount that does not say who pays — the employee's split, never a guess.
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id: '3977600003', store, status: 'ACCEPTED', placedAt: at(2), total: 250, detail: { customer: { name: 'Z', phone: '01000000003', address: 'شارع 8، عمارة 4' }, bill: [{ k: 'خصم', text: 'خصم 30% على بعض المنتجات | -90.00' }, { k: 'مجموع', text: 'مجموع | 250.00' }] } }] } });
    t.advance(9000); await as('GET', '/api/transfer/queue?day=2026-10-22'); await notesReady(t, admin, w);
    const q3 = (await as('GET', '/api/transfer/queue?day=2026-10-22')).body.orders.find(o => o.ref === '3977600003');
    assert.equal(q3.discounts[0].who, null); assert.equal(q3.discounts[0].amount, 90, 'the money after «|», not the 30 of «30%»'); assert.equal(q3.target, 250, 'no Talabat share known yet');
    const j3 = { ...job, ref: '3977600003', payment: 'cash', sign: '', restaurantDiscount: 0, targetTotal: 295 };
    const no = await as('POST', '/api/transfer/job', j3);
    assert.equal(no.status, 400); assert.match(no.body.error, /حدد الخصم على مين/);
    assert.equal((await as('POST', '/api/transfer/job', { ...j3, discountSplit: [{ text: 'غلط', amount: 90, restaurant: 45 }] })).status, 400, 'a split for another line is not taken');
    const ok3 = await as('POST', '/api/transfer/job', { ...j3, discountSplit: [{ text: q3.discounts[0].text, amount: 90, restaurant: 45 }] }); assert.equal(ok3.status, 200, JSON.stringify(ok3.body));
    n = (await w('/api/apex-writer/next')).body;
    assert.equal(n.job.restaurantDiscount, 45, 'our half comes off on Apex'); assert.equal(n.job.sign, 'خصم طلبات 45.00', 'Talabat\'s half in the special mark');
  } finally { await t.close(); }
});

test('Talabat live screen (Arabic) payment: the payment line decides, never «التحصيل من العميل»', () => {
  return import('../src/transfer.js').then(({ talabatPayment }) => {
    const paid = [{ k: 'المجموع الفرعي', text: 'المجموع الفرعي | 389.00 ج.م' }, { k: 'رسوم التوصيل', text: 'رسوم التوصيل | 40.00 ج.م' }, { k: 'التحصيل من العميل', text: 'التحصيل من العميل | 0.00 ج.م' }, { k: 'payment', text: 'ONLINE' }, { k: 'payment', text: 'تم الدفع بواسطة CREDIT_CARD' }];
    assert.equal(talabatPayment(paid), 'paid', 'real live screen 2026-10-31: online card, nothing to collect');
    assert.equal(talabatPayment([{ k: 'التحصيل من العميل', text: 'التحصيل من العميل | 437.00 ج.م' }]), null, 'the collect amount alone says nothing');
    assert.equal(talabatPayment([{ k: 'التحصيل من العميل', text: 'التحصيل من العميل | 0.00 ج.م' }, { k: 'payment', text: 'CASH' }]), 'cash', 'a cash order can show 0.00 to collect');
  });
});

test('transfer page: a discount under the dish is split by who funds it (real order #9171, 31-10-2026)', async () => {
  const t0 = cairoToUtc(2026, 10, 31, 19, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 10 * 60000 });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const tok = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const push = body => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body });
    const store = 'الدهان سيتي ستار مول، مدينة نصر';
    await push({ codes: [{ id: '4688946021', code: '9171', store }] });
    await push({ orders: [{ id: '4688946021', store, status: 'ACCEPTED', placedAt: at(0), total: 256.63, detail: { receivedAt: at(0), acceptedAt: at(0.5), subtotal: 299,
      items: [{ qty: 1, name: 'عرض وجبة نصف دجاجة مشوية', price: 299, modifiers: [], modifierRead: true, modifierComplete: true, options: [],
        discountLines: ['خصم | -89.70 ج.م.', 'خصم 30% على بعض المنتجات | -89.70 ج.م.', 'ممول من قبلك | -44.85 ج.م.', 'ممول من قبل Talabat | -44.85 ج.م.'] }],
      bill: [{ k: 'المجموع الفرعي', text: 'المجموع الفرعي | 299.00 ج.م.' }, { k: 'Item Discounts', text: 'Item Discounts | -89.70 ج.م.' }, { k: 'مجموع', text: 'مجموع | 256.63 ج.م.' }, { k: 'التحصيل من العميل', text: 'التحصيل من العميل | 0.00 ج.م.' }] } }] });
    t.advance(9000);
    const o = (await t.call('GET', '/api/transfer/queue?day=2026-10-31', { headers: { 'x-transfer-session': tok } })).body.orders[0];
    assert.deepEqual(o.discounts.map(d => [d.who, d.amount]).sort(), [['platform', 44.85], ['restaurant', 44.85]], 'half the restaurant\'s (deducted), half Talabat\'s (special mark); the bill\'s total is not counted again');
    assert.deepEqual(o.items[0].freeOptions, [], 'discount lines are not comments');
    assert.equal(o.target, 301.48, 'Apex must total what the customer pays plus Talabat\'s share');
  } finally { await t.close(); }
});

test('Talabat/Apex: admin\'s stop changes are queued per outlet and per Apex branch, applied only when turned on, and removed once done', async () => {
  const t = await start({ at: cairoToUtc(2026, 10, 31, 21, 0, 0) });
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const scr = { 'x-talabat-token': token };
    let c = (await admin('GET', '/api/talabat/stock-config')).body;
    const nefa = c.products.find(p => p.name === 'Nefa').id;
    await admin('POST', '/api/talabat/stock-config', { store: 'الدهان سيتي ستار مول، مكرم عبيد', stopped: [nefa, 'not-a-dish'] });
    assert.equal((await t.call('GET', '/api/talabat/stock')).status, 401);
    let s = (await t.call('GET', '/api/talabat/stock', { headers: scr })).body;
    assert.equal(s.apply, false, 'nothing is applied until admin turns it on');
    assert.deepEqual(s.queue, { 'HF_EG;608556': { [nefa]: 'stop' } }, 'Makram Ebeid outlet');
    const { token: wt } = (await admin('POST', '/api/apex-writer', { action: 'token' })).body;
    const w = { 'x-apex-writer': wt };
    assert.deepEqual((await t.call('POST', '/api/apex-writer/stock-next', { headers: w, body: {} })).body, { apply: false, queue: {} });
    await admin('POST', '/api/talabat/stock-config', { action: 'apply', talabat: true, apex: true });
    const aq = (await t.call('POST', '/api/apex-writer/stock-next', { headers: w, body: {} })).body.queue;
    assert.ok(Object.keys(aq['2'] || {}).length >= 1 && Object.values(aq['2']).every(v => v === 'stop'), 'Apex branch 2: the Nefa items');
    await t.call('POST', '/api/talabat/stock/report', { headers: scr, body: { outlet: 'HF_EG;608556', outletName: 'El Dahan, Makram Ebeid', unavailable: [nefa], done: [{ id: nefa, act: 'stop', ok: true }] } });
    s = (await t.call('GET', '/api/talabat/stock', { headers: scr })).body;
    assert.deepEqual(s.queue, {}, 'done → off the queue');
    await t.call('POST', '/api/apex-writer/stock', { headers: w, body: { done: Object.keys(aq['2']).map(no => ({ branch: 2, itemNo: no, act: 'stop', ok: true })) } });
    assert.deepEqual((await t.call('POST', '/api/apex-writer/stock-next', { headers: w, body: {} })).body.queue, { 2: {} });
    c = (await admin('GET', '/api/talabat/stock-config')).body;
    assert.deepEqual(c.actual['HF_EG;608556'].unavailable, [nefa]);
    // Resuming queues the opposite change.
    await admin('POST', '/api/talabat/stock-config', { store: 'الدهان سيتي ستار مول، مكرم عبيد', stopped: [] });
    assert.deepEqual((await t.call('GET', '/api/talabat/stock', { headers: scr })).body.queue, { 'HF_EG;608556': { [nefa]: 'resume' } });
  } finally { await t.close(); }
});

test('Talabat: an extra Firefox profile (a branch\'s Live Orders) gets its own key without stopping the main screen', async () => {
  const t = await start({ at: cairoToUtc(2026, 10, 31, 22, 0, 0) });
  try {
    const admin = await t.admin();
    const main = (await admin('POST', '/api/talabat/token')).body.token;
    const extra = (await admin('POST', '/api/talabat/token', { extra: true })).body.token;
    const push = tok => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': tok }, body: { codes: [{ id: '4688946021', code: '9171', store: 'الدهان، مدينتي' }] } });
    assert.equal((await push(main)).status, 200, 'main still works');
    const r = await push(extra);
    assert.equal(r.status, 200, 'extra works too');
    assert.equal(r.body.phones, false, 'only the main screen sends WhatsApp');
    assert.equal((await t.call('GET', '/api/talabat/actions', { headers: { 'x-talabat-token': extra } })).status, 200);
    assert.equal((await push('tal_' + '0'.repeat(48))).status, 401);
    const dev = await t.call('POST', '/api/talabat/push', { headers: { 'x-device-token': '7000865f1220458f86506b41a97cab7d' }, body: { codes: [{ id: '4688946022', code: '9172', store: 'الدهان، مدينتي' }] } });
    assert.equal(dev.status, 200, 'a Live Orders tab on any PC with the extension works without linking');
    assert.equal(dev.body.phones, false);
    assert.equal((await t.call('POST', '/api/talabat/push', { headers: { 'x-device-token': 'nope' }, body: { codes: [] } })).status, 401);
  } finally { await t.close(); }
});

test('Talabat: an order first seen on a live screen shows on the transfer page at once (before Order History has it)', async () => {
  const t = await start({ at: cairoToUtc(2026, 10, 31, 23, 0, 0) });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const tok = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    await t.call('POST', '/api/talabat/push', { headers: { 'x-device-token': '7000865f1220458f86506b41a97cab7d' }, body: { codes: [{ id: '4689282172', code: '9301', store: 'الدهان سيتي ستار مول، مكرم عبيد' }] } });
    const q = (await t.call('GET', '/api/transfer/queue?day=2026-10-31', { headers: { 'x-transfer-session': tok } })).body;
    assert.deepEqual(q.orders.map(o => [o.ref, o.code]), [['4689282172', '9301']]);
  } finally { await t.close(); }
});

test('transfer page: a live order read from the page data (real shape, 01-11-2026) gives customer, paid, discount by funder, English dish names and Arabic add-ons on Apex', async () => {
  const t = await start({ at: cairoToUtc(2026, 10, 31, 15, 20, 0) });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const tok = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const dev = { 'x-device-token': '7000865f1220458f86506b41a97cab7d' };
    await t.call('POST', '/api/talabat/push', { headers: dev, body: { codes: [{ id: '4688138970', code: '3356', store: 'الدهان, مدينتي - ساوث بارك', pay: 'ONLINE' }] } });
    await t.call('POST', '/api/talabat/push', { headers: dev, body: { orders: [{ id: '4688138970', store: 'الدهان, مدينتي - ساوث بارك', detail: {
      receivedAt: '2026-10-31T13:10:52.026Z', acceptedAt: '2026-10-31T13:10:57.324Z', subtotal: 565,
      customer: { name: 'Hend Atia', phone: '01202427365', address: 'الاسكان القومي، الشروق - المنطقة الاولي، القاهرة — مبنى: 4 — الدور: الاول — الشقة: شقة 11' },
      items: [{ qty: 1, name: 'ساندوتش كباب', productId: '3114762279', price: 179, options: [{ qty: 3, name: 'رول', price: 0, productId: '3114764287' }] },
        { qty: 3, name: 'نصف دجاجة مشوية علي الفحم', productId: '3114762439', price: 226, options: [{ qty: 2, name: 'ممبار', price: 50, productId: '3114765000' }] },
        { qty: 1, name: 'ممبار', productId: '3114762263', price: 110, options: [] }],
      bill: [{ k: 'المجموع الفرعي', text: 'المجموع الفرعي | 565' }, { k: 'رسوم الخدمة', text: 'رسوم الخدمة | 8' }, { k: 'رسوم التوصيل', text: 'رسوم التوصيل | 40' },
        { k: 'خصم ممول من قبلك', text: 'خصم ممول من قبلك | -40.75' }, { k: 'خصم ممول من قبل Talabat', text: 'خصم ممول من قبل Talabat | -20' },
        { k: 'مجموع', text: 'مجموع | 552.25' }, { k: 'التحصيل من العميل', text: 'التحصيل من العميل | 0' }, { k: 'payment', text: 'ONLINE' }, { k: 'payment', text: 'تم الدفع بواسطة CREDIT_CARD' },
        { k: 'ملاحظة العميل', text: 'ملاحظة العميل | من غير بصل' }] } }] } });
    t.advance(9000);
    const o = (await t.call('GET', '/api/transfer/queue?day=2026-10-31', { headers: { 'x-transfer-session': tok } })).body.orders[0];
    assert.equal(o.code, '3356'); assert.equal(o.payment, 'paid'); assert.equal(o.branch, 'الدهان, مدينتي - ساوث بارك', 'the name Order History uses');
    assert.equal(o.customer.phone, '01202427365'); assert.match(o.customer.address, /الدور: الاول/);
    assert.deepEqual(o.discounts.map(d => [d.who, d.amount]).sort(), [['platform', 20], ['restaurant', 40.75]]);
    assert.equal(o.target, 572.25, 'what the customer pays + Talabat\'s share');
    assert.equal(o.note, 'من غير بصل');
    assert.deepEqual(o.items.map(i => i.name), ['Kebab Sandwich', 'Half grilled chicken on charcoal', 'Mombar'], 'menu names from the product number');
    assert.ok(o.items[1].apex.some(a => a.no === '0107001'), 'half chicken suggested');
    // Talabat's own totals prove its discounted option price and quantity are for the whole line.
    assert.deepEqual(o.items[1].addons.map(a => [a.name, a.qty, a.apex.map(x => x.no)]), [['ممبار', 2, ['0103001']]], 'paid Arabic add-on → its Apex item and whole-line count');
    assert.deepEqual(o.items[0].freeOptions, ['3× رول']);
    assert.equal(o.items[1].qty, 3); // Two additions in total, not six for three dishes.
  } finally { await t.close(); }
});

test('a failed or stuck live automatic transfer is told to the call center at once (Karim 01-11: #53)', async () => {
  const t = await start({ at: Date.now() });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const sara = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const as = (method, path, body) => t.call(method, path, { body, headers: { 'x-transfer-session': sara } });
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const push = id => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { codes: [{ id, code: id.slice(-2), store: 'الدهان، التجمع الخامس' }], orders: [{ id, store: 'الدهان، التجمع الخامس - البنفسج', status: 'ACCEPTED', placedAt: new Date(t.clock.now).toISOString(), total: 300, detail: { customer: { name: 'X', phone: '0100000' + id.slice(-4), address: 'شارع 9 عمارة 12' } } }] } });
    await push('3977600053'); await push('3977600054');
    assert.equal((await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'live', confirm: 'LIVE' })).status, 200);
    t.advance(9000); await as('GET', '/api/transfer/queue'); await notesReady(t, admin);
    const job = ref => ({ source: 'talabat', ref, action: 'auto', payment: 'cash', branchNo: 1, locationNo: 218, items: [{ itemNo: '0108004', qty: 2 }], expectedTotal: 300, code: ref.slice(-2), label: 'x' });
    assert.equal((await as('POST', '/api/transfer/job', job('3977600053'))).status, 200);
    const wtoken = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token;
    const w = (path, body) => t.call('POST', path, { body: body || {}, headers: { 'x-apex-writer': wtoken } });
    assert.equal((await w('/api/apex-writer/next')).body.job.ref, '3977600053');
    await w('/api/apex-writer/result', { source: 'talabat', ref: '3977600053', ok: false, db: 'live', error: 'Exception calling "ExecuteReader" with "0" argument(s): "String or binary data would be truncated."' });
    const log = () => t.app.db.raw.prepare("SELECT key, text, target FROM telegram_log WHERE kind = 'transferFailed' ORDER BY id").all();
    let l = log();
    assert.equal(l.length, 1); assert.equal(l[0].target, 'online'); assert.match(l[0].text, /#53/); assert.match(l[0].text, /كلام أطول من خانة/); assert.match(l[0].text, /سجّله على Apex بإيدك/);
    // Sent and never answered: after 3 minutes, one message.
    assert.equal((await as('POST', '/api/transfer/job', job('3977600054'))).status, 200);
    t.advance(4 * 60000); await admin('GET', '/api/apex-writer'); await new Promise(r => setTimeout(r, 30));
    l = log(); assert.equal(l.length, 2); assert.match(l[1].text, /#54/); assert.match(l[1].text, /مارد/);
    t.advance(2 * 60000); await admin('GET', '/api/apex-writer'); await new Promise(r => setTimeout(r, 30));
    assert.equal(log().length, 2, 'once');
  } finally { await t.close(); }
});

test('the cashier note hold waits for staff and preserves the original instruction', async () => {
  const t = await start({ at: Date.now() });
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/apex-writer', { action: 'token' })).body;
    const ref = '3977600051', source = 'talabat', note = 'فريك بدل الأرز';
    const db = t.app.db.raw;
    db.prepare("INSERT INTO transfer_jobs (source, ref, day, state, employee_name, at, payload) VALUES (?, ?, ?, 'auto_sending', ?, ?, ?)").run(source, ref, '2026-11-21', 'المرصد آلي', t.clock.now, JSON.stringify({ source, ref, note }));
    const result = () => t.call('POST', '/api/apex-writer/result', { headers: { 'x-apex-writer': token },
      body: { source, ref, ok: false, db: 'live', error: 'العميل طالب «فريك» ومش موجود في أصناف Apex — كلّم العميل وبعدين ابعته تاني' } });
    const job = () => db.prepare('SELECT state, payload, result FROM transfer_jobs WHERE source = ? AND ref = ?').get(source, ref);
    assert.equal((await result()).status, 200);
    assert.equal(job().state, 'auto_failed');
    assert.equal(JSON.parse(job().payload).note, note);
    assert.match(JSON.parse(job().result).error, /كلّم العميل/);
    assert.equal((await result()).status, 409, 'not in flight anymore');
    assert.equal(job().state, 'auto_failed', 'no automatic retry without staff');
  } finally { await t.close(); }
});

test('whose order: a failed automatic transfer is free for anyone; one on Apex or on its way cannot be taken again', async () => {
  const t = await start({ at: Date.now() });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' }); await t.employee(admin, { name: 'منى', code: 'E2', pin: '2222' });
    const tok = async pin => (await t.call('POST', '/api/transfer/login', { body: { pin } })).body.token;
    const sara = await tok('1111'), mona = await tok('2222');
    const as = s => (method, path, body) => t.call(method, path, { body, headers: { 'x-transfer-session': s } });
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id: '3977800001', store: 'الدهان، التجمع الخامس', status: 'ACCEPTED', placedAt: new Date(t.clock.now).toISOString(), total: 300, detail: { customer: { name: 'X', phone: '01000008001', address: 'شارع 9 عمارة 12' } } }] } });
    await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'live', confirm: 'LIVE' });
    t.advance(9000); await as(sara)('GET', '/api/transfer/queue'); await notesReady(t, admin);
    const job = { source: 'talabat', ref: '3977800001', action: 'auto', payment: 'cash', branchNo: 1, locationNo: 218, items: [{ itemNo: '0108004', qty: 2 }], expectedTotal: 300, code: '01', label: 'x' };
    assert.equal((await as(sara)('POST', '/api/transfer/job', job)).status, 200);
    assert.equal((await as(mona)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977800001', action: 'claim' })).status, 409, 'on its way to Apex');
    assert.equal((await as(sara)('POST', '/api/transfer/job', job)).status, 409, 'not sent twice');
    const wtoken = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token;
    const w = (path, body) => t.call('POST', path, { body: body || {}, headers: { 'x-apex-writer': wtoken } });
    await w('/api/apex-writer/next');
    assert.equal((await as(sara)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977800001', action: 'release' })).status, 409, 'cannot be dropped while the writer has it');
    await w('/api/apex-writer/result', { source: 'talabat', ref: '3977800001', ok: false, db: 'live', error: 'x' });
    // Failed under Sara's name: Mona can take it and mark it entered by hand.
    assert.equal((await as(mona)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977800001', action: 'claim' })).status, 200);
    assert.equal((await as(sara)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977800001', action: 'claim' })).status, 409, 'now with Mona');
    const day0 = t.app.db.raw.prepare("SELECT day FROM talabat_orders WHERE id = '3977800001'").get().day;
    const okeyW = (await admin('POST', '/api/orders/token')).body.token;
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': okeyW }, body: { v: 1, day: day0, online: [], locations: [{ no: 218, name: 'التجمع الخامس', branch: 1, service: 20 }] } });
    assert.equal((await as(mona)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977800001', action: 'entered', payment: 'cash', branchNo: 1, locationNo: 218 })).status, 200);
    assert.equal((await as(sara)('POST', '/api/transfer/job', { source: 'talabat', ref: '3977800001', action: 'entered', payment: 'cash', branchNo: 1, locationNo: 218 })).status, 409, 'Mona entered it');
  } finally { await t.close(); }
});


test('worker queue does not await I/O owned by a different request', async () => {
  const t = await start();
  let release;
  try {
    const admin = await t.admin();
    t.app.db.kind = 'd1';
    const prepare = t.app.db.prepare.bind(t.app.db);
    let first = true, entered;
    const blocked = new Promise(r => { release = r; });
    const ready = new Promise(r => { entered = r; });
    t.app.db.prepare = sql => {
      const statement = prepare(sql);
      if (first && sql === 'SELECT data FROM orders_days WHERE day = ?') {
        first = false;
        const get = statement.get.bind(statement);
        statement.get = async (...args) => { entered(); await blocked; return get(...args); };
      }
      return statement;
    };
    const pending = admin('GET', '/api/transfer/queue');
    await ready;
    const independent = await Promise.race([
      admin('GET', '/api/transfer/queue'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('queue waited on another request')), 1500))
    ]);
    // 11-13 (ChatGPT, transfer-build-lease): another request never waits — it gets the list or a quick «بتتحدّث» (503).
    assert.ok([200, 503].includes(independent.status), String(independent.status));
    release();
    assert.equal((await pending).status, 200);
  } finally { release?.(); await t.close(); }
});

test('manual refresh reuses the completed queue when another Worker owns the build lease', async () => {
  const now = Date.parse('2026-11-22T23:53:00+02:00'), day = '2026-11-22';
  const t = await start({ at: now });
  try {
    const admin = await t.admin(), db = t.app.db;
    db.kind = 'd1';
    db.raw.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('transfer-build:' + day, String(now + 30000));
    const prepare = db.prepare;
    let completed = false;
    db.prepare = sql => {
      if (!completed && sql === 'SELECT at, data FROM transfer_cache WHERE day = ?') {
        completed = true;
        db.raw.prepare('INSERT INTO transfer_cache (day,at,data) VALUES (?,?,?)').run(day, now, JSON.stringify({ at: now, list: [], locations: [] }));
        db.raw.prepare('DELETE FROM settings WHERE key=?').run('transfer-build:' + day);
      }
      return prepare(sql);
    };
    const r = await admin('POST', '/api/transfer/refresh');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.manualRefresh.queueAt, new Date(now).toISOString());
    assert.deepEqual(r.body.orders, []);
  } finally { await t.close(); }
});

test('D1 polling picks up the completed snapshot and identifies a busy build while showing older data', async () => {
  const now = Date.parse('2026-11-23T00:34:00+02:00'), day = '2026-11-22';
  const t = await start({ at: now });
  try {
    const admin = await t.admin(), db = t.app.db;
    db.kind = 'd1';
    const save = at => db.raw.prepare('INSERT OR REPLACE INTO transfer_cache (day,at,data) VALUES (?,?,?)').run(day, at, JSON.stringify({ at, list: [], locations: [] }));
    save(now - 20000);
    db.raw.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('transfer-build:' + day, String(now + 30000));
    const before = await admin('GET', '/api/transfer/queue');
    assert.deepEqual([before.status, before.body.stale, before.body.refreshing, before.body.snapshotAt], [200, true, true, new Date(now - 20000).toISOString()]);
    const prepare = db.prepare;
    let published = false;
    db.prepare = sql => {
      if (!published && sql.includes('CAST(settings.value AS INTEGER) <= ?')) { published = true; save(now); }
      return prepare(sql);
    };
    const after = await admin('GET', '/api/transfer/queue');
    assert.deepEqual([after.status, after.body.stale, after.body.snapshotAt], [200, false, new Date(now).toISOString()]);
    const cached = await t.app.transferQueue(day, { now, cachedOnly: true });
    assert.equal(cached.snapshotAt, new Date(now).toISOString());
    save(now + 5000);
    const latest = await t.app.transferQueue(day, { now: now + 6000, cachedOnly: true });
    assert.equal(latest.snapshotAt, new Date(now + 5000).toISOString());
  } finally { await t.close(); }
});

test('a weight under the dish is its size, never a paid add-on («1 كيلو» 1,509 under Veal Ribs)', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 10 * 60000 });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const sara = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const store = 'الدهان، التجمع الخامس - البنفسج';
    const item = (name, options) => ({ qty: 1, name, price: 0, modifierRead: true, modifierComplete: true, options });
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id: '3977600009', store, status: 'ACCEPTED', placedAt: at(0), total: 1600,
      detail: { customer: { name: 'K', phone: '01000000009' }, items: [
        item('Veal Ribs', [{ qty: 1, name: '1 كيلو', price: 1509 }, { qty: 1, name: 'نص سوى', price: 0 }]),
        item('Veal Ribs', [{ qty: 1, name: '‏١ کیلو', price: 1509 }]),
        item('Veal Ribs', [{ qty: 1, name: 'Third Kilo', price: 580 }]),
        item('Kofta', [{ qty: 1, name: 'Quarter Kilo', price: 214 }, { qty: 2, name: 'Basmati Rice', price: 71 }])], bill: [] } }] } });
    const o = (await t.call('GET', '/api/transfer/queue?day=2026-10-22', { headers: { 'x-transfer-session': sara } })).body.orders.find(x => x.ref === '3977600009');
    assert.equal(o.items[0].size, 'كيلو'); assert.equal(o.items[0].sizeOption, '1 كيلو'); assert.deepEqual(o.items[0].addons, []);
    assert.equal(o.items[1].size, 'كيلو', 'Persian letters, Arabic digit, direction mark'); assert.deepEqual(o.items[1].addons, []);
    assert.deepEqual(o.items[2].apex.map(a => a.no), ['0108031'], 'a third kilo of veal ribs must not become lamb');
    assert.equal(o.items[3].size, 'ربع كيلو'); assert.deepEqual(o.items[3].apex.map(a => a.no), ['0108004']);
    assert.deepEqual(o.items[3].addons.map(a => a.name), ['Basmati Rice'], 'a real add-on stays one');
  } finally { await t.close(); }
});

// 11-16 (#5473 at 10:38): before Apex's first order of the day the cashier sends nothing for the new day; the areas
// to choose from are the last day's.
test('transfer page: the areas are there before the cashier sends the new day', async () => {
  const t = await start({ at: cairoToUtc(2026, 10, 23, 10, 30, 0) });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const okey = (await admin('POST', '/api/orders/token')).body.token;
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': okey }, body: { v: 1, day: '2026-10-22', online: [], locations: [{ no: 370, name: 'مدينتى', branch: 3, service: 39.47 }] } });
    const tok = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const placedAt = new Date(t.clock.now - 180000).toISOString();
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [
      { id: '3977600081', store: 'الدهان مدينتي ساوث بارك', status: 'ACCEPTED', placedAt, detail: { deliveryType: 'delivery' } },
      { id: '3977600082', store: 'الدهان مدينتي ساوث بارك', status: 'ACCEPTED', placedAt, detail: { deliveryType: 'SELF_PICKUP' } },
    ] } });
    const q = (await t.call('GET', '/api/transfer/queue?day=2026-10-23', { headers: { 'x-transfer-session': tok } })).body;
    assert.deepEqual((q.locations || []).map(l => l.no), [370]);
    for (const [ref, pickup, locationNo, areaService] of [['3977600081', false, 370, 39.47], ['3977600082', true, 372, 0]]) {
      const r = await t.call('POST', '/api/transfer/job', { headers: { 'x-transfer-session': tok }, body: {
        source: 'talabat', ref, action: 'entered', payment: 'cash', branchNo: 3, ...(pickup ? {} : { locationNo })
      } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const job = JSON.parse(t.app.db.raw.prepare('SELECT payload FROM transfer_jobs WHERE ref = ?').get(ref).payload);
      assert.deepEqual([job.locationNo, job.areaService, !!job.pickup], [locationNo, areaService, pickup]);
    }
  } finally { await t.close(); }
});

// Karim 12-02 (Talabat #7755 waited 5 minutes for its card): a card read that failed on the cashier PC (the lookup timed out) is
// asked again after 30 seconds; a good read is left alone for 5 minutes.
test('card reads: a failed read is asked again after 30 seconds, a good one after 5 minutes', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 10 * 60000 });
  try {
    const admin = await t.admin();
    const wt = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token;
    const w = (path, body) => t.call('POST', path, { body: body || {}, headers: { 'x-apex-writer': wt } });
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const store = 'الدهان، التجمع الخامس - البنفسج';
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { codes: [{ id: '3977500009', code: '2709', store }] } });
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id: '3977500009', store, status: 'ACCEPTED', placedAt: at(0), total: 300, detail: { receivedAt: at(0), acceptedAt: at(0.5), subtotal: 300,
      items: [{ qty: 1, name: 'Kofta', price: 300 }], customer: { name: 'Mona', address: 'Street 9', phone: '01000000009' }, bill: [{ k: 'Subtotal', text: 'Subtotal | E£300.00' }, { k: 'Payment method', text: 'Payment method | Cash' }] } }] } });
    const ask = async () => ((await w('/api/apex-writer/customer-notes/pending')).body.pending || []).filter(x => x.ref === '3977500009');
    let p = await ask(); assert.equal(p.length, 1, 'never read: asked');
    await w('/api/apex-writer/customer-notes/result', { results: p.map(x => ({ ...x, status: 'error' })) });
    assert.equal((await ask()).length, 0, 'just failed: not asked again at once');
    t.advance(35000);
    p = await ask(); assert.equal(p.length, 1, 'failed read: asked again after 30 seconds');
    await w('/api/apex-writer/customer-notes/result', { results: p.map(x => ({ ...x, status: 'none' })) });
    t.advance(35000);
    assert.equal((await ask()).length, 0, 'good read: left alone for 5 minutes');
  } finally { await t.close(); }
});

test('queue: a Talabat order read only from the page look carries partialRead; a full read does not', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 10 * 60000 });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const sara = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const store = 'الدهان، التجمع الخامس - البنفسج';
    const push = (id, items, m = 0) => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{ id, store, status: 'ACCEPTED', placedAt: at(m), total: 300, detail: { items } }] } });
    await push('3977700001', [{ qty: 1, name: 'Pepsi Can', price: 35 }]);
    const get = async () => (await t.call('GET', '/api/transfer/queue?day=2026-10-22', { headers: { 'x-transfer-session': sara } })).body.orders.find(o => o.ref === '3977700001');
    assert.equal((await get()).partialRead, true);
    t.advance(1000);
    await push('3977700001', [{ qty: 1, name: 'Miranda Cans', productId: '3114762335', price: 35 }]);
    t.advance(120000);
    assert.equal((await get()).partialRead, undefined);
  } finally { await t.close(); }
});

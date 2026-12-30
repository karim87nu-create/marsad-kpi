'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const { decide, lostOut } = require('../src/autotransfer.js');
const { APEX_PRICES } = require('../src/menu-seed.js');
const { normArabic } = require('../src/apex-customer-notes.js');
const { panelArea } = require('../src/site.js');

const T = v => Math.round(v * 1.14 * 100) / 100;
const KOFTA = '0108004', P = T(APEX_PRICES[KOFTA]);
const NOW = Date.parse('2026-10-22T18:00:00Z');
const base = (over = {}) => ({ source: 'talabat', ref: '1', code: '11', at: new Date(NOW - 5 * 60000).toISOString(), status: 'ACCEPTED', apexBranch: 1, payment: 'cash', subtotal: P,
  customer: { name: 'كريم', phone: '01000000001', address: 'شارع 90', talabatArea: 'البنفسج', nameEn: 'Karim' }, areaGuess: { no: 218, seen: 3 }, discounts: [], bill: [], detailRead: true,
  items: [{ qty: 1, name: 'Kofta', price: P, modifiersComplete: true, apex: [{ no: KOFTA }], addons: [] }], apexCustomerNote: { status: 'none', checkedAt: new Date(NOW - 60000).toISOString() }, job: null, ...over });
const X = { now: NOW, locations: [{ no: 218, name: 'التجمع الخامس', branch: 1, service: 20 }, { no: 300, name: 'مدينة نصر', branch: 2, service: 20 }] };

// Karim 11-11 «عايز اعمل تحويل طلبات تلقائي» — only an order where everything is certain goes by itself.
test('catch-net: an order that went out with no Apex write and no job is a silent loss (Karim 12-29)', () => {
  const now = NOW, L = (over = {}, job, at = now - 10 * 60000) => lostOut({ source: 'talabat', ref: '9', code: '94', out: true, status: 'DELIVERED', at: new Date(at).toISOString(), ...over }, job, now);
  assert.equal(L(), true, 'out + no apex + no job = lost');
  assert.equal(L({ out: false }), false, 'still in the branch is not lost yet');
  assert.equal(L({ apex: { no: 5 } }), false, 'registered on Apex');
  assert.equal(L({ done: true }), true, 'the queue marks every order that went out as done: still lost');
  assert.equal(L({ status: 'CANCELLED' }), false, 'a cancellation is not a lost sale');
  assert.equal(L({ status: 'REJECTED' }), false);
  for (const st of ['auto_pending', 'auto_sending', 'auto_retry_pending', 'auto_done', 'entered', 'claimed', 'auto_failed'])
    assert.equal(L({}, { state: st }), false, 'has a job: ' + st);
  assert.equal(L({}, { state: 'auto_cancelled' }), true, 'a cancelled job is not a live write');
  assert.equal(L({}, undefined, now - 2 * 60000), false, 'inside the grace window, give the matcher time');
  assert.equal(L({ source: 'site', code: null, ref: '35496' }), true, 'website orders too');
});

test('auto transfer: decides only on certain orders and says why not', () => {
  const ok = decide(base(), X);
  assert.equal(ok.ok, true, ok.why.join());
  const partial = decide(base({ partialRead: true }), X);
  assert.equal(partial.ok, false);
  assert.match(partial.why.join(' · '), /اتقرا ناقص من طلبات/);
  assert.equal(decide(base({ partialRead: undefined }), X).ok, true, 'a full read goes on as before');
  assert.deepEqual(ok.body.items, [{ itemNo: KOFTA, qty: 1, note: '' }]);
  assert.equal(ok.body.locationNo, 218); assert.equal(ok.body.branchNo, 1); assert.equal(ok.body.payment, 'cash');
  assert.equal(ok.body.customer.nameEn, undefined, 'the machine Arabic is not learned as a staff translation');
  const why = o => decide(base(o), X).why.join(' · ');
  const missingSubtotal = decide(base({ subtotal: null, target: 285 }), X);
  assert.equal(missingSubtotal.ok, true);
  assert.ok(missingSubtotal.warnings.includes('مجموع الأصناف على طلبات مش ظاهر'));
  assert.match(why({ subtotal: null, total: null }), /إجمالي طلبات مش ظاهر/);
  const uncertain = base().items.map(i => ({ ...i, addons: [{ name: 'ممبار', qty: null, apex: [{ no: '0103001' }] }] }));
  assert.equal(why({ items: uncertain }), 'عدد إضافة مش واضح: ممبار');
  // 11-20 (receipt #31675): a delivery whose address is only the area is not written; with a street it is.
  assert.match(why({ customer: { ...base().customer, address: 'التجمع الخامس', talabatArea: 'التجمع الخامس' } }), /العنوان فيه المنطقة بس/);
  assert.doesNotMatch(why(), /العنوان فيه المنطقة بس/);
  // A pickup has no address by design (zeros on Apex): never held for it, and it goes to the branch's «استلام» area.
  const pk = decide(base({ fulfillment: 'pickup', customer: { name: 'كريم', phone: '01000000001', address: '' }, areaGuess: { no: 218, how: 'pickup' } }), X);
  assert.doesNotMatch(pk.why.join(' '), /العنوان فيه المنطقة بس/); assert.equal(pk.ok, true, pk.why.join(' · ')); assert.equal(pk.body.locationNo, 353);
  assert.equal(decide(base({ apex: { no: 5 } }), X), null, 'already on Apex');
  assert.equal(decide(base({ job: { state: 'claimed' } }), X), null, 'with somebody');
  for (const at of [new Date(NOW - 10000).toISOString(), new Date(NOW + 5000).toISOString(), null]) {
    assert.equal(decide(base({ at }), X).ok, true, 'a ready order does not wait for its timestamp');
  }
  assert.match(why({ at: new Date(NOW).toISOString(), status: 'NEW' }), /لسه ما اتقبلش/);
  assert.match(why({ at: null, matching: { state: 'tentative' } }), /محتمل/);
  // 11-11: 9 website orders staff had entered by hand were written again hours later.
  assert.match(why({ at: new Date(NOW - 25 * 60000).toISOString() }), /أوردر قديم/);
  assert.equal(decide(base({ at: new Date(NOW - 25 * 60000).toISOString() }), X).quiet, true);
  assert.equal(decide(base({ source: 'site', sentToBranch: true }), X).ok, true, 'assigned on the website still needs Apex');
  assert.match(why({ source: 'site', sentToBranch: true, matching: { state: 'tentative' } }), /محتمل/);
  assert.equal(decide(base({ job: { state: 'released' } }), X).ok, true);
  const mixedAddress = decide(base({ customer: { ...base().customer, address: 'عمارة 6B، شارع Example Avenue' } }), X);
  assert.equal(mixedAddress.ok, true);
  assert.match(mixedAddress.warnings.join(), /اتنقلت زي ما العميل كتبها/);
  // 11-19: a booked order goes by itself an hour before its time; one with no time stays with staff.
  assert.match(why({ scheduled: true, scheduledAt: new Date(NOW + 2 * 3600000).toISOString(), at: new Date(NOW + 2 * 3600000).toISOString() }), /مجدول/);
  const due = new Date(NOW + 50 * 60000).toISOString();
  assert.equal(decide(base({ source: 'site', scheduled: true, scheduledAt: due, at: due }), X).ok, true, 'bookings go in their lead window');
  assert.match(why({ scheduled: true }), /مجدول/);
  assert.match(why({ items: [{ qty: 1, name: 'Kofta', price: P, modifiersComplete: true, apex: [{ no: KOFTA }, { no: '0108001' }], addons: [] }] }), /أكتر من اختيار/);
  assert.match(why({ items: [{ qty: 1, name: 'Kofta', price: P, modifiersComplete: false, apex: [{ no: KOFTA }], addons: [] }] }), /الإضافات مش ظاهرة/);
  assert.match(why({ payment: 'mixed' }), /كاش ولا مدفوع/);
  assert.match(why({ apexBranch: null }), /الفرع/);
  assert.match(why({ code: null }), /هاشتاج طلبات لسه ماظهرش/, 'Karim 11-14: never without the hashtag');
  assert.match(why({ areaGuess: { no: 218, seen: 1 } }), /لسه ما اتعلمتش/);
  assert.match(why({ areaGuess: { no: 300, seen: 4 } }), /فرع تاني/);
  assert.match(why({ discounts: [{ text: 'خصم', amount: 20, who: null }] }), /خصم مش واضح/);
  assert.equal(decide(base({ payment: 'paid', discounts: [{ text: 'خصم', amount: 20, who: null }] }), X).ok, true, 'paid: all of it comes off on Apex');
  // Karim 11-11: cash + one clear card discount goes by itself (taken on Apex); the customer's choices wait for a person.
  const cardOf = (directives, extra = {}) => ({ apexCustomerNote: { status: 'found', checkedAt: new Date(NOW - 60000).toISOString(), directives, text: 'خصم', custNo: '9', requiresReview: true, ...extra } });
  const cashDisc = decide(base(cardOf([{ kind: 'percent', value: 10 }])), X);
  assert.equal(cashDisc.ok, true, cashDisc.why.join()); assert.equal(cashDisc.body.apexNote.approved, true);
  assert.match(why({ payment: 'paid', ...cardOf([{ kind: 'percent', value: 10 }]) }), /يختار هدية أو يتأجل/);
  assert.match(why(cardOf([{ kind: 'item', name: 'رز' }])), /أصناف هدية/);
  assert.match(why(cardOf([{ kind: 'percent', value: 10 }, { kind: 'amount', value: 20 }])), /مش قادر يحسبها/);
  assert.match(why(cardOf([], { unrecognized: true })), /مش قادر يحسبها/);
  assert.match(why({ apexCustomerNote: { status: 'none', checkedAt: new Date(NOW - 15 * 60000).toISOString() } }), /قراءة بطاقة العميل/);
  assert.equal(decide(base({ apexCustomerNote: { status: 'found', checkedAt: new Date(NOW - 60000).toISOString(), directives: [], text: 'عميل قديم', custNo: '7' } }), X).ok, true, 'a card with nothing to give');
  // 11-12 (ChatGPT, Karim): price differences no longer stop the transfer; the delivery one is noted as a warning.
  assert.equal(decide(base({ subtotal: P * 1.5 }), X).ok, true);
  const del = decide(base({ bill: [{ k: 'رسوم التوصيل', text: 'رسوم التوصيل | 90' }] }), X);
  assert.equal(del.ok, true); assert.match(del.warnings.join(), /فرق سعر التوصيل/);

  // Website: Apex is up to 5% above the website; a pickup goes to the branch's pickup area.
  const site = { source: 'site', fulfillment: 'pickup', areaGuess: { no: 353, name: 'استلام فرع التجمع', how: 'pickup' }, subtotal: null, items: [{ qty: 1, name: 'كفتة', price: Math.round(P / 1.04), apex: [{ no: KOFTA }], addons: [] }] };
  const s = decide(base(site), X);
  assert.equal(s.ok, true, s.why.join()); assert.equal(s.body.locationNo, 353);
  assert.equal(decide(base({ ...site, items: [{ qty: 1, name: 'كفتة', price: Math.round(P / 1.2), apex: [{ no: KOFTA }], addons: [] }] }), X).ok, true);
  // A website delivery: the area of this customer's last automatic order to the same address.
  const sd = { source: 'site', fulfillment: 'delivery', areaGuess: undefined, subtotal: null, items: site.items };
  assert.match(decide(base(sd), X).why.join(), /لسه ما اتعلمتش/);
  assert.match(decide(base({ ...sd, customer: { name: 'x', phone: '0100', address: 'y' } }), X).why.join(), /مش ظاهرة في الأوردر/);
  // A learned area staff split between two Apex areas is not certain; an Apex area of exactly that name is.
  assert.match(decide(base({ areaGuess: { no: 218, seen: 7, share: 0.6 } }), X).why.join(), /أكتر من منطقة/);
  assert.equal(decide(base({ areaGuess: { no: 218, seen: 0, how: 'name' } }), X).ok, true);
  assert.equal(decide(base(sd), { ...X, customerArea: () => 218 }).ok, true);
});

test('legacy arrival-only waits are not counted as employee work', () => {
  const { autoReport } = require('../src/autotransfer.js');
  const r = autoReport([
    { source: 'talabat', ref: '1', decision: 'wait', reasons: 'لسه واصل' },
    { source: 'site', ref: '2', decision: 'wait', reasons: 'لسه واصل · الفرع مش واضح' },
  ]);
  assert.equal(r.totals.talabat.staff, 0);
  assert.equal(r.staff, 1);
  assert.deepEqual(r.reasons.map(x => x.reason), ['الفرع مش واضح']);
});

test('transfer report counts one order per reason and shows each unclear add-on', () => {
  const { autoReport } = require('../src/autotransfer.js');
  const r = autoReport([{ source: 'talabat', ref: '1', decision: 'wait',
    reasons: 'عدد إضافة مش واضح: ممبار · عدد إضافة مش واضح: ورق عنب' }]);
  assert.equal(r.reasons[0].orders, 1);
  assert.deepEqual(r.reasons[0].details, [{ name: 'ممبار', n: 1 }, { name: 'ورق عنب', n: 1 }]);
});

test('catch-net through the real queue: told once, also after a waiting alert, never while Apex is not read, never for one on Apex', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 10 * 60000 });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const sara = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const tick = async () => { t.advance(61000); await t.call('GET', '/api/transfer/queue?day=2026-10-22', { headers: { 'x-transfer-session': sara } }); return t.app.autoTransfer.tick(t.app.now(), { force: true }); };
    const { token } = (await admin('POST', '/api/talabat/token')).body, store = 'الدهان، التجمع الخامس - البنفسج';
    const push = orders => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders, codes: orders.map(o => ({ id: o.id, code: o.code, store })) } });
    const okey = (await admin('POST', '/api/orders/token')).body.token;
    const apexRead = () => t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': okey }, body: { v: 1, day: '2026-10-22', online: [], locations: [{ no: 218, name: 'التجمع الخامس', branch: 1, service: 20 }] } });
    const order = (id, code, status) => ({ id, code, store, status, placedAt: at(0), acceptedAt: at(0), total: 229 });
    await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'test' });
    await admin('POST', '/api/auto-transfer', { mode: 'on', confirm: 'ON' });
    await apexRead();
    // 71 went out unseen; 72 waits and is told as waiting, then goes out; 73 was written by the writer; 74 cancelled.
    await push([order('3977900071', '71', 'COMPLETED'), order('3977900072', '72', 'ACCEPTED'), order('3977900073', '73', 'COMPLETED'), order('3977900074', '74', 'CANCELLED')]);
    t.app.db.raw.prepare("INSERT INTO transfer_jobs (source, ref, day, state, employee_name, at, result) VALUES ('talabat', '3977900073', '2026-10-22', 'auto_done', 'المرصد آلي', ?, ?)").run(t0, JSON.stringify({ orderNo: 701631 }));
    const lost = () => t.app.db.raw.prepare("SELECT key, text, target FROM telegram_log WHERE kind = 'autoLost' ORDER BY key").all();
    // Apex not read for 5 minutes: nothing is called lost.
    t.advance(10 * 60000);
    await tick(); assert.equal(lost().length, 0, 'Apex is not being read');
    await apexRead();
    await tick(); await tick();
    assert.deepEqual(lost().map(x => x.key), ['lost:talabat:3977900071'], JSON.stringify(lost()));
    assert.equal(lost()[0].target, 'online'); assert.match(lost()[0].text, /#71/);
    t.app.db.raw.prepare("INSERT INTO auto_transfer_log (source, ref, day, code, decision, reasons, at, first_at, alerted) VALUES ('talabat','3977900072','2026-10-22','72','wait','مستني قراءة بطاقة العميل من Apex',?,?,1) ON CONFLICT(source, ref) DO UPDATE SET alerted = 1").run(t0, t0);
    await push([order('3977900072', '72', 'COMPLETED')]); await apexRead();
    await tick(); await tick();
    assert.deepEqual(lost().map(x => x.key), ['lost:talabat:3977900071', 'lost:talabat:3977900072']);
    assert.equal((await admin('GET', '/api/auto-transfer?day=2026-10-22')).body.totals.lost, 2);
  } finally { await t.close(); }
});

test('an order the branch marked «خرج» on Talabat before the Marsad wrote it still goes to Apex by itself (Karim 12-31, #5194 #5475)', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0);
  const t = await start({ at: t0 });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const sara = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const as = (m, p, body) => t.call(m, p, { body, headers: { 'x-transfer-session': sara } });
    const { token } = (await admin('POST', '/api/talabat/token')).body, store = 'الدهان، التجمع الخامس - البنفسج', now = () => t.app.now();
    const push = (id, code, status, at) => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { codes: [{ id, code, store }], orders: [{ id, code, store, status, placedAt: new Date(at).toISOString(), total: P,
      detail: { subtotal: P, acceptedAt: new Date(at).toISOString(), customer: { name: 'عميل', phone: '010000000' + code, area: 'البنفسج 5', address: 'شارع 90 عمارة 5' },
        items: [{ qty: 1, name: 'Kofta', productId: '1001', price: P, modifierRead: true, modifierComplete: true, options: [] }], bill: [{ k: 'مجموع', text: 'مجموع | ' + P }, { k: 'payment', text: 'Cash' }] } }] } });
    const okey = (await admin('POST', '/api/orders/token')).body.token;
    const apex = () => t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': okey }, body: { v: 1, day: '2026-10-22', online: [], locations: [{ no: 218, name: 'التجمع الخامس', branch: 1, service: 20 }] } });
    await apex();
    await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'test' });
    for (const r of ['old1', 'old2']) t.app.db.raw.prepare("INSERT INTO learned (kind, a, b, ref, value, at) VALUES ('transfer:area', ?, '218', ?, NULL, ?)").run(normArabic('البنفسج 5').slice(0, 120), r, t0);
    await admin('POST', '/api/auto-transfer', { mode: 'on', confirm: 'ON' });
    // Every «out» word Talabat uses, already out when the Marsad first reads it; 85 is an old one; 86 was cancelled.
    const out = { 3977900081: 'PICKED UP', 3977900082: 'PICKED_UP', 3977900083: 'IN_DELIVERY', 3977900084: 'COMPLETED' };
    for (const [id, st] of Object.entries(out)) await push(id, id.slice(-2), st, now() - 40000);
    await push('3977900085', '85', 'COMPLETED', now() - 30 * 60000);
    await push('3977900086', '86', 'CANCELLED', now() - 40000);
    t.advance(9000);
    const q = (await as('GET', '/api/transfer/queue?day=2026-10-22')).body, o = id => q.orders.find(x => x.ref === String(id));
    for (const id of Object.keys(out)) {
      assert.equal(o(id).out, false, 'shown to staff as still to be written: ' + id); assert.ok(o(id).items.length);
      await as('POST', '/api/transfer/selection', { source: 'talabat', ref: id, line: 0, choiceKey: o(id).items[0].choiceKey, itemNo: KOFTA });
    }
    assert.equal(o('3977900085').out, true, 'an old one is not written by itself');
    const wt = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token, w = (p, body) => t.call('POST', p, { body: body || {}, headers: { 'x-apex-writer': wt } });
    const pend = (await w('/api/apex-writer/customer-notes/pending')).body.pending;
    assert.deepEqual(pend.map(x => x.ref).sort(), Object.keys(out), 'their cards are read, the old and the cancelled are not');
    await w('/api/apex-writer/customer-notes/result', { results: pend.map(x => ({ ...x, status: 'none' })) });
    t.advance(61000); await apex(); await as('GET', '/api/transfer/queue?day=2026-10-22');
    await t.app.autoTransfer.tick(now(), { force: true });
    const jobs = t.app.db.raw.prepare('SELECT ref, state, employee_name FROM transfer_jobs ORDER BY ref').all();
    assert.deepEqual(jobs.map(j => [j.ref, j.state, j.employee_name]), Object.keys(out).map(id => [id, 'auto_pending', 'المرصد آلي']));
    // Run again: never a second job.
    await t.app.autoTransfer.tick(now(), { force: true });
    assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM transfer_jobs').get().n, 4);
  } finally { await t.close(); }
});

test('one marked «خرج» early that may already be on Apex by hand waits for a person, never written twice', () => {
  const d = decide(base({ leftEarly: true, matching: { state: 'tentative' } }), X);
  assert.equal(d.ok, false); assert.match(d.why.join(), /محتمل/);
  assert.equal(decide(base({ leftEarly: true }), X).ok, true);
});

test('auto transfer: trial only records, on sends as «المرصد آلي», a waiting order is told to the call center once', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 10 * 60000 });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const sara = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const as = (method, path, body) => t.call(method, path, { body, headers: { 'x-transfer-session': sara } });
    // The automatic transfer reads only the last completed build (an employee's page builds it).
    const tick = async (plus = 0) => { await as('GET', '/api/transfer/queue?day=2026-10-22'); return t.app.autoTransfer.tick(t.app.now() + plus, { force: true }); };
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const store = 'الدهان، التجمع الخامس - البنفسج';
    const ids = ['3977900051', '3977900052', '3977900053', '3977900054'], areas = ['البنفسج 5', 'البنفسج 5', 'الرحاب 2', 'البنفسج 5'];
    // The hashtags as the Live Orders screen reads them (Karim 11-14: never written without one).
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { codes: ids.map((id, i) => ({ id, code: '5' + i, store })) } });
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: ids.map((id, i) => ({ id, code: '5' + i, store, status: 'ACCEPTED', placedAt: at(i), total: P,
      detail: { subtotal: P, customer: { name: 'عميل', phone: '0100000005' + i, area: areas[i], address: i === 0 ? 'Building 6B, street Exampleville, Floor 2' : 'شارع 90، ' + areas[i] },
        items: [{ qty: 1, name: 'Kofta', productId: '1001', price: P, modifierRead: true, modifierComplete: true, options: [] }], bill: [{ k: 'مجموع', text: 'مجموع | ' + P }, { k: 'payment', text: 'Cash' }] } })) } });
    const okey = (await admin('POST', '/api/orders/token')).body.token;
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': okey }, body: { v: 1, day: '2026-10-22', online: [], locations: [{ no: 218, name: 'التجمع الخامس', branch: 1, service: 20 }] } });
    await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'test' });
    // Staff chose 218 for «البنفسج 5» twice before.
    for (const r of ['old1', 'old2']) t.app.db.raw.prepare("INSERT INTO learned (kind, a, b, ref, value, at) VALUES ('transfer:area', ?, '218', ?, NULL, ?)").run(normArabic('البنفسج 5').slice(0, 120), r, t0);
    t.advance(9000);
    let q = (await as('GET', '/api/transfer/queue?day=2026-10-22')).body;
    for (const id of ids) {
      const o = q.orders.find(x => x.ref === id);
      assert.equal((await as('POST', '/api/transfer/selection', { source: 'talabat', ref: id, line: 0, choiceKey: o.items[0].choiceKey, itemNo: KOFTA })).status, 200);
    }
    const wt = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token;
    const w = (path, body) => t.call('POST', path, { body: body || {}, headers: { 'x-apex-writer': wt } });
    const pend = (await w('/api/apex-writer/customer-notes/pending')).body.pending;
    await w('/api/apex-writer/customer-notes/result', { results: pend.map(x => x.ref === ids[1] ? { ...x, status: 'found', custNo: '77', note: 'خصم 10% ; خصم 20 جنيه' } : x.ref === ids[3] ? { ...x, status: 'found', custNo: '78', note: 'خصم 10%' } : { ...x, status: 'none' }) });
    t.advance(61000);

    // Trial: nothing is sent; the page and the admin show what would have happened.
    assert.equal((await admin('POST', '/api/auto-transfer', { mode: 'on' })).status, 400, 'turning it on needs the confirmation');
    assert.equal((await admin('POST', '/api/auto-transfer', { mode: 'trial' })).status, 200);
    let r = await tick();
    assert.equal(r.mode, 'trial');
    const log = () => Object.fromEntries(t.app.db.raw.prepare('SELECT ref, decision, reasons FROM auto_transfer_log').all().map(x => [x.ref, x]));
    assert.equal(log()[ids[0]].decision, 'would', JSON.stringify(log()));
    assert.match(log()[ids[1]].reasons, /مش قادر يحسبها/);
    assert.equal(log()[ids[3]].decision, 'would', 'cash + one clear card discount');
    assert.match(log()[ids[2]].reasons, /لسه ما اتعلمتش/);
    assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM transfer_jobs WHERE state LIKE ?').get('auto_%').n, 0);
    t.advance(9000);
    q = (await as('GET', '/api/transfer/queue?day=2026-10-22')).body;
    assert.equal(q.orders.find(x => x.ref === ids[0]).auto.decision, 'would');
    const a = (await admin('GET', '/api/auto-transfer?day=2026-10-22')).body;
    assert.deepEqual(a.totals, { sent: 0, would: 2, wait: 2, lost: 0 });

    // A claimed (by an employee) order is never taken.
    assert.equal((await as('POST', '/api/transfer/job', { source: 'talabat', ref: ids[2], action: 'claim' })).status, 200);
    // On: the certain order goes to the writer as «المرصد آلي»; the others stay for the employees.
    assert.equal((await admin('POST', '/api/auto-transfer', { mode: 'on', confirm: 'ON' })).status, 200);
    await tick();
    const job = t.app.db.raw.prepare('SELECT * FROM transfer_jobs WHERE ref = ?').get(ids[0]);
    assert.equal(job.state, 'auto_pending'); assert.equal(job.employee_name, 'المرصد آلي');
    const p = JSON.parse(job.payload);
    assert.deepEqual(p.items.map(x => [x.itemNo, x.qty]), [[KOFTA, 1]]);
    assert.match(p.customer.address, /شارع Exampleville/);
    assert.match(p.customer.address, /6B/);
    assert.equal(p.customer.floor, '2');
    assert.equal(p.locationNo, 218); assert.equal(p.branchNo, 1); assert.equal(p.payment, 'cash'); assert.equal(p.by, 'المرصد آلي');
    assert.equal(log()[ids[0]].decision, 'sent');
    const p3 = JSON.parse(t.app.db.raw.prepare('SELECT payload FROM transfer_jobs WHERE ref = ?').get(ids[3]).payload);
    assert.equal(p3.apexCustomerBenefit.percent, 10, 'the card discount is taken on Apex by itself');
    // Written by the Apex writer: on Apex with its number at once, before matching finds it (11-11).
    t.app.db.raw.prepare("UPDATE transfer_jobs SET state = 'auto_done', result = ? WHERE ref = ?").run(JSON.stringify({ orderNo: 701631, shiftSerial: 566 }), ids[0]);
    t.advance(9000);
    const q9 = (await as('GET', '/api/transfer/queue?day=2026-10-22')).body.orders.find(x => x.ref === ids[0]);
    assert.equal(q9.apex.no, 701631); assert.equal(q9.done, true);
    assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM transfer_jobs WHERE ref = ?').get(ids[1]).n, 0);
    // Karim 11-14 «لايف للتحويلات»: where each order is now.
    const live = (await admin("GET", "/api/transfer/live")).body, lv = id => live.list.find(x => x.ref === id);
    assert.equal(lv(ids[0]).state, 'apex'); assert.equal(lv(ids[0]).how, 'auto'); assert.equal(lv(ids[0]).by, 'آلي'); assert.equal(lv(ids[0]).apexNo, 701631);
    assert.equal(lv(ids[2]).state, 'claimed'); assert.equal(lv(ids[3]).state, 'writing');
    assert.equal(lv(ids[1]).state, 'waiting'); assert.match(lv(ids[1]).why, /مش قادر يحسبها/);
    assert.equal(live.autoMode, 'on');
    // Karim 11-14: the home page and the day's report.
    const home = (await admin('GET', '/api/home')).body;
    assert.equal(home.transfers.onApex, 1); assert.equal(home.transfers.auto, 1); assert.equal(home.transfers.writing, 1);
    assert.ok(Array.isArray(home.attention)); assert.equal(home.board.day, '2026-10-22');
    const daily = (await admin('GET', '/api/daily?day=2026-10-22')).body;
    assert.equal(daily.compareDay, '2026-10-15'); assert.equal(daily.cur.transfers.talabat.all, 4); assert.equal(daily.cur.transfers.talabat.auto, 2);
    const { dailyText } = require('../src/daily.js');
    assert.match(dailyText(daily), /التحويل على Apex/);
    assert.deepEqual(daily.headline.map(x => x.key), ['sla', 'abandon', 'toApexMin', 'autoPct', 'avgOut', 'latePct', 'cancelPct', 'adherencePct']);
    assert.equal(daily.cur.apex.all, 4); assert.equal(daily.cur.apex.onApex, 1);
    const tr = (await admin('GET', '/api/trend?from=2026-10-20&to=2026-10-22')).body;
    assert.equal(tr.days.length, 3); assert.equal(tr.targets.toApexMin.max, 3);

    // Still waiting after 2 minutes: once to the call center group, with the reason.
    t.advance(3 * 60000);
    await tick();
    await tick(20000);
    const alerts = t.app.db.raw.prepare("SELECT key, text, target FROM telegram_log WHERE kind = 'autoWaiting'").all();
    assert.equal(alerts.length, 1, JSON.stringify(alerts));
    assert.equal(alerts[0].key, 'autoWait:talabat:' + ids[1]); assert.equal(alerts[0].target, 'online');
    assert.match(alerts[0].text, /مش قادر يحسبها/);
    assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM transfer_jobs WHERE ref = ? AND state = ?').get(ids[2], 'claimed').n, 1, 'the claim stays');
    // جروب المتابعة: what needs him once, and the day's report after 2:15 ص.
    t.app.db.raw.prepare("INSERT INTO settings (key, value) VALUES ('telegram_manager_chat_id', '-100')").run();
    t.advance(10 * 60000);
    await t.app.managerTick(t.app.now(), { force: true }); await t.app.managerTick(t.app.now(), { force: true });
    const mgr = () => t.app.db.raw.prepare("SELECT key, kind, text FROM telegram_log WHERE target = 'manager'").all();
    assert.ok(mgr().some(x => x.kind === 'managerAttention' && x.text.includes('مستني التسجيل على Apex')), JSON.stringify(mgr()));
    assert.equal(new Set(mgr().map(x => x.key)).size, mgr().length);
    const n = mgr().length; await t.app.managerTick(t.app.now(), { force: true }); assert.equal(mgr().length, n, 'once');
    // Settled: a reply under the message (the writer is back).
    const partKey = mgr().find(x => x.key.startsWith('mgr:part:writer:'))?.key;
    assert.ok(partKey, JSON.stringify(mgr()));
    t.app.db.raw.prepare("INSERT INTO settings (key, value) VALUES ('apex_writer_seen', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(t.app.now()));
    await t.app.managerTick(t.app.now(), { force: true }); await t.app.managerTick(t.app.now(), { force: true });
    const res = t.app.db.raw.prepare("SELECT key, reply_to, text FROM telegram_log WHERE kind = 'managerAttention:resolved'").all();
    assert.equal(res.filter(x => x.reply_to === partKey).length, 1, JSON.stringify(res)); assert.match(res.find(x => x.reply_to === partKey).text, /رجع يشتغل/);
    t.clock.now = cairoToUtc(2026, 10, 23, 2, 20, 0);
    await t.app.managerTick(t.app.now(), { force: true });
    assert.match(mgr().find(x => x.kind === 'managerDaily').text, /تقرير يوم 2026-10-22/);
    // الصبح 10: yesterday to whom it belongs (the online group: the transfer to Apex), once.
    t.clock.now = cairoToUtc(2026, 10, 23, 10, 5, 0);
    await t.app.morningTick(t.app.now(), { force: true }); await t.app.morningTick(t.app.now(), { force: true });
    const morning = t.app.db.raw.prepare("SELECT key, target, text FROM telegram_log WHERE kind LIKE 'morning%'").all();
    assert.equal(morning.filter(x => x.key === 'morning:online:2026-10-22').length, 1, JSON.stringify(morning));
    assert.equal(morning.find(x => x.key === 'morning:online:2026-10-22').target, 'online');
    assert.match(morning.find(x => x.key === 'morning:online:2026-10-22').text, /التحويل على Apex/);
  } finally { await t.close(); }
});

// Karim 11-11 «المناطق معروفه»: the website's delivery area is read and taken like Talabat's.
test('cashier card result resumes a waiting order immediately after an alert, while a paid card discount still needs a gift choice', async () => {
  const day = '2026-10-22', now = cairoToUtc(2026, 10, 22, 20, 10), t = await start({ at: now });
  try {
    const admin = await t.admin();
    const monitorToken = (await admin('POST', '/api/orders/token')).body.token;
    const talabatToken = (await admin('POST', '/api/talabat/token')).body.token;
    const writerToken = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token;
    const writer = (path, body = {}) => t.call('POST', '/api/apex-writer/' + path, { headers: { 'x-apex-writer': writerToken }, body });
    const refs = ['3977900081', '3977900082'], store = 'الدهان، التجمع الخامس';
    await t.call('POST', '/api/orders/push', { headers: { 'x-orders-token': monitorToken },
      body: { v: 1, day, online: [], locations: [{ no: 218, name: 'التجمع الخامس', branch: 1, service: 20 }] } });
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': talabatToken },
      body: { codes: refs.map((id, i) => ({ id, code: '8' + (i + 1), store })) } });
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': talabatToken }, body: { orders: refs.map((id, i) => ({
      id, store, status: 'ACCEPTED', placedAt: new Date(now - 25 * 60000).toISOString(), total: P,
      detail: { subtotal: P, customer: { name: 'عميل', phone: '0100000008' + i, area: 'التجمع الخامس', address: 'شارع 90، عمارة 4' },
        items: [{ qty: 1, name: 'Kofta', productId: '1001', price: P, modifierRead: true, modifierComplete: true, options: [] }],
        bill: [{ k: 'مجموع', text: 'مجموع | ' + P }, { k: 'payment', text: i ? 'ONLINE' : 'Cash' }] } })) } });
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '4141' });
    const { token } = (await t.call('POST', '/api/transfer/login', { body: { pin: '4141' } })).body;
    const page = (method, path, body) => t.call(method, path, { body, headers: { 'x-transfer-session': token } });
    t.advance(9000);
    const orders = (await page('GET', '/api/transfer/queue?day=' + day)).body.orders;
    assert.ok(t.clock.now - Date.parse(orders[0].at) < 60000, 'the order is still within the old first-minute hold');
    for (const o of orders) assert.equal((await page('POST', '/api/transfer/selection', {
      source: 'talabat', ref: o.ref, line: 0, choiceKey: o.items[0].choiceKey, itemNo: KOFTA })).status, 200);
    await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'test' });
    await admin('POST', '/api/auto-transfer', { mode: 'on', confirm: 'ON' });
    const db = t.app.db.raw;
    for (const ref of refs) db.prepare("INSERT OR REPLACE INTO auto_transfer_log (source, ref, day, decision, reasons, at, first_at, alerted) VALUES ('talabat', ?, ?, 'wait', ?, ?, ?, 1)")
      .run(ref, day, 'أوردر قديم — غالباً اتسجل بإيد · مستني قراءة بطاقة العميل من Apex', now, now - 20 * 60000);
    const pending = (await writer('customer-notes/pending')).body.pending;
    assert.equal(pending.length, 2);
    const answer = await writer('customer-notes/result', { results: pending.map(x => ({ ...x, status: 'found',
      custNo: x.ref.slice(-2), note: x.ref === refs[0] ? 'خصم 10%' : 'خصم 20%' })) });
    assert.equal(answer.body.updated, 2);
    const job = ref => db.prepare('SELECT state, payload FROM transfer_jobs WHERE ref = ?').get(ref);
    const reason = () => db.prepare('SELECT reasons FROM auto_transfer_log WHERE ref = ?').get(refs[1]).reasons;
    for (let n = 0; n < 50 && (!job(refs[0]) || !/هدية/.test(reason())); n++) await new Promise(r => setTimeout(r, 10));
    assert.equal(job(refs[0])?.state, 'auto_pending', JSON.stringify(db.prepare('SELECT ref, reasons FROM auto_transfer_log').all()));
    assert.equal(JSON.parse(job(refs[0]).payload).apexCustomerBenefit.percent, 10);
    assert.equal(job(refs[1]), undefined);
    assert.match(reason(), /يختار هدية/);

    // If the card changed before Apex wrote the order, the next reading can safely rebuild the job.
    assert.equal((await writer('next')).body.job.ref, refs[0]);
    assert.equal((await writer('result', { source: 'talabat', ref: refs[0], ok: false, db: 'test', error: 'customer note changed before writing' })).status, 200);
    assert.equal(job(refs[0]).state, 'auto_failed');
    const reread = (await writer('customer-notes/pending')).body.pending.find(x => x.ref === refs[0]);
    assert.ok(reread);
    assert.equal((await writer('customer-notes/result', { results: [{ ...reread, status: 'none' }] })).body.updated, 1);
    for (let n = 0; n < 50 && job(refs[0]).state !== 'auto_pending'; n++) await new Promise(r => setTimeout(r, 10));
    assert.equal(job(refs[0]).state, 'auto_pending');
    assert.equal(JSON.parse(job(refs[0]).payload).apexCustomerBenefit, null);
  } finally { await t.close(); }
});

test('website area: from the panel\'s area field or the address\'s last part', () => {
  assert.equal(panelArea({ customer: { address: '26 شارع أبو السعود، النزهة الجديدة' } }), 'النزهة الجديدة');
  assert.equal(panelArea({ customer: { address: 'x', area: 'التجمع الخامس - البنفسج' } }), 'التجمع الخامس - البنفسج');
  assert.equal(panelArea({ customer: { address: 'x' }, deliveryZone: { name: 'مدينتي' } }), 'مدينتي');
  assert.equal(panelArea({ customer: { address: '5 شارع مكرم عبيد، الدور 3، شقة 9' } }), '');
  assert.equal(panelArea({ customer: { address: 'شارع 9' } }), '');
  assert.equal(panelArea({ customer: { address: 'شارع 9، عمارة 22' } }), '');
  assert.equal(panelArea({ customer: { address: 'شارع 9، بجوار النادي' } }), '');
  assert.equal(panelArea({ customer: { address: 'شارع 9 — علامة مميزة: صيدلية النور' } }), '');
});

// Karim 11-11: free delivery from Talabat is not a price difference.
test('auto transfer: Talabat free delivery (Pro) is not a delivery difference', () => {
  const svc = [{ k: 'رسوم الخدمة', text: 'رسوم الخدمة | 8' }];
  assert.equal(decide(base({ bill: [...svc, { k: 'رسوم التوصيل', text: 'رسوم التوصيل | 0' }] }), X).ok, true, 'delivery 0');
  assert.equal(decide(base({ bill: svc }), X).ok, true, 'no delivery line');
  assert.equal(decide(base({ bill: [...svc, { k: 'رسوم التوصيل', text: 'رسوم التوصيل | 90' }, { k: 'ملاحظة', text: 'ملاحظة | Talabat Pro: توصيل مجاني' }] }), X).ok, true, 'Pro');
  assert.match(decide(base({ bill: [...svc, { k: 'رسوم التوصيل', text: 'رسوم التوصيل | 90' }] }), X).warnings.join(), /فرق سعر التوصيل/);
  assert.equal(decide(base({ bill: [...svc, { k: 'رسوم التوصيل', text: 'رسوم التوصيل | 0' }] }), X).warnings.length, 0);
});

// Karim 11-11: a hashtag missing from a branch's sequence → that branch's group and the online group.
test('talabat: a Talabat hashtag gap is sent to online only, once', async () => {
  const t0 = cairoToUtc(2026, 10, 22, 20, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 });
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const store = 'الدهان، التجمع الخامس - البنفسج', other = 'الدهان، مدينة نصر - مكرم عبيد';
    const push = list => t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: list, codes: list.filter(x => x.code).map(x => ({ id: x.id, code: x.code, store: x.store })) } });
    const o = (id, code, s = store, m = 0) => ({ id, code: code == null ? null : String(code), store: s, status: 'ACCEPTED', placedAt: at(m), total: 100 });
    await push([o('4800000001', 750), o('4800000002', 751), o('4800000004', 753), o('4800000005', 754), o('4800000006', 755),
      o('4800000011', 120, other), o('4800000012', 340, other), o('4800000013', 900, other), o('4800000014', 1500, other)]);
    const gaps = () => t.app.db.raw.prepare("SELECT key, target, branch, text FROM telegram_log WHERE kind = 'talabatGap' ORDER BY key").all();
    await t.app.talabat.alerts(t.app.now());
    assert.equal(gaps().length, 0, 'the next hashtag came less than 10 minutes ago');
    t.advance(11 * 60000);
    await t.app.talabat.alerts(t.app.now());
    const g = gaps();
    assert.deepEqual(g.map(x => [x.key.endsWith(':online') ? 'online' : 'branch', x.target]), [['online', 'online']]);
    assert.match(g[0].text, /#752/); assert.match(g[0].text, /#751 وبعدها #753/);
    await t.app.talabat.alerts(t.app.now() + 60000);
    assert.equal(gaps().length, 1, 'once; a branch whose hashtags do not run in order is never alerted');
    // An order seen with no hashtag around the gap may be the missing one: not alerted.
    const third = 'الدهان، مدينتي - كرافت زون';
    await push([o('4800000021', 800, third, 1), o('4800000022', 801, third, 2), o('4800000023', null, third, 3), o('4800000024', 803, third, 4), o('4800000025', 804, third, 5), o('4800000026', 805, third, 6)]);
    t.advance(11 * 60000); await t.app.talabat.alerts(t.app.now());
    assert.equal(gaps().length, 1);
  } finally { await t.close(); }
});

// Karim 11-14, order #2946: «حمام محشو أرز ×2» with «ممبار ×2» (212 ج) and «محشي مشكل ×2» (274 ج) went to Apex as 1 each.
test('add-on count: a dish ordered twice — the count comes from the line\'s price, else per dish × dishes', async () => {
  const t0 = cairoToUtc(2026, 11, 13, 22, 0, 0), at = m => new Date(t0 + m * 60000).toISOString();
  const t = await start({ at: t0 + 5 * 60000 });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const sara = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const store = 'الدهان، التجمع الخامس - البنفسج';
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { codes: [{ id: '4800002946', code: '2946', store }], orders: [{ id: '4800002946', store, status: 'ACCEPTED', placedAt: at(0), total: 1206,
      detail: { subtotal: 1206, customer: { name: 'يسري', phone: '01004015095', area: 'التجمع', address: 'حي 3' }, bill: [],
        items: [{ qty: 2, name: 'حمام محشو أرز - قطعة', price: 508, modifierRead: true, modifierComplete: true,
          options: [{ qty: 1, name: 'ممبار', price: 212 }, { qty: 1, name: 'محاشي مشكل', price: 274 }, { qty: 1, name: 'إضافة غريبة', price: 30 }] }] } }] } });
    await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'test' });
    t.advance(9000);
    const o = (await t.call('GET', '/api/transfer/queue?day=2026-11-13', { headers: { 'x-transfer-session': sara } })).body.orders.find(x => x.ref === '4800002946');
    const count = name => o.items[0].addons.find(a => a.name === name)?.qty;
    assert.equal(count('ممبار'), 2, '212 ج at 112 a piece');
    assert.equal(count('محاشي مشكل'), 2, '274 ج at 143 a piece');
    assert.equal(count('إضافة غريبة'), null, 'no Apex price to tell: a person picks the count');
  } finally { await t.close(); }
});

// Karim 11-16 «اللي مكتوب عليه غالبا قديم مش بيتحول حتى لو مش متسجل»: an order that only waited on the system still goes.
test('auto transfer: an order past 20 minutes that only waited on the system is not «old»', async () => {
  const { decide } = await import('../src/autotransfer.js');
  const now = Date.parse('2026-11-16T16:40:00+02:00'), o = { source: 'talabat', ref: '1', code: '5480', at: new Date(now - 35 * 60000).toISOString(), items: [] };
  const old = 'أوردر قديم — غالباً اتسجل بإيد';
  assert.ok(decide(o, { now, waitedOnSystem: () => false }).why.includes(old));
  assert.ok(!decide(o, { now, waitedOnSystem: () => true }).why.includes(old));
  // Past an hour it is old either way.
  assert.ok(decide({ ...o, at: new Date(now - 65 * 60000).toISOString() }, { now, waitedOnSystem: () => true }).why.includes(old));
});

test('Talabat plain white rice add-on keeps its Apex code and quantity despite a learned liver variant', async () => {
  const { compareItems } = await import('../src/items.js');
  const time = cairoToUtc(2026, 11, 25, 11, 26), t = await start({ at: time });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const session = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const store = 'الدهان، التجمع الخامس - البنفسج';
    const id = '4800059261';
    const rice = { qty: 2, name: 'ارز ابيض', price: 94 };
    const dish = { qty: 1, name: 'Grilled Chicken Breasts', price: 298, modifierRead: true, modifierComplete: true,
      modifiers: ['2× ارز ابيض'], options: [{ qty: 1, name: 'Third Kilo', price: 298 }, rice] };
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: {
      codes: [{ id, code: '5926', store }], orders: [{ id, store, status: 'ACCEPTED', placedAt: new Date(time).toISOString(), total: 392,
        detail: { subtotal: 392, items: [dish] } }],
    } });
    await admin('POST', '/api/apex-writer', { action: 'mode', mode: 'test' });
    const headers = { 'x-transfer-session': session };
    const fetchOrder = async () => {
      const r = await t.call('GET', '/api/transfer/queue?day=2026-11-25', { headers });
      return r.body.orders.find(o => o.ref === id);
    };
    t.advance(9000);
    const addon = (await fetchOrder()).items[0].addons[0];
    t.app.db.raw.prepare("INSERT INTO learned(kind,a,b,ref,value,at) VALUES('transfer-item-choice',?,?,?,?,?)")
      .run(addon.choiceKey, '0103009', 'old', 'staff', time);
    t.advance(9000);
    const rebuilt = (await fetchOrder()).items[0].addons[0];
    assert.equal(rebuilt.qty, 2);
    assert.deepEqual(rebuilt.apex.map(a => a.no), ['0103007']);
    const rejected = await t.call('POST', '/api/transfer/selection', { headers, body: {
      source: 'talabat', ref: id, line: 1, choiceKey: addon.choiceKey, itemNo: '0103009',
    } });
    assert.equal(rejected.status, 409);

    const chicken = { no: '0107011', name: '1/3ك صدور مشوية', qty: 1 };
    assert.ok(compareItems([dish], [chicken, { no: '0103007', name: 'ارز سادة', qty: 2 }]).ok);
    assert.ok(!compareItems([dish], [chicken, { no: '0103009', name: 'ارز ابيض بالكبدة', qty: 2 }]).ok);
  } finally { await t.close(); }
});

// Karim 12-05 (#33099): address «التجمع الاول», zone «النادي الاهلي» listed on Apex only for Madinet Nasr → it was written under Nasr.
test('auto transfer: a website order with no branch yet follows the district its address names, not the owner of the zone', () => {
  const site = (address, over = {}) => base({ source: 'site', apexBranch: null, areaGuess: { no: 400, seen: 3, share: 1 }, customer: { name: 'احمد', phone: '01000000001', address, siteArea: 'النادي الاهلي' }, ...over });
  const Y = { ...X, locations: [...X.locations, { no: 400, name: 'النادي الاهلي', branch: 2, service: 20 }] };
  const wrong = decide(site('التجمع الاول ،T78 محمد بن زايد، عمارة ر شارع 90'), Y);
  assert.equal(wrong.ok, false, 'the Tagamoa branch has no copy of that zone: staff pick, nothing is written under Nasr');
  assert.match(wrong.why.join(' '), /تبع فرع تاني/);
  const right = decide(site('مدينه نصر الحي السابع شارع 90'), Y);
  assert.equal(right.ok, true, right.why.join());
  assert.equal(right.body.branchNo, 2);
});

test('Gardenia City uses the incoming website branch and only its own Apex area and delivery fee', () => {
  const address = 'كمبوند جاردينيا سيتي، شارع السويس عمارة ٥ بوابة ٢';
  const order = base({ source: 'site', apexBranch: 2, branchRule: 1, customer: {
    name: 'عميل تجريبي', phone: '01000000001', address, siteArea: 'جاردينيا سيتي'
  } });
  const wrongBranch = { no: 332, branch: 1, service: 54.15, name: 'التجمع الأول' };
  const tagamoaTalabat = { ...wrongBranch, no: 355, name: 'التجمع الأول طلبات' };
  const own = { no: 223, branch: 2, service: 28.95, name: 'زهراء مدينة نصر' };
  const differentFee = { no: 22, branch: 2, service: 42.5, name: 'زهرأء م.نصر' };
  const catalogLabel = { no: 364, branch: 1, service: 46.5, name: 'جاردينيا سيتي' };
  const cfg = { ...X, locations: [wrongBranch, tagamoaTalabat, own, differentFee, catalogLabel] };
  const site = decide(order, cfg);
  assert.equal(site.ok, true, site.why.join(' '));
  assert.equal(site.body.branchNo, 2);
  assert.equal(site.body.locationNo, own.no);
  assert.match(site.body.customer.address, /جاردينيا سيتي/);
  const talabat = decide({ ...order, source: 'talabat', customer: { ...order.customer, siteArea: null, talabatArea: 'Gardenia City' } }, cfg);
  assert.equal(talabat.ok, true, talabat.why.join(' '));
  assert.equal(talabat.body.branchNo, 2);
  assert.equal(talabat.body.locationNo, own.no);
  assert.match(talabat.body.customer.address, /جاردينيا سيتي/);
  const tagSite = decide({ ...order, apexBranch: 1, branchRule: 2 }, cfg);
  assert.deepEqual([tagSite.ok, tagSite.body.branchNo, tagSite.body.locationNo], [true, 1, 332]);
  const tagTal = decide({ ...order, source: 'talabat', apexBranch: 1 }, cfg);
  assert.deepEqual([tagTal.ok, tagTal.body.branchNo, tagTal.body.locationNo], [true, 1, 355]);
  for (const vals of [[wrongBranch, catalogLabel, differentFee], [{ ...own, branch: 1 }], [own, { ...own, service: 55 }]]) {
    const blocked = decide(order, { ...cfg, locations: vals });
    assert.equal(blocked.ok, false);
    assert.match(blocked.why.join(' '), /جاردينيا سيتي.*محتاجة تحديد/);
    assert.doesNotMatch(blocked.why.join(' '), /الفرع على الموقع مش فرع العنوان/);
  }
  const blankFee = decide(order, { ...cfg, locations: [{ ...own, service: null }] });
  assert.match(blankFee.why.join(' '), /ملهاش سعر توصيل/);
});

test('website branch that is not the address branch: stays with staff, trial counts it, mode 2 goes by the address branch', () => {
  const { TUNE } = require('../src/tune.js');
  const order = base({ source: 'site', apexBranch: 2, branchRule: 1, customer: { name: 'عميل تجريبي', phone: '01000000001', address: 'التجمع الخامس شارع التسعين عمارة ٥', siteArea: 'التجمع الخامس' }, areaGuess: { no: 218, how: 'name' } });
  const X2 = X;
  const MSG = /الفرع على الموقع مش فرع العنوان/;
  try {
    TUNE.autoSiteBranchFix = 0;
    const off = decide(order, X2); assert.equal(off.ok, false); assert.match(off.why.join(' '), MSG); assert.doesNotMatch(off.why.join(' '), /كان هيتحوّل/);
    TUNE.autoSiteBranchFix = 1;
    const trial = decide(order, X2); assert.equal(trial.ok, false); assert.match(trial.why.join(' '), /كان هيتحوّل آلي لو التصحيح شغّال/);
    TUNE.autoSiteBranchFix = 2;
    const on = decide(order, X2); assert.equal(on.ok, true, on.why.join(' ')); assert.equal(on.body.branchNo, 1); assert.match(on.warnings.join(' '), /اتسجل على فرع العنوان/);
    const noArea = decide(order, { ...X, locations: X.locations.filter(l => l.no !== 218) }); assert.equal(noArea.ok, false);   // the area is not listed on Apex: still staff
  } finally { TUNE.autoSiteBranchFix = 2; }
});

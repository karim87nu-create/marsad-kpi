const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

test('the order file: one line of time from Apex, the website, the bot, customer service and the reviews', async () => {
  const day = '2026-12-22', T = (h, m = 0) => cairoToUtc(2026, 12, 22, h, m, 0), I = (h, m) => new Date(T(h, m)).toISOString();
  const t = await start({ at: T(18) });
  try {
    const admin = await t.admin(), db = t.app.db.raw;
    const a = (no, sn, at, out, extra = {}) => ({ no, sn, branch: 'مدينة نصر', kind: 'الموقع', at, out, user: 'MARSAD', amount: 500, tag: String(34000 + sn), ...extra });
    db.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?,?,?)').run(day, JSON.stringify({ settings: { late: 30, veryLate: 45 },
      online: [a(9001, 10, I(15, 5), I(15, 50), { pilot: 'رامي', customer: { name: 'منى' }, items: [{ name: 'كباب', qty: 2 }] }), a(9002, 11, I(15, 0), I(15, 52), { pilot: 'رامي' }), a(9003, 12, I(14, 0), I(14, 20)), a(9009, 19, I(15, 0), I(15, 20), { branch: 'التجمع' })],
      open: [], lateOut: [{ no: 9001, sn: 10, branch: 'مدينة نصر', kind: 'الموقع', at: I(15, 5), out: I(15, 50), wait: 45, pilot: 'رامي', user: 'MARSAD', amount: 500 }, { no: 9002, sn: 11, branch: 'مدينة نصر', at: I(15, 0), out: I(15, 52), wait: 52, pilot: 'رامي' }],
      cancels: [{ no: 9004, sn: 13, branch: 'مدينة نصر', kind: 'Hotline', entry: I(16, 0), out: I(16, 20), at: I(17, 0), by: 'ملك', user: 'سارة', pilot: 'رامي', amount: 300, reasonName: 'بناء على طلب العميل', reason: 'اتأخر' }],
      hours: [{ h: 15, orders: 40 }], branches: [{ name: 'مدينة نصر', avgOut: 33.2, outLate: 5, outCount: 20 }], staff: [{ name: 'سارة', orders: 12, issues: 1, cancels: 1 }] }), t.app.now());
    db.prepare("INSERT INTO site_orders (id, day, status, fulfillment, total, created_at, received_at, transfer_at, branch, out_at, driver, delivered_at) VALUES (34010, ?, 'completed', 'delivery', 480, ?, ?, ?, 'مدينة نصر', ?, 'رامي رمضان', ?)").run(day, T(15, 0), T(15, 0), T(15, 3), T(15, 51), T(16, 20));
    db.prepare("INSERT INTO transfer_jobs (source, ref, day, state, employee_name, at) VALUES ('site','34010',?,'auto_done','المرصد آلي',?)").run(day, T(15, 5));
    db.prepare("INSERT INTO auto_transfer_log (source, ref, day, decision, reasons, at, first_at) VALUES ('site','34010',?,'wait','المنطقة مش معروفة',?,?)").run(day, T(15, 4), T(15, 1));
    db.prepare("INSERT INTO bot_cases (day, branch, kind, needs, state, source, ref, text, from_name, created_at, updated_at) VALUES (?, 'مدينة نصر','call','call','open','apex','9001','العميل بيسأل','كاشير',?,?)").run(day, T(15, 40), T(15, 40));
    const cs = db.prepare("INSERT INTO cs_entries (day, platform, branch, order_no, complaint, by_name, created_at, updated_at) VALUES (?, 'الموقع','مدينة نصر','34010','الأكل بارد','مي',?,?)").run(day, T(17), T(17));
    db.prepare("INSERT INTO cs_links (entry_id, platform, apex_no) VALUES (?, 'الموقع', '9001')").run(cs.lastInsertRowid);
    await admin('POST', '/api/exception-reviews', { key: 'lateOut:' + day + ':9001', source: 'lateOut', ref: '9001', day, verdict: 'error', note: 'ضغط' });

    const file = async (source, ref) => admin('GET', '/api/orders/file?day=' + day + '&source=' + source + '&ref=' + ref);
    const f = (await file('site', 34010)).body;
    assert.equal(f.apexNo, '9001'); assert.equal(f.sn, 10); assert.equal(f.enteredBy, 'المرصد آلي'); assert.equal(f.customer, 'منى'); assert.deepEqual(f.items, [{ qty: 2, name: 'كباب' }]);
    assert.equal(f.steps.toApex, 5); assert.equal(f.steps.inBranch, 45); assert.equal(f.steps.withPilot, 30);
    const line = f.events.map(e => e.text);
    for (const re of [/وصل على الموقع/, /اتساب للموظف — المنطقة/, /اتبعت للفرع/, /اتسجل على Apex #10/, /البوت: العميل بيسأل/, /اتحمّل على الطيار رامي/, /خرج على الموقع مع رامي رمضان/, /اتسلّم/, /شكوى: الأكل بارد/, /غلط فعلًا — ضغط/]) assert.ok(line.some(x => re.test(x)), re + '\n' + line.join('\n'));
    assert.deepEqual(f.events.map(e => e.at), f.events.map(e => e.at).sort());
    assert.deepEqual([f.around.inside, f.around.lateNear, f.around.lateNearAvg, f.around.hourOrders, f.around.branchAvg, f.around.trip], [1, 1, 52, 40, 33, [11]], 'only its own branch, never itself');

    const same = (await file('apex', 9001)).body; assert.equal(same.platformRef, '34010', 'from Apex to its website order'); assert.equal(same.events.length, f.events.length);
    const c = (await file('apex', 9004)).body; assert.equal(c.steps.cancelled, true); assert.equal(c.steps.withPilot, 40); assert.equal(c.enteredBy, 'سارة'); assert.equal(c.around.staff.orders, 12);
    assert.ok(c.events.some(e => /اتلغى على Apex — بناء على طلب العميل — اتأخر/.test(e.text) && e.by === 'ملك'));
    assert.equal(c.events.find(e => /اتسجل على Apex/.test(e.text)).at, I(16, 0), 'a cancelled order keeps its entry time');
    assert.equal((await file('apex', 1)).status, 404); assert.equal((await file('apex', 'x')).status, 400); assert.equal((await file('x', 1)).status, 400);
    assert.equal((await t.call('GET', '/api/orders/file?source=apex&ref=9001')).status, 401);
  } finally { await t.close(); }
});

// Karim 12-24 (#3848): what the customer asked for stands next to what was entered, and a dish Apex has nothing of is marked.
test('the order file shows the Talabat dishes beside the Apex ones', async () => {
  const day = '2026-12-23', at = cairoToUtc(2026, 12, 23, 21, 35, 0), t = await start({ at: at + 3600000 });
  try {
    const admin = await t.admin(), db = t.app.db.raw;
    db.prepare("INSERT INTO talabat_orders (id, day, code, store, status, items, placed_at, received_at, first_seen, updated_at, total) VALUES ('394211378080392704',?,'3848','الدهان، التجمع الخامس','DELIVERED',?,?,?,?,?,782)")
      .run(day, JSON.stringify([{ name: 'Tarab Sandwich Combo', nameShown: 'ساندويتش طرب كومبو', qty: 2 }, { name: 'Kebab Sandwich', nameShown: 'ساندوتش كباب', qty: 2 }]), at, at, at, at);
    db.prepare("INSERT INTO transfer_jobs (source, ref, day, state, employee_name, at, result) VALUES ('talabat','394211378080392704',?,'auto_done','المرصد آلي',?,'{\"orderNo\":7029245,\"shiftSerial\":826}')").run(day, at);
    db.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?,?,?)').run(day, JSON.stringify({ online: [{ no: 7029245, sn: 826, branch: 'التجمع', kind: 'طلبات', at: new Date(at).toISOString(), user: 'MARSAD', amount: 782, tag: '3848',
      items: [{ no: '0104003', name: 'ساندوتش كفتة كومبو', qty: 2 }, { no: '0104011', name: 'ساندوتش كباب ملفوف', qty: 2 }] }] }), at);
    const f = (await admin('GET', '/api/orders/file?day=' + day + '&source=talabat&ref=394211378080392704')).body;
    assert.equal(f.items.length, 2);
    assert.deepEqual(f.asked, [{ qty: 2, name: 'ساندويتش طرب كومبو', missing: true }, { qty: 2, name: 'ساندوتش كباب' }]);
  } finally { await t.close(); }
});

test('order file shows the discount and card story (Karim 12-29)', async () => {
  const day = '2026-12-23', at = cairoToUtc(2026, 12, 23, 21, 35, 0), t = await start({ at: at + 3600000 });
  try {
    const admin = await t.admin(), db = t.app.db.raw;
    const payload = JSON.stringify({ platformDiscount: 100, restaurantDiscount: 20, sign: 'خصم طلبات 100.00/شقة 3', targetTotal: 268, apexCustomerBenefit: { original: 'العميل ليه خصم 50', worth: 50, oneTime: true, next: 'فاضله 25 للأوردر الجاي', items: [] } });
    const result = JSON.stringify({ orderNo: 7029245, shiftSerial: 826, gap: 12.5, before: 280.5, target: 268, total: 268, cardDiscount: 100, cardNoteCleared: true });
    db.prepare("INSERT INTO talabat_orders (id, day, code, store, status, placed_at, received_at, first_seen, updated_at, total) VALUES ('777',?,'99','الدهان، التجمع الخامس','DELIVERED',?,?,?,?,268)").run(day, at, at, at, at);
    db.prepare("INSERT INTO transfer_jobs (source, ref, day, state, employee_name, at, payload, result) VALUES ('talabat','777',?,'auto_done','المرصد آلي',?,?,?)").run(day, at, payload, result);
    db.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?,?,?)').run(day, JSON.stringify({ online: [{ no: 7029245, sn: 826, branch: 'التجمع', kind: 'طلبات', at: new Date(at).toISOString(), user: 'MARSAD', amount: 268 }] }), at);
    db.prepare("INSERT INTO match_profiles (source, ref, data) VALUES ('talabat','777',?)").run(JSON.stringify({ bill: [{ k: 'خصم طلبات', text: 'خصم ممول من قبل Talabat | -100.00' }, { k: 'كوبون', text: 'كوبون WELCOME | -20.00' }] }));
    db.prepare("INSERT INTO telegram_log (key, kind, employee_id, text, created_at, sent_at, target) VALUES ('mark:' || ? || ':7029245:online', 'markRestored', NULL, '🖥️ Apex | ⚠️ أحمد فتح بطاقة العميل لأوردر المرصد 99 وحفظها', ?, ?, 'online')").run(day, at + 600000, at + 600000);
    const f = (await admin('GET', '/api/orders/file?day=' + day + '&source=talabat&ref=777')).body;
    assert.ok(f.discount, 'discount block present');
    assert.equal(f.discount.platform, 100);
    assert.equal(f.discount.restaurant, 20);
    assert.equal(f.discount.sign, 'خصم طلبات 100.00/شقة 3');
    assert.equal(f.discount.gap, 12.5);
    assert.equal(f.discount.cardDiscount, 100);
    assert.equal(f.discount.cardNoteCleared, true);
    assert.equal(f.discount.target, 268);
    assert.equal(f.discount.apexTotal, 268);
    assert.equal(f.discount.card.worth, 50);
    assert.equal(f.discount.card.oneTime, true);
    assert.equal(f.discount.card.next, 'فاضله 25 للأوردر الجاي');
    assert.ok(Array.isArray(f.discount.lines) && f.discount.lines.length >= 1, 'per-discount lines');
    assert.ok(f.discount.lines.some(l => l.who === 'platform' && l.amount === 100), JSON.stringify(f.discount.lines));
    assert.ok(f.events.some(e => /فتح بطاقة العميل/.test(e.text) && e.tone === 'warn'), 'card change in the timeline');
  } finally { await t.close(); }
});

// Karim 2027-01-02 (#3594): «القيمة 0» with nothing else to say why.
test('the order file is complete: money, payment, choices, other orders; phone and address for the manager only', async () => {
  const day = '2027-01-02', at = cairoToUtc(2027, 1, 2, 12, 45, 0), t = await start({ at: at + 3600000 });
  try {
    const admin = await t.admin(), db = t.app.db.raw, o = (no, sn, tag, x = {}) => ({ no, sn, branch: 'مدينة نصر', kind: 'الموقع', at: new Date(at).toISOString(), user: 'منه', amount: 0, tag, customer: { name: 'كيجال/موقع/كاش/#' + tag, phone: '01500000001' }, items: [{ no: '0105006', name: 'فتة سادة', qty: 1 }], ...x });
    db.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?,?,?)').run(day, JSON.stringify({ online: [o(2136510, 32, '3594'), o(2136506, 28, '3593', { amount: 250 }), o(2136500, 20, '3580', { customer: { name: 'غيره', phone: '01500000002' } })], cancels: [], issues: [{ no: 2136510, type: 'تقسيم', detail: 'نفس العميل 2 أوردرات' }] }), at);
    db.prepare("INSERT INTO site_orders (id, day, status, fulfillment, total, created_at, received_at, branch) VALUES (3594, ?, 'completed', 'delivery', 0, ?, ?, 'مدينة نصر')").run(day, at - 300000, at - 300000);
    db.prepare("INSERT INTO match_profiles (source, ref, data) VALUES ('site','3594',?)").run(JSON.stringify({ customer: { name: 'كيجال', phone: '1500000001', address: '1 شارع التجربة' }, payment: { method: 'cod', discountLines: [{ text: 'عجلة الحظ', amount: 98 }] }, items: [{ name: 'فتة سادة', qty: 1, price: 98, options: [{ name: 'من غير دقة', price: 0 }] }] }));
    const url = '/api/orders/file?day=' + day + '&source=apex&ref=2136510', f = (await admin('GET', url)).body;
    assert.equal(f.platformRef, '3594'); assert.deepEqual(f.money, { before: 98, platformTotal: 0, onlinePaid: null, pay: 'كاش' }); assert.deepEqual(f.discounts, [{ text: 'عجلة الحظ', amount: 98, who: 'restaurant' }]);
    assert.deepEqual(f.asked, [{ qty: 1, name: 'فتة سادة', options: ['من غير دقة'] }]); assert.deepEqual(f.others.map(x => [x.sn, x.ref, x.amount]), [[28, '3593', 250]]); assert.deepEqual(f.issues, ['تقسيم: نفس العميل 2 أوردرات']);
    assert.deepEqual(f.contact, { phone: '01500000001', address: '1 شارع التجربة' });
    assert.equal((await admin('POST', '/api/admin-access', { name: 'V', role: 'viewer', password: 'viewer-pass', confirmation: 'viewer-pass' })).status, 200);
    const g = (await t.call('GET', url, { headers: { 'x-admin-password': await t.login('viewer-pass') } })).body; assert.equal(g.apexNo, '2136510'); assert.equal(g.contact, null); assert.doesNotMatch(JSON.stringify(g), /01500000001|شارع التجربة/);
  } finally { await t.close(); }
});

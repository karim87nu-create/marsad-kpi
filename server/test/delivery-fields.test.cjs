const test = require('node:test');
const assert = require('node:assert/strict');
const { deliveryPhone, deliveryLabel, deliveryAddress, deliveryComment, formatDeliveryAddress, splitDeliveryComment } = require('../src/delivery-fields.js');
const { customerOf, phoneKey } = require('../src/order-match.js');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

test('international phone survives presentation without becoming a matching key', () => {
  assert.equal(deliveryPhone('٠٠٩٦٦ ٥٠١٢٣٤٥٦٧'), '+966501234567');
  assert.equal(deliveryPhone('+123456789012345'), '+123456789012345');
  assert.equal(deliveryPhone('+96650***4567'), '');
  const c = customerOf({ phone: '+966501234567' });
  assert.equal(c.phoneDisplay, '+966501234567');
  assert.equal(c.phone, '');
  assert.equal(phoneKey('+201012345678'), '1012345678');
});
test('name first, current hashtag last, within Apex field', () => {
  const label = deliveryLabel('محمد '.repeat(20) + '#1', 'talabat', 'cash', '12345');
  assert.ok(label.startsWith('محمد'));
  assert.ok(label.endsWith('#12345'));
  assert.ok(label.length <= 50);
});
test('compact address preserves street and separate floor/flat', () => {
  assert.deepEqual(deliveryAddress('عمارة 12 شارع القاهرة، التجمع الخامس، محافظة القاهرة، مصر — الدور: 3 — الشقة: 14', 'التجمع الخامس'),
    { street: 'عمارة 12 شارع القاهرة', floor: '3', flat: '14' });
  assert.deepEqual(deliveryAddress('12 Main Street, floor: 3, flat: 14, Cairo, Egypt'),
    { street: '12 Main Street', floor: '3', flat: '14' });
});
test('comment includes customer instructions and free choices, not product marketing or paid additions', () => {
  const note = deliveryComment({ note: 'اتصل عند الوصول | Talabat Pro customer', items: [
    { name: 'اسم صنف طويل جدا', freeOptions: ['بدون بصل'], addons: [{ name: 'جبنة', qty: 2 }] },
    { name: 'اسم آخر', freeOptions: ['عيش زيادة'] }
  ] });
  assert.equal(note, 'اتصل عند الوصول | الصنف 1: بدون بصل | الصنف 2: عيش زيادة');
});
test('international customer reaches transfer queue from actual Talabat ingestion', async () => {
  const now = cairoToUtc(2026, 10, 22, 20, 10, 0), t = await start({ at: now });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const token = (await admin('POST', '/api/talabat/token')).body.token;
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{
      id: '3977500099', store: 'الدهان، التجمع الخامس - البنفسج', status: 'ACCEPTED', placedAt: new Date(now - 60000).toISOString(), total: 100,
      detail: { customer: { name: 'محمد', phone: '+966501234567', address: 'شارع 9' }, items: [{ name: 'Kofta', qty: 1, price: 100, modifierRead: true, modifierComplete: true }], bill: [] }
    }] } });
    const session = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const q = await t.call('GET', '/api/transfer/queue?day=2026-10-22', { headers: { 'x-transfer-session': session } });
    assert.equal(q.status, 200);
    assert.equal(q.body.orders[0].customer.phone, '+966501234567');
  } finally { await t.close(); }
});

test('Talabat Pro / free delivery lines never reach the order comment (Karim 11-11)', async () => {
  const { stripPlatformNotes } = await import('../src/delivery-fields.js');
  for (const [inp, out] of [
    ['طلبات برو توصيل مجاني', ''], ['طلبات برو - توصيل مجاني', ''], ['Talabat Pro customer', ''], ['Free delivery for Talabat Pro customers', ''],
    ['اتصل قبل ما توصل - طلبات برو توصيل مجاني', 'اتصل قبل ما توصل'], ['توصيل مجاني، من غير بصل', 'من غير بصل'], ['عميل طلبات برو: الشقة 4', 'الشقة 4'],
    ['من غير بصل', 'من غير بصل']]) assert.equal(stripPlatformNotes(inp), out, inp);
  assert.equal(deliveryComment({ note: 'طلبات برو توصيل مجاني', items: [{ name: 'x', freeOptions: ['سلطة بلدي'] }] }), 'سلطة بلدي');
});

test('a note under a Talabat dish reaches the transfer page and the order comment (Karim 11-11, #753)', async () => {
  const now = cairoToUtc(2026, 11, 11, 11, 10, 0), t = await start({ at: now });
  try {
    const admin = await t.admin();
    await t.employee(admin, { name: 'سارة', code: 'E1', pin: '1111' });
    const token = (await admin('POST', '/api/talabat/token')).body.token;
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{
      id: '4712756256', store: 'الدهان سيتي ستار مول، مكرم عبيد', status: 'ACCEPTED', placedAt: new Date(now - 60000).toISOString(), total: 256.63,
      detail: { customer: { name: 'M & K', phone: '01204749876', address: 'صلاح سالم 10' }, items: [{ name: 'عرض وجبة نص دجاجة مشوية', qty: 1, price: 299, note: '** عايز سلطه زبادي بدل البطاطس ومخلل بدل طحينه', modifierRead: true, modifierComplete: true }], bill: [] }
    }] } });
    const reread = await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { orders: [{
      id: '4712756256', store: 'الدهان سيتي ستار مول، مكرم عبيد', status: 'ACCEPTED', placedAt: new Date(now - 60000).toISOString(), total: 256.63,
      detail: { items: [{ name: 'عرض وجبة نص دجاجة مشوية', qty: 1, price: 299, modifierRead: true, modifierComplete: true }] }
    }] } });
    assert.equal(reread.status, 200);
    const sara = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const o = (await t.call('GET', '/api/transfer/queue?day=2026-11-11', { headers: { 'x-transfer-session': sara } })).body.orders.find(x => x.ref === '4712756256');
    assert.equal(o.items[0].note, 'عايز سلطه زبادي بدل البطاطس ومخلل بدل طحينه');
    assert.equal(deliveryComment(o), 'عايز سلطه زبادي بدل البطاطس ومخلل بدل طحينه');
  } finally { await t.close(); }
});

test('Talabat Pro note: «[tPro free delivery].» and its Arabic never reach the comment (Karim 11-11, Apex notes)', async () => {
  const { stripPlatformNotes, deliveryComment } = await import('../src/delivery-fields.js');
  const assert = require('node:assert/strict');
  assert.equal(deliveryComment({ note: '[tPro free delivery].', items: [] }), '');
  assert.equal(deliveryComment({ note: '[تبرو فري دليفري]. | طحينة', items: [] }), 'طحينة');
  assert.equal(stripPlatformNotes('زود طحينة | [tPro free delivery].'), 'زود طحينة');
  assert.equal(stripPlatformNotes('برونزي من غير بصل'), 'برونزي من غير بصل');
});

test('website comment (Karim 11-11): no «مصدر الطلب: موقع الدهان», free choices by the dish\'s name', async () => {
  const { deliveryComment } = await import('../src/delivery-fields.js');
  const assert = require('node:assert/strict');
  assert.equal(deliveryComment({ source: 'site', note: 'مصدر الطلب: موقع الدهان', items: [{ name: 'كفتة مشوية', freeOptions: ['خبز بلدي'] }] }), 'كفتة: خبز بلدي');
  assert.equal(deliveryComment({ source: 'site', note: 'مصدر الطلب: موقع الدهان | من غير بصل', items: [] }), 'من غير بصل');
});

// Karim 11-14, from orders as Apex showed them that night.
test('address on Apex: the building first, no empty floor/flat labels, no repeats, Apex-safe letters', async () => {
  const { deliveryAddress } = await import('../src/delivery-fields.js');
  const assert = require('node:assert/strict');
  assert.deepEqual(deliveryAddress('طريق بدون اسم، مبنى: ڤيلا 205، الدور: الارضي، الشقة: البيزمنت'), { floor: 'الارضي', flat: 'البيزمنت', street: 'فيلا 205' })   // 11-19: «طريق بدون اسم» says nothing;
  assert.deepEqual(deliveryAddress('المحلية السادسة، مبنى: عمارة 19، الدور:، الشقة:'), { floor: '', flat: '', street: 'المحلية السادسة، عمارة 19' });
  assert.equal(deliveryAddress('هاى تاون 1 ب، مبنى: هاى تاون 1 ب، الدور: الارضى').street, 'هاى تاون 1 ب');
  assert.equal(deliveryAddress('165، - البنفسج 1، 2، 3، 4، مبنى: 165 البنفسج 4', 'البنفسج 1').street, 'عمارة 165 البنفسج 4');
  const w = deliveryAddress('التسعين الجنوبي ، كمباوند سوديك ايست تاون، عمارة 32C، الدور 2، شقة 21، التجمع الخامس.', 'التجمع الخامس');
  // Karim 11-14: the compound / place in the area or the main street first, then the building, landmarks last.
  assert.deepEqual(w, { floor: '2', flat: '21', street: 'كمباوند سوديك ايست تاون، التسعين الجنوبي، عمارة 32C' });
  assert.equal(deliveryAddress('عبد الرحمن صدقي، مبنى: 31').street, 'عبد الرحمن صدقي، عمارة 31');
  assert.equal(deliveryAddress('سكن مصر مسلسل 8، بجانب نادى المهندسين، مبنى: عماره 20').street, 'سكن مصر مسلسل 8، عماره 20، بجانب نادى المهندسين');

});
test('comment on Apex: no choice-group headings or «(ضمن الوجبة)», website meta lines dropped, dish names', async () => {
  const { deliveryComment, deliveryLabel } = await import('../src/delivery-fields.js');
  const assert = require('node:assert/strict');
  assert.equal(deliveryComment({ source: 'site', note: 'فرع الاستلام: مدينة نصر', items: [{ name: 'حواوشي كومبو', freeOptions: ['اختيارات السلطة المجانية: طحينة × 2 (ضمن الوجبة)'] }] }), 'حواوشي: طحينة ×2');
  assert.equal(deliveryComment({ source: 'talabat', note: '', items: [{ name: 'Kofta', freeOptions: ['رول'] }, { name: 'Rice', freeOptions: [] }] }), 'رول');
  assert.equal(deliveryComment({ source: 'talabat', note: '', items: [{ name: 'Kofta', freeOptions: ['سلطة طحينة'] }, { name: 'Rice', freeOptions: ['رول'] }] }), 'الصنف 1: سلطة طحينة | الصنف 2: رول');   // 11-19: rewording only from the admin page
  assert.equal(deliveryLabel('// ', 'talabat', 'paid', '5223'), 'عميل/طلبات/مدفوع/#5223');
  assert.equal(deliveryLabel('محمد /', 'talabat', 'cash', '1207'), 'محمد/طلبات/كاش/#1207');
});

// Karim 11-14 (Apex 702803 / 702805 printed «نص فرخة مشوية: اختيارات السلطة…»): whatever the page sends, Apex gets the choice only.
test('the website\'s free-choice wording never reaches Apex', async () => {
  const { compactDeliveryComment } = await import('../src/delivery-fields.js');
  assert.equal(compactDeliveryComment('نص فرخة مشوية: اختيارات السلطة المجانية: طحينة (ضمن الوجبة)', 200), 'نص فرخة مشوية: طحينة');
  assert.equal(compactDeliveryComment('صدور مشوية: اختيارات السلطة المجانية: طحينة × 4 (ضمن الوجبة)', 200), 'صدور مشوية: طحينة ×4');
  assert.equal(compactDeliveryComment('بدون بصل | كفتة: اختيارات السلطة: بابا غنوج', 200), 'بدون بصل | كفتة: بابا غنوج');
});

// Karim 11-15: delivery instructions to the special mark, the food to the comment (real comments of 11-15).
test('delivery comment: delivery pieces and food pieces apart', async () => {
  const { splitDeliveryComment } = await import('../src/delivery-fields.js');
  assert.deepEqual(splitDeliveryComment('الأكل لازم يكون مستوي بزيادة | ويصل سخن | والانتركوم بايظ لو الباب مقفول اتصل'),
    { order: 'الأكل لازم يكون مستوي بزيادة | ويصل سخن', delivery: 'والانتركوم بايظ لو الباب مقفول اتصل' });
  assert.deepEqual(splitDeliveryComment('الاستلام عند بوابه 4 | من غير بصل'), { order: 'من غير بصل', delivery: 'الاستلام عند بوابه 4' });
  assert.deepEqual(splitDeliveryComment('الكفته: طحينة ×2 | سلطة بلدي ×2'), { order: 'الكفته: طحينة ×2 | سلطة بلدي ×2', delivery: '' });
  assert.deepEqual(splitDeliveryComment('معاه 500 هات فكة'), { order: 'معاه 500 هات فكة', delivery: '' }, 'money stays in the comment');
});

// Karim 11-15 (Apex 703733 «العنوان مش متقسم»): the street in the address, what shows the way in the special mark.
test('address: street and building kept, landmark apart, building said once', async () => {
  const { splitAddressLandmark } = await import('../src/delivery-fields.js');
  assert.deepEqual(splitAddressLandmark('287 ب شارع ترعة الجبل الزيتون بالعمارة معمل بيوميديكا للتحاليل الطبية، عمارة 287 ب'),
    { street: '287 ب شارع ترعة الجبل الزيتون', landmark: 'في العمارة معمل بيوميديكا للتحاليل الطبية' });
  assert.deepEqual(splitAddressLandmark('14ش ابن الرومي، امام صيدلية عائشة'), { street: '14ش ابن الرومي', landmark: 'امام صيدلية عائشة' });
  assert.deepEqual(splitAddressLandmark('اول مكرم، عمارة 5'), { street: 'اول مكرم، عمارة 5', landmark: '' });
  assert.deepEqual(splitAddressLandmark('شارع جامع الفتح عمارة 3'), { street: 'شارع جامع الفتح عمارة 3', landmark: '' });
  assert.deepEqual(splitAddressLandmark('صيدلية العزبي'), { street: 'صيدلية العزبي', landmark: '' }, 'never an empty address');
});

// Karim 11-16: the receipt prints one line of the comment: the customer's words first, the dishes' choices short.
test('comment: dish choices short after the customer words (receipt of 703733)', async () => {
  const { deliveryComment } = await import('../src/delivery-fields.js');
  assert.equal(deliveryComment({ source: 'site', note: 'من غير بصل', items: [{ name: '1/2ك صدور مشوية', freeOptions: ['سلطة طحينة', 'بابا غنوج', 'خيار مخلل'] }, { name: '1/4كيلو كفتة', freeOptions: ['سلطة طحينة'] }, { name: 'نصف فرخة مشوية', freeOptions: ['سلطة طحينة'] }] }),
    'من غير بصل | صدور: سلطة طحينة/بابا غنوج/خيار مخلل | كفتة: سلطة طحينة | فرخة: سلطة طحينة');   // 11-19: rewording only from the admin page
  assert.equal(deliveryComment({ source: 'site', note: '', items: [{ name: 'كفتة', freeOptions: ['سلطة بلدي', 'عيش بلدي'] }] }), 'كفتة: سلطة بلدي/عيش بلدي', 'never two things to one word');
});

test('11-20 #31688: «الموعد المطلوب: ...T15:00» in the note is the appointment, never a note', async () => {
  const { deliveryNotes } = await import('../src/delivery-fields.js');
  assert.deepEqual(deliveryNotes('الموعد المطلوب: 2026-11-20T15:00 | من غير بصل'), { note: 'من غير بصل', appointment: 'حجز 20/11 3:00م' });
  assert.deepEqual(deliveryNotes('الموعد المطلوب: ٢٠٢٦-١١-٢٠ ٠٩:٣٠'), { note: '', appointment: 'حجز 20/11 9:30ص' });
});

test('11-20 #31688: a panel order whose appointment is only in the note is a booked order at that time', async () => {
  const t0 = cairoToUtc(2026, 11, 20, 13, 0, 0), s = m => Math.floor((t0 + m * 60000) / 1000);
  const t = await start({ at: t0 + 5 * 60000 });
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const order = { id: 31688, number: '31688', status: 'app-preparing', statusLabel: 'جاري التنفيذ', stage: 1, fulfillment: 'delivery', createdAt: s(0), branchAssignedAt: s(1), branchId: 'tagamoa', branchName: 'التجمع',
      lastActionAt: s(2), paymentMethod: 'كاش عند الاستلام', total: 500, driver: null, customer: { name: 'أماني', phone: '01224426526', address: 'التجمع الخامس شارع 90', addressDetails: { compoundName: { name: 'ميفيدا' }, mainStreetName: 'التسعين الجنوبي', buildingNumber: 'B12', floorNumber: '2', apartmentNumber: 'A-12', nearestLandmark: 'أمام شقة ٦' }, note: 'الموعد المطلوب: 2026-11-20T15:00' },
      financial: { currency: 'EGP', due: 500, onlinePaid: 0, total: 500, rows: [] }, items: [{ name: 'طاجن ورق عنب', quantity: 1, total: '500.00 EGP', parent: '', addon: false, details: [] }] };
    assert.equal((await t.call('POST', '/api/site/panel', { headers: { 'x-talabat-token': token }, body: { board: 'central', orders: [order] } })).status, 200);
    const row = t.app.db.raw.prepare('SELECT scheduled, scheduled_at FROM site_orders WHERE id = 31688').get();
    assert.equal(row.scheduled, 1); assert.equal(row.scheduled_at, cairoToUtc(2026, 11, 20, 15, 0, 0));
    const profile = JSON.parse(t.app.db.raw.prepare("SELECT data FROM match_profiles WHERE source = 'site' AND ref = '31688'").get().data);
    const { formatDeliveryAddress } = await import('../src/delivery-fields.js');
    const formatted = formatDeliveryAddress(profile.customer.address, { apexArea: 'التجمع الخامس' });
    assert.deepEqual([formatted.main, formatted.floor, formatted.flat, formatted.sign], ['كمبوند ميفيدا، التسعين الجنوبي، شارع 90، عمارة B12', '2', 'A-12', 'أمام شقة ٦']);
  } finally { await t.close(); }
});

// Karim 12-02: «الشقة: ٠» (Arabic zero) means no flat, like «0»: it must not win over a flat the customer wrote.
test('address: an Arabic zero in the flat or floor field is no value', () => {
  const r = formatDeliveryAddress('فيلا ٢١١، عمارة ٢١١، البنفسج ٣، الرحاب — شقة 5 — الدور: الثالث — الشقة: ٠', { apexArea: 'الرحاب' });
  assert.equal(r.flat, '5'); assert.equal(r.floor, 'الثالث'); assert.equal(r.issue, null);
  assert.equal(formatDeliveryAddress('فيلا ٢١١، البنفسج ٣، الرحاب — الدور: الثالث — الشقة: ٠', { apexArea: 'الرحاب' }).flat, '');
});

// Karim 12-02 (#32876, #4133 held for «أكتر من رقم للدور أو الشقة»): the message names the numbers that clashed.
test('address: a floor or flat clash says which numbers clashed', () => {
  const r = formatDeliveryAddress('عمارة 3، الدور: 2، الشقة: 19، مدينة نصر — الدور: 4 — الشقة: 20', { apexArea: 'مدينة نصر' });
  assert.match(r.issue, /الدور: 2 \/ 4 — الشقة: 19 \/ 20/);
  assert.equal(formatDeliveryAddress('الدور: 1 - الدور: 2', { apexArea: 'مدينة نصر' }).issue.includes('الدور: 1 / 2'), true);
});

// Karim 12-02 (comments of #7596, #32865, #7632, #7639): sentences are split one by one; a complaint about an earlier order is not for the kitchen.
test('comment: sentences split on «.» and spaced «/»; complaints about an earlier order are left out', () => {
  const a = splitDeliveryComment('الاستلام عند مدخل مول ايست لين. الأرز أبيض سادة. الدفع أونلاين. | صدور: طحينة، سلطة بلدي');
  assert.equal(a.delivery, 'الاستلام عند مدخل مول ايست لين');
  assert.equal(a.order, 'الأرز أبيض سادة | الدفع أونلاين | صدور: طحينة، سلطة بلدي');
  const b = splitDeliveryComment('عايز بطاطس مش خضار/ لو ممكن حد يكلمني ياكد معايا بس');
  assert.equal(b.order, 'عايز بطاطس مش خضار'); assert.equal(b.delivery, 'لو ممكن حد يكلمني ياكد معايا بس');
  assert.equal(splitDeliveryComment('الكفتة امبارح كانت وحشة').order, '');
  assert.equal(splitDeliveryComment('عاوزه الاكل يوصل سخن عشان الجودة عندكم متقلبة | فرخة: سلطة بابا غنوج').order, 'عاوزه الاكل يوصل سخن | فرخة: سلطة بابا غنوج');
  assert.equal(splitDeliveryComment('بدون جلد ويكون مستوي لان المره اللي فاتت مكنش احسن حاجه ويجي سخن').order, 'بدون جلد ويكون مستوي ويجي سخن');
  assert.equal(splitDeliveryComment('كباب: طحينة/بابا/مخلل | صدور: ثومية').order, 'كباب: طحينة/بابا/مخلل | صدور: ثومية');
});

test('12-18 #34434: the appointment the extension read from the WordPress order note (appNote) makes a booked order, and the label carries it', async () => {
  const t0 = cairoToUtc(2026, 12, 18, 14, 16, 0), s = m => Math.floor((t0 + m * 60000) / 1000);
  const t = await start({ at: t0 + 60000 });
  try {
    const admin = await t.admin();
    const { token } = (await admin('POST', '/api/talabat/token')).body;
    const order = { id: 34434, number: '34434', status: 'app-preparing', statusLabel: 'جاري التنفيذ', stage: 1, fulfillment: 'delivery', createdAt: s(0), branchAssignedAt: s(1), branchId: 'tagamoa', branchName: 'التجمع',
      lastActionAt: s(2), paymentMethod: 'كاش عند الاستلام', total: 1607, driver: null, appNote: 'ملاحظات التطبيق: موعد التوصيل: اليوم - 3:00 مساءً', customer: { name: 'Nourhan Magdy', phone: '01142555690', address: 'التجمع الخامس', note: 'ارجو الاكل يكون طازه' },
      financial: { currency: 'EGP', due: 1607, onlinePaid: 0, total: 1607, rows: [] }, items: [{ name: 'شوربة', quantity: 2, total: '168.00 EGP', parent: '', addon: false, details: [] }] };
    assert.equal((await t.call('POST', '/api/site/panel', { headers: { 'x-talabat-token': token }, body: { board: 'central', orders: [order] } })).status, 200);
    const row = t.app.db.raw.prepare('SELECT scheduled, scheduled_at FROM site_orders WHERE id = 34434').get();
    assert.equal(row.scheduled, 1); assert.equal(row.scheduled_at, cairoToUtc(2026, 12, 18, 15, 0, 0));
  } finally { await t.close(); }
});

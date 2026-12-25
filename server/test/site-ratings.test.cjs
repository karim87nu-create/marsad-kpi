'use strict';
// Karim 12-25: the website's ratings, app/web orders and the appointment, from what the website's own pages say.
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { JSDOM } = require('jsdom');
const { readRatings } = require('../../extension-3/site-ratings.js');

// The page's table as it was on 12-25 (the names and words changed).
const row = (at, id, branch, stars, note, items) => `<tr><td>${at}</td><td>عميل</td><td><a href="#">#${id}</a><br><small>${branch}</small></td><td>${stars}</td><td><span>جودة الأكل: 1/5</span></td><td>${note}</td><td><strong></strong>${items}</td><td>pending</td><td><button>موافقة</button><button>إلغاء</button></td></tr>`;
const page = rows => new JSDOM('<table><thead><tr><th>البند</th><th>التقييم</th></tr></thead><tbody><tr><td>الخدمة</td><td>★</td></tr></tbody></table><table><thead><tr>' +
  ['الوقت', 'العميل', 'الطلب', 'التقييم', 'تفاصيل الاستبيان', 'ملاحظة عامة', 'المنتج/الملحوظة', 'الحالة', 'إجراء'].map(h => `<th>${h}</th>`).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table>').window.document;

test('the ratings page: order, stars, time, the general note and each dish\'s own remark', () => {
  const rows = readRatings(page([
    row('2026-12-25 02:09', 34998, 'التجمع الخامس', '★★★★★', '—', '<div><strong>شوربة</strong> — 5/5</div>'),
    row('2026-12-25 01:07', 35073, 'مدينتي', '★', 'الطلب لم يصل', '<div><strong>ميكس جريل</strong> — 1/5<p>لم يصل حتى الان</p></div>'),
    row('2026-12-24 21:34', 34224, 'مدينة نصر', '★★', 'جالي واحد', '<div><strong>حواوشي</strong> — 1/5<p>جالي واحد</p></div>')]));
  assert.deepEqual(rows, [{ orderId: 34998, at: '2026-12-25 02:09', rating: 5, comment: null }, { orderId: 35073, at: '2026-12-25 01:07', rating: 1, comment: 'الطلب لم يصل | ميكس جريل: لم يصل حتى الان' },
    { orderId: 34224, at: '2026-12-24 21:34', rating: 2, comment: 'جالي واحد' }]);
  assert.equal(readRatings(new JSDOM('<table><thead><tr><th>x</th></tr></thead></table>').window.document), null);
});

const s = ms => Math.floor(ms / 1000);
const order = (id, at, more = {}) => ({ id, number: String(id), status: 'app-preparing', statusLabel: 'جاري التنفيذ', stage: 1, fulfillment: 'delivery', createdAt: s(at), branchAssignedAt: s(at), branchId: 'madinaty', branchName: 'مدينتي', lastActionAt: s(at),
  paymentMethod: 'كاش عند الاستلام', total: 100, driver: null, financial: { currency: 'EGP', due: 100, onlinePaid: 0, total: 100, rows: [] }, items: [{ name: 'شوربة', quantity: 1, total: '100.00 EGP', parent: '', addon: false, details: [] }],
  ...more, customer: { name: 'منى أحمد', phone: more.phone || '01022222222', address: 'مدينتي', note: more.note ?? null } });

test('ratings reach the customer-service report on the day they were given, with the customer of the order; a repeat changes nothing', async () => {
  const { cairoToUtc } = await import('../src/time.js');
  const t = await start({ at: cairoToUtc(2026, 12, 25, 1, 0, 0) });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body, headers = { 'x-talabat-token': token };
    await t.call('POST', '/api/site/panel', { headers, body: { board: 'central', orders: [order(35073, cairoToUtc(2026, 12, 24, 22, 0, 0))] } });
    // The website's clock is an hour ahead of Cairo in winter: 01:07 there is 00:07 here, still the 24th's working day.
    const rows = [{ orderId: 35073, at: '2026-12-25 01:07', rating: 1, comment: 'الطلب لم يصل' }, { orderId: 35073, at: 'x', rating: 1 }, { orderId: 5, at: '2026-12-25 01:07', rating: 9 }];
    for (let i = 0; i < 2; i++) { const r = await t.call('POST', '/api/site/ratings', { headers, body: { rows } }); assert.deepEqual([r.status, r.body.saved], [200, 1]); }
    assert.equal((await t.call('POST', '/api/site/ratings', { body: { rows } })).status, 401);
    const get = async d => (await admin('GET', '/api/cs?from=' + d + '&to=' + d)).body.platformFeedback;
    const [x, ...more] = await get('2026-12-24');
    assert.deepEqual([x.platform, x.orderNo, x.rating, x.comment, x.customer, x.phone, more.length], ['الموقع', '35073', 1, 'الطلب لم يصل', 'منى أحمد', '01022222222', 0]);
    assert.equal(t.app.db.raw.prepare('SELECT at FROM site_ratings').get().at, cairoToUtc(2026, 12, 25, 0, 7, 0));
    assert.equal((await get('2026-12-23')).length, 0);
  } finally { await t.close(); }
});

test('app or web: the customer\'s own note hides the line, the internal note tells; older orders by the same phone; the rest is not decided', async () => {
  const { cairoToUtc } = await import('../src/time.js'), { siteVia, channelOf } = await import('../src/site-channel.js');
  const at = cairoToUtc(2026, 12, 25, 1, 0, 0), t = await start({ at });
  try {
    const WEB = 'مصدر الطلب: موقع الدهان الجديد';
    assert.equal(channelOf('سلطة بلدي', 34864), null); assert.equal(channelOf('سلطة بلدي', 34864, 'ملاحظات التطبيق: ' + WEB, true), 'checkout');
    assert.equal(channelOf('سلطة بلدي', 34874, null, true), 'app'); assert.equal(channelOf('فرع الاستلام: مدينتي', 34883), 'app'); assert.equal(channelOf('فرع الاستلام: مدينتي ' + WEB, 34885), 'checkout');
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body, headers = { 'x-talabat-token': token };
    const push = orders => t.call('POST', '/api/site/panel', { headers, body: { board: 'central', orders } });
    const list = [order(35001, at - 6e5, { phone: '01000000001', note: WEB }), order(35002, at - 6e5, { phone: '01000000001', note: 'كويس' }), order(35003, at - 6e5, { phone: '01000000003', note: 'سخن' }), order(35004, at - 6e5, { phone: '01000000004', note: 'ثومية' })];
    await push(list);
    assert.deepEqual(Object.fromEntries(await siteVia(t.app.db, [35001, 35002, 35003, 35004])), { 35001: 'checkout', 35002: 'checkout' });
    // The internal note arrives with a later picture; a web order's appointment is in it too.
    list[2].appNote = 'ملاحظات التطبيق: الموعد المطلوب: 2026-12-25T15:00 ' + WEB; list[2].appChecked = true; list[3].appChecked = true;
    await push(list);
    assert.deepEqual(Object.fromEntries(await siteVia(t.app.db, [35003, 35004])), { 35003: 'checkout', 35004: 'app' });
    const { scheduled_at, scheduled } = t.app.db.raw.prepare('SELECT scheduled, scheduled_at FROM site_orders WHERE id = 35003').get();
    assert.deepEqual([scheduled, scheduled_at], [1, cairoToUtc(2026, 12, 25, 15, 0, 0)]);
  } finally { await t.close(); }
});

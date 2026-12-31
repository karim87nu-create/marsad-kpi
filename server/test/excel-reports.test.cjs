'use strict';
// 12-25 (Karim: «تقارير الاكسيل اي دنيتها شوفها تاني»): what the review of the Excel reports found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { start } = require('./helpers.cjs');
const src = fs.readFileSync(path.join(__dirname, '../../sites/public/admin/exports.js'), 'utf8');
const col = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
async function run(kind, answer, state = { day: '2026-12-23', to: '2026-12-23' }) {
  let sheets, filename; const asked = [], window = { MarsadXlsx: { col, grid(n, d) { filename = n; sheets = d; } } };
  vm.runInNewContext(src, { window });
  const note = await window.MarsadExports({ state, api: async u => { asked.push(u); return answer(u); } }).RUN[kind]();
  return { sheets, note, asked, filename };
}
// Every formula that adds up cells of its own sheet must not contain its own cell.
function circular(sheets) {
  const bad = [], num = c => [...c].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0);
  for (const s of sheets) s.rows.forEach((r, i) => (r || []).forEach((c, j) => {
    for (const m of String(c?.f || '').matchAll(/(?<![!$A-Z])([A-Z]{1,2})(\d+):([A-Z]{1,2})(\d+)/g))
      if (num(m[1]) <= j + 1 && j + 1 <= num(m[3]) && +m[2] <= i + 1 && i + 1 <= +m[4]) bad.push(s.name + '!' + col(j) + (i + 1));
  }));
  return bad;
}
test('a day with no cancellation on the restaurant opens without a circular formula', async () => {
  const row = { day: '2026-12-23', branch: 'التجمع', result: 'both', talabat: 'CANCELLED', owner: 'customer', orderNo: '1', talabatAmount: 100, apexAmount: 100 };
  for (const rows of [[], [row], [{ ...row, owner: 'Vendor', reason: 'صنف ناقص', deducted: 5 }]]) {
    const { sheets } = await run('cancelMatch', () => ({ rows, unread: [] }));
    assert.equal(circular(sheets).join(), '');
    assert.equal(sheets[1].rows.at(-1)[4].v, rows[0]?.owner === 'Vendor' ? 1 : 0);
  }
});
test('a wrong or a missing dish is «خطأ في الطلب», not «أخرى»; the message says whose the unowned cancellations are', async () => {
  const reasons = { 'صنف خاطئ (طلبات)': 'خطأ في الطلب', 'صنف ناقص': 'خطأ في الطلب', 'أوردر غلط وصل للعميل': 'خطأ في الطلب', 'صنف غير متوفر': 'المنتج غير متوفر', 'تأخير الأوردر (العميل لغى)': 'تأخر في التوصيل', 'انسكاب الأكل': 'جوده', 'الفرع مقفول': 'أخرى' };
  const list = Object.keys(reasons).map((reason, i) => ({ day: '2026-12-23', branch: 'التجمع', platform: 'Talabat', owner: 'Vendor', orderNo: String(i), reason }));
  const { sheets, note } = await run('cancels', u => u.startsWith('/api/cs') ? {} : { days: [{ day: '2026-12-23', closedMin: {} }], list: [...list, { day: '2026-12-23', branch: 'التجمع', platform: 'WEB', owner: null, orderNo: 'w' }], platformTotals: [] });
  const det = sheets.find(s => s.name === 'تفاصيل الإلغاءات').rows.slice(2);
  assert.equal(JSON.stringify(det.map(r => [r[7], r[5]])), JSON.stringify(Object.entries(reasons)));
  assert.match(note, /غير محددة: 1 \(WEB 1\)/);
});
test('the QA and the orders sheets do not make the server work out calls they do not hold', async () => {
  assert.match((await run('qaDaily', () => ({ entries: [] }))).asked[0], /calls=0/);
  assert.match((await run('bySource', () => ({ days: [] }))).asked[0], /calls=0/);
  const { cairoToUtc } = await import('../src/time.js');
  const t = await start({ at: cairoToUtc(2026, 12, 24, 14, 0, 0) });
  try {
    const admin = await t.admin(); let heavy = 0; const real = t.app.heavy, perf = t.app.perfDay;
    t.app.heavy = (...a) => { heavy++; return real(...a); }; t.app.perfDay = (...a) => { heavy++; return perf.apply(t.app, a); };
    const q = await admin('GET', '/api/qa?calls=0&from=2026-12-23&to=2026-12-23'), d = await admin('GET', '/api/reports/days?calls=0&from=2026-12-20&to=2026-12-23');
    assert.equal(q.status, 200); assert.deepEqual(q.body.calls, []); assert.ok(q.body.form.length);
    assert.equal(d.body.days.length, 4); assert.equal(heavy, 0);
    await admin('GET', '/api/reports/days?from=2026-12-23&to=2026-12-23'); assert.ok(heavy > 0);
  } finally { await t.close(); }
});

// Karim 12-25: «تقسيم اوردرات الويب والابلكيشن».
test('a website order is the app\'s or the website\'s by the line the website writes in its note', async () => {
  const { channelOf } = await import('../src/site-channel.js');
  assert.equal(channelOf('مصدر الطلب: موقع الدهان الجديد', 34000), 'checkout');
  assert.equal(channelOf('الأكل سخن | مصدر الطلب: موقع الدهان الجديد', 34000), 'checkout');
  assert.equal(channelOf('مصدر الطلب: تطبيق الدهان', 34000), 'app');
  assert.equal(channelOf('', 34000), 'app'); assert.equal(channelOf('موعد التوصيل: اليوم - 9:00 مساءً', 34000), 'app');
  const { siteNo } = await import('../src/site-channel.js');
  assert.deepEqual([siteNo('34001', null), siteNo(null, 'محمد/موقع/كاش/#33149'), siteNo(null, 'أحمد/موقع/مدفوع'), siteNo(null, 'مصطفى/موقع/#33')], [34001, 33149, null, null]);
  assert.equal(channelOf('', 30000), null, 'before the line began nothing tells them apart');
  const { cairoToUtc } = await import('../src/time.js');
  const t = await start({ at: cairoToUtc(2026, 12, 24, 14, 0, 0) });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body, raw = t.app.db.raw, sec = Math.floor(t.clock.now / 1000);
    const o = (id, note) => ({ id, number: String(id), status: 'app-preparing', statusLabel: 'جاري التنفيذ', createdAt: sec - 600, stage: 1, branchId: 'tagamoa-cloud', branchName: 'التجمع', branchAssignedAt: sec - 500, fulfillment: 'delivery', total: 100, paymentMethod: 'كاش عند الاستلام', customer: { name: 'س', phone: '01000000000', address: 'ش', note }, financial: { rows: [], total: 100, onlinePaid: 0, due: 100, dueLabel: 'المطلوب تحصيله' }, items: [] });
    const orders = [o(34001, 'كلام طويل '.repeat(70) + '\nمصدر الطلب: موقع الدهان الجديد'), o(34002, '')];
    assert.equal((await t.call('POST', '/api/site/panel', { headers: { 'x-talabat-token': token }, body: { board: 'central', orders } })).status, 200);
    assert.deepEqual(raw.prepare('SELECT id, via FROM site_channels ORDER BY id').all().map(x => ({ ...x })), [{ id: 34001, via: 'checkout' }, { id: 34002, via: 'app' }]);
    // Orders read before 12-25: from the order the panel gave.
    raw.prepare('DELETE FROM site_channels').run();
    raw.prepare("INSERT INTO match_profiles (source, ref, data) VALUES ('site', '34003', ?)").run(JSON.stringify({ customer: { name: 'قديم' } }));
    const { siteVia } = await import('../src/site-channel.js');
    const via = await siteVia(t.app.db, ['34002', 34003, 'x']);
    assert.deepEqual([...via], [[34002, 'app']], 'an order the panel did not give says nothing');
  } finally { await t.close(); }
});

// Karim 12-25: «مده الغلق… بسبب الضغط، يعني عدم الاتاحه أثناء مواعيد العمل».
test('the closing is how long a branch did not take orders inside the working hours, without Talabat\'s own closing at night', async () => {
  const { closedMinutes, closedSpells } = await import('../src/branch-closures.js'), { cairoToUtc } = await import('../src/time.js');
  const at = (h, m, s = 0) => cairoToUtc(2026, 12, h < 9 ? 24 : 23, h, m, s), row = (branch, state, a, b) => ({ branch, state, started_at: a, ended_at: b });
  const night = b => [row(b, 'CHECKOUT', at(1, 15), at(2, 0, 48)), row(b, 'OUTSIDE_SCHEDULE', at(2, 0, 48), at(2, 2, 41)), row(b, 'CHECKIN', at(2, 2, 46), at(8, 59))];
  const rows = [row('ن', 'CLOSED', at(20, 45), at(20, 57)), row('ن', 'BUSY', at(22, 0), at(22, 30)), row('ن', 'CLOSED', at(22, 20), at(22, 40)), ...night('ن'),
    row('ت', 'CLOSED', at(23, 47), at(23, 48)), ...night('ت'), row('م', 'CLOSED_TODAY', at(1, 30), at(9, 0) + 86400000), row('م', 'CLOSED', at(8, 0) - 86400000, at(9, 20))];
  const now = cairoToUtc(2026, 12, 24, 14, 0);
  assert.deepEqual(closedMinutes(rows, '2026-12-23', now, r => r.branch), { 'ن': 52, 'ت': 0, 'م': 50 });
  assert.equal(closedSpells(rows, '2026-12-23', now, r => r.branch)['ن'].length, 2);
  assert.deepEqual(closedMinutes(rows, '2026-12-21', now, r => r.branch), {}, 'a day nobody read is empty, not zero');
  assert.deepEqual(closedMinutes([row('ن', 'CLOSED', at(21, 0), null)], '2026-12-23', at(21, 30), r => r.branch), { 'ن': 30 }, 'still closed: until now');
  // Nasr City on 24 December: Talabat waited for the branch to confirm in the middle of the day; every morning it does so after the night.
  assert.deepEqual(closedMinutes([row('ن', 'OUTSIDE_SCHEDULE', at(2, 0) - 86400000, at(8, 0) - 86400000 + 7200000), row('ن', 'CHECKIN', at(10, 0), at(10, 18)), row('ن', 'CHECKIN', at(16, 41, 50), at(16, 41, 52)), row('ن', 'CHECKIN', at(16, 42, 34), at(16, 53, 58)),
    row('ت', 'CHECKIN', at(2, 2) - 86400000, at(10, 18)), ...night('ن')], '2026-12-23', now, r => r.branch), { 'ن': 11, 'ت': 0 });
  // The sheet: hours and minutes, and the summary adds the days.
  const { sheets } = await run('cancels', u => u.startsWith('/api/cs') ? {} : { days: [{ day: '2026-12-23', closedMin: { 'مدينة نصر': 52, 'التجمع': 0 } }, { day: '2026-12-24', closedMin: { 'مدينة نصر': 70 } }], list: [], platformTotals: [] });
  const close = sheets.find(s => s.name === 'وقت غلق طلبات والتقييم').rows, of = (d, b) => close.slice(1).find(r => r[0].v === d && r[1] === b)[4];
  const nasr = close.slice(1).map(r => r[1]).find(b => /نصر/.test(b));
  assert.equal(JSON.stringify([of('2026-12-23', nasr), of('2026-12-23', 'التجمع'), of('2026-12-24', 'التجمع')]), JSON.stringify([{ v: 52 / 1440, t: 'dur' }, { v: 0, t: 'dur' }, null]));
  const sum = sheets.find(s => s.name === 'اجمالي').rows.find(r => r[12] === nasr)[13];
  assert.ok(Math.abs(sum.v - 122 / 1440) < 1e-9); assert.match(sum.f, /^SUMIFS/);
});
test('a screen whose page is behind does not close and open the branch every minute', async () => {
  const { cairoToUtc } = await import('../src/time.js');
  const t = await start({ at: cairoToUtc(2026, 12, 24, 20, 0, 0) });
  try {
    const admin = await t.admin(), { token } = (await admin('POST', '/api/talabat/token')).body;
    const say = async (id, state) => { await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { codes: [], availability: [{ outlet: '760858', name: 'التجمع', state, raw: { state } }], screen: { id, version: '3.1.100', kind: 'main', live: 0 } } }); t.advance(20000); };
    const list = () => t.app.db.raw.prepare('SELECT state, ended_at FROM talabat_closures ORDER BY id').all(), told = () => t.app.db.raw.prepare("SELECT COUNT(*) n FROM telegram_log WHERE kind = 'talabatClosed'").get().n;
    await say('aaaa', 'OPEN'); await say('bbbb', 'OPEN'); assert.equal(list().length, 0);
    await say('aaaa', 'CLOSED');                                              // it saw the branch close: at once
    for (let i = 0; i < 6; i++) { await say('bbbb', 'OPEN'); await say('aaaa', 'CLOSED'); }
    assert.equal(list().length, 1); assert.equal(list()[0].ended_at, null); assert.equal(told(), 1, 'one message, not one a minute');
    await say('bbbb', 'CLOSED'); await say('aaaa', 'OPEN');                   // opened again: at once
    for (let i = 0; i < 4; i++) { await say('bbbb', 'CLOSED'); await say('aaaa', 'OPEN'); }
    assert.equal(list().length, 1); assert.ok(list()[0].ended_at); assert.equal(told(), 2);
    // The other screen is gone: the one left is believed.
    t.advance(5 * 60000); await say('bbbb', 'CLOSED'); assert.equal(list().length, 2);
    // «CHECKOUT» then the closing: the closing has its own time.
    await say('bbbb', 'OPEN'); await say('bbbb', 'CHECKOUT'); await say('bbbb', 'OUTSIDE_SCHEDULE');
    assert.deepEqual(list().slice(-2).map(x => x.state), ['CHECKOUT', 'OUTSIDE_SCHEDULE']); assert.ok(list().at(-2).ended_at);
    // Closed for pressure until the end of the day: the night does not take its line.
    await say('bbbb', 'OPEN'); await say('bbbb', 'BUSY'); await say('bbbb', 'CLOSED'); await say('bbbb', 'OUTSIDE_SCHEDULE');
    assert.deepEqual(list().slice(-2).map(x => x.state), ['CLOSED', 'OUTSIDE_SCHEDULE']); assert.ok(list().at(-2).ended_at);
  } finally { await t.close(); }
});
test('the comments workbook holds the reviews the extension read, not what was typed by hand', async () => {
  const { sheets } = await run('customerService', () => ({ entries: [{ id: 7, day: '2026-12-23', platform: 'طلبات', branch: 'التجمع', complaint: 'بارد' }], platformFeedback: [{ day: '2026-12-23', platform: 'طلبات', branch: 'التجمع', orderNo: '5', rating: 1, comment: 'وحش' }] }));
  assert.equal(sheets[0].rows.slice(6).length, 1); assert.equal(sheets[0].rows.at(-1)[1], 'وحش');
});

test('customer-service export adds every complaint and all ratings, including quiet and positive, without repeating matched follow-ups', async () => {
  const entry = (id, platform, fields) => ({ id, day: '2026-12-23', platform, branch: 'التجمع', orderNo: String(id), ...fields });
  const data = { entries: [entry(1, 'طلبات', { complaint: 'ناقص', rating: 1, phone: '01001234567', by: 'سارة' }),
    entry(2, 'الكول سنتر', { complaint: 'تأخير', department: 'التوصيل' }), entry(3, 'وفرها', { rating: 4 }),
    entry(4, 'الموقع', { rating: 5 }), entry(5, 'طلبات', { rating: 3, comment: 'يدوي' }), entry(6, 'الموقع', { rating: 2 }),
    entry(7, 'الكول سنتر', { comment: 'استفسار' })],
    platformFeedback: [entry(10, 'طلبات', { rating: 2, comment: 'تقييم أصلي', complaint: 'ناقص', followupId: 1, orderNo: '1' }),
      entry(11, 'طلبات', { rating: 5, comment: 'ممتاز' }), entry(12, 'طلبات', { rating: 1 }),
      entry(13, 'الموقع', { rating: null, comment: 'تعليق فقط', followupId: 6, orderNo: '6' }), entry(14, 'الموقع', { rating: 5, comment: null })] };
  const { sheets, note, asked } = await run('customerService', () => data);
  assert.equal(asked.join(), '/api/cs?from=2026-12-23&to=2026-12-23');
  assert.equal(sheets.map(s => s.name).join(), 'طلبات,الموقع,الشكاوى,التقييمات');
  assert.match(note, /الشكاوى: 2 · التقييمات: 8/);
  const complaints = sheets[2].rows.slice(1), ratings = sheets[3].rows.slice(1);
  assert.equal(complaints.map(r => r[6]).join(), 'ناقص,تأخير'); assert.equal(complaints[0][4], '01001234567');
  assert.equal(complaints[1][8], 'التوصيل');
  assert.equal(ratings.map(r => r[5]).join(), '1,11,12,6,14,3,4,5');
  assert.equal(ratings.map(r => r[6]).join(), '2,5,1,2,5,4,5,3');
  assert.equal(ratings[0][4], '01001234567'); assert.equal(ratings[0][10], 'تلقائي');
  assert.equal(ratings[3][10], 'يدوي'); assert.equal(ratings[5][1], 'وفرها');
  // Read the actual XLSX writer output: detail sheets are consumable and identifier/score types stay correct.
  const xlsx = fs.readFileSync(path.join(__dirname, '../../sites/public/admin/xlsx.js'), 'utf8'), page = { window: {}, TextEncoder, Blob };
  vm.runInNewContext(xlsx, page);
  const file = page.window.MarsadXlsx.grid(null, sheets), ExcelJS = require('exceljs'), workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await file.arrayBuffer()));
  const cs = workbook.getWorksheet('الشكاوى'), rs = workbook.getWorksheet('التقييمات');
  assert.equal(cs.rowCount, 3); assert.equal(rs.rowCount, 9);
  assert.equal(cs.getCell('E2').value, '01001234567'); assert.equal(rs.getCell('G2').value, 2);
  assert.equal(rs.getCell('H4').value, null); assert.equal(rs.getCell('F2').value, '1');
  assert.equal(cs.views[0].rightToLeft, true); assert.equal(rs.views[0].state, 'frozen');
});
test('customer-service export has both detail headers when the requested dates have no records', async () => {
  const { sheets, note } = await run('customerService', () => ({ entries: [], platformFeedback: [] }));
  assert.equal(sheets[2].rows.length, 1); assert.equal(sheets[3].rows.length, 1);
  assert.match(note, /الشكاوى: 0 · التقييمات: 0/);
});

// Karim 12-25: «بيانات العملاء ناقصه مع أن ممكن ناخدها من ابيكس».
test('a review and a complaint take the customer\'s name, phone and area from the order on Apex, only by the order\'s number', async () => {
  const { cairoToUtc } = await import('../src/time.js');
  const t = await start({ at: cairoToUtc(2026, 12, 23, 20, 0, 0) });
  try {
    const admin = await t.admin(), raw = t.app.db.raw, now = t.clock.now, day = '2026-12-23';
    const order = raw.prepare('INSERT INTO talabat_orders (id, day, code, vendor_id, status, first_seen, updated_at) VALUES (?,?,?,?,?,?,?)');
    order.run('394000000000000001', day, '4101', 'HF_EG;760858', 'COMPLETED', now, now); order.run('394000000000000002', day, '4102', 'HF_EG;760858', 'COMPLETED', now, now); order.run('394000000000000003', day, '4103', 'HF_EG;760858', 'COMPLETED', now, now);
    raw.prepare('INSERT OR REPLACE INTO orders_days (day, data, received_at) VALUES (?,?,?)').run(day, JSON.stringify({ locations: [{ no: 7, name: 'المقطم طلبات' }], online: [
      { no: 5, kind: 'طلبات', tag: '4102', customer: { name: 'سارة/طلبات/كاش/#4102', phone: '1011111111' } }, { no: 6, kind: 'طلبات', tag: '4103', customer: { name: 'أ' } }, { no: 8, kind: 'طلبات', tag: '4103', customer: { name: 'ب' } }] }), now);
    raw.prepare("INSERT INTO transfer_jobs (source, ref, day, state, at, payload) VALUES ('talabat', '394000000000000001', ?, 'auto_done', ?, ?)").run(day, now, JSON.stringify({ locationNo: 7, customer: { name: 'منى أحمد', phone: '01022222222' } }));
    const review = raw.prepare('INSERT INTO talabat_reviews (order_id, vendor, branch, day, at, rating, text, seen_at) VALUES (?,?,?,?,?,?,?,?)');
    for (const n of [1, 2, 3]) review.run('39400000000000000' + n, 'HF_EG;760858', 'التجمع', day, now, 1, 'بارد', now);
    await admin('POST', '/api/cs', { day, platform: 'طلبات', branch: 'التجمع', orderNo: '4101', complaint: 'ناقص' });
    await admin('POST', '/api/cs', { day, platform: 'طلبات', branch: 'التجمع', customer: 'منى أحمد', complaint: 'تأخير' });
    const cs = (await admin('GET', '/api/cs?from=' + day + '&to=' + day)).body, by = Object.fromEntries(cs.platformFeedback.map(x => [x.orderNo.at(-1), [x.customer, x.phone, x.area].join('|')]));
    assert.equal(by[1], 'منى أحمد|01022222222|المقطم'); assert.equal(by[2], 'سارة|01011111111|');
    assert.equal(by[3], '||', 'two Apex orders with the same hashtag tie nothing');
    const e = k => cs.entries.find(x => x.complaint === k);
    assert.deepEqual([e('ناقص').customer, e('ناقص').phone, e('ناقص').area], ['منى أحمد', '01022222222', 'المقطم'], 'by Talabat\'s short number');
    assert.equal(e('تأخير').phone, null, 'a name alone is not tied to an order');
  } finally { await t.close(); }
});

test('customer-service export retains survey comments without making up ratings or changing old platform totals', async () => {
  const e = { day: '2026-12-23', platform: 'طلبات', branch: 'التجمع', by: 'شيت الاستبيان' };
  const { sheets, note } = await run('customerService', () => ({ entries: [{ id: 1, ...e, comment: 'تم عمل الريفيو بدون كومنت', rating: null }, { id: 2, ...e, comment: 'كويس', rating: null }, { id: 3, ...e, rating: 5 }], platformFeedback: [] }));
  const rows = sheets[3].rows.slice(1);
  assert.equal(rows.length, 3); assert.deepEqual(Array.from(rows, r => r[6]), [null, null, 5]);
  assert.ok(rows.every(r => r[10] === 'شيت الاستبيان')); assert.match(note, /التقييمات: 1 · استبيان من غير درجة: 2/);
  assert.equal(sheets[0].rows[2][6].v, 0, 'the old automatic-platform rating summary remains unchanged');
});

test('cancellation report reproduces the daily CS file: seventeen survey rows beside four complaints without old duplicated notes', async () => {
  const day = '2026-12-30', old = Array.from({length: 4}, (_, i) => ({id: i + 1, day, platform: 'طلبات', branch: 'التجمع', area: 'تجمع', by: 'الشيت', customer: 'عميل شكوى ' + i, complaint: 'شكوى ' + i, comment: 'نتيجة ' + i, action: 'اعتذار'}));
  const survey = Array.from({length: 17}, (_, i) => ({id: i + 5, day, platform: 'طلبات', branch: i < 12 ? 'التجمع' : i < 15 ? 'مدينة نصر' : 'مدينتي', by: 'شيت الاستبيان', comment: i >= 9 && i <= 11 ? 'great' : 'نتيجة ' + i, customer: i >= 9 && i <= 11 ? 'عميل متكرر' : 'عميل استبيان ' + i, rating: null}));
  const data = { entries: [...old, ...survey].reverse(), platformFeedback: [{id: 1, day, rating: 5, comment: 'تقييم تلقائي', platform: 'طلبات', branch: 'التجمع'}] };
  const { sheets, asked } = await run('cancels', u => u.startsWith('/api/cs') ? data : {days: [{day,closedMin:{}}],list:[],platformTotals:[]}, {day,to:day});
  assert.deepEqual(asked, ['/api/reports/platform-cancels?from=2026-12-30&to=2026-12-30', '/api/cs?from=2026-12-30&to=2026-12-30']);
  const s = sheets.find(x => x.name === 'الكومنتات والشكاوي'), rows = s.rows.slice(3);
  assert.equal(s.widths.length, 8, 'no added field for nonexistent stars or Talabat-only feedback');
  assert.equal(s.rows[0][0].v, day);
  assert.equal(Array.from(s.rows[2], c => c.v).join('|'), 'الملاحظات|المنطقه|اسم العميل|حل الشكوي|الشكوي|المنصه|الفرع|اسم العميل ');
  assert.equal(rows.length, 17); assert.equal(rows.filter(r => r[4]).length, 4);
  assert.deepEqual(Array.from(rows, r => r[0]), survey.map(e => e.comment), 'left group preserves original source order and all repeated responses');
  assert.deepEqual(Array.from(rows, r => r[2]), survey.map(e => e.customer));
  assert.deepEqual(Array.from(rows.slice(0,4), r => r[7]), old.map(e => e.customer), 'the complaint customer is on the right, not in the survey name');
  assert.ok(rows.slice(4).every(r => r.slice(3, 8).every(v => v == null)));
  const total = sheets.find(x => x.name === 'اجمالي').rows[5][15];
  assert.equal(total.v, 4); assert.match(total.f, /^SUM\(/);
  const xlsx = fs.readFileSync(path.join(__dirname,'../../sites/public/admin/xlsx.js'),'utf8'), page = {window:{}, TextEncoder, Blob}; vm.runInNewContext(xlsx,page);
  const workbook = new (require('exceljs').Workbook)(); await workbook.xlsx.load(Buffer.from(await page.window.MarsadXlsx.grid(null,sheets).arrayBuffer()));
  const ws = workbook.getWorksheet('الكومنتات والشكاوي');
  assert.equal(ws.columnCount,8); assert.equal(ws.rowCount,20); assert.equal(ws.getCell('C4').value, survey[0].customer); assert.equal(ws.getCell('H4').value, old[0].customer);
  assert.equal(ws.getCell('E8').value,null); assert.equal(workbook.getWorksheet('اجمالي').getCell('P6').value.result,4);
});

test('cancellation workbook keeps the exact selected period, individual dates/platforms and numeric feedback; automatic reviews never become complaints', async () => {
  const first = '2026-12-29', last = '2026-12-30', state = {day:first,to:last};
  const e = {platform:'طلبات',branch:'التجمع'}, entries = [
    {...e,id:1,day:first,by:'شيت الاستبيان',comment:'تعليق يوم 29',customer:'استبيان أ',rating:null},
    {...e,id:2,day:last,by:'شيت الاستبيان',comment:'تعليق يوم 30',customer:'استبيان ب',rating:3},
    {...e,id:3,day:last,platform:'الموقع',branch:'مدينتي',by:'موظف',rating:5,customer:'موقع'},
    {...e,id:4,day:first,platform:'الكول سنتر',branch:'مدينة نصر',by:'موظف',complaint:'شكوى 29',customer:'شكوى أ',action:'تم التواصل',comment:'ملاحظة حقيقية',area:'مكرم'},
    {...e,id:5,day:last,platform:'وفرها',branch:'مدينتي',by:'موظف',complaint:'شكوى 30',customer:'شكوى ب',action:'اعتذار'},
    {...e,id:6,day:'2026-12-28',by:'شيت الاستبيان',comment:'خارج الفترة',customer:'لا يظهر',rating:4},
    {...e,id:7,day:'2026-12-31',complaint:'خارج الفترة',customer:'لا يظهر'},
  ];
  // If someone changes the date controls while the requests are in flight, the file still uses the captured dates.
  const { sheets, filename } = await run('cancels', u => {
    state.day = state.to = '2026-12-31';
    return u.startsWith('/api/cs') ? {entries, platformFeedback:[{...e,day:last,rating:1,comment:'تلقائي'}],ratings:[{day:last,branch:'التجمع',rating:4.4}]} :
      {days:[{day:first,closedMin:{}},{day:last,closedMin:{}}],list:[],platformTotals:[]};
  }, state);
  assert.match(filename, /2026-12-29_2026-12-30/);
  const s = sheets.find(x=>x.name==='الكومنتات والشكاوي'), rows=s.rows.filter(r=>typeof r[0]==='string'||typeof r[4]==='string'||typeof r[8]==='number');
  const days = s.rows.filter(r=>r[0]?.t==='date').map(r=>r[0].v);
  assert.equal(days.join(),first+','+last);
  assert.equal(s.widths.length, 10);
  assert.equal(rows.filter(r=>r[4]).length,2); assert.equal(rows.filter(r=>r[8]===3).length,1); assert.equal(rows.filter(r=>r[8]===5&&r[9]==='الموقع').length,1);
  assert.ok(rows.some(r => r[0]==='ملاحظة حقيقية' && r[1]==='مكرم')); assert.ok(rows.every(r=>r[0]!=='تلقائي'&&r[0]!=='خارج الفترة'&&r[4]!=='خارج الفترة'));
  const summary = sheets.find(x=>x.name==='اجمالي').rows;
  assert.equal(summary[5][15].v,2);
  const madinaty = summary.slice(2,5).find(r=>String(r[14]).trim()==='مدينتي');
  assert.equal(madinaty[15].v,1,'the displayed branch label matches the detail values when Excel recalculates');
  const close = sheets.find(x=>x.name==='وقت غلق طلبات والتقييم').rows;
  assert.equal(close.find(r=>r[0]?.v===first&&r[1]==='التجمع')[2],null);
  assert.equal(close.find(r=>r[0]?.v===last&&r[1]==='التجمع')[2],4.4,'branch rating uses its genuine source, not the survey stars');
});

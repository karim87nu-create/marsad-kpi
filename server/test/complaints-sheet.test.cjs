'use strict';
// Karim 12-25 «الصفحه ممكن ميبقاش اسمها كده»: customer service's sheet is found by its columns, whatever the page is called.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');
const admin = f => fs.readFileSync(path.join(__dirname, '../../sites/public/admin', f), 'utf8');
const page = { window: {} }; vm.runInNewContext(admin('complaints-sheet.js'), page);
const readComplaints = sheets => JSON.parse(JSON.stringify(page.window.MarsadComplaintsSheet.read(sheets)));
const { start } = require('./helpers.cjs');
const D = 46380;   // 2026-12-24
const TITLES = ['الملاحظات', 'المنطقه', 'اسم العميل', 'حل الشكوي', 'الشكوي', 'المنصه', 'الفرع', 'اسم العميل '];
const pick = x => [x.day, x.complaint, x.action, x.area ?? null, x.customer, x.platform, x.branch, x.type ?? null];

test('each column by its title: the day above the titles, or a date column with or without a title', () => {
  const row = ['اتصلنا بيه', 'المقطم', 'هبه', 'تم الاعتذار', 'الاكل بارد', 'طلبات', 'م نصر', null], want = ['2026-12-24', 'الاكل بارد', 'تم الاعتذار', 'المقطم', 'هبه', 'طلبات', 'م نصر', null];
  const other = { name: 'اجمالي', rows: [['الفرع', 'الاجمالي'], ['مدينتي', 5]] };
  let r = readComplaints([other, { name: 'ورقة1', rows: [[D], TITLES, row, []] }]);
  assert.equal(r.name, 'ورقة1'); assert.deepEqual(r.list.map(pick), [want]); assert.equal(r.list[0].notes, 'اتصلنا بيه');
  r = readComplaints([{ name: 'خدمه عملا', rows: [TITLES, [...row, D], [...row, D + 1]] }]);
  assert.deepEqual(r.list.map(x => x.day), ['2026-12-24', '2026-12-25']);
  r = readComplaints([{ name: 'x', rows: [['التاريخ', 'رقم الأوردر', 'الفرع', 'المنصة', 'نوع الشكوى', 'الشكوى', 'رقم العميل', 'الإجراء'], ['24/12/2026', '#4125', 'مدينتي', 'موقعنا', 'تأخير', 'اتأخر ساعتين', '01012345678', 'اتبعتله كوبون'], ['', '', 'التجمع', 'هوت لاين', '', 'ناقص عيش', '', '']] }]);
  assert.deepEqual(r.list.map(x => [x.day, x.orderNo, x.phone, x.type, x.complaint, x.action]), [['2026-12-24', '#4125', '01012345678', 'تأخير', 'اتأخر ساعتين', 'اتبعتله كوبون'], ['2026-12-24', '', '', '', 'ناقص عيش', '']]);
  r = readComplaints([{ name: 'x', rows: [TITLES, row] }]); assert.deepEqual([r.list.length, r.undated], [0, 1], 'no date anywhere: nothing is guessed');
  assert.equal(readComplaints([other]).list.length, 0);
});

test('the team\'s older file: the kind stands under «الشكوي» and the words under another title; also with no titles', () => {
  const rows = [['تم الاعتذار للعميل', 'الاكل وصل بارد والعيش ناشف جدا', null, null, 'جوده', 'طلبات', 'مدينتي', 'هبه', D], ['اتكلمنا مع الطيار', 'الطيار اتأخر ساعة ونص وكان عصبي', null, null, 'اسلوب الطيار', 'م/نصر', 'هوت لاين', 'محمد', D]];
  const want = [['2026-12-24', rows[0][1], rows[0][0], null, 'هبه', 'طلبات', 'مدينتي', 'جوده'], ['2026-12-24', rows[1][1], rows[1][0], null, 'محمد', 'م/نصر', 'هوت لاين', 'اسلوب الطيار']];
  assert.deepEqual(readComplaints([{ name: 'أي اسم', rows: [TITLES, ...rows] }]).list.map(pick), want);
  assert.deepEqual(readComplaints([{ name: 'COMPLAINS', rows }]).list.map(pick), want);
});

test('a real .xlsx with several pages, then the import keeps the area, notes and order number for the report', async () => {
  const w = { window: {}, TextDecoder, TextEncoder, Response, Blob, DecompressionStream, DataView, Uint8Array, URL, Intl, Date, Math, Number, String, RegExp, Error, document: {}, setTimeout };
  vm.runInNewContext(admin('xlsx-read.js'), w);
  const file = new Blob([fs.readFileSync(path.join(__dirname, 'fixtures/complaints.xlsx'))]);
  const sheets = JSON.parse(JSON.stringify(await w.window.MarsadXlsxRead.all(file)));
  assert.equal(sheets.length, 2);
  const { name, list } = readComplaints(sheets); assert.equal(name, 'شكاوي ديسمبر'); assert.equal(list.length, 1);
  const { cairoToUtc } = await import('../src/time.js'), t = await start({ at: cairoToUtc(2026, 12, 24, 20, 0, 0) });
  try {
    const call = await t.admin();
    assert.equal((await call('POST', '/api/cs/import', { rows: list })).body.added, 1);
    assert.equal((await call('POST', '/api/cs/import', { rows: list })).body.added, 0);
    const e = (await call('GET', '/api/cs?from=2026-12-24&to=2026-12-24')).body.entries[0];
    assert.deepEqual([e.day, e.area, e.comment, e.customer, e.action, e.complaint, e.platform, e.branch], ['2026-12-24', 'المقطم', 'ملاحظة', 'هبه', 'تم الاعتذار', 'الاكل بارد', 'طلبات', 'مدينة نصر']);
  } finally { await t.close(); }
});

// Dec 31: the actual daily workbook has two separate tables on the same page, not joined rows.
function dailyReport() {
  const head = ['الملاحظات', null, null, null, 'المنطقه', 'الاسم', 'حل الشكوي', 'الشكوي', null, null, 'المنصه', 'الفرع', 'اسم العميل '];
  const rows = [[D + 6], ['Comments on Talabat after our survey', null, null, null, null, null, 'complaints'], head];
  for (let i = 0; i < 17; i++) rows.push([i < 6 ? 'تم عمل الريفيو بدون كومنت' : i >= 9 && i <= 11 ? 'great' : 'تعليق الاستبيان ' + i, null, null, null,
    i < 12 ? 'تجمع' : i < 15 ? 'مدينه نصر' : 'مدينتي', i >= 9 && i <= 11 ? 'اسم متكرر' : 'عميل استبيان ' + i,
    'تم الاعتذار', i < 4 ? 'سبب شكوى ' + i : null, null, null, 'طلبات', i < 4 ? 'تجمع' : null, i < 4 ? 'عميل شكوى ' + i : null]);
  for (let i = 0; i < 9; i++) rows.push([null, null, null, null, null, null, 'تم الاعتذار', null, null, null, 'طلبات']);
  return rows;
}
test('daily workbook: four complaints and seventeen independent survey results, no invented stars and blank templates skipped', () => {
  const r = readComplaints([{ name: 'ورقة مختلفة', rows: dailyReport() }]);
  assert.equal(r.list.length, 4); assert.equal(r.feedback.length, 17); assert.equal(r.undated + r.feedbackUndated, 0);
  assert.ok(r.list.every(x => x.customer.startsWith('عميل شكوى ') && x.notes == null && x.area == null));
  assert.ok(r.feedback.every(x => x.rating == null && x.platform === 'طلبات' && x.day === '2026-12-30'));
  assert.equal(r.feedback.filter(x => x.notes.includes('بدون كومنت')).length, 6);
  assert.deepEqual(r.feedback.filter(x => x.notes === 'great').map(x => x.occurrence), [1, 2, 3]);
  assert.deepEqual(r.feedback.map(x => x.branch).filter((x, i, a) => a.indexOf(x) === i), ['التجمع', 'مدينة نصر', 'مدينتي']);
  const other = readComplaints([{ name: 'التقييم الاختياري', rows: [[D + 6], ['Comments on Talabat after our survey'], ['الملاحظات', 'التقييم', 'الفرع', 'الاسم'], ['', '٥', 'التجمع', 'عميل'], ['جميل', '', 'مدينتي', 'عميلان']] }]);
  assert.deepEqual(other.feedback.map(x => [x.rating, x.notes]), [[5, null], [null, 'جميل']]);
  const missing = readComplaints([{ name: 'بدون تاريخ', rows: dailyReport().slice(1) }]);
  assert.equal(missing.feedback.length, 0); assert.equal(missing.feedbackUndated, 17);
});
test('an earlier complaint-only upload can be imported again: 4 still skipped, 17 surveys saved once even with simultaneous requests', async () => {
  const r = readComplaints([{ name: 'Sheet1', rows: dailyReport() }]);
  const { cairoToUtc } = await import('../src/time.js'), t = await start({ at: cairoToUtc(2026, 12, 31, 20, 0, 0) });
  try {
    const admin = await t.admin();
    const legacy = r.list.map((x, i) => ({ ...x, area: 'تجمع', notes: 'ملاحظة الاستبيان السابقة ' + i }));
    assert.equal((await admin('POST', '/api/cs/import', { rows: legacy })).body.complaintsAdded, 4);
    const before = t.app.db.raw.prepare('SELECT * FROM cs_entries ORDER BY id').all();
    const beforeReport = (await admin('GET', '/api/reports/complaint-performance?from=2026-12-30&to=2026-12-30')).body;
    const beforePlatform = (await admin('GET', '/api/cs?from=2026-12-30&to=2026-12-30')).body.platformFeedback;
    const rows = [...r.list, ...r.feedback];
    const result = await Promise.all([admin('POST', '/api/cs/import', { rows }), admin('POST', '/api/cs/import', { rows })]);
    assert.ok(result.every(x => x.status === 200));
    assert.equal(result.reduce((n, x) => n + x.body.complaintsAdded, 0), 0);
    assert.equal(result.reduce((n, x) => n + x.body.complaintsSkipped, 0), 8);
    assert.equal(result.reduce((n, x) => n + x.body.surveysAdded, 0), 17);
    assert.equal(result.reduce((n, x) => n + x.body.surveysSkipped, 0), 17);
    const again = (await admin('POST', '/api/cs/import', { rows })).body;
    assert.deepEqual([again.added, again.complaintsSkipped, again.surveysSkipped], [0, 4, 17]);
    const after = t.app.db.raw.prepare('SELECT * FROM cs_entries ORDER BY id').all();
    assert.deepEqual(after.slice(0, 4), before, 'existing complaints are not overwritten or duplicated');
    assert.equal(after.length, 21); assert.ok(after.slice(4).every(x => x.complaint == null && x.rating == null && x.by_name === 'شيت الاستبيان'));
    assert.equal(after.filter(x => x.comment === 'great').length, 3);
    const keys = t.app.db.raw.prepare('SELECT k.key, e.comment, e.complaint FROM cs_import_keys k JOIN cs_entries e ON e.id=k.entry_id').all();
    assert.equal(keys.length, 21); assert.equal(keys.filter(x => x.key.startsWith('cs-survey|') && x.complaint == null).length, 17);
    const cs = (await admin('GET', '/api/cs?from=2026-12-30&to=2026-12-30')).body;
    assert.equal(cs.entries.length, 21); assert.equal(cs.entries.filter(x => x.complaint).length, 4); assert.equal(cs.entries.filter(x => x.rating != null).length, 0);
    assert.deepEqual(cs.platformFeedback, beforePlatform, 'the platform reviews are unchanged');
    const afterReport = (await admin('GET', '/api/reports/complaint-performance?from=2026-12-30&to=2026-12-30')).body;
    assert.deepEqual(afterReport, beforeReport, 'survey comments alone do not affect complaints, stars or performance analytics');
    assert.deepEqual([afterReport.totals.complaints, afterReport.totals.ratings], [4, 0]);
    assert.equal((await admin('POST', '/api/cs/import', { rows: [{ ...r.feedback[0], rating: 6 }] })).body.bad, 1, 'no out-of-range scores');
    const numeric = { ...r.feedback[0], notes: null, rating: 5, occurrence: 1 };
    assert.equal((await admin('POST', '/api/cs/import', { rows: [numeric] })).body.surveysAdded, 1);
    assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM cs_entries WHERE rating = 5 AND complaint IS NULL').get().n, 1);
  } finally { await t.close(); }
});

test('the upload button confirms both tables, sends both and refreshes customer service after import', async () => {
  const nodes = Object.fromEntries(['reasonsFile', 'csImportFile', 'csImportMsg'].map(id => [id, { textContent: '' }]));
  const window = {}, prompts = [], requests = []; let refresh = 0, error = null;
  const p = { window, confirm: t => { prompts.push(t); return true; }, setTimeout: fn => setTimeout(fn, 0) };
  vm.runInNewContext(admin('complaints-sheet.js'), p); vm.runInNewContext(admin('reasons.js'), p);
  window.MarsadXlsxRead = { all: async () => [{ name: 'Sheet1', rows: dailyReport() }] };
  window.MarsadReasons({ $: id => nodes[id], state: { view: 'cs' }, refreshCs: async () => { refresh++; }, showError: e => { error = e; }, api: async (url, opts) => {
    requests.push({ url, rows: opts.body.rows });
    return { added: 17, skipped: 4, complaintsAdded: 0, complaintsSkipped: 4, surveysAdded: 17, surveysSkipped: 0, cancellations: 0, bad: 0 };
  } });
  nodes.csImportFile.onchange({ target: { files: [{}] } });
  for (let i = 0; i < 80 && !refresh && !error; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(error, null); assert.equal(refresh, 1); assert.match(prompts[0], /4 شكوى و17 نتيجة استبيان/);
  assert.match(prompts[0], /0 تقييم بنجوم، و17 من غير درجة مسجلة/);
  assert.equal(requests.length, 1); assert.equal(requests[0].url, '/api/cs/import'); assert.equal(requests[0].rows.length, 21);
  assert.match(nodes.csImportMsg.textContent, /اتنقل 0 شكوى و17 نتيجة استبيان/);
  assert.match(nodes.csImportMsg.textContent, /4 شكوى و0 استبيان كانوا متسجلين قبل كده/);
});

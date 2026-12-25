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

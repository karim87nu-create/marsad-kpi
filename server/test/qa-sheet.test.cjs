'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const { start } = require('./helpers.cjs'); const { cairoToUtc } = require('../src/time.js');
const S = [10, 10, 10, 10, 15, 15, 10, 5, 10, 5, 20];
const row = (o) => ({ row: 4, day: '2026-12-09', name: 'Ahmed', phone: '01000000001', time: '10:00', type: 'اوردر', scores: S, notes: '', ...o });

test('the QA sheet: sent again adds nothing, whatever the row numbers', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 29, 7, 0, 0) });
  try {
    const admin = await t.admin(); await t.employee(admin, { name: 'اماني محمد', code: 'E1' });
    const imp = async rows => (await admin('POST', '/api/qa/import', { rows })).body;
    const sheet = [row({ name: 'اماني احمد' }), row({ row: 5, name: 'اماني احمد', phone: null, time: null }), row({ row: 6, name: 'اماني احمد', phone: null, time: null }), row({ row: 7, name: 'اماني احمد', phone: null, time: null, notes: 'العرض' })];
    assert.equal((await imp(sheet)).added, 4, 'two equal rows with no call are two evaluations');
    t.advance(20 * 60000);
    const again = await imp(sheet.map(r => ({ ...r, row: r.row + 30 }))); assert.deepEqual([again.added, again.skipped], [0, 4]);
    assert.equal((await imp([...sheet, row({ row: 9, name: 'اماني احمد', time: '11:00' })])).added, 1, 'only the new one');
    // The name linked once: the old rows and the next uploads.
    const rev = (await admin('GET', '/api/qa/review')).body; assert.deepEqual(rev.names.map(n => [n.name, n.n]), [['اماني احمد', 5]]);
    const id = rev.employees.find(e => e.name === 'اماني محمد').id;
    assert.equal((await admin('POST', '/api/qa/name', { name: 'اماني احمد', employeeId: id })).body.linked, 5);
    const after = await imp([...sheet, row({ row: 10, name: 'اماني احمد', time: '12:00' })]); assert.deepEqual([after.added, after.unmatched], [1, []]);
    assert.ok((await admin('GET', '/api/qa?from=2026-12-09&to=2026-12-09&calls=0')).body.entries.every(e => e.employeeId === id));
  } finally { await t.close(); }
});

test('the QA review: a second upload\'s copies and the empty rows go only when asked, with the count that was shown', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 12, 20, 40, 0) });
  try {
    const admin = await t.admin(), db = t.app.db;
    const put = (key, o = {}) => db.prepare("INSERT INTO qa_scores (day, employee_name, phone, call_time, scores, total, max_total, pct, notes, source, ext_key, created_at) VALUES (?,?,?,?,?,?,120,?,?,?,?,?)")
      .run('2026-12-09', o.name || 'ماجد', 'phone' in o ? o.phone : '0100', 'time' in o ? o.time : '23:59', '[1]', o.total ?? 105, 87.5, o.notes || null, o.source || 'import', key, o.at || 1e12);
    await put('a'); await put('b', { at: 1e12 + 18 * 60000 }); await put('c', { time: '22:00' }); await put('d', { at: 1e12 + 1000 });
    await put('m', { source: 'marsad', at: 2e12 }); await put('n', { phone: null, time: null }); await put('n2', { phone: null, time: null, at: 2e12 });
    await put('z', { phone: null, time: '00:00', total: 0 }); await put('z2', { total: 0, time: '01:00' });
    await put('real', { phone: null, time: null, total: 0, notes: 'المكالمة فصلت' });   // a real zero of the evaluator
    const rev = (await admin('GET', '/api/qa/review')).body;
    assert.deepEqual([rev.duplicates.length, rev.zeros.length], [1, 1]);
    assert.equal((await admin('POST', '/api/qa/clean', { what: 'duplicates', count: 9 })).status, 409);
    assert.equal((await admin('POST', '/api/qa/clean', { what: 'toString', count: 1 })).status, 400);
    assert.equal((await admin('POST', '/api/qa/clean', { what: 'duplicates', count: 1 })).body.removed, 1);
    assert.equal((await admin('POST', '/api/qa/clean', { what: 'zeros', count: 1 })).body.removed, 1);
    assert.deepEqual((await db.prepare('SELECT ext_key FROM qa_scores ORDER BY id').all()).map(r => r.ext_key), ['a', 'c', 'd', 'm', 'n', 'n2', 'z2', 'real']);
    const kept = await db.prepare("SELECT value FROM settings WHERE key LIKE 'qa_removed:%' ORDER BY key").all(); assert.deepEqual(kept.map(k => JSON.parse(k.value)[0].ext_key).sort(), ['b', 'z']);
  } finally { await t.close(); }
});

test('the QA sheet\'s rows: the first form and the form with the recording text', () => {
  global.window = {}; (0, eval)(fs.readFileSync(path.join(__dirname, '../../sites/public/admin/qa.js'), 'utf8'));
  const read = window.MarsadQaRows, heads = ['الافتتاح 10', 'تأكيد البيانات 10', 'ب', 'ب', 'ب', 'ب', 'ب', 'ب', 'ب', 'ب', 'احترافيه المكالمه 20', 'الإجمالي', 'النسبة', 'التقدير'];
  const text = 'Call Recording\nNumber: 01095246367\nQueue: 7671 — Orders\nAgent: X (4344)\nStart: 17:36:33\nAnswer: 17:36:42';
  const now = read([['شيت'], [' ', 'اسم الموظف', 'بيانات المكالمه ', ...heads, 'ملاحظات المقيم'], [46365, 'منه', text, null, ...S.slice(1), 110, .91, null, 'العرض'], [46365, 'منه', 'شكوي ', ...S], [46365, 'فاضي', 'شكوي']]);
  assert.deepEqual(now, [{ row: 3, day: '2026-12-09', name: 'منه', phone: '01095246367', time: '17:36', type: 'اوردر', scores: [0, ...S.slice(1)], notes: 'العرض' },
    { row: 4, day: '2026-12-09', name: 'منه', phone: null, time: null, type: 'شكوي ', scores: S, notes: undefined }]);
  const old = read([['ت', 'الاسم', 'الرقم', 'الوقت', 'النوع', ...heads], [46336, 'ساره', 1222187805, 0.5, 'استفسار', ...S.slice(0, 10), null, 95, .95, '', '', 'سكوت']]);
  assert.deepEqual([old[0].phone, old[0].time, old[0].type, old[0].scores[10], old[0].notes], [1222187805, '12:00', 'استفسار', null, 'سكوت']);
});

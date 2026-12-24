'use strict';
// 12-25 (Karim: «تقارير الاكسيل اي دنيتها شوفها تاني»): what the review of the Excel reports found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { start } = require('./helpers.cjs');
const src = fs.readFileSync(path.join(__dirname, '../../sites/public/admin/exports.js'), 'utf8');
const col = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
async function run(kind, answer) {
  let sheets; const asked = [], window = { MarsadXlsx: { col, grid(_n, d) { sheets = d; } } };
  vm.runInNewContext(src, { window });
  const note = await window.MarsadExports({ state: { day: '2026-12-23', to: '2026-12-23' }, api: async u => { asked.push(u); return answer(u); } }).RUN[kind]();
  return { sheets, note, asked };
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
  const { sheets, note } = await run('cancels', u => u.startsWith('/api/cs') ? {} : { days: [{ day: '2026-12-23', closedAt: {} }], list: [...list, { day: '2026-12-23', branch: 'التجمع', platform: 'WEB', owner: null, orderNo: 'w' }], platformTotals: [] });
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

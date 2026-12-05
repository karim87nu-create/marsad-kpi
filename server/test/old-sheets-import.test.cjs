'use strict';
// Karim 12-05: the team's old complaints sheet and the call-reasons sheet are imported once; complaints and cancellations stay apart.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('complaints import: mixed platform/branch columns are read by value, cancellations are left out, a row is added once', async () => {
  const t = await start();
  try {
    const admin = await t.admin();
    const rows = [
      { day: '2026-10-02', platform: 'طلبات ', branch: 'مدينتي ', type: 'جوده', customer: 'هبه', complaint: 'الاكل بارد', action: 'تم الاعتذار' },
      { day: '2026-10-02', platform: 'م/نصر ', branch: 'هوت لاين ', type: 'صنف مفقود', customer: 'محمد', complaint: 'الكفتة مجتش' },
      { day: '2026-10-03', platform: 'التجمع', branch: 'موقعنا', type: 'الغاء', customer: 'سارة', complaint: 'عايزة تلغي' },
      { day: '2026-10-03', platform: 'التجمع', branch: 'موقعنا', type: 'اسلوب الطيار', customer: 'سارة', complaint: 'الطيار اتأخر وكان عصبي' },
      { day: '2026-10-03', platform: 'طلبات', branch: 'التجمع', type: 'جوده', complaint: '+' },
    ];
    let r = (await admin('POST', '/api/cs/import', { rows })).body;
    assert.equal(r.added, 3); assert.equal(r.cancellations, 1); assert.equal(r.bad, 1);
    r = (await admin('POST', '/api/cs/import', { rows })).body;
    assert.equal(r.added, 0, 'the same file twice adds nothing');
    const cs = (await admin('GET', '/api/cs?from=2026-10-01&to=2026-10-31')).body;
    const e = cs.entries;
    assert.equal(e.length, 3);
    const a = e.find(x => x.customer === 'محمد');
    assert.equal(a.platform, 'الكول سنتر'); assert.equal(a.branch, 'مدينة نصر'); assert.equal(a.complaintType, 'صنف ناقص أو غلط');
    assert.equal(e.find(x => x.customer === 'هبه').branch, 'مدينتي');
    const d = e.find(x => /الطيار/.test(x.complaint));
    assert.equal(d.platform, 'الموقع'); assert.equal(d.department, 'التوصيل'); assert.ok(!cs.complaintTypes.includes('إلغاء الطلب'));
    assert.equal((await t.call('POST', '/api/cs/import', { body: { rows } })).status, 401);
  } finally { await t.close?.(); }
});

test('call reasons import: shifted columns are read, phones are not kept, the report groups by reason and area', async () => {
  const t = await start();
  try {
    const admin = await t.admin();
    const rows = [
      { day: '2026-10-01', time: '46322', n: 0, cells: [null, '1274512169', 'اوردر م نصر', 'المعادي'] },
      { day: '2026-10-01', time: '10.56', n: 0, cells: ['غير ناجحه ', 'استفسار عن الاسعار'] },
      { day: '2026-10-01', time: '0.5152', n: 0, cells: ['غير ناجحه', 'اوت زون', 'اكتوبر'] },
      { day: '2026-10-01', time: '0.6', n: 0, cells: ['ناجحه', 'اوردر تجمع'] },
      { day: '2026-10-01', time: '0.6', n: 0, cells: ['غير ناجحه', 'غير ناجحه'] },
    ];
    let r = (await admin('POST', '/api/call-reasons/import', { rows })).body;
    assert.deepEqual([r.added, r.bad], [4, 1]);
    assert.equal((await admin('POST', '/api/call-reasons/import', { rows })).body.added, 0);
    const g = (await admin('GET', '/api/call-reasons?from=2026-10-01&to=2026-10-31')).body;
    assert.equal(g.total, 4);
    assert.equal(g.reasons.find(x => x.reason === 'أوردر' && x.branch === 'مدينة نصر').ok, 1, 'an order without a status counts as successful');
    assert.deepEqual(g.zones, [{ area: 'اكتوبر', n: 1 }]);
    assert.equal(g.days[0].orders, 2);
    assert.ok(!JSON.stringify(g).includes('1274512169'));
    assert.equal((await t.call('GET', '/api/call-reasons?from=2026-10-01&to=2026-10-31')).status, 401);
  } finally { await t.close?.(); }
});

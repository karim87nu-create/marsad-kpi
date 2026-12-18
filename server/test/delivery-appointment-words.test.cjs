const test = require('node:test'), assert = require('node:assert/strict');
test('«موعد التوصيل: اليوم - 2:00 مساءً» becomes the appointment, not a kitchen note (Karim 12-18)', async () => {
  const { deliveryNotes, deliveryLabel } = await import('../src/delivery-fields.js');
  assert.deepEqual(deliveryNotes('موعد التوصيل: اليوم - 2:00 مساءً'), { note: '', appointment: 'حجز 2:00م' });
  assert.deepEqual(deliveryNotes('موعد التوصيل: اليوم - 3:00 مساء | بدون بصل'), { note: 'بدون بصل', appointment: 'حجز 3:00م' });
  assert.equal(deliveryNotes('موعد التوصيل: بكرة - 11:30 صباحاً').appointment, 'حجز بكرة 11:30ص');
  assert.equal(deliveryNotes('موعد التوصيل: اليوم 2:00').appointment, '', 'no am/pm: kept as a note for staff');
  assert.equal(deliveryNotes('موعد التوصيل: اليوم - 2:00 مساءً').note, '');
  assert.equal(deliveryLabel('محمد مصطفى', 'site', 'cash', '34428', 'حجز 2:00م'), 'محمد مصطفى/حجز 2:00م/موقع/كاش/#34428');
});

test('the order note «موعد التوصيل: اليوم - 3:00 مساءً» reads as 15:00 Cairo, not 03:00', async () => {
  const { readNotes } = await import('../src/site.js');
  const r = readNotes([{ note: 'ملاحظات التطبيق: موعد التوصيل: اليوم - 3:00 مساءً', date_created_gmt: '2026-12-18T12:16:00' }]);
  assert.equal(r.scheduled, true);
  assert.equal(new Date(r.scheduledAt).toISOString(), '2026-12-18T13:00:00.000Z');
});

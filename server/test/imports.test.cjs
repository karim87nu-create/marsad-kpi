'use strict';
// Karim 12-15: reading the schedule and fingerprint Excel files (the parsers; the page only previews and saves what they return).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const win = {};
new Function('window', fs.readFileSync(path.join(__dirname, '../../sites/public/admin/imports.js'), 'utf8'))(win);
const T = win.MarsadImports({ state: { employees: [] } })._t;

test('values: Excel serials, Arabic digits, am/pm, shifts', () => {
  assert.equal(T.dateOf(46371), '2026-12-15');
  assert.equal(T.dateOf('١٥/١٢/٢٠٢٦'), '2026-12-15');
  assert.equal(T.dateOf('2026-12-15 10:00'), '2026-12-15');
  assert.equal(T.minutesOf(0.5208333333), 12 * 60 + 30);
  assert.equal(T.minutesOf('٠٩:٣٠'), 9 * 60 + 30);
  assert.equal(T.minutesOf('3:15 م'), 15 * 60 + 15);
  assert.deepEqual(T.shiftOf('16-24'), { start: '16', end: '24' });
  assert.deepEqual(T.shiftOf('إجازة'), { off: true });
  assert.equal(T.shiftOf('مرضي'), undefined);
  assert.equal(T.norm('أحمد  إبراهيم'), T.norm('احمد ابراهيم'));
});

test('schedule: a grid with dates, a grid with weekday names, a list', () => {
  const grid = T.parseRoster([['جدول'], ['الاسم', 46371, 46372, 46373], ['منى', '16-24', 'إجازة', '9:30 - 17'], ['علي', '', '12-20', 'غ']], '2026-12-12');
  assert.equal(grid.cells.length, 4); assert.deepEqual(grid.cells[0], { name: 'منى', day: '2026-12-15', start: '16', end: '24' });
  assert.deepEqual(grid.cells[1], { name: 'منى', day: '2026-12-16', off: true }); assert.equal(grid.bad.length, 1);
  const wk = T.parseRoster([['الموظف', 'السبت', 'الأحد', 'الاتنين'], ['منى', '10-18', '10-18', 'اجازة']], '2026-12-12');
  assert.deepEqual(wk.cells.map(c => c.day), ['2026-12-12', '2026-12-13', '2026-12-14']); assert.equal(wk.weekdays, true);
  const list = T.parseRoster([['الاسم', 'التاريخ', 'من', 'إلى'], ['منى', '2026-12-15', '16:00', '00:00']], '2026-12-12');
  assert.deepEqual(list.cells, [{ name: 'منى', day: '2026-12-15', start: '16:00', end: '00:00' }]);
  assert.equal(T.parseRoster([['كلام'], ['تاني']], '2026-12-12'), null);
});

test('fingerprint: a row per day, a row per punch (after-midnight belongs to the day before), a date matrix', () => {
  const perDay = T.parsePunches([['الاسم', 'التاريخ', 'دخول', 'خروج'], ['منى', '2026-12-15', '12:30', '19:00'], ['علي', '2026-12-15', '16:00', '01:30']]);
  assert.deepEqual(perDay.rows.map(r => [r.name, r.day, r.in, r.out]), [['منى', '2026-12-15', '2026-12-15 12:30', '2026-12-15 19:00'], ['علي', '2026-12-15', '2026-12-15 16:00', '2026-12-16 01:30']]);
  const log = T.parsePunches([['كود', 'الاسم', 'التاريخ والوقت'], [7, 'منى', '2026-12-15 12:31:10'], [7, 'منى', '2026-12-15 19:02:00'], [7, 'منى', '2026-12-16 00:40:00'], [8, 'علي', '2026-12-15 15:00:00']]);
  const mona = log.rows.find(r => r.name === 'منى'), ali = log.rows.find(r => r.name === 'علي');
  assert.equal(mona.day, '2026-12-15'); assert.equal(mona.in, '2026-12-15 12:31'); assert.equal(mona.out, '2026-12-16 00:40'); assert.equal(mona.punches, 3);
  assert.equal(ali.out, null);
  const matrix = T.parsePunches([['الاسم', 46371, 46372], ['منى', '12:30 - 19:00', '12:40\n18:30']]);
  assert.deepEqual(matrix.rows.map(r => [r.day, r.in, r.out]), [['2026-12-15', '2026-12-15 12:30', '2026-12-15 19:00'], ['2026-12-16', '2026-12-16 12:40', '2026-12-16 18:30']]);
});

test('real schedule file: dates row wins over weekday names, names column found, start-only shifts', () => {
  const rows = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/real-schedule.json'), 'utf8'));
  const r = T.parseRoster(rows, '2026-11-14');
  assert.equal(r.layout, 'جدول بالتواريخ'); assert.equal(r.cells.length, 56); assert.equal(r.bad.length, 0);
  assert.equal(new Set(r.cells.map(c => c.name)).size, 8);
  assert.deepEqual(r.cells[0], { name: 'Menna yousef', day: '2026-11-14', start: '12:00', startOnly: true });
  assert.equal(r.cells.filter(c => c.off).length, 7);
  assert.deepEqual(T.shiftOf('09.00AM'), { start: '09:00', startOnly: true });
});

test('real fingerprint file: device status decides in/out, night shifts stay on their day, out-only days are reported', () => {
  const rows = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/real-fingerprint.json'), 'utf8'));
  const r = T.parsePunches(rows);
  const a = r.rows.find(x => x.name === 'Abdomahmoud' && x.day === '2026-11-26');
  assert.equal(a.in, '2026-11-26 16:52'); assert.equal(a.out, '2026-11-27 02:41');
  const k = r.rows.find(x => x.name === 'karimM' && x.day === '2026-11-29'); assert.equal(k.in, '2026-11-29 14:15'); assert.equal(k.out, null);
  assert.ok(r.bad.some(b => /karimM 2026-11-28/.test(b)));
});

test('.xls written by the fingerprint device (plain BIFF2 records) is read', async () => {
  const rec = (t, body) => Buffer.concat([Buffer.from([t & 255, t >> 8, body.length & 255, body.length >> 8]), body]);
  const lab = (r, c, s) => rec(4, Buffer.concat([Buffer.from([r & 255, 0, c & 255, 0, 0x41, 0, 0, s.length]), Buffer.from(s, 'latin1')]));
  const buf = Buffer.concat([rec(0x809, Buffer.from([0, 0, 0x10, 0, 0, 0])), lab(0, 0, 'Name'), lab(0, 1, 'Date/Time'), lab(1, 0, 'karimM'), lab(1, 1, '26/11/2026 03:29:42 PM'), rec(0x0A, Buffer.alloc(0))]);
  const w = {}; new Function('window', fs.readFileSync(path.join(__dirname, '../../sites/public/admin/xls-read.js'), 'utf8'))(w);
  const rows = await w.MarsadXlsRead.rows({ arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) });
  assert.deepEqual(rows, [['Name', 'Date/Time'], ['karimM', '26/11/2026 03:29:42 PM']]);
});

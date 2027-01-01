'use strict';
// 01-01: the late card read 0 while the table showed 28 and 14 minutes: it counted only the rows confirmed as a mistake.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');

function site(sure) {
  const window = {}, file = path.join(__dirname, '../../sites/public/admin/site.js');
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { window, document: { querySelectorAll: () => [], getElementById: () => null }, Date, Math, Number, String, Map, Set, console, setInterval() {}, setTimeout() {} });
  const el = () => new Proxy(function () {}, { get: (t, k) => k in t ? t[k] : el(), set: (t, k, v) => { t[k] = v; return true; }, apply: () => el() });
  return window.MarsadSite({ kpi: (label, value, tone, sub) => ({ label, value, tone, sub }), $: () => el(), h: () => el(), pill: () => el(), table() {}, api: async () => ({}), state: {}, canWrite: () => true, serverNow: () => Date.now(), review: () => ({ counts: i => sure.includes(i.id) }) });
}

test('every late order is counted, and under it how many were confirmed', () => {
  const rows = [{ id: 1 }, { id: 2 }, { id: 3 }], of = x => ({ id: x.id });
  assert.deepEqual({ ...site([]).lateKpi('a', rows, of) }, { label: 'a', value: 3, tone: 'warn', sub: 'اتأكد إنه غلط: 0' });
  assert.deepEqual({ ...site([2]).lateKpi('a', rows, of) }, { label: 'a', value: 3, tone: 'bad', sub: 'اتأكد إنه غلط: 1' });
  assert.deepEqual({ ...site([]).lateKpi('a', [], of) }, { label: 'a', value: 0, tone: 'good', sub: '' });
});

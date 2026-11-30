const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { resolveOrders } = require('../src/order-match.js');
const { decide } = require('../src/autotransfer.js');
const anchor = Date.UTC(2026, 10, 29, 16, 8);
const order = { id: '4753936334', source: 'talabat', code: '3594', anchor, branch: 'city', amount: 300,
  customer: { name: 'Customer Alpha', phone: '01000000001', address: 'Alpha street' }, items: [{ name: 'Rice', qty: 1, price: 300 }] };
const unrelated = { no: 7012155, sn: 514, kind: 'طلبات', branch: 'city', t: anchor + 5 * 60000, amount: 310,
  customer: { name: 'Other Person', phone: '01100000002', address: 'Other avenue' }, items: [{ no: '99', name: 'Soup', qty: 1, price: 310 }] };
const opts = { branchOk: (a, b) => a === b };
test('3594: contradictory customers and baskets are not possible duplicate candidates', () => {
  const result = resolveOrders([order], [unrelated], opts);
  assert.equal(result.matches.size, 0);
  assert.equal(result.states.get(order.id).state, 'unmatched');
  assert.deepEqual(result.states.get(order.id).candidates, []);
});
test('real identity with conflicting basket remains reviewable, never automatically linked', () => {
  const result = resolveOrders([order], [{ ...unrelated, customer: order.customer }], opts);
  assert.equal(result.matches.size, 0);
  assert.equal(result.states.get(order.id).state, 'ambiguous');
});
test('durable ID still prevents a duplicate despite conflicting customer and basket', () => {
  const result = resolveOrders([order], [{ ...unrelated, sourceRefs: { talabat: { orderId: order.id } } }], opts);
  assert.equal(result.matches.get(order.id).no, unrelated.no);
});
test('source progress without Apex evidence is a warning, not proof of registration or rider pickup', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../sites/public/transfer/index.html'), 'utf8');
  const code = html.slice(html.indexOf('function stateOf(o)'), html.indexOf('function payText(o)'));
  const stateOf = vm.runInNewContext(code + '; stateOf');
  for (const source of ['talabat', 'site']) {
    const result = stateOf({ source, out: true });
    assert.notEqual(result.cls, 'in');
    assert.match(result.text, /مفيش تأكيد تسجيل على Apex/);
    assert.doesNotMatch(result.text, /خرج مع الطيار|اتسجل قبل كده/);
  }
  assert.equal(stateOf({ out: true, apex: { sn: 514, no: 7012155 } }).cls, 'in');
  assert.equal(stateOf({ out: true, job: { state: 'auto_done', result: { shiftSerial: 514 } } }).cls, 'in');
});
test('changing the displayed warning never requeues a historical source-completed order', () => {
  assert.equal(decide({ source: 'talabat', ref: order.id, out: true, at: new Date(anchor).toISOString() }, { now: anchor + 86400000 }), null);
});

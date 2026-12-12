const test = require('node:test'), assert = require('node:assert/strict');
test('calls, online orders, complaints and missed calls of one customer meet by the hash of the phone', async () => {
  const { linkDay } = await import('../src/link.js'), { phoneHash } = await import('../src/call-traces.js');
  const a = phoneHash('01001112222'), b = phoneHash('01113334444');
  const T = (u, who, at, ext, by) => ({ u, who, at, ext, by, rings: 0, refused: 0, declined: 0 });
  const r = linkDay({
    traces: [T('1', a, 1000, '4338', 'caller'), T('2', a, 2000, '4344', 'agent'), T('3', a, 3000, '', 'abandoned'), T('4', b, 1500, '4338', 'agent')],
    orders: [{ who: a, source: 'site', ref: '9', status: 'delayed' }], complaints: [{ phone: '+201001112222' }], missed: [{ caller: '01113334444' }], quality: [{ phone: '01001112222', pct: 80 }, { phone: '01001112222', pct: 90 }], names: { 4338: 'Ali' },
  });
  assert.equal(r.calls, 4); assert.ok(r.alerts.some(x => x.kind === 'repeat') && r.alerts.length === 1); assert.equal(r.customers, 2); assert.equal(r.repeatCustomers, 1); assert.equal(r.onlineOrderCustomers, 1);
  assert.equal(r.callsFromOnlineOrderCustomers, 3); assert.equal(r.complaintCustomers, 1); assert.equal(r.missedAndCalled, 1); assert.equal(r.handedAround, 1);
  assert.equal(r.repeat[0].calls, 3); assert.equal(r.repeat[0].abandoned, 1); assert.equal(r.repeat[0].onlineOrder, 'delayed'); assert.equal(r.repeat[0].complaint, true);
  const ali = r.agents.find(x => x.ext === '4338'); assert.equal(ali.answered, 2); assert.equal(ali.withOrder, 1); assert.equal(ali.repeatCalls, 1); assert.equal(ali.name, 'Ali');
  assert.equal(ali.qaPct, 85); assert.equal(r.evaluatedCustomers, 1);
  assert.ok(!JSON.stringify(r).includes('01001112222'));
});

const test = require('node:test'), assert = require('node:assert/strict');
test('a customer lost in several ways is one line, and is told apart when someone answered him afterwards', async () => {
  const { buildUnanswered } = await import('../src/unanswered.js');
  const r = buildUnanswered({
    abandoned: [{ phone: '01001112222', at: 1000 }, { phone: '+201001112222', at: 2000 }, { phone: '01113334444', at: 1500 }],
    ivr: [{ caller: '01001112222', times: 2, lastAt: 3000 }], follow: [{ caller: '01001112222', count: 3, entered: 2500, status: 'new' }],
    answered: [{ phone: '01113334444', at: 5000 }, { phone: '01001112222', at: 100 }],
  });
  assert.equal(r.total, 2); assert.equal(r.open, 1); assert.equal(r.back, 1);
  const a = r.list.find(x => x.phone.includes('1001112222')), b = r.list.find(x => x.phone === '01113334444');
  assert.equal(a.queue, 2); assert.equal(a.menu, 2); assert.equal(a.board, 3); assert.equal(a.back, false); assert.equal(a.lastAt, 3000);   // an answer before the loss does not count
  assert.equal(b.back, true); assert.equal(b.backSec, 4);
  assert.equal(r.list[0].back, false);   // the ones still open come first
});
test('12-28: the same customer with and without the leading zero is one line, and coming back closes it', async () => {
  const { buildUnanswered } = await import('../src/unanswered.js');
  const r = buildUnanswered({ abandoned: [{ phone: '1114494440', at: 1000 }], follow: [{ caller: '01114494440', count: 1, entered: 1000, status: 'new' }, { caller: '0862156559', count: 1, entered: 900 }], answered: [{ phone: '1114494440', at: 9000 }] });
  assert.equal(r.total, 2); assert.equal(r.back, 1); assert.equal(r.list.find(x => x.back).phone, '01114494440'); assert.ok(r.list.some(x => x.phone === '0862156559'));
});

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
test('Karim 12-29: a menu drop the board lists too is one loss; short drops are not lost customers; the board\'s «back» counts; the state is in Arabic with who took it', async () => {
  const { buildUnanswered } = await import('../src/unanswered.js'), { followCallers } = await import('../src/follow-days.js'), { dayWindow } = await import('../src/time.js');
  const w = dayWindow('2026-12-29').start, i = (caller, o) => ({ id: caller, caller, queue: 'notq', count: 1, status: 'new', entered: w + 1000, last: null, at: null, owner: '', assigned: '', ...o });
  const follow = followCallers('2026-12-29', [i('01000000001'), i('01000000002'), i('01000000003', { status: 'returned', at: w + 60000 }), i('01000000004', { queue: '7671', assigned: 'مي' , status: 'assigned' }), i('01000000005', { entered: w - 5000 }),
    i('01000000006', { count: 2, last: w + 90000 }), i('01000000007', { status: 'closed' })]);
  const r = buildUnanswered({ ivr: [{ caller: '01000000001', times: 1, lastAt: w + 1000 }], follow, short: ['1000000002'], answered: [{ phone: '1000000006', at: w + 50000 }] }), of = n => r.list.find(x => x.phone === '0100000000' + n);
  assert.deepEqual([r.total, r.open, r.back, r.repeat], [4, 3, 1, 1]);
  assert.equal(of(1).attempts, 1); assert.equal(of(1).status, 'جديد — ماحدش لمسه'); assert.equal(of(2), undefined); assert.equal(of(3).back, true);
  assert.equal(of(4).owner, 'مي'); assert.equal(of(6).back, false, 'answered between his two losses is not back');
});
test('Karim 12-29: a Talabat order gone before anyone accepted it, within minutes, was never loaded', async () => {
  const { goneAtOnce } = await import('../src/order-match.js'), t = 1e12;
  assert.equal(goneAtOnce({ received_at: t, cancelled_at: t + 26000 }), true);
  assert.equal(goneAtOnce({ received_at: t, cancelled_at: t + 26000, picked_up_at: t }), false);
  assert.equal(goneAtOnce({ placed_at: t, cancelled_at: t + 40 * 60000 }), false); assert.equal(goneAtOnce({ cancelled_at: t }), false);
});

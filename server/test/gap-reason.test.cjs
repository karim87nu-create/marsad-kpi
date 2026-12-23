'use strict';
// Karim 12-23: the real reason instead of «انقطاع رصد», and each agent's ring time before the row is opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');

test('the reason comes from the page\'s own signal, or from Arabicss\'s records while the device was silent', async () => {
  const { whyOfEvent, whyOfSilence } = await import('../src/gap-reason.js');
  const ev = p => ({ payload: JSON.stringify(p) });
  assert.equal(whyOfEvent(ev({ sourceConnection: 'disconnected' })), 'link'); assert.equal(whyOfEvent(ev({ sourceConnection: 'connecting' })), 'link');
  assert.equal(whyOfEvent(ev({ sourceConnection: 'connected', waitingOrHeld: true })), 'hold'); assert.equal(whyOfEvent(ev({ sourceConnection: 'connected' })), 'stuck');
  assert.equal(whyOfEvent(ev({ sourceConnection: 'unknown' })), 'page'); assert.equal(whyOfEvent({ payload: 'x' }), 'page');
  const ag = { sessions: [{ ext: '4347', from: 0, to: 1000 }, { ext: '4347', from: 5000, to: null }], breaks: [{ ext: '4347', from: 200, to: 400 }] };
  assert.equal(whyOfSilence('4347', 210, 390, ag, 9000), 'arBreak'); assert.equal(whyOfSilence('4347', 500, 900, ag, 9000), 'arIn');
  assert.equal(whyOfSilence('4347', 2000, 3000, ag, 9000), 'arOut'); assert.equal(whyOfSilence('4347', 6000, 7000, ag, 9000), 'arIn', 'still logged in');
  assert.equal(whyOfSilence('4347', 6000, 7000, ag, 5500), 'silent', 'Arabicss not read yet for that time: nothing is claimed');
  assert.equal(whyOfSilence('4340', 500, 900, ag, 9000), 'silent'); assert.equal(whyOfSilence('4347', 1, 2, null, 9), 'silent');
});

test('the closed row says who it rang, for how long and why he did not answer', () => {
  const s = fs.readFileSync(path.join(__dirname, '../../sites/public/admin/agents.js'), 'utf8');
  const body = s.slice(s.indexOf('  let dayStates = null;'), s.indexOf('  function drawLost() {'));
  const run = new Function('ctx', 'sec', 'set', body + '; if (set) dayStates = set; return ringSummary;');
  const sec = ms => (ms / 1000).toFixed(1).replace('.0', '') + ' ث', ctx = { stateLabel: x => x.label };
  const c = { at: Date.parse('2026-12-23T14:24:56Z'), path: [{ kind: 'enter' }, { kind: 'ring', t: '2026-12-23 16:25:11', name: 'ماجد', dur: '15s', st: 'available', action: 'noanswer' },
    { kind: 'ring', t: '2026-12-23 16:25:16', name: 'ملك', st: 'oncall_in', action: 'busy' }, { kind: 'connect', name: 'زينب', ringMs: 3000 }] };
  assert.deepEqual(run(ctx, sec)(c).map(x => x.text), ['ماجد: رنّت 15 ث — مردّش وهو متاح', 'ملك: كان في مكالمة', 'رد: زينب بعد 3 ث']);
  const set = { idOf: new Map([['ماجد', 5]]), states: [{ employeeId: 5, state: 'unknown', label: 'أرابيكس فصل عنده', startedAt: '2026-12-23T14:24:00Z', endedAt: '2026-12-23T14:26:00Z' }] };
  assert.equal(run(ctx, sec, set)(c)[0].text, 'ماجد: رنّت 15 ث — مردّش وهو متاح · المرصد: أرابيكس فصل عنده');
  const twice = { at: c.at, path: [{ kind: 'ring', name: 'ماجد', dur: '15s', st: 'available', action: 'noanswer' }, { kind: 'ring', name: 'ماجد', dur: '15s', st: 'available', action: 'noanswer' }, { kind: 'ring', name: 'منه', dur: '4s', st: 'available', action: 'cutoff' }, { kind: 'abandon' }] };
  assert.deepEqual(run(ctx, sec)(twice).map(x => x.text), ['ماجد: رنّت 30 ث في 2 مرات — مردّش وهو متاح', 'منه: رنّت 4 ث — العميل قفل وهي بترنّ']);
});

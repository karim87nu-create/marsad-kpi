const test = require('node:test'), assert = require('node:assert/strict');
test('12-10: a set-time order\'s prep clock starts at the later of transfer and (time - 2 x prep limit)', async () => {
  const { prepStart, TUNE } = await import('../src/tune.js');
  const m = 60000, t = 1000 * m, p = TUNE.sitePrepMin;
  assert.equal(prepStart(t, null), t);                       // plain order: the transfer
  assert.equal(prepStart(t, t + 600 * m), t + 600 * m - 2 * p * m);   // transferred hours early: starts 2 x limit before its time
  assert.equal(prepStart(t, t + 10 * m), t);                 // transferred late: the transfer
});

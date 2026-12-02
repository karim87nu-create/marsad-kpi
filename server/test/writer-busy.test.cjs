'use strict';
// Karim 12-02: a busy database must not make the writer back off (10 s × failures): the answer is «no job now».
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('writer next: D1 overloaded answers «no job, busy», any other error still fails', async () => {
  const t = await start();
  try {
    const admin = await t.admin();
    const wt = (await admin('POST', '/api/apex-writer', { action: 'token' })).body.token;
    const next = () => t.call('POST', '/api/apex-writer/next', { body: {}, headers: { 'x-apex-writer': wt } });
    assert.equal((await next()).status, 200);
    const db = t.app.db, real = db.prepare.bind(db);
    let boom = 'D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.';
    db.prepare = sql => /FROM transfer_jobs WHERE state = 'auto_sending'/.test(sql)
      ? { get: async () => { throw new Error(boom); } } : real(sql);
    const busy = await next();
    assert.equal(busy.status, 200); assert.equal(busy.body.job, null); assert.equal(busy.body.busy, true);
    boom = 'something else broke';
    assert.notEqual((await next()).status, 200);
    db.prepare = real;
    assert.equal((await next()).status, 200);
  } finally { await t.close(); }
});

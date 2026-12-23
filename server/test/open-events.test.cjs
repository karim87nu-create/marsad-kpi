'use strict';
// Karim 12-24 (full review): the open day reads only the new signals; the answer is the same as a full read, also with requests side by side.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
test('kept signals: late ones are placed by time, side-by-side requests lose and repeat nothing, a full read gives the same day', async () => {
  const t = await start();
  try {
    const raw = t.app.db.raw, prep = raw.prepare.bind(raw), reads = []; reads.rows = 0;
    raw.prepare = sql => { const st = prep(sql), all = st.all.bind(st); st.all = (...p) => { const out = all(...p); if (/FROM events/.test(sql)) reads.rows += out.length; return out; }; return st; };
    const admin = await t.admin();
    const one = await t.employee(admin, { name: 'منى', code: 'E1', pin: '1111' }), two = await t.employee(admin, { name: 'نور', code: 'E2', pin: '2222' });
    const a = await t.session('1111', '4341'), b = await t.session('2222', '4342');
    const sid = e => raw.prepare('SELECT id FROM employee_sessions WHERE employee_id = ?').get(e.id).id, S = [[sid(one), one.id, '4341'], [sid(two), two.id, '4342']];
    assert.ok(a.status < 300 && b.status < 300);
    let n = 0; const add = (k, at, state) => raw.prepare('INSERT INTO events (session_id, employee_id, extension, event_type, event_key, occurred_at, received_at, state, payload) VALUES (?,?,?,?,?,?,?,?,?)').run(S[k][0], S[k][1], S[k][2], 'heartbeat', 'k' + n++, at, at, state, '{"sourceConnection":"connected"}');
    const day = '2026-10-22';
    for (let r = 0; r < 12; r++) {
      for (let i = 0; i < 5; i++) { t.advance(5000); add(i % 2, t.clock.now, r % 3 ? 'ready' : 'on_call'); if (i === 3) add(0, t.clock.now - 47000, 'ready'); }
      const got = await Promise.all([admin('GET', '/api/day?date=' + day), t.app.live(t.app.now()), admin('GET', '/api/day?date=' + day)]);
      reads.push(got[2]);
    }
    const total = raw.prepare('SELECT COUNT(*) c FROM events WHERE session_id IN (?,?)').get(S[0][0], S[1][0]).c;
    reads.rows = 0;
    t.advance(6000); add(0, t.clock.now, 'ready');
    await t.app.live(t.app.now()); await admin('GET', '/api/day?date=' + day);
    assert.ok(reads.rows >= 1 && reads.rows <= 2, 'only the new signals are read (' + reads.rows + ' of ' + total + ')'); assert.ok(total > 60);
    // The same day and live view worked out by a second copy that has read nothing yet: exactly the same answer.
    const { setup } = await import('../src/engine.js'), second = Object.create(t.app), now = t.app.now();
    setup(second);
    assert.notEqual(second.day, t.app.day);
    assert.deepEqual(JSON.parse(JSON.stringify(await t.app.day(day, now))), JSON.parse(JSON.stringify(await second.day(day, now))));
    assert.deepEqual(await t.app.live(now), await second.live(now));
  } finally { await t.close(); }
});

const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');
const MIN = 60000;

async function call(t, s, id, seconds) {
  await t.event(s.token, 'agentlinked', { callId: 'incoming-q1-' + id, state: 'on_call' });
  t.advance(seconds * 1000);
  await t.event(s.token, 'agentunlinked', { callId: 'incoming-q1-' + id, durationSeconds: seconds, state: 'ready' });
}
async function regular(t, s, minutes) {
  const p = await t.device(s.token, 'POST', '/api/break-requests', { action: 'regular_start' });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  await t.event(s.token, 'break_start', { permissionId: p.body.permissionId, state: 'break' });
  await t.tick(s.token, minutes * MIN, 'break');
  await t.event(s.token, 'break_end', { state: 'ready', durationSeconds: minutes * 60 });
}

test('a break request carries what the decision needs, keeps it, and the log shows what was really taken', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 22, 12, 0, 0) });
  try {
    let admin = await t.admin(); const sara = await t.employee(admin, { name: 'سارة', code: 'S', pin: '1234' }), ali = await t.employee(admin, { name: 'علي', code: 'A', pin: '5678' });
    await admin('PUT', '/api/call-reasons/setting', { required: false });   // not what is tested here
    await admin('PUT', '/api/roster', { cells: [{ employeeId: sara.id, day: '2026-12-22', start: '12:00', end: '20:00' }] });
    const s = await t.session('1234');
    await t.event(s.token, 'heartbeat', { state: 'ready' });
    await t.tick(s.token, 60 * MIN, 'ready'); await call(t, s, 1001, 60);
    await regular(t, s, 15);                                   // 1: a quarter
    await t.tick(s.token, 30 * MIN, 'ready');
    await regular(t, s, 14);                                   // 2: 14 minutes, one left
    await t.tick(s.token, 40 * MIN, 'ready'); await call(t, s, 1002, 60); await call(t, s, 1003, 60);
    const b = await t.session('5678', '102');
    await t.event(b.token, 'heartbeat', { state: 'ready', extension: '102' });

    const id = 'break-request:' + crypto.randomUUID();
    const asked = await t.device(s.token, 'POST', '/api/break-requests', { action: 'request', id, requestedMinutes: 15 });
    assert.equal(asked.status, 200); assert.equal(asked.body.request.facts, undefined, 'the employee screen gets no team facts');
    let r = (await admin('GET', '/api/break-requests')).body.requests[0], f = r.facts;
    assert.equal(f.number, 3); assert.equal(f.regularUsed, 2);
    assert.equal(f.totalSeconds, 29 * 60); assert.equal(f.remainingSeconds, 60); assert.equal(f.totalAfterSeconds, 44 * 60);
    assert.ok(Math.abs(f.since.seconds - 42 * 60) <= 2, 'work since the last break: ' + f.since.seconds); assert.equal(f.since.calls, 2);
    assert.equal(f.calls, 3); assert.ok(Math.abs(f.workSeconds - (61 + 30 + 42) * 60) <= 3, 'work of the day without the breaks: ' + f.workSeconds);
    assert.deepEqual(f.breaks.map(x => [x.n, x.kind, x.seconds]), [[1, 'regular', 900], [2, 'regular', 840]]);
    assert.equal(f.team.ready, 2); assert.equal(f.team.readyAfter, 1); assert.ok(f.flags.includes('team')); assert.ok(f.flags.includes('soon'));
    assert.ok(f.shift.leftSeconds > 0); assert.equal(f.shift.end, new Date(cairoToUtc(2026, 12, 22, 20, 0, 0)).toISOString());

    // The limits are Karim's, from the settings page.
    await admin('PUT', '/api/ops-settings/tune', { key: 'breakMinReady', value: 1 }); await admin('PUT', '/api/ops-settings/tune', { key: 'breakMinGapMin', value: 0 });
    t.advance(16000); await t.event(s.token, 'heartbeat', { state: 'ready' }); await t.event(b.token, 'heartbeat', { state: 'ready', extension: '102' });
    f = (await admin('GET', '/api/break-requests')).body.requests[0].facts;
    assert.ok(!f.flags.includes('team') && !f.flags.includes('soon'));

    assert.equal((await admin('POST', '/api/break-requests', { action: 'approve', id, note: 'ظرف طارئ' })).status, 200);
    const go = await t.device(s.token, 'POST', '/api/break-requests', { action: 'start', id }); assert.equal(go.status, 200);
    await t.event(s.token, 'break_start', { permissionId: go.body.permissionId, state: 'break' });
    await t.tick(s.token, 18 * MIN, 'break'); await t.event(s.token, 'break_end', { state: 'ready', durationSeconds: 18 * 60 });
    t.advance(21000);
    r = (await admin('GET', '/api/break-requests')).body.requests[0];
    assert.equal(r.status, 'completed'); assert.equal(r.note, 'ظرف طارئ'); assert.equal(r.facts.totalSeconds, 29 * 60, 'as it was when decided, not after');
    assert.equal(r.actual.seconds, 18 * 60); assert.equal(r.actual.overSeconds, 3 * 60);
    assert.ok(JSON.parse(t.app.db.raw.prepare('SELECT facts FROM break_requests').get().facts).actual, 'kept: the next reading works nothing out');

    // The log of a past period, and the decisions apart from the transfers.
    t.advance(24 * 3600000); admin = await t.admin();
    assert.equal((await admin('GET', '/api/break-requests')).body.requests.length, 0);
    assert.equal((await admin('GET', '/api/break-requests?from=2026-12-22&to=2026-12-23')).body.requests.length, 1);
    assert.equal((await admin('GET', '/api/break-requests?from=2026-01-01&to=2026-12-23')).status, 400);
    for (let i = 0; i < 30; i++) await t.app.audit('apex_writer_result', null, { ref: String(i) });
    const log = async q => (await admin('GET', '/api/system/audit?from=2026-12-22&to=2026-12-23&' + q)).body.audit;
    const dec = await log('group=decisions'); assert.deepEqual(dec.map(a => a.action), ['break_request_decided']);
    assert.equal(dec[0].details.breakNumber, 3); assert.equal(dec[0].details.note, 'ظرف طارئ');
    assert.equal((await log('group=transfer')).length, 30); assert.ok((await log('group=settings')).some(a => a.action === 'tune'));
    assert.equal((await log('group=all&q=' + encodeURIComponent('سارة'))).length, 2, 'her account and the decision'); assert.equal((await log('group=all&q=%25')).length, 0, 'a % is a letter, not a wildcard');

    // Each break of the day knows its kind.
    const day = (await admin('GET', '/api/day?date=2026-12-22')).body.states.filter(x => x.state === 'break' && x.employeeId === sara.id).sort((a, c) => a.startedAt.localeCompare(c.startedAt));
    assert.deepEqual(day.map(x => [x.breakKind, x.allowedSeconds]), [['regular', 1200], ['regular', 900], ['extra', 900]]);
  } finally { await t.close(); }
});

test('the facts never block a request, and the Telegram alert shows them', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 22, 14, 0, 0) });
  try {
    const admin = await t.admin(); await t.employee(admin, { name: 'سارة' });
    const s = await t.session(); await t.event(s.token, 'heartbeat', { state: 'ready' });
    for (const m of [1, 1]) await regular(t, s, m);
    const live = t.app.live; t.app.live = async () => { throw Error('D1 DB is overloaded'); };
    const id = 'break-request:' + crypto.randomUUID(), r = await t.device(s.token, 'POST', '/api/break-requests', { action: 'request', id, requestedMinutes: 15 });
    assert.equal(r.status, 200, 'the request goes through without the facts');
    assert.equal((await admin('GET', '/api/break-requests')).body.requests[0].facts, null);
    t.app.live = live;
    assert.equal((await admin('POST', '/api/break-requests', { action: 'reject', id })).status, 200);
    const { factsText } = require('../src/break-facts.js'), f = (await admin('GET', '/api/break-requests')).body.requests[0].facts;
    const text = factsText(f);
    assert.match(text, /البريك رقم 3/); assert.match(text, /من آخر بريك/); assert.match(text, /فاضل من الـ30: 28 د/); assert.match(text, /الفريق: متاح 1/);
    assert.equal(factsText(null), '');
  } finally { await t.close(); }
});

test('the request details open from any page: their window is not inside one of the pages', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../sites/public/admin/index.html'), 'utf8'), { JSDOM } = require('jsdom');
  const d = new JSDOM(html).window.document;
  assert.ok(d.getElementById('contextDialog')); assert.equal(d.getElementById('contextDialog').closest('.view'), null);
});

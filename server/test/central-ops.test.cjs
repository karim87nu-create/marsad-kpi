'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { start } = require('./helpers.cjs');
const SQL = fs.readFileSync(path.join(__dirname, '../../deployment/apex/central-ops/001_central_ops.sql'), 'utf8'), U = '/api/system/central';

test('closed until its tables are made; the published migration makes the same tables and touches no other', async () => {
  const t = await start(); try {
    const a = await t.admin(), r = (await a('GET', U + '/ops')).body;
    assert.equal(r.active, false); assert.ok(r.ops.length > 30); assert.ok(r.ops.every(x => x.runnable === false));
    assert.equal(new Set(r.ops.map(x => x.key)).size, r.ops.length); const ids = r.ops.flatMap(x => x.apex); assert.equal(new Set(ids).size, ids.length, 'an Apex function is listed once');
    assert.equal((await t.call('GET', U + '/ops')).status, 401);
    for (const [m, p] of [['GET', '/grants'], ['PUT', '/grants'], ['POST', '/preview'], ['POST', '/run'], ['GET', '/log']]) assert.equal((await a(m, U + p, m === 'GET' ? undefined : {})).status, 503, p);
    const mig = fs.readFileSync(path.join(__dirname, '../../sites/drizzle/0002_central_ops.sql'), 'utf8'), flat = s => s.replace(/-->[^\n]*|--[^\n]*/g, '').replace(/\s+/g, ' ').trim();
    assert.equal(flat(mig), flat(SQL)); assert.ok(mig.split('--> statement-breakpoint').every(s => /^\s*CREATE (?:TABLE|INDEX|UNIQUE INDEX) IF NOT EXISTS central_/.test(s)));
    const names = () => t.app.db.raw.prepare("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'central_%' AND name NOT LIKE 'sqlite_%' ORDER BY name").all(), before = names();
    for (const s of mig.split('--> statement-breakpoint')) t.app.db.raw.exec(s); assert.deepEqual(names(), before);
    assert.equal((await a('GET', U + '/ops')).body.active, true); assert.ok(!(await a('POST', '/api/backup', {})).body.tables.includes('central_grants'));
  } finally { await t.close(); }
});

test('permissions by action and branch, one run for many, each for itself, once, read back', async () => {
  const t = await start(); try {
    const a = await t.admin(), raw = t.app.db.raw; raw.exec(SQL); raw.exec(SQL);
    const apex = new Map([['10', 'Cash'], ['11', 'Cash'], ['12', 'Cash'], ['13', 'Cash'], ['14', 'Cash'], ['15', 'Cash']]), runs = [];
    t.app.centralAdapters['pay.change'] = {
      preview: async ({ ref, input }) => apex.has(ref) ? { ok: true, before: { pay: apex.get(ref) }, after: { pay: input } } : { ok: false, why: 'الأوردر مش موجود' },
      run: async ({ ref, input }) => { runs.push(ref); if (ref === '12') throw Object.assign(Error('x'), { notWritten: true }); if (ref === '13') throw Error('timeout'); if (ref !== '14') apex.set(ref, input); },
      verify: async ({ ref, input }) => ({ ok: apex.get(ref) === input, after: { pay: apex.get(ref) } }) };
    assert.equal((await a('POST', U + '/preview', { op: 'day.close', reason: 'سبب', targets: [{ branch: 1, ref: '1' }] })).status, 409, 'no adapter: closed');
    const body = { op: 'pay.change', reason: 'العميل دفع فيزا', targets: ['10', '11', '12', '13', '14', '15', '99', '10'].map(ref => ({ branch: 2, ref, input: 'Visa' })) };
    assert.equal((await a('POST', U + '/preview', { ...body, reason: '' })).status, 400);
    const p = (await a('POST', U + '/preview', body)).body; assert.equal(p.targets.length, 7, 'the same order once'); assert.equal(runs.length, 0); assert.equal(p.targets[6].state, 'blocked');
    apex.set('11', 'Ledge');   // changed on Apex after the preview
    const r = (await a('POST', U + '/run', { id: p.id })).body, by = Object.fromEntries(r.targets.map(x => [x.ref, x.state]));
    assert.deepEqual(by, { 10: 'done', 11: 'blocked', 12: 'failed', 13: 'unknown', 14: 'failed', 15: 'done', 99: 'blocked' });
    assert.deepEqual([r.targets[0].before, r.targets[0].after], [{ pay: 'Cash' }, { pay: 'Visa' }]);
    const again = (await a('POST', U + '/run', { id: p.id })).body; assert.deepEqual(again.counts, r.counts); assert.deepEqual(runs, ['10', '12', '13', '14', '15'], 'nothing runs twice');
    // An order with an unknown result is not touched by another batch until it is settled.
    const q = (await a('POST', U + '/preview', { ...body, targets: [{ branch: 2, ref: '13', input: 'Visa' }] })).body; assert.equal((await a('POST', U + '/run', { id: q.id })).body.targets[0].state, 'blocked'); assert.equal(runs.length, 5);
    const old = (await a('POST', U + '/preview', { ...body, targets: [{ branch: 2, ref: '12', input: 'Visa' }] })).body; t.advance(11 * 60000); assert.equal((await a('POST', U + '/run', { id: old.id })).status, 409);
    // A user with one action in one branch.
    await a('POST', '/api/admin-access', { name: 'مشرف', role: 'viewer', password: '0987654321', confirmation: '0987654321', perms: ['ops'] });
    const id = raw.prepare("SELECT id FROM admin_accounts WHERE name = 'مشرف'").get().id, tok = await t.login('0987654321'), u = (m, x, b) => t.call(m, U + x, { body: b, headers: { 'x-admin-password': tok } });
    assert.equal((await a('PUT', U + '/grants', { accountId: id, grants: [{ op: 'pay.change', branch: 2 }] })).status, 200); assert.equal((await a('PUT', U + '/grants', { accountId: id, grants: [{ op: 'x', branch: 2 }] })).status, 400);
    for (const [m, x] of [['GET', '/ops'], ['GET', '/grants'], ['GET', '/log']]) assert.equal((await u(m, x)).status, 403);
    const s = (await u('POST', '/preview', { ...body, targets: [{ branch: 2, ref: '12', input: 'Visa' }, { branch: 1, ref: '15', input: 'Cash' }] })).body; assert.deepEqual(s.targets.map(x => x.state), ['ready', 'blocked']);
    assert.equal((await a('POST', U + '/run', { id: s.id })).status, 404, 'only the one who previewed it');
    await a('PUT', U + '/grants', { accountId: id, grants: [] }); assert.equal((await u('POST', '/run', { id: s.id })).body.targets[0].state, 'blocked', 'taken away before the run'); assert.equal(runs.length, 5);
    const log = (await a('GET', U + '/log')).body.batches; assert.equal(log.length, 3); assert.deepEqual([log.at(-1).total, log.at(-1).done, log.at(-1).label], [7, 2, 'تغيير طريقة الدفع']);
  } finally { await t.close(); }
});

test('the measure of completeness: all of Apex\'s functions, each tied to an operation or set aside by name', async () => {
  const t = await start(); try {
    const a = await t.admin(), c = (await a('GET', U + '/coverage')).body, ops = new Map(c.ops.map(o => [o.key, o])), aside = new Set(['تنقل', 'خارج النطاق']);
    assert.equal(c.programs.length, 460); assert.equal(new Set(c.programs.map(p => p[0])).size, 460); assert.ok(c.screens.length > 100); assert.equal((await t.call('GET', U + '/coverage')).status, 401);
    for (const p of c.programs) aside.has(p[3]) ? assert.equal(p[4], '') : assert.ok(ops.has(p[4]), p.join());
    for (const s of c.screens) assert.ok(ops.has(s[3]), s.join());
    const used = new Set([...c.programs.map(p => p[4]), ...c.screens.map(s => s[3])]); assert.deepEqual(c.ops.filter(o => !used.has(o.key)).map(o => o.key), ['order.enter'], 'no operation without an Apex function behind it, but the Marsad\'s own');
    for (const o of c.ops) { for (const n of o.apex) assert.equal(c.programs.find(p => p[0] === n)[4], o.key); assert.ok([...o.seen].every(x => o.types.includes(x))); }
    for (const [n, st] of [[124, 'قبل الطباعة'], [201, 'قبل التشيك'], [202, 'بعد التشيك'], [197, 'بعد قفل الوردية']]) assert.equal(c.programs.find(p => p[0] === n)[5], st);
  } finally { await t.close(); }
});

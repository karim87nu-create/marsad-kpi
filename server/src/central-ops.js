// الإجراءات المركزية (Karim 01-02): one way for every central action — who may do it and where, a preview, one run for many orders and
// branches, each target answered for itself, and a log of before and after. An action runs only through its own adapter
// (app.centralAdapters[key]); an action without one is shown but cannot be previewed or run. No adapter is registered yet.
// Until its three tables are made (sites/drizzle/0002_central_ops.sql), every route but the list answers 503.
import { randomToken } from './security.js';
import { iso } from './time.js';
import { OPS, PROGRAMS, SCREENS, opOf } from './central-ops-catalog.js';

const TABLES = ['central_grants', 'central_batches', 'central_targets'], BRANCH = [1, 2, 3], MAX = 200, PREVIEW_MS = 10 * 60000, LEASE_MS = 2 * 60000;
const text = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const parse = (v, d = null) => { try { return JSON.parse(v) ?? d; } catch { return d; } };

function setup(app) {
  const { db, fail } = app;
  app.centralAdapters ||= {};
  const url = '/api/system/central', opts = { isolated: true, limit: 128 * 1024 };
  const made = async () => (await db.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table' AND name IN (${TABLES.map(() => '?').join(',')})`).get(...TABLES)).n === TABLES.length;
  const ready = async () => { if (!await made()) fail(503, 'الإجراءات المركزية لسه متفعلتش'); };
  // The main administrator does everything; anyone else only what he was given, by action and branch (branch 0 = all).
  const mayOf = async who => {
    if (who.role === 'admin') return () => true;
    const rows = await db.prepare('SELECT op, branch_no FROM central_grants WHERE account_id = ?').all(who.id), set = new Set(rows.map(r => r.op + '|' + r.branch_no));
    return (op, b) => set.has(op + '|0') || set.has(op + '|' + b);
  };
  const row = t => ({ id: t.id, branch: t.branch_no, ref: t.ref, state: t.state, reason: t.reason, before: parse(t.before_json), after: parse(t.after_json), at: iso(t.done_at) });

  app.route('GET', url + '/ops', async ctx => {
    await app.requireAdmin(ctx, 'admin');
    return { active: await made(), ops: OPS.map(x => ({ ...x, runnable: !!app.centralAdapters[x.key], fields: app.centralAdapters[x.key]?.fields || [] })) };
  }, opts);

  // Apex's own functions against what is done: the measure of whether the work is complete.
  app.route('GET', url + '/coverage', async ctx => { await app.requireAdmin(ctx, 'admin'); return { readOn: '2027-01-02', ops: OPS, programs: PROGRAMS, screens: SCREENS }; }, opts);

  app.route('GET', url + '/grants', async ctx => {
    await app.requireAdmin(ctx, 'admin'); await ready();
    return { grants: (await db.prepare('SELECT account_id, op, branch_no FROM central_grants ORDER BY account_id, op, branch_no').all()).map(r => ({ accountId: r.account_id, op: r.op, branch: r.branch_no })) };
  }, opts);
  app.route('PUT', url + '/grants', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin'); await ready();
    const id = Number(ctx.body.accountId), list = Array.isArray(ctx.body.grants) ? ctx.body.grants : null;
    if (!Number.isSafeInteger(id) || id < 1 || !await db.prepare('SELECT 1 x FROM admin_accounts WHERE id = ? AND deleted_at IS NULL').get(id)) fail(404, 'المستخدم مش موجود');
    if (!list || list.length > 400 || !list.every(g => opOf(g?.op) && opOf(g.op).kind !== 'report' && [0, ...BRANCH].includes(g.branch))) fail(400, 'صلاحية غير صحيحة');
    const before = await db.prepare('SELECT op, branch_no FROM central_grants WHERE account_id = ?').all(id);
    await db.batch([db.prepare('DELETE FROM central_grants WHERE account_id = ?').bind(id), ...[...new Set(list.map(g => g.op + '|' + g.branch))].map(k => k.split('|'))
      .map(([op, b]) => db.prepare('INSERT INTO central_grants (account_id, op, branch_no, by_id, at) VALUES (?,?,?,?,?)').bind(id, op, Number(b), who.id, ctx.now))]);
    await app.audit('central_grants', null, { actor: who.name, accountId: id, before, after: list });
    return { ok: true };
  }, opts);

  // What would happen, per order: nothing is changed here.
  app.route('POST', url + '/preview', async ctx => {
    const who = await app.requireAdmin(ctx, 'self'); await ready();
    const b = ctx.body, op = opOf(b.op), adapter = op && app.centralAdapters[op.key], reason = text(b.reason, 300);
    if (!op) fail(400, 'الإجراء مش معروف'); if (!adapter) fail(409, 'الإجراء ده لسه متجربش على نسخة الاختبار، فمقفول');
    if (reason.length < 3) fail(400, 'اكتب سبب الإجراء');
    if (!Array.isArray(b.targets) || !b.targets.length || b.targets.length > MAX) fail(400, 'من 1 لـ ' + MAX + ' أوردر في المرة');
    const may = await mayOf(who), seen = new Set(), id = randomToken(16), out = [];
    for (const t of b.targets) {
      const branch = Number(t?.branch), ref = text(t?.ref, 60);
      if (!BRANCH.includes(branch) || !ref) fail(400, 'فيه سطر من غير فرع أو رقم');
      const key = op.key + '|' + branch + '|' + ref; if (seen.has(key)) continue; seen.add(key);
      let state = 'ready', why = null, before = null, after = null;
      if (!may(op.key, branch)) { state = 'blocked'; why = 'مش عندك صلاحية على الفرع ده'; }
      else try { const p = await adapter.preview({ branch, ref, input: t.input ?? null, now: ctx.now }); before = p.before ?? null; after = p.after ?? null; if (!p.ok) { state = 'blocked'; why = text(p.why, 200) || 'مينفعش'; } }
      catch { state = 'blocked'; why = 'تعذرت قراءة الأوردر'; }
      out.push({ id: id + ':' + out.length, branch_no: branch, ref, state, reason: why, input: JSON.stringify(t.input ?? null), before_json: JSON.stringify(before), after_json: JSON.stringify(after) });
    }
    await db.batch([db.prepare("INSERT INTO central_batches (id, op, reason, by_id, by_name, at, expires_at, state) VALUES (?,?,?,?,?,?,?,'preview')").bind(id, op.key, reason, who.id, who.name, ctx.now, ctx.now + PREVIEW_MS),
      ...out.map(t => db.prepare('INSERT INTO central_targets (id, batch_id, op, branch_no, ref, input, state, reason, before_json, after_json) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(t.id, id, op.key, t.branch_no, t.ref, t.input, t.state, t.reason, t.before_json, t.after_json))]);
    return { id, op: op.key, expiresAt: iso(ctx.now + PREVIEW_MS), targets: out.map(row) };
  }, opts);

  // Runs what was previewed, by the same person, once. Each target stands alone: one that fails stops nobody else. A target whose
  // result is not known is left as 'unknown' for checking — it is never run again by itself.
  app.route('POST', url + '/run', async ctx => {
    const who = await app.requireAdmin(ctx, 'self'); await ready();
    const batch = await db.prepare('SELECT * FROM central_batches WHERE id = ?').get(String(ctx.body.id || ''));
    if (!batch || batch.by_id !== who.id) fail(404, 'المعاينة مش موجودة');
    const adapter = app.centralAdapters[batch.op]; if (!adapter) fail(409, 'الإجراء مقفول');
    if (batch.state === 'preview') {
      if (ctx.now > batch.expires_at) fail(409, 'المعاينة عدّى عليها 10 دقايق؛ اعمل معاينة جديدة');
      const got = await db.prepare("UPDATE central_batches SET state = 'running', run_at = ? WHERE id = ? AND state = 'preview'").run(ctx.now, batch.id);
      if (!got.changes) fail(409, 'الدفعة دي اتنفذت قبل كده');
    } else return view(batch.id);   // pressed twice, or the answer was lost: what happened, and no second run
    const may = await mayOf(who);
    for (const t of await db.prepare("SELECT * FROM central_targets WHERE batch_id = ? AND state = 'ready' ORDER BY rowid").all(batch.id)) {
      // The same order in two batches at once: only one of them takes it (a unique index on what is running).
      let took = null; try { took = await db.prepare("UPDATE central_targets SET state = 'running', lease = ? WHERE id = ? AND state = 'ready'").run(app.now() + LEASE_MS, t.id); } catch { /* taken */ }
      if (!took?.changes) { await db.prepare("UPDATE central_targets SET state = 'blocked', reason = ?, done_at = ? WHERE id = ? AND state = 'ready'").run('فيه إجراء تاني شغال على نفس الأوردر', app.now(), t.id); continue; }
      const done = (state, reason, after) => db.prepare("UPDATE central_targets SET state = ?, reason = ?, after_json = COALESCE(?, after_json), done_at = ? WHERE id = ? AND state = 'running'").run(state, reason, after === undefined ? null : JSON.stringify(after), app.now(), t.id);
      if (!may(batch.op, t.branch_no)) { await done('blocked', 'الصلاحية اتشالت'); continue; }
      const at = { key: t.id, branch: t.branch_no, ref: t.ref, input: parse(t.input), before: parse(t.before_json), by: who.name, reason: batch.reason };
      let sent = false;
      try {
        const now = await adapter.preview({ ...at, now: app.now() });
        if (!now.ok || JSON.stringify(now.before ?? null) !== t.before_json) { await done('blocked', 'الأوردر اتغير بعد المعاينة'); continue; }
        sent = true; await adapter.run(at);
        const seen = await adapter.verify(at);   // read back from Apex: an accepted request is not a result
        await done(seen.ok ? 'done' : 'failed', seen.ok ? null : text(seen.why, 200) || 'النتيجة على أبيكس مش زي المطلوب', seen.after);
      } catch (e) { await done(sent && !e?.notWritten ? 'unknown' : 'failed', sent && !e?.notWritten ? 'النتيجة مش مؤكدة؛ راجع الأوردر على أبيكس' : 'ماتنفذش'); }
    }
    await db.prepare("UPDATE central_batches SET state = 'finished' WHERE id = ?").run(batch.id);
    await app.audit('central_run', null, { actor: who.name, batch: batch.id, op: batch.op, reason: batch.reason });
    return view(batch.id);
  }, opts);

  async function view(id) {
    const b = await db.prepare('SELECT * FROM central_batches WHERE id = ?').get(id), list = (await db.prepare('SELECT * FROM central_targets WHERE batch_id = ? ORDER BY rowid').all(id)).map(row);
    return { id, op: b.op, state: b.state, reason: b.reason, by: b.by_name, at: iso(b.run_at || b.at), counts: list.reduce((m, t) => ({ ...m, [t.state]: (m[t.state] || 0) + 1 }), {}), targets: list };
  }
  app.route('GET', url + '/log', async ctx => {
    await app.requireAdmin(ctx, 'admin'); await ready();
    if (ctx.query.id) { if (!await db.prepare('SELECT 1 x FROM central_batches WHERE id = ?').get(String(ctx.query.id))) fail(404, 'الدفعة مش موجودة'); return view(String(ctx.query.id)); }
    const rows = await db.prepare("SELECT b.*, (SELECT COUNT(*) FROM central_targets t WHERE t.batch_id = b.id) n, (SELECT COUNT(*) FROM central_targets t WHERE t.batch_id = b.id AND t.state = 'done') ok FROM central_batches b WHERE b.state <> 'preview' ORDER BY b.run_at DESC LIMIT 100").all();
    return { batches: rows.map(b => ({ id: b.id, op: b.op, label: opOf(b.op)?.label || b.op, by: b.by_name, reason: b.reason, at: iso(b.run_at), total: b.n, done: b.ok })) };
  }, opts);
}
export { setup };

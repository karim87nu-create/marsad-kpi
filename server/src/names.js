// توحيد الأسماء: each Apex user name belongs to one employee, so every order report uses the Marsad name.
// The Apex names come from the orders monitor on the cashier PC (its user list and the people in the day's orders).

function setup(app) {
  const { db, fail } = app;

  // 12-03 (Karim): the names of a branch, the cashier, a courier or an unused account are marked as such, so only people are left to link.
  const KINDS = { person: 'موظف', account: 'حساب فرع / كاشير', courier: 'طيار', unused: 'مش مستخدم' };
  const kindsOf = async () => { try { const v = JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'apex_name_kinds'").get())?.value || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };

  app.route('GET', '/api/apex-names', async ctx => {
    await app.requireAdmin(ctx);
    const map = await db.prepare('SELECT apex_name, employee_id FROM apex_names').all();
    const seen = new Set(map.map(m => m.apex_name)), orders = new Map();
    for (const r of await db.prepare('SELECT data FROM orders_days ORDER BY received_at DESC LIMIT 7').all()) {
      let d = null; try { d = JSON.parse(r.data); } catch {}
      for (const n of [...(d?.users || []), ...(d?.staff || []).map(s => s.name), ...(d?.cancels || []).flatMap(c => [c.user, c.by])]) if (n && !/^#\d+$/.test(n)) seen.add(String(n));
      for (const s of d?.staff || []) if (s?.name) orders.set(String(s.name), (orders.get(String(s.name)) || 0) + (Number(s.orders) || 0));
    }
    const kinds = await kindsOf(), linked = new Map(map.map(m => [m.apex_name, m.employee_id]));
    const list = [...seen].sort((a, b) => a.localeCompare(b, 'ar')).map(name => ({ name, orders: orders.get(name) || 0, employeeId: linked.get(name) ?? null, kind: linked.has(name) ? 'person' : (KINDS[kinds[name]] ? kinds[name] : null) }));
    return { apexNames: map.map(m => ({ apexName: m.apex_name, employeeId: m.employee_id })), apexSeen: [...seen].sort((a, b) => a.localeCompare(b, 'ar')), apexList: list, kinds: KINDS };
  });

  app.route('PUT', '/api/apex-names', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const name = String(ctx.body.apexName || '').trim().slice(0, 100), id = ctx.body.employeeId == null ? null : Number(ctx.body.employeeId);
    if (!name) fail(400, 'اختار الاسم في Apex');
    // Marking a name that is not a person: «حساب فرع / كاشير», «طيار» or «مش مستخدم» (null takes the mark off).
    if (ctx.body.kind !== undefined) {
      const kind = ctx.body.kind;
      if (kind !== null && !(kind in KINDS) || kind === 'person') fail(400, 'نوع غير صحيح');
      const kinds = await kindsOf();
      if (kind == null) delete kinds[name]; else { kinds[name] = kind; await db.prepare('DELETE FROM apex_names WHERE apex_name = ?').run(name); }
      await db.prepare("INSERT INTO settings (key, value) VALUES ('apex_name_kinds', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(kinds));
      await app.audit('apex_name_kind', null, { actor: who.name, apexName: name, kind });
      return { ok: true };
    }
    // One Apex name belongs to one employee; an employee can have more than one Apex name.
    if (id == null) await db.prepare('DELETE FROM apex_names WHERE apex_name = ?').run(name);
    else {
      if (!await db.prepare('SELECT 1 FROM employees WHERE id = ? AND deleted_at IS NULL').get(id)) fail(404, 'الموظف غير موجود');
      await db.prepare('INSERT INTO apex_names (apex_name, employee_id, set_at) VALUES (?,?,?) ON CONFLICT(apex_name) DO UPDATE SET employee_id = excluded.employee_id, set_at = excluded.set_at').run(name, id, ctx.now);
    }
    await app.audit('apex_name_set', id, { actor: who.name, apexName: name });
    return { ok: true };
  });

  // Apex name -> Marsad name, for the order reports.
  app.apexNameMap = async () => Object.fromEntries((await db.prepare('SELECT a.apex_name, e.name FROM apex_names a JOIN employees e ON e.id = a.employee_id').all()).map(r => [r.apex_name, r.name]));
}

export { setup };

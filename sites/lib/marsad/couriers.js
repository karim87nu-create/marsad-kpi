// الطيارين (Karim 12-03, plan stage 1): one record per courier — the approved name, the branch, active or not — and next to it
// the names he is written with on Apex and on the website. Everything that shows a courier uses the approved name, so a name is
// changed (or two are merged) once, here. Marsad only reads the names; nothing is written back to Apex or the website.
// Stored in the settings table (key «couriers»): { next, list: [{ id, name, branch, active, aliases: [{ name, source }] }] }.

const BRANCHES = { 1: 'التجمع', 2: 'مدينة نصر', 3: 'مدينتي' };
const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const key = v => clean(v).replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ً-ْـ]/g, '').toLowerCase();

function setup(app) {
  const { db, fail } = app;
  let cache = null;
  const read = async () => {
    if (cache && app.now() - cache.at < 30000) return cache.v;
    let v = null; try { v = JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'couriers'").get())?.value || 'null'); } catch {}
    v = v && Array.isArray(v.list) ? v : { next: 1, list: [] };
    cache = { at: app.now(), v }; return v;
  };
  const save = async v => {
    await db.prepare("INSERT INTO settings (key, value) VALUES ('couriers', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(v));
    cache = { at: app.now(), v };
  };
  // The approved name of a courier written as `raw` (on Apex or the website); the name itself when nobody tied it yet.
  app.courierName = async raw => {
    const name = clean(raw); if (!name) return raw ?? null;
    const k = key(name);
    for (const c of (await read()).list) if (key(c.name) === k || c.aliases.some(a => key(a.name) === k)) return c.name;
    return name;
  };

  // The website name of the courier an Apex name is tied to (null when not tied, stopped, or a courier of another branch).
  app.courierSiteName = async (raw, branchNo) => {
    const k = key(raw); if (!k) return null;
    const c = (await read()).list.find(c => c.active !== false && (c.branch == null || c.branch === branchNo) &&
      (key(c.name) === k || c.aliases.some(a => key(a.name) === k)));
    return c ? c.aliases.find(a => a.source === 'site')?.name || c.name : null;
  };

  // The courier names the last 7 days show: Apex (cancellations, names Karim marked «طيار») and the website's orders.
  async function seenNames() {
    const seen = new Map(), add = (name, source, n) => { name = clean(name); if (!name || /^#\d+$/.test(name)) return; const k = source + '|' + key(name), x = seen.get(k) || { name, source, orders: 0 }; x.orders += n; seen.set(k, x); };
    for (const r of await db.prepare('SELECT data FROM orders_days ORDER BY received_at DESC LIMIT 7').all()) {
      let d = null; try { d = JSON.parse(r.data); } catch {}
      for (const c of d?.cancels || []) if (c?.pilot) add(c.pilot, 'apex', 1);
      // The pilots of the website orders: their names are the ones the branch boards must recognise.
      const nos = new Set();
      for (const a of [...(d?.online || []), ...(d?.lateOut || [])]) if (a?.pilot && a.kind === 'الموقع' && !nos.has(String(a.no))) { nos.add(String(a.no)); add(a.pilot, 'apex', 1); }
    }
    try { const kinds = JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'apex_name_kinds'").get())?.value || '{}'); for (const [n, k] of Object.entries(kinds)) if (k === 'courier') add(n, 'apex', 0); } catch {}
    for (const r of await db.prepare("SELECT driver, COUNT(*) AS n FROM site_orders WHERE driver IS NOT NULL AND driver <> '' GROUP BY driver ORDER BY MAX(created_at) DESC LIMIT 60").all()) add(r.driver, 'site', Number(r.n) || 0);
    return [...seen.values()];
  }

  app.route('GET', '/api/couriers', async ctx => {
    await app.requireAdmin(ctx);
    const v = await read(), seen = await seenNames();
    const tied = new Set(v.list.flatMap(c => [key(c.name), ...c.aliases.map(a => key(a.name))]));
    const count = new Map(); for (const s of seen) count.set(key(s.name), (count.get(key(s.name)) || 0) + s.orders);
    return {
      branches: BRANCHES,
      couriers: v.list.map(c => ({ ...c, orders: [c.name, ...c.aliases.map(a => a.name)].reduce((t, n) => t + (count.get(key(n)) || 0), 0) })),
      unlinked: seen.filter(s => !tied.has(key(s.name))).sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name, 'ar')),
    };
  });

  const find = (v, id) => v.list.find(c => c.id === Number(id)) || fail(404, 'الطيار مش موجود');
  const branchOf = b => { if (b == null || b === '') return null; const n = Number(b); if (!BRANCHES[n]) fail(400, 'فرع غير صحيح'); return n; };

  app.route('POST', '/api/couriers', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const name = clean(ctx.body.name).slice(0, 80), v = await read();
    if (!name) fail(400, 'اكتب اسم الطيار');
    if (v.list.some(c => key(c.name) === key(name))) fail(409, 'الاسم ده موجود');
    const c = { id: v.next++, name, branch: branchOf(ctx.body.branch), active: true, aliases: [] };
    // A name Marsad has seen can be the start of the record: it becomes the first alias.
    const from = clean(ctx.body.alias); if (from) c.aliases.push({ name: from, source: ctx.body.source === 'site' ? 'site' : 'apex' });
    v.list.push(c); await save(v);
    await app.audit('courier_add', null, { actor: who.name, id: c.id, name });
    return { ok: true, id: c.id };
  });

  app.route('PATCH', '/api/couriers', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const v = await read(), c = find(v, ctx.body.id), b = ctx.body;
    if (b.name !== undefined) {
      const name = clean(b.name).slice(0, 80); if (!name) fail(400, 'اكتب اسم الطيار');
      if (v.list.some(x => x !== c && key(x.name) === key(name))) fail(409, 'الاسم ده موجود');
      c.name = name;
    }
    if (b.branch !== undefined) c.branch = branchOf(b.branch);
    if (b.active !== undefined) c.active = b.active === true;
    await save(v); await app.audit('courier_edit', null, { actor: who.name, id: c.id, name: c.name, branch: c.branch, active: c.active });
    return { ok: true };
  });

  // Ties a name (as Apex or the website writes it) to a courier, or takes it off.
  app.route('PUT', '/api/couriers/alias', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const alias = clean(ctx.body.alias).slice(0, 80); if (!alias) fail(400, 'اختار الاسم');
    const v = await read(), k = key(alias);
    for (const c of v.list) c.aliases = c.aliases.filter(a => key(a.name) !== k);
    if (ctx.body.courierId != null) {
      const c = find(v, ctx.body.courierId);
      if (key(c.name) !== k) c.aliases.push({ name: alias, source: ctx.body.source === 'site' ? 'site' : 'apex' });
    }
    await save(v); await app.audit('courier_alias', null, { actor: who.name, alias, courierId: ctx.body.courierId ?? null });
    return { ok: true };
  });

  // Two records of the same person (e.g. «دياب» and «دياب التجمع»): the second one's names move to the first.
  app.route('POST', '/api/couriers/merge', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const v = await read(), into = find(v, ctx.body.into), from = find(v, ctx.body.from);
    if (into === from) fail(400, 'اختار طيارين مختلفين');
    for (const a of [{ name: from.name, source: 'apex' }, ...from.aliases]) if (key(a.name) !== key(into.name) && !into.aliases.some(x => key(x.name) === key(a.name))) into.aliases.push(a);
    if (into.branch == null) into.branch = from.branch;
    v.list = v.list.filter(c => c !== from);
    await save(v); await app.audit('courier_merge', null, { actor: who.name, into: into.name, from: from.name });
    return { ok: true };
  });
}
export { setup, BRANCHES };

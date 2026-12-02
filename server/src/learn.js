// What the monitor learns by itself, so linking gets faster and surer with use:
// - from every sure link (the #code written on Apex, or a link a supervisor chose), which names mean the same branch
//   on Talabat / the website and on Apex, and how long after acceptance each branch usually enters the order;
// - anything a screen showed that the monitor did not know yet (a new status, a new step, a new cancellation owner),
//   kept and listed on the admin page instead of being dropped.
// Each fact is stored once per order (ref), so counting refs is counting evidence.

function setup(app) {
  const { db } = app;
  // The same facts are read again and again while orders are matched: kept for a minute per copy of the server,
  // and dropped the moment anything new is learned here.
  const cache = new Map();
  // 12-03: a plain kind's pairs are counted by the database (one row per pair) instead of reading every fact (14,000 rows) just to count them.
  const pairCache = new Map();
  const forget = () => { cache.clear(); pairCache.clear(); };
  // Karim 11-19 «أخطاء السيرفر»: «D1 DB is overloaded» — every new fact used to empty this cache, so the next order read
  // all 17,000 learned rows again (297 reads, 5 million rows in half an hour). New facts now go into the copy in place.
  const TTL = 10 * 60000;   // 11-21: a cold copy reads ~95,000 rows; new facts still go into the copy in place
  const matching = kind => kind?.startsWith('match-v2:');
  const sourceOf = kind => matching(kind) ? kind.split(':').at(-1) : null;
  const touch = (kind, rows, ref) => {
    pairCache.delete(kind);
    for (const [k, c] of cache) {
      if (k !== '*' && k !== kind && (!sourceOf(kind) || k !== 'source:' + sourceOf(kind))) continue;
      if (ref != null) c.rows = c.rows.filter(r => !(r.ref === ref && r.kind === kind && rows.some(n => n.a === r.a && n.b === r.b)));
      c.rows.push(...rows);
    }
  };
  // Load one indexed kind, or the matching facts for one platform. Only the admin history needs every kind.
  async function currentRows(kind) {
    const now = app.now(), scope = sourceOf(kind), k = scope ? 'source:' + scope : kind || '*';
    let c = cache.get(k);
    if (!c || now - c.at >= TTL) {
      const rows = await readRows(scope ? null : kind, scope);
      c = { at: now, rows };
      cache.set(k, c);
    }
    return scope ? c.rows.filter(r => r.kind === kind) : c.rows.slice();
  }
  // Karim 11-21 (approved): old facts that never got a learning_evidence row were found by scanning the whole learned
  // table on every cold read (95,000 rows). They are copied into learning_evidence once (same facts, same ref); after
  // that the scan is skipped. Nothing is deleted from `learned`, and the copy is idempotent (DO NOTHING).
  let migrated = null;
  async function legacyMigrated() {
    if (migrated != null) return migrated;
    if ((await db.prepare("SELECT value FROM settings WHERE key = 'learn_legacy_migrated'").get())?.value === '1') return (migrated = true);
    const old = await db.prepare("SELECT kind, a, b, ref, value, at FROM learned WHERE kind >= 'match-v2:' AND kind < 'match-v2;' AND " +
      "NOT EXISTS (SELECT 1 FROM learning_evidence e WHERE e.ref = learned.ref AND learned.kind LIKE 'match-v2:%:' || e.source)").all();
    const groups = new Map();
    for (const r of old) {
      const key = sourceOf(r.kind) + '\u0000' + r.ref, g = groups.get(key) || { source: sourceOf(r.kind), ref: r.ref, at: 0, facts: [] };
      g.facts.push({ kind: r.kind, a: r.a, b: r.b, value: r.value }); g.at = Math.max(g.at, r.at); groups.set(key, g);
    }
    const stmts = [...groups.values()].map(g => db.prepare('INSERT INTO learning_evidence (source,ref,facts,at) VALUES (?,?,?,?) ON CONFLICT(source,ref) DO NOTHING').bind(g.source, g.ref, JSON.stringify(g.facts), g.at));
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    await db.prepare("INSERT INTO settings (key, value) VALUES ('learn_legacy_migrated', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
    return (migrated = true);
  }
  async function readRows(kind, scope) {
    if (scope && await legacyMigrated()) {
      const active = await db.prepare('SELECT source, ref, facts, at FROM learning_evidence WHERE source = ?').all(scope), out = [];
      for (const row of active) for (const f of JSON.parse(row.facts)) if (sourceOf(f.kind) === scope) out.push({ ...f, ref: row.ref, at: row.at });
      return out;
    }
    // Evidence rows only replace match-v2 facts. Any other kind is read plain (11-30: the NOT EXISTS probe on every row
    // of a big kind read 24,000-80,000 rows per page); once the old match-v2 facts are copied, the all-kinds read leaves them out.
    const matchKind = kind?.startsWith('match-v2:');
    const done = !kind && !scope && await legacyMigrated();
    const where = kind ? 'kind = ?' + (matchKind ? " AND NOT EXISTS (SELECT 1 FROM learning_evidence e WHERE e.ref = learned.ref AND learned.kind LIKE 'match-v2:%:' || e.source)" : '')
      : scope ? "kind >= 'match-v2:' AND kind < 'match-v2;' AND substr(kind, -length(?) - 1) = ':' || ? AND NOT EXISTS (SELECT 1 FROM learning_evidence e WHERE e.ref = learned.ref AND learned.kind LIKE 'match-v2:%:' || e.source)"
      : done ? "(kind < 'match-v2:' OR kind >= 'match-v2;')"
      : "NOT EXISTS (SELECT 1 FROM learning_evidence e WHERE e.ref = learned.ref AND learned.kind LIKE 'match-v2:%:' || e.source)";
    const legacy = await db.prepare('SELECT kind, a, b, ref, value, at FROM learned WHERE ' + where).all(...(kind ? [kind] : scope ? [scope, scope] : []));
    if (kind) return legacy;
    const active = await db.prepare('SELECT source, ref, facts, at FROM learning_evidence' + (scope ? ' WHERE source = ?' : '')).all(...(scope ? [scope] : []));
    for (const row of active) for (const f of JSON.parse(row.facts)) {
      if (!scope || sourceOf(f.kind) === scope) legacy.push({ ...f, ref: row.ref, at: row.at });
    }
    return legacy;
  }
  const learn = app.learn = {
    async replace(source, ref, facts) {
      const data = JSON.stringify(facts), now = app.now();
      await db.batch([
        ...facts.map(f => db.prepare('INSERT INTO learned (kind,a,b,ref,value,at) VALUES (?,?,?,?,?,?) ON CONFLICT(kind,a,b,ref) DO NOTHING').bind(f.kind,f.a,f.b,String(ref),f.value ?? null,now)),
        db.prepare('INSERT INTO learning_evidence (source,ref,facts,at) VALUES (?,?,?,?) ON CONFLICT(source,ref) DO UPDATE SET facts=excluded.facts,at=excluded.at WHERE learning_evidence.facts != excluded.facts').bind(source,String(ref),data,now),
      ]);
      // The evidence of one order from one source replaces what that order taught before (an empty list takes it back).
      const r = String(ref), mine = k => k.startsWith('match-v2:') && k.endsWith(':' + source);
      for (const [k, c] of cache) {
        if (k !== '*' && k !== 'source:' + source && !facts.some(f => f.kind === k)) continue;
        c.rows = c.rows.filter(x => !(x.ref === r && (mine(x.kind) || facts.some(f => f.kind === x.kind && f.a === x.a && f.b === x.b))));
        c.rows.push(...facts.filter(f => k === '*' || f.kind === k || (mine(f.kind) && k === 'source:' + source)).map(f => ({ ...f, ref: r, at: now })));
      }
    },
    forget,
    async record(kind, a, b, ref, value = null, now = app.now()) {
      if (!a || !b || !ref) return;
      if (matching(kind)) {   // match-v2 facts live in learning_evidence (see legacyMigrated); keep this path consistent with it
        const src = sourceOf(kind), cur = await db.prepare('SELECT facts FROM learning_evidence WHERE source = ? AND ref = ?').get(src, String(ref));
        const facts = (cur ? JSON.parse(cur.facts) : []).filter(f => !(f.kind === kind && f.a === String(a) && f.b === String(b)));
        facts.push({ kind, a: String(a).slice(0, 160), b: String(b).slice(0, 160), value });
        return learn.replace(src, ref, facts);
      }
      const row = { kind, a: String(a).slice(0, 160), b: String(b).slice(0, 160), ref: String(ref).slice(0, 60), value, at: now };
      await db.prepare('INSERT INTO learned (kind, a, b, ref, value, at) VALUES (?,?,?,?,?,?) ON CONFLICT(kind, a, b, ref) DO UPDATE SET value = excluded.value, at = excluded.at')
        .run(row.kind, row.a, row.b, row.ref, value, now);
      touch(kind, [row], row.ref);
    },
    // kind -> Map(a -> Map(b -> evidence count))
    async pairs(kind) {
      const out = new Map();
      if (kind && !matching(kind) && kind !== 'unknown') {
        let c = pairCache.get(kind); const now = app.now();
        if (!c || now - c.at >= TTL) {
          const rows = await db.prepare('SELECT a, b, COUNT(*) AS n FROM learned WHERE kind = ? GROUP BY a, b').all(kind);
          c = { at: now, rows }; pairCache.set(kind, c);
          while (pairCache.size > 20) pairCache.delete(pairCache.keys().next().value);
        }
        for (const r of c.rows) { if (!out.has(r.a)) out.set(r.a, new Map()); out.get(r.a).set(r.b, r.n); }
        return out;
      }
      for (const r of await currentRows(kind)) {
        if (!out.has(r.a)) out.set(r.a, new Map());
        out.get(r.a).set(r.b, (out.get(r.a).get(r.b) || 0) + 1);
      }
      return out;
    },
    // The values seen for (kind, a), newest first (at most 200).
    async values(kind, a) { return (await currentRows(kind)).filter(r => r.a === a && r.value != null).sort((x,y) => y.at-x.at).slice(0,200).map(r => r.value); },
    // Something new on a screen: kept once per value.
    async unknown(source, what, sample, now = app.now()) {
      await db.prepare('INSERT INTO learned (kind, a, b, ref, value, at) VALUES (?,?,?,?,NULL,?) ON CONFLICT(kind, a, b, ref) DO NOTHING')
        .run('unknown', String(source).slice(0, 40), String(what).slice(0, 160), String(sample || '-').slice(0, 60), now);
      // Update the cached unknown-kind and admin-history rows in this copy.
      const row = { kind: 'unknown', a: String(source).slice(0, 40), b: String(what).slice(0, 160), ref: String(sample || '-').slice(0, 60), value: null, at: now };
      for (const [k, c] of cache) if ((k === '*' || k === 'unknown') && !c.rows.some(r => r.kind === 'unknown' && r.a === row.a && r.b === row.b && r.ref === row.ref)) c.rows.push(row);
    },
  };

  app.route('GET', '/api/learned', async ctx => {
    await app.requireAdmin(ctx);
    const grouped = new Map();
    for (const r of await currentRows()) {
      if (r.kind === 'delay') continue;
      const key = JSON.stringify([r.kind,r.a,r.b]), prev = grouped.get(key) || { kind:r.kind,a:r.a,b:r.b,n:0,last:0 };
      prev.n++; prev.last=Math.max(prev.last,r.at); grouped.set(key,prev);
    }
    const rows = [...grouped.values()].sort((x,y)=>x.kind.localeCompare(y.kind)||y.n-x.n).slice(0,500);
    const delays = await db.prepare("SELECT a, COUNT(*) n FROM learned WHERE kind = 'delay' GROUP BY a").all();
    return { facts: rows.map(r => ({ kind: r.kind, a: r.a, b: r.b, evidence: r.n, last: new Date(r.last).toISOString() })), delays: delays.map(r => ({ branch: r.a, evidence: r.n })) };
  });
  app.route('POST', '/api/learned', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    forget();
    // Apply an explicit forgotten pair to current evidence as well as the legacy view.
    const before = [];
    for (const row of await db.prepare('SELECT * FROM learning_evidence').all()) {
      const facts = JSON.parse(row.facts), kept = facts.filter(f => !(f.kind === ctx.body.kind && f.a === ctx.body.a && f.b === ctx.body.b));
      if (kept.length === facts.length) continue;
      before.push({ source: row.source, ref: row.ref, facts: facts.filter(f => !kept.includes(f)) });
      await db.prepare('UPDATE learning_evidence SET facts=?,at=? WHERE source=? AND ref=?').run(JSON.stringify(kept),ctx.now,row.source,row.ref);
    }
    // Forget one learned pair (when a link taught something wrong).
    await db.prepare('DELETE FROM learned WHERE kind = ? AND a = ? AND b = ?').run(String(ctx.body.kind || ''), String(ctx.body.a || ''), String(ctx.body.b || ''));
    await app.audit('learned_forgotten', null, { actor: who.name, kind: ctx.body.kind, a: ctx.body.a, b: ctx.body.b, before, after: [], reason: String(ctx.body.reason || '').slice(0,500) || null });
    return { ok: true };
  });
  return learn;
}

export { setup };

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
  // 12-26 («D1 DB is overloaded» in the evening): what each order taught, as this copy last saw it in the database.
  const known = new Map(), KNOWN_MS = 5 * 60000;
  // The matching facts counted (pair → orders, and the newest 200 values), one small row for every copy of the server.
  const sums = new Map(), KEEP_VALUES = 200;
  const forget = () => { cache.clear(); pairCache.clear(); };
  const forgetMatching = async () => { forget(); known.clear(); sums.clear(); await db.prepare("DELETE FROM settings WHERE key LIKE 'learn_sum:%' OR key = 'learned_view'").run(); };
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
  // 12-26: every new copy of the server read all the evidence (32,580 rows, 15 MB) to count it. It is counted once in ten minutes
  // for all of them and kept in one row; the copy that learns something new counts it in place.
  function countFacts(rows) {
    const sum = { pairs: new Map(), values: new Map() };
    for (const r of rows) {
      const k = r.kind + '\u0000' + r.a, m = sum.pairs.get(k) || sum.pairs.set(k, new Map()).get(k);
      m.set(r.b, (m.get(r.b) || 0) + 1);
      if (r.value != null) (sum.values.get(k) || sum.values.set(k, []).get(k)).push([r.value, r.ref, r.at]);
    }
    for (const [k, v] of sum.values) sum.values.set(k, v.sort((x, y) => y[2] - x[2]).slice(0, KEEP_VALUES));
    return sum;
  }
  const packSum = (at, s) => JSON.stringify({ at, pairs: [...s.pairs].map(([k, m]) => [k, [...m]]), values: [...s.values] });
  const unpackSum = text => { try { const x = JSON.parse(text); return x && Array.isArray(x.pairs) ? { at: Number(x.at) || 0, pairs: new Map(x.pairs.map(([k, m]) => [k, new Map(m)])), values: new Map(x.values) } : null; } catch { return null; } };
  async function summaryOf(scope) {
    const now = app.now(), c = sums.get(scope);
    if (c && now - c.read < TTL && now >= c.read) return c;
    const key = 'learn_sum:' + scope, saved = unpackSum((await db.prepare('SELECT value FROM settings WHERE key = ?').get(key))?.value || '');
    const old = !saved || now - saved.at >= TTL || now < saved.at;
    // One copy counts again; the others go on with the last count meanwhile.
    const mine = old && (!saved || (await db.prepare("INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(settings.value AS INTEGER) <= ? OR CAST(settings.value AS INTEGER) > ?")
      .run(key + ':at', String(now), now - 60000, now + 60000)).changes > 0);
    let sum = saved;
    if (mine) {
      sum = { at: now, ...countFacts(await readRows(null, scope)) };
      await db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, packSum(now, sum)).catch(() => {});
    }
    sum.read = now; sums.set(scope, sum);
    return sum;
  }
  function recount(source, ref, before, after, now) {
    const s = sums.get(source); if (!s) return;
    for (const f of before) { if (sourceOf(f.kind) !== source) continue;
      const k = f.kind + '\u0000' + f.a, m = s.pairs.get(k), n = (m?.get(f.b) || 0) - 1;
      if (m) { if (n > 0) m.set(f.b, n); else m.delete(f.b); if (!m.size) s.pairs.delete(k); }
      if (f.value != null && s.values.has(k)) s.values.set(k, s.values.get(k).filter(v => v[1] !== ref)); }
    for (const f of after) { if (sourceOf(f.kind) !== source) continue;
      const k = f.kind + '\u0000' + f.a, m = s.pairs.get(k) || s.pairs.set(k, new Map()).get(k);
      m.set(f.b, (m.get(f.b) || 0) + 1);
      if (f.value != null) s.values.set(k, [[f.value, ref, now], ...(s.values.get(k) || [])].slice(0, KEEP_VALUES)); }
  }
  const learn = app.learn = {
    replace: (source, ref, facts) => learn.replaceMany(source, [[ref, facts]]),
    // 12-26: every 30 seconds each order of the day was written again (4,900 statements late in the evening) although nothing had
    // changed. What the orders taught is read once, and only the orders whose evidence changed are written, together.
    async replaceMany(source, list) {
      const now = app.now(), id = ref => source + '\u0000' + ref, entries = [...list].map(([ref, facts]) => ({ ref: String(ref), facts, data: JSON.stringify(facts) }));
      const ask = entries.filter(e => { const k = known.get(id(e.ref)); return !k || now - k.at >= KNOWN_MS || now < k.at; }).map(e => e.ref);
      for (let i = 0; i < ask.length; i += 90) {
        const part = ask.slice(i, i + 90), got = new Map((await db.prepare('SELECT ref, facts FROM learning_evidence WHERE source = ? AND ref IN (' + part.map(() => '?').join(',') + ')').all(source, ...part)).map(r => [r.ref, r.facts]));
        for (const ref of part) known.set(id(ref), { at: now, data: got.get(ref) ?? null });
      }
      const changed = entries.filter(e => known.get(id(e.ref)).data !== e.data);
      const write = async part => {
        await db.batch(part.flatMap(e => [
          ...e.facts.map(f => db.prepare('INSERT INTO learned (kind,a,b,ref,value,at) VALUES (?,?,?,?,?,?) ON CONFLICT(kind,a,b,ref) DO NOTHING').bind(f.kind,f.a,f.b,e.ref,f.value ?? null,now)),
          db.prepare('INSERT INTO learning_evidence (source,ref,facts,at) VALUES (?,?,?,?) ON CONFLICT(source,ref) DO UPDATE SET facts=excluded.facts,at=excluded.at WHERE learning_evidence.facts != excluded.facts').bind(source,e.ref,e.data,now),
        ]));
        for (const e of part) {
          const before = known.get(id(e.ref)).data; let had = []; try { had = JSON.parse(before || '[]'); } catch {}
          known.set(id(e.ref), { at: now, data: e.data });
          recount(source, e.ref, had, e.facts, now);
          // The evidence of one order from one source replaces what that order taught before (an empty list takes it back).
          const r = e.ref, mine = k => k.startsWith('match-v2:') && k.endsWith(':' + source);
          for (const [k, c] of cache) {
            if (k !== '*' && !e.facts.some(f => f.kind === k)) continue;
            c.rows = c.rows.filter(x => !(x.ref === r && (mine(x.kind) || e.facts.some(f => f.kind === x.kind && f.a === x.a && f.b === x.b))));
            c.rows.push(...e.facts.filter(f => k === '*' || f.kind === k).map(f => ({ ...f, ref: r, at: now })));
          }
        }
      };
      let part = [], n = 0;
      for (const e of changed) { part.push(e); n += e.facts.length + 1; if (n >= 60) { await write(part); part = []; n = 0; } }
      if (part.length) await write(part);
      while (known.size > 6000) known.delete(known.keys().next().value);
      return changed.length;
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
      if (matching(kind)) {
        const pre = kind + '\u0000';
        for (const [k, m] of (await summaryOf(sourceOf(kind))).pairs) if (k.startsWith(pre)) out.set(k.slice(pre.length), new Map(m));
        return out;
      }
      for (const r of await currentRows(kind)) {
        if (!out.has(r.a)) out.set(r.a, new Map());
        out.get(r.a).set(r.b, (out.get(r.a).get(r.b) || 0) + 1);
      }
      return out;
    },
    // The values seen for (kind, a), newest first (at most 200).
    async values(kind, a) {
      if (matching(kind)) return ((await summaryOf(sourceOf(kind))).values.get(kind + '\u0000' + a) || []).map(v => v[0]);
      return (await currentRows(kind)).filter(r => r.a === a && r.value != null).sort((x,y) => y.at-x.at).slice(0,200).map(r => r.value);
    },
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
    // 12-26 (294,000 rows a time, asked by the orders pages every minute): the list is made once in 30 minutes for every copy of the server.
    const saved = await db.prepare("SELECT value FROM settings WHERE key = 'learned_view'").get();
    try { const v = JSON.parse(saved?.value || ''); if (v.at <= ctx.now && ctx.now - v.at < 30 * 60000) return v.body; } catch {}
    const grouped = new Map();
    for (const r of await currentRows()) {
      if (r.kind === 'delay') continue;
      const key = JSON.stringify([r.kind,r.a,r.b]), prev = grouped.get(key) || { kind:r.kind,a:r.a,b:r.b,n:0,last:0 };
      prev.n++; prev.last=Math.max(prev.last,r.at); grouped.set(key,prev);
    }
    const rows = [...grouped.values()].sort((x,y)=>x.kind.localeCompare(y.kind)||y.n-x.n).slice(0,500);
    const delays = await db.prepare("SELECT a, COUNT(*) n FROM learned WHERE kind = 'delay' GROUP BY a").all();
    const body = { facts: rows.map(r => ({ kind: r.kind, a: r.a, b: r.b, evidence: r.n, last: new Date(r.last).toISOString() })), delays: delays.map(r => ({ branch: r.a, evidence: r.n })) };
    await db.prepare("INSERT INTO settings (key,value) VALUES ('learned_view',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ at: ctx.now, body })).catch(() => {});
    return body;
  });
  app.route('POST', '/api/learned', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    await forgetMatching();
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
    await forgetMatching();   // counted again without it
    await app.audit('learned_forgotten', null, { actor: who.name, kind: ctx.body.kind, a: ctx.body.a, b: ctx.body.b, before, after: [], reason: String(ctx.body.reason || '').slice(0,500) || null });
    return { ok: true };
  });
  return learn;
}

export { setup };

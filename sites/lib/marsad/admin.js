import { sha256, randomToken, hashPassword, verifyPassword } from './security.js';
import { CATALOG, PRESETS, validPerms, presetPerms, allowed, effectiveRole, labelOf, permFor } from './permissions.js';

// 'cs' (Karim 11-16 «صفحة خدمة العملاء بس»): a customer-service user sees and writes only the customer-service page,
// each under their own name.
const ROLES = ['admin', 'supervisor', 'viewer', 'cs'];
const SESSION_MS = 12 * 3600000;
const MASTER = { id: 0, name: 'الإدارة', role: 'admin' };

function setup(app) {
  const { db, fail } = app;
  const rawCache = new Map();

  // The main password: from the configuration, or chosen once on first use (kept in settings).
  async function masterHash() {
    if (!app.config.adminPasswordHash) app.config.adminPasswordHash = (await db.prepare("SELECT value FROM settings WHERE key = 'admin_hash'").get())?.value || null;
    return app.config.adminPasswordHash;
  }

  // The table only allows admin / supervisor / viewer (a CHECK in the schema, not changed on a live database): a cs
  // account is stored as 'viewer' and listed in the setting admin_cs_ids.
  const csIds = async () => { try { return new Set(JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'admin_cs_ids'").get())?.value || '[]').map(Number)); } catch { return new Set(); } };
  const setCs = async (id, on) => { const s = await csIds(); on ? s.add(Number(id)) : s.delete(Number(id));
    await db.prepare("INSERT INTO settings (key, value) VALUES ('admin_cs_ids', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify([...s])); };
  const roleOf = (a, cs) => cs.has(Number(a.id)) ? 'cs' : a.role;

  // Per-person permissions (Karim 12-15): settings key user_perms = {accountId: [keys]}; an account without an entry keeps its old role.
  // person_links = {accountId: employeeId} ties an admin-page login to the same person's employee record. Read at most every 5 seconds.
  let permsCache = null;
  async function permsState(now = Date.now()) {
    if (permsCache && permsCache.until > now) return permsCache;
    const read = async key => { try { return JSON.parse((await db.prepare('SELECT value FROM settings WHERE key = ?').get(key))?.value || '{}') || {}; } catch { return {}; } };
    permsCache = { perms: await read('user_perms'), links: await read('person_links'), until: now + 5000 };
    return permsCache;
  }
  const saveSetting = async (key, obj) => { await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(obj)); permsCache = null; };
  const identityOf = async (a, cs) => {
    const id = { id: a.id, name: a.name, role: roleOf(a, cs) };
    const mine = (await permsState()).perms[String(a.id)];
    if (Array.isArray(mine)) { id.perms = mine; id.role = effectiveRole(mine); }
    return id;
  };

  async function identityForPassword(password) {
    if (!password) return null;
    const master = await masterHash();
    if (master && await verifyPassword(password, master)) return MASTER;
    const cs = await csIds();
    for (const a of await db.prepare('SELECT * FROM admin_accounts WHERE deleted_at IS NULL AND active = 1').all()) {
      if (await verifyPassword(password, a.password_hash)) return identityOf(a, cs);
      if (await app.legacy.verifyAdmin(password, a.password_hash)) {
        await db.prepare('UPDATE admin_accounts SET password_hash = ? WHERE id = ?').run(await hashPassword(password), a.id);
        return identityOf(a, cs);
      }
    }
    // The Cloudflare copy (Karim 11-18): a password this server doesn't know yet is checked once on the old server.
    return app.adoptAdmin ? app.adoptAdmin(password) : null;
  }

  async function accountIdentity(id) {
    if (id === 0) return MASTER;
    const a = await db.prepare('SELECT * FROM admin_accounts WHERE id = ? AND deleted_at IS NULL AND active = 1').get(id);
    return a ? identityOf(a, await csIds()) : null;
  }

  // x-admin-password carries a session token from /api/admin-access login; a raw
  // password is still accepted for older pages and is cached briefly by its hash.
  async function resolve(ctx) {
    const value = ctx.header('x-admin-password');
    if (!value) return null;
    if (/^[a-f0-9]{64}$/.test(value)) {
      const s = await db.prepare('SELECT * FROM admin_sessions WHERE token_hash = ?').get(sha256(value));
      if (s && !s.revoked_at && s.expires_at > ctx.now) return accountIdentity(s.account_id);
    }
    // 12-16 (security review): the password itself no longer rides in every request; the pages send the session token. Old scripts can be
    // let in again with LEGACY_ADMIN_HEADER=1 (config.legacyAdminHeader).
    if (!app.config.legacyAdminHeader) return null;
    const key = sha256('raw:' + value), hit = rawCache.get(key);
    if (hit && hit.until > ctx.now) return accountIdentity(hit.identity.id);
    if (app.limiters.adminLogin.blocked(ctx.ip, ctx.now)) fail(429, 'محاولات كثيرة؛ انتظر 15 دقيقة');
    const identity = await identityForPassword(value);
    if (!identity) { app.limiters.adminLogin.fail(ctx.ip, ctx.now); return null; }
    rawCache.set(key, { identity, until: ctx.now + 300000 });
    if (rawCache.size > 100) rawCache.delete(rawCache.keys().next().value);
    return identity;
  }

  // level: 'read' (any role but cs), 'write' (admin or supervisor), 'admin'; the customer-service page: 'csRead' (any
  // role), 'cs' (admin, supervisor or cs); 'self' (who am I). A cs account gets nothing else.
  app.requireAdmin = async (ctx, level = 'read') => {
    const who = await resolve(ctx);
    if (!who) fail(401, 'كلمة المرور غير صحيحة أو انتهى الدخول');
    if (who.perms) {
      const path = ctx.url?.pathname || '';
      if (!allowed(who.perms, ctx.request?.method || 'GET', path, level)) fail(403, 'مش عندك صلاحية: ' + labelOf(permFor(path) || (level === 'admin' ? 'settings' : 'reports')));
      return who;
    }
    if (who.role === 'cs' && !['cs', 'csRead', 'self'].includes(level)) fail(403, 'الحساب ده لصفحة خدمة العملاء بس');
    if (level === 'cs' && !['admin', 'supervisor', 'cs'].includes(who.role)) fail(403, 'هذا الحساب للعرض فقط');
    if (level === 'admin' && who.role !== 'admin') fail(403, 'هذا الإجراء لحساب المدير فقط');
    if (level === 'write' && !['admin', 'supervisor'].includes(who.role)) fail(403, 'هذا الحساب للعرض فقط');
    return who;
  };
  app.adminFromHeader = resolve;

  async function passwordTaken(password, exceptId) {
    const master = await masterHash();
    if (master && await verifyPassword(password, master)) return true;
    for (const a of await db.prepare('SELECT * FROM admin_accounts WHERE deleted_at IS NULL').all())
      if (a.id !== exceptId && (await verifyPassword(password, a.password_hash) || await app.legacy.verifyAdmin(password, a.password_hash))) return true;
    return false;
  }

  async function checkNewPassword(password, confirmation, exceptId) {
    if (typeof password !== 'string' || password.length < 6 || password.length > 200) fail(400, 'الباسورد لازم يكون 6 حروف أو أكثر');
    if (password !== confirmation) fail(400, 'تأكيد الباسورد غير مطابق');
    if (await passwordTaken(password, exceptId)) fail(409, 'الباسورد مستخدم لحساب آخر؛ اختار باسورد مختلف');
  }

  const accounts = async () => { const cs = await csIds(), st = await permsState(); return (await db.prepare('SELECT id, name, role, active FROM admin_accounts WHERE deleted_at IS NULL ORDER BY id')
    .all()).map(a => { const perms = Array.isArray(st.perms[String(a.id)]) ? st.perms[String(a.id)] : null;
      return { ...a, role: perms ? effectiveRole(perms) : roleOf(a, cs), active: !!a.active, perms: perms || presetPerms(roleOf(a, cs) === 'viewer' ? 'viewer' : roleOf(a, cs)) || [], custom: !!perms, employeeId: st.links[String(a.id)] ?? null }; }); };
  const canManageUsers = who => who.perms ? who.perms.includes('users') : who.role === 'admin';

  app.route('GET', '/api/admin-access', async ctx => {
    const who = await app.requireAdmin(ctx, 'self');
    return { identity: who, ...(canManageUsers(who) ? { accounts: await accounts() } : {}) };
  });
  app.route('GET', '/api/permissions', async ctx => { await app.requireAdmin(ctx, 'self'); return { catalog: CATALOG, presets: PRESETS }; });

  // First use of a new server: nobody can sign in until the main password is chosen here (once).
  app.route('GET', '/api/admin-access/setup', async () => ({ needed: !await masterHash() }));

  app.route('POST', '/api/admin-access', async ctx => {
    const b = ctx.body;
    if (b.action === 'setup') {
      if (await masterHash()) fail(409, 'كلمة المرور الرئيسية متحددة بالفعل');
      // The Cloudflare copy gets its main password only from the move page (Karim 11-17), never from a stranger first.
      if (app.config.noFirstSetup) fail(409, 'السيرفر ده بياخد كلمة المرور الرئيسية من صفحة النقل (/move/)');
      // Only a truly empty server may be set up from the page; a server with data needs MARSAD_ADMIN_PASSWORD.
      if ((await db.prepare('SELECT COUNT(*) n FROM employees').get()).n || (await db.prepare('SELECT COUNT(*) n FROM admin_accounts').get()).n)
        fail(409, 'السيرفر فيه بيانات؛ كلمة المرور الرئيسية لازم تتحدد من إعدادات السيرفر (MARSAD_ADMIN_PASSWORD)');
      if (typeof b.password !== 'string' || b.password.length < 8 || b.password.length > 200) fail(400, 'كلمة المرور لازم تكون 8 حروف أو أكثر');
      if (b.password !== b.confirmation) fail(400, 'تأكيد كلمة المرور غير مطابق');
      for (const a of await db.prepare('SELECT * FROM admin_accounts WHERE deleted_at IS NULL').all())
        if (await verifyPassword(b.password, a.password_hash) || await app.legacy.verifyAdmin(b.password, a.password_hash)) fail(409, 'الباسورد مستخدم لحساب آخر؛ اختار باسورد مختلف');
      const r = await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('admin_hash', ?)").run(await hashPassword(b.password));
      if (!r.changes) fail(409, 'كلمة المرور الرئيسية متحددة بالفعل');
      app.config.adminPasswordHash = null;
      await app.audit('master_password_set', null, { actor: 'الإدارة' });
      const token = randomToken();
      await db.prepare('INSERT INTO admin_sessions (token_hash, account_id, created_at, expires_at) VALUES (?,?,?,?)').run(sha256(token), 0, ctx.now, ctx.now + SESSION_MS);
      return { token, identity: MASTER };
    }
    if (b.action === 'login') {
      if (app.limiters.adminLogin.blocked(ctx.ip, ctx.now)) fail(429, 'محاولات كثيرة؛ انتظر 15 دقيقة');
      const who = typeof b.password === 'string' ? await identityForPassword(b.password) : null;
      if (!who) { app.limiters.adminLogin.fail(ctx.ip, ctx.now); fail(401, 'كلمة مرور الإدارة غير صحيحة'); }
      app.limiters.adminLogin.reset(ctx.ip);
      const token = randomToken();
      await db.prepare('INSERT INTO admin_sessions (token_hash, account_id, created_at, expires_at) VALUES (?,?,?,?)')
        .run(sha256(token), who.id, ctx.now, ctx.now + SESSION_MS);
      return { token, identity: who };
    }
    if (b.action === 'logout') {
      const value = ctx.header('x-admin-password');
      if (/^[a-f0-9]{64}$/.test(value)) await db.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(ctx.now, sha256(value));
      return { ok: true };
    }
    const who = await app.requireAdmin(ctx, 'admin');
    const name = String(b.name || '').trim();
    if (!name || name.length > 100) fail(400, 'اكتب اسم المستخدم');
    // New shape: a permission list (or a ready preset). The old `role` field still works.
    const perms = Array.isArray(b.perms) ? validPerms(b.perms) : b.preset ? presetPerms(String(b.preset)) : null;
    if (b.preset && !perms) fail(400, 'اختار دورًا صحيحًا');
    if (!perms && !ROLES.includes(b.role)) fail(400, 'اختار دورًا صحيحًا');
    const role = perms ? effectiveRole(perms) : b.role;
    await checkNewPassword(b.password, b.confirmation);
    const r = await db.prepare('INSERT INTO admin_accounts (name, role, password_hash, created_at) VALUES (?,?,?,?)').run(name, role === 'cs' ? 'viewer' : role === 'admin' || role === 'supervisor' ? role : 'viewer', await hashPassword(b.password), ctx.now);
    if (!perms && b.role === 'cs') await setCs(r.lastInsertRowid, true);
    if (perms) { const st = await permsState(); await saveSetting('user_perms', { ...st.perms, [String(r.lastInsertRowid)]: perms }); }
    if (Number.isInteger(Number(b.employeeId)) && Number(b.employeeId) > 0) { const st = await permsState(); await saveSetting('person_links', { ...st.links, [String(r.lastInsertRowid)]: Number(b.employeeId) }); }
    await app.audit('admin_account_created', null, { actor: who.name, accountId: r.lastInsertRowid, name, role: b.role });
    return { ok: true, id: r.lastInsertRowid };
  });

  app.route('PATCH', '/api/admin-access', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const b = ctx.body, a = await db.prepare('SELECT * FROM admin_accounts WHERE id = ? AND deleted_at IS NULL').get(Number(b.id));
    if (!a) fail(404, 'المستخدم غير موجود');
    const changes = {};
    const newPerms = Array.isArray(b.perms) ? validPerms(b.perms) : b.preset !== undefined ? presetPerms(String(b.preset)) : undefined;
    if (b.preset !== undefined && !newPerms) fail(400, 'اختار دورًا صحيحًا');
    if (newPerms) {
      if (a.id === who.id && !newPerms.includes('users')) fail(400, 'مينفعش تشيل صلاحية المستخدمين من حسابك انت');
      const r = effectiveRole(newPerms); changes.role = r === 'admin' || r === 'supervisor' ? r : 'viewer';
    }
    if (b.role !== undefined && !newPerms) { if (!ROLES.includes(b.role)) fail(400, 'اختار دورًا صحيحًا'); changes.role = b.role === 'cs' ? 'viewer' : b.role; }
    const linkChange = b.employeeId !== undefined;
    if (b.active !== undefined) { if (!b.active && a.id === who.id) fail(400, 'مينفعش توقف حسابك انت'); changes.active = b.active ? 1 : 0; }
    if (b.password) { await checkNewPassword(b.password, b.confirmation, a.id); changes.password_hash = await hashPassword(b.password); }
    if (!Object.keys(changes).length && !linkChange && !newPerms) fail(400, 'لا يوجد تغيير');
    const keys = Object.keys(changes);
    if (keys.length) await db.batch([
      db.prepare('UPDATE admin_accounts SET ' + keys.map(k => k + ' = ?').join(', ') + ' WHERE id = ?').bind(...keys.map(k => changes[k]), a.id),
      db.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL').bind(ctx.now, a.id),
    ]);
    if (newPerms) { const st = await permsState(); await saveSetting('user_perms', { ...st.perms, [String(a.id)]: newPerms }); if (a.id !== who.id) await db.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL').run(ctx.now, a.id); }
    if (linkChange) { const st = await permsState(), links = { ...st.links }; const e = Number(b.employeeId); if (Number.isInteger(e) && e > 0) links[String(a.id)] = e; else delete links[String(a.id)]; await saveSetting('person_links', links); }
    if (b.role !== undefined && !newPerms) { await setCs(a.id, b.role === 'cs'); const st = await permsState(); if (st.perms[String(a.id)]) { const m = { ...st.perms }; delete m[String(a.id)]; await saveSetting('user_perms', m); } }
    await app.audit('admin_account_changed', null, { actor: who.name, accountId: a.id, role: b.role, preset: b.preset, perms: newPerms ? newPerms.length : undefined, active: b.active, passwordChanged: !!b.password });
    return { ok: true };
  });

  // Nothing is deleted: an admin account is stopped (active = 0) instead.
  app.route('DELETE', '/api/admin-access', async ctx => {
    await app.requireAdmin(ctx, 'admin');
    fail(409, 'الحذف متوقف عشان مفيش بيانات تضيع؛ استخدم «إيقاف» بدلها');
  });
}

export { setup, MASTER };

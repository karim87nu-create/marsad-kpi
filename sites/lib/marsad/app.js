// HTTP layer on the Fetch API (Request → Response), so the same app runs under Node and on Cloudflare.
import { createSigner, createLimiter, hashPassword, randomToken, sha256 } from './security.js';
import { createLegacy } from './legacy.js';
import { migrate, schemaReady } from './db.js';
// Raised with each change worth checking after a publish (shown by /api/health).
const BUILD = '2027-01-01.5';

class HttpError extends Error {
  constructor(status, code, extra) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
const fail = (status, code, extra) => { throw new HttpError(status, code, extra); };

const ALLOWED_HEADERS = 'content-type, x-admin-password, x-device-token, x-employee-session, x-history-token, x-compressed';
// The connector's device token ships inside the published extension, so it is not a secret.
const DEFAULT_DEVICE_TOKEN = '7000865f1220458f86506b41a97cab7d';

async function readBody(request, limit) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > limit) fail(413, 'payload_too_large');
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { reader.cancel().catch(() => {}); fail(413, 'payload_too_large'); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// config: { secret?, adminPassword?, adminPasswordHash?, deviceTokens?, allowedOrigins?, telegramApi?, telegramTimer? }
function createApp({ db, config: input = {}, now = () => Date.now() }) {
  const routes = new Map(), afterRequest = [], beforeRequest = [];
  const config = {
    allowedOrigins: ['https://karim87nu-create.github.io'],
    ...input,
    deviceTokens: input.deviceTokens?.length ? input.deviceTokens : [DEFAULT_DEVICE_TOKEN],
  };
  const app = {
    db,
    config,
    now,
    legacy: createLegacy({ deviceTokens: config.deviceTokens }),
    limiters: {
      employeeLogin: createLimiter({ limit: 10, windowMs: 15 * 60000 }),
      adminLogin: createLimiter({ limit: 10, windowMs: 15 * 60000 }),
    },
    route(method, path, handler, options = {}) { routes.set(method + ' ' + path, { handler, options }); },
    afterRequest(fn, { urgent = false } = {}) { fn.urgent = urgent; afterRequest.push(fn); },
    beforeRequest(fn) { beforeRequest.push(fn); },
    audit(action, employeeId, details) {
      return db.prepare('INSERT INTO audit (occurred_at, action, employee_id, details) VALUES (?,?,?,?)')
        .run(now(), action, employeeId ?? null, JSON.stringify(details || {}));
    },
    heavy: (fn, ...args) => app[fn](...args),
    HttpError,
    fail,
  };

  // Schema, and the server's own secret when none is configured (kept in the database).
  const recentErrors = [], startedAt = new Date().toISOString();
  app.recentErrors = recentErrors;   // read by system-watch.js (errors of this instance)
  let ready = null, initialized = false;
  app.init = () => {
    if (initialized) return Promise.resolve();
    if (db.kind !== 'd1' && ready) return ready;
    const run = (async () => {
    // A live D1 database with the full schema must not run DDL on every cold request.
    // Existing missing columns and older databases still use the non-destructive migration.
    if (db.kind !== 'd1' || !await schemaReady(db)) await migrate(db);
    if (!config.secret) {
      await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('secret', ?)").run(randomToken(32) + randomToken(32));
      config.secret = (await db.prepare("SELECT value FROM settings WHERE key = 'secret'").get()).value;
    }
    if (!config.adminPasswordHash && config.adminPassword) config.adminPasswordHash = await hashPassword(config.adminPassword);
    app.signer = createSigner(config.secret);
    initialized = true;
    })().finally(() => { if (ready === run) ready = null; });
    // D1 I/O belongs to the request that started it. Share completed initialization,
    // never an in-flight promise left by a disconnected request.
    if (db.kind !== 'd1') ready = run;
    return run;
  };

  // waitUntil: keeps background work alive after the response (Cloudflare); Node just lets it run.
  app.fetch = async function handle(request, { ip = '', waitUntil = p => p.catch(() => {}) } = {}) {
    const origin = request.headers.get('origin');
    const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'strict-transport-security': 'max-age=31536000', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'" };
    if (origin && config.allowedOrigins.includes(origin)) {
      headers['access-control-allow-origin'] = origin;
      headers.vary = 'Origin';
      headers['access-control-allow-headers'] = ALLOWED_HEADERS;
      headers['access-control-allow-methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
      headers['access-control-max-age'] = '600';
    }
    const send = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'content-type': 'application/json; charset=utf-8' } });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    let url;
    try { url = new URL(request.url); } catch { return send(400, { error: 'bad_url' }); }
    // build: which code is deployed (checked from outside after each publish; no secrets).
    if (url.pathname === '/health' || url.pathname === '/api/health') return send(200, { ok: true, build: BUILD });
    // Slow requests are kept in the database (a copy of the server lives minutes only, so its own counters are lost): the path,
    // seconds and the heaviest statements — never query values, bodies or tokens.
    if (url.pathname === '/api/health/errors') {
      // 12-16 (security review): the errors and the slowest statements are for the admin only, not for anyone who knows the address.
      let who = null;
      try { await app.init(); who = await app.adminFromHeader({ header: n => String(request.headers.get(n) || ''), ip: String(request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || ip).split(',')[0].trim(), now: now() }); } catch {}
      // 12-26: the admin (or whoever has the settings permission), and the cashier PC with its own key.
      const key = who ? '' : String(request.headers.get('x-orders-token') || ''), kept = key ? (await db.prepare("SELECT value FROM settings WHERE key = 'orders_token_hash'").get())?.value : null;
      if (!who && !(kept && sha256(key) === kept)) return send(401, { error: 'كلمة المرور غير صحيحة أو انتهى الدخول' });
      if (who && !(who.perms ? who.perms.includes('settings') : who.role === 'admin')) return send(403, { error: 'مش عندك صلاحية تشوف سجل الأخطاء' });
      let slow = []; try { slow = JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'slow_requests'").get())?.value || '[]'); } catch {}
      return send(200, { build: BUILD, since: startedAt, errors: recentErrors, slow, heaviest: db.heaviest ? db.heaviest() : null, transferBuilds: app.transferBuildStats ? app.transferBuildStats() : null });
    }
    const t0 = Date.now(), snap = db.snapshot ? db.snapshot() : null;
    const route = routes.get(request.method + ' ' + url.pathname);
    if (!route) return send(404, { error: 'not_found' });
    let response, busyDatabase = false;
    try {
      await app.init();
      if (!route.options.isolated) for (const fn of beforeRequest) await fn(now(), request);
      const raw = request.method === 'GET' || route.options.stream ? new Uint8Array(0) : await readBody(request, route.options.limit || 256 * 1024);
      const type = String(request.headers.get('content-type') || '');
      let body = {};
      if (route.options.raw) body = raw;
      else if (raw.length) {
        const text = new TextDecoder().decode(raw);
        if (!/json/i.test(type) && !/^\s*[{[]/.test(text.slice(0, 8))) fail(415, 'json_required');
        try { body = JSON.parse(text); } catch { fail(400, 'invalid_json'); }
        if (!body || typeof body !== 'object') fail(400, 'invalid_json');
      }
      const forwarded = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || ip;
      const ctx = {
        request, url, body, raw, type,
        query: Object.fromEntries(url.searchParams),
        header: name => String(request.headers.get(name) || ''),
        ip: String(forwarded || '').split(',')[0].trim(),
        now: now(),
        waitUntil,
      };
      const out = await route.handler(ctx, app);
      response = send(out && out.__status ? out.__status : 200, out && out.__status ? out.body : out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) response = send(e.status, { error: e.code, ...(e.extra || {}) });
      else {
        console.error(new Date().toISOString(), request.method, url.pathname, e?.message, e);
        // Karim 07-11: the cashier PC got «500» for days and nobody could see why. The last errors of this server
        // (time, path, the error's own first words; no request data, no secrets) are readable at /api/health/errors.
        recentErrors.unshift({ at: new Date(now()).toISOString(), path: request.method + ' ' + url.pathname, error: String(e?.message || e).replace(/\s+/g, ' ').slice(0, 200) });
        recentErrors.length = Math.min(recentErrors.length, 30);
        busyDatabase = /D1.{0,40}(?:overload|too many resources)/i.test([e?.message, e?.cause?.message].filter(Boolean).join(' '));
        response = busyDatabase ? send(503, { error: 'قاعدة البيانات عليها ضغط مؤقت' }) : send(500, { error: 'server_error' });
      }
    }
    const took = Date.now() - t0;
    if (took >= 1500 && !busyDatabase && url.pathname.startsWith('/api/') && !config.shadow) {
      const entry = { at: new Date(now()).toISOString(), path: request.method + ' ' + url.pathname, status: response.status, seconds: Math.round(took / 100) / 10, top: db.diffTop ? db.diffTop(snap, 4) : [] };
      waitUntil((async () => {
        try {
          const cur = JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'slow_requests'").get())?.value || '[]');
          await db.prepare("INSERT INTO settings (key, value) VALUES ('slow_requests', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify([entry, ...cur].slice(0, 30)));
        } catch {}
      })());
    }
    // A copy in the shadow (the Cloudflare trial, Karim 11-17) runs no background work: no Telegram, no Talabat or
    // website reading, no automatic transfer — it only answers what it is sent.
    // On Cloudflare's free plan a request has little work allowed (Karim 11-19): the big pushes do no background work
    // of their own; the many small requests (the extension, the writer) carry it.
    const heavy = config.lightBackground && /^\/api\/(orders\/push|apex-stock|migrate\/|archive\/|backup|talabat\/push|history)/.test(url.pathname);
    const reportRead = request.method === 'GET' &&
      /^\/api\/(?:firefox\/updates$|admin\/extension-rollout$|reports\/|orders\/period$|kpi$|auto-transfer\/report$)/.test(url.pathname);
    if (!route.options.isolated && !config.shadow && !heavy && !reportRead && !busyDatabase) for (const fn of afterRequest) { if (!fn.urgent && db.underPressure?.()) continue; try {   // 12-26: under pressure only the transfer's own work goes on; the rest waits 15 s
        const p = fn(now(), request.method, url.pathname); if (p) waitUntil(Promise.resolve(p)); } catch {} }
    return response;
  };
  return app;
}

export { createApp, HttpError, fail, DEFAULT_DEVICE_TOKEN };

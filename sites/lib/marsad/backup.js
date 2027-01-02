// نسخة احتياطية يومية (Karim 01-11): the monitor on the cashier PC downloads every table once a day (page by page) and
// keeps the last 14 days there. Keys, password hashes and tokens are never in it.
import { sha256 } from './security.js';

const SECRET = /hash|token|secret|password|site_wc|seal|cred/i;
const PAGE = 2000;
// Karim 12-23: since 12-12 the nightly copy stopped at orders_days (47 days = 25 MB in one answer): heavy rows go a few at a time.
const PAGES = { orders_days: 6, transfer_cache: 5, report_days: 100, settings: 300, saved_reports: 20 };

function setup(app) {
  const { db, fail } = app;
  const setting = async k => (await db.prepare('SELECT value FROM settings WHERE key = ?').get(k))?.value ?? null;
  const auth = async ctx => {
    if (ctx.header('x-admin-password')) { await app.requireAdmin(ctx, 'admin'); return; }
    const hash = await setting('orders_token_hash'), given = ctx.header('x-orders-token');
    if (!hash || !given || sha256(given) !== hash) fail(401, 'مفتاح مرصد الأوردرات غير صحيح');
  };
  const tables = async () => (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%' ORDER BY name").all())
    .map(r => r.name).filter(n => !SECRET.test(n) && n !== 'day_sums' && !n.startsWith('apex_branch_') && n !== 'central_grants');   // worked out again from the other tables
  app.route('POST', '/api/backup', async ctx => {
    await auth(ctx);
    const list = await tables();
    const table = String(ctx.body?.table || '');
    if (!table) return { tables: list };
    if (!list.includes(table)) fail(400, 'invalid_table');
    const after = Number(ctx.body?.after) || 0, page = PAGES[table] || PAGE;
    // sinceDays (12-26): a message is copied before it is sent and its row changes afterwards; the last days' rows are asked for again.
    const since = table === 'telegram_log' && Number(ctx.body?.sinceDays) > 0 ? ctx.now - Math.min(7, Number(ctx.body.sinceDays)) * 86400000 : 0;
    const rows = await db.prepare(`SELECT rowid AS _rowid, * FROM "${table}" WHERE rowid > ?${since ? ' AND created_at >= ' + Math.floor(since) : ''} ORDER BY rowid LIMIT ${page}`).all(after);
    const clean = table === 'settings' ? rows.filter(r => !SECRET.test(String(r.key || ''))) : rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !SECRET.test(k))));
    return { table, rows: clean, next: rows.length === page ? rows[rows.length - 1]._rowid : null };
  });
}

export { setup };

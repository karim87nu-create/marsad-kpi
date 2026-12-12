import { RELEASES } from './extension-releases.js';
import { TUNE } from './tune.js';

const ADDON = 'arabicss-kpi@eldahan.local';
const ORIGIN = 'https://karim87nu-create.github.io/marsad-kpi/releases/';
const KEY = 'firefox_update_rollout';
const FALLBACK = '3.1.73';
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const catalog = new Map(RELEASES.map(({version, sha256, min}) => [version, {
  version, update_link: ORIGIN + 'arabicss-kpi-' + version + '.xpi',
  update_hash: 'sha256:' + sha256, applications: { gecko: { strict_min_version: min } },
}]));
const compare = (a, b) => {
  const aa = a.split('.').map(Number), bb = b.split('.').map(Number);
  return aa[0] - bb[0] || aa[1] - bb[1] || aa[2] - bb[2];
};

export function setup(app) {
  const { db, fail } = app;
  async function read() {
    const row = await db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY);
    if (!row) return { version: FALLBACK, paused: false, changedAt: null };
    try {
      const s = JSON.parse(row.value);
      if (catalog.has(s.version) && typeof s.paused === 'boolean') return s;
    } catch {}
    return { version: FALLBACK, paused: true, changedAt: null };
  }
  const feedPath = '/api/firefox/updates';
  app.route('GET', feedPath, async () => {
    const state = await read();
    // Karim 12-12: with extensionAutoUpdate on, the newest signed release goes out without a manual approval; «paused» still stops everything.
    const newest = [...catalog.keys()].sort(compare).pop(), version = TUNE.extensionAutoUpdate && compare(newest, state.version) > 0 ? newest : state.version;
    return { addons: { [ADDON]: { updates: state.paused ? [] : [catalog.get(version)] } } };
  });
  const managePath = '/api/admin/extension-rollout';
  app.route('GET', managePath, async ctx => {
    await app.requireAdmin(ctx, 'admin');
    const state = await read();
    const cutoff = ctx.now - 24 * 60 * 60000;
    const samples = await db.prepare(`SELECT client_version AS version, MAX(last_seen) AS lastSeen, COUNT(*) AS sessions
      FROM employee_sessions WHERE revoked_at IS NULL AND expires_at > ? AND issued_at >= ? AND last_seen >= ?
      AND client_version IS NOT NULL GROUP BY client_version`).all(ctx.now, cutoff, cutoff);
    const calls = samples.filter(s => VERSION.test(s.version)).sort((a,b) => compare(b.version,a.version));
    return { ...state, auto: !!TUNE.extensionAutoUpdate, releases: [...catalog.values()].sort((a,b) => compare(b.version,a.version)), calls };
  });
  app.route('PUT', managePath, async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const previous = await read(), { version, paused } = ctx.body;
    if (!catalog.has(version) || typeof paused !== 'boolean') fail(400, 'اختار إصدار موقّع من القائمة');
    if (ctx.body.expected !== previous.changedAt) fail(409, 'حدّث الحالة قبل الحفظ، الإعداد اتغير');
    if (paused && version !== previous.version) fail(400, 'الإيقاف يثبّت الإصدار المعتمد الحالي');
    if (compare(version, previous.version) < 0) fail(409, 'فايرفوكس لا يرجع لإصدار أقدم تلقائيًا');
    const state = { version, paused, changedAt: Math.max(ctx.now, (previous.changedAt || 0) + 1) };
    const result = await db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
      WHERE (CASE WHEN json_valid(settings.value) THEN json_extract(settings.value, '$.changedAt') END) IS ?`)
      .run(KEY, JSON.stringify(state), previous.changedAt);
    if (!result.changes) fail(409, 'حدّث الحالة قبل الحفظ، الإعداد اتغير');
    await app.audit('firefox_rollout', null, { actor: who.name, previous, ...state });
    return state;
  }, { limit: 1024 });
}

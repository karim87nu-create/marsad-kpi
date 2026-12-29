import { RULES, businessDay, dayWindow, validDate, addDays, iso, cairoToUtc, cairoParts, parseDate } from './time.js';
import { sha256, randomToken } from './security.js';
import * as A from './arabicss.js';
import { advanceWaitState, unpackWaitState, waitsForDay } from './queue-wait.js';
import { readSheet } from './xlsx-read.js';
import { TUNE } from './tune.js';
import { cleanIvrRows, buildIvrDay, digits, IVR_KINDS } from './ivr-drops.js';
import { cleanAgentRows, buildAgentDay, ownerFinder } from './agent-days.js';
import { cleanFollowItems, buildFollowDay, followCallers } from './follow-days.js';
import { memo } from './memo.js';
import { rawTrace, cleanTrace, summarizeTraces, linkRings, callPaths, hungAfter, busyOf, fullPhone } from './call-traces.js';
import { linkDay } from './link.js';
import { buildUnanswered } from './unanswered.js';
import { summarizeMisses, missCause, lostCalls, callCauses, corroborate } from './call-insights.js';
import { phoneHash } from './call-traces.js';

const TOKEN_MS = 24 * 3600000, REFRESH_MS = 30 * 24 * 3600000;
const LIVE_FRESH_MS = 15000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function setup(app) {
  const { db, fail } = app;

  // ---------- collector credentials (token = "<expiry ms>.<random>") ----------
  async function issueCollector(now) {
    const token = (now + TOKEN_MS) + '.' + randomToken(24), refresh = (now + REFRESH_MS) + '.' + randomToken(24);
    await db.prepare('INSERT INTO collector_tokens (token_hash, refresh_hash, created_at, token_expires_at, refresh_expires_at) VALUES (?,?,?,?,?)')
      .run(sha256(token), sha256(refresh), now, now + TOKEN_MS, now + REFRESH_MS);
    return { token, refreshToken: refresh };
  }
  const collectorByToken = async (token, now) => {
    const row = token && await db.prepare('SELECT * FROM collector_tokens WHERE token_hash = ?').get(sha256(token));
    return row && !row.revoked_at && row.token_expires_at > now ? row : null;
  };
  const requireCollector = async ctx => (await collectorByToken(ctx.header('x-history-token'), ctx.now)) || fail(401, 'collector_token_invalid');

  // ---------- stored day reports (one Arabicss calendar date per report) ----------
  async function storeReport(date, header, rows, { source, verified, expected, now }) {
    const fingerprint = sha256(JSON.stringify([header, rows]));
    const last = await db.prepare('SELECT * FROM history_reports WHERE date = ? ORDER BY imported_at DESC, id DESC LIMIT 1').get(date);
    if (last && last.fingerprint === fingerprint) {
      await db.prepare('UPDATE history_reports SET imported_at = ?, verified_total = MAX(verified_total, ?) WHERE id = ?').run(now, verified ? 1 : 0, last.id);
      return { id: last.id, duplicate: true };
    }
    // A partial upload (e.g. an Excel file of half a day) never replaces a fuller report of the same date.
    if (last && !verified) {
      const had = (await db.prepare('SELECT COUNT(*) n FROM history_calls WHERE report_id = ?').get(last.id)).n;
      if (rows.length < had) fail(409, 'الملف فيه ' + rows.length + ' مكالمة بس، والمحفوظ لنفس اليوم ' + had + ' مكالمة؛ متغيرش');
    }
    // Publish header and calls atomically. Keep previous versions as evidence; readers select the latest.
    const writes = [db.prepare('INSERT INTO history_reports (date, imported_at, source, verified_total, expected_count, header, fingerprint) VALUES (?,?,?,?,?,?,?)')
      .bind(date, now, source, verified ? 1 : 0, expected ?? null, JSON.stringify(header), fingerprint)];
    for (let i = 0; i < rows.length; i += 20) {
      const part = rows.slice(i, i + 20);
      writes.push(db.prepare('INSERT INTO history_calls (report_id,idx,raw) VALUES ' + part.map(() => '((SELECT id FROM history_reports WHERE date=? AND fingerprint=? ORDER BY id DESC LIMIT 1),?,?)').join(','))
        .bind(...part.flatMap((row,k) => [date,fingerprint,i+k,JSON.stringify(row)])));
    }
    const result = await db.batch(writes), id = Number(result[0].lastInsertRowid);
    cache.clear();
    return { id, duplicate: false };
  }

  // ---------- business day assembled from two calendar reports ----------
  const cache = new Map();
  async function dayHistory(date, now) {
    const w = dayWindow(date), dates = [date, addDays(date, 1)];
    const reports = await Promise.all(dates.map(d => db.prepare('SELECT * FROM history_reports WHERE date = ? ORDER BY imported_at DESC, id DESC LIMIT 1').get(d)));
    const key = date + '|' + reports.map(r => r ? r.id + ':' + r.imported_at : '-').join('|');
    if (cache.has(key)) return cache.get(key);
    const records = [];
    const calls = await Promise.all(reports.map(r => r ? db.prepare('SELECT idx, raw FROM history_calls WHERE report_id = ? ORDER BY idx').all(r.id) : []));
    reports.forEach((r, i) => {
      if (!r) return;
      const header = JSON.parse(r.header), map = A.mapHeader(header);
      for (const c of calls[i]) {
        const rec = A.toRecord(JSON.parse(c.raw), map, dates[i], records.length);
        const t = rec.startMs ?? rec.endMs;
        if (t == null ? i === 0 : t >= w.start && t < w.end) records.push({ ...rec, index: records.length, reportId: r.id });
      }
    });
    const missingCalendarDates = dates.filter((d, i) => !reports[i] && (i === 0 || now >= dayWindow(d).start - RULES.businessStartHour * 3600000));
    const s = A.summarize(records);
    const present = reports.filter(Boolean);
    const value = {
      key, records,
      report: present.length ? {
        id: date + ':' + present.map(r => r.id).join('-'), date, importedAt: iso(Math.max(...present.map(r => r.imported_at))),
        verifiedTotal: present.every(r => r.verified_total) && !missingCalendarDates.length, missingCalendarDates, precision: records.some(r => r.precision === 'minute') ? 'minute' : 'second', ...s.report,
      } : null,
      queues: s.queues,
      missed: records.map(r => ({ r, c: A.classify(r) })).filter(x => x.c.abandoned).map(({ r, c }) => ({
        index: r.index, queue: r.queue, queueLabel: A.queueLabel(r.queue), date: r.date, start: r.start, end: r.end, phone: r.phone,
        waitSeconds: r.waitSeconds, classification: c.classification, precision: r.precision })),
    };
    if (cache.size > 16) cache.delete(cache.keys().next().value);
    cache.set(key, value);
    return value;
  }
  app.dayHistory = dayHistory;
  // Karim 12-29: the calendar dates whose call log was never read after they ended (the supervisor's PC was closed, or its connector was linked anew
  // and forgot where it stopped). until = when the date was last read, null = never. The numbers of these days are lower than the truth.
  async function logGaps(from, to, now) {
    const today = cairoDateOf(now), rows = new Map((await db.prepare('SELECT date, MAX(imported_at) t FROM history_reports WHERE date BETWEEN ? AND ? GROUP BY date').all(from, to)).map(r => [r.date, r.t])), out = [];
    for (let d = from, i = 0; d <= to && d < today && i < 70; d = addDays(d, 1), i++) { const t = rows.get(d) ?? null, end = cairoToUtc(...parseDate(addDays(d, 1)), 0); if (t == null || t < end) out.push({ day: d, until: t == null ? null : iso(t) }); }
    return out;
  }
  app.logGaps = logGaps;
  app.route('GET', '/api/log-gaps', async ctx => {
    await app.requireAdmin(ctx);
    const to = validDate(String(ctx.query.to || '')) ? ctx.query.to : businessDay(ctx.now), from = validDate(String(ctx.query.from || '')) && ctx.query.from <= to ? ctx.query.from : to;
    const first = (await db.prepare('SELECT MIN(date) d FROM history_reports').get())?.d;
    return { gaps: first ? await logGaps(from < first ? first : from, to, ctx.now) : [], serverNow: iso(ctx.now) };
  });

  // ---------- live snapshots ----------
  const latestLive = () => db.prepare('SELECT * FROM live_snapshots ORDER BY observed_at DESC, id DESC LIMIT 1').get();
  app.latestLive = latestLive;

  // Karim 12-12: the queues' available / waiting counts as Arabicss shows them. One small row, written only when it changes.
  const cairoDateOf = ms => { const p = cairoParts(ms); return p.year + '-' + String(p.month).padStart(2, '0') + '-' + String(p.day).padStart(2, '0'); };
  let lastQueuesJson = '';
  async function saveQueues(q, now) {
    if (!q || typeof q !== 'object') return;
    const out = {};
    for (const [k, v] of Object.entries(q).slice(0, 20)) if (/^\d{1,8}$/.test(k) && v && typeof v === 'object') out[k] = { a: Math.max(0, Math.round(Number(v.a) || 0)), w: Math.max(0, Math.round(Number(v.w) || 0)), n: Math.max(0, Math.round(Number(v.n) || 0)) };
    const json = JSON.stringify(out);
    if (json === lastQueuesJson) return;
    lastQueuesJson = json;
    await db.prepare('INSERT INTO queue_state (id, data, at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, at = excluded.at').run(json, now);
  }
  async function ingestLive(body, now) {
    const c = body.capture || {}, rows = body.rows;
    if (!UUID.test(String(c.id || '')) || c.kind !== 'native_report_snapshot') fail(400, 'invalid_capture');
    if (!Array.isArray(rows) || rows.length > 2000 || rows.some(r => !Array.isArray(r) || r.length !== 11 || r.some(v => typeof v !== 'string' || v.length > 200))) fail(400, 'invalid_live_snapshot');
    const observed = Date.parse(c.observedAt || '');
    if (c.timeBasis !== 'server-clock-v1' || !Number.isFinite(observed) || observed > now + 5000) fail(400, 'invalid_capture_time');
    const dup = await db.prepare('SELECT * FROM live_snapshots WHERE capture_id = ?').get(c.id);
    if (dup) return { ok: true, duplicate: true, captureId: c.id, observedAt: iso(dup.observed_at), liveAccepted: false, liveReason: 'duplicate' };
    await saveQueues(body.queues, now);
    const prev = await latestLive(), s = A.liveSummary(rows);
    const superseded = prev && prev.observed_at > observed;
    const track = advanceWaitState(superseded ? [] : unpackWaitState(prev), superseded ? null : prev?.observed_at, rows, observed);
    if (superseded) for (const call of track) call.uncertain = true;
    const { waiting } = waitsForDay(track, observed);
    const longest = waiting.reduce((max, x) => Math.max(max, Math.round((observed - x.enteredAt) / 1000)), 0);
    await db.prepare('INSERT OR IGNORE INTO live_snapshots (capture_id, observed_at, received_at, changed, rows, waiting, active, longest_wait, wait_state) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(c.id, observed, now, c.changed ? 1 : 0, JSON.stringify(rows), waiting.length, s.active, longest, JSON.stringify(track));
    const archived = now - observed > LIVE_FRESH_MS;
    return { ok: true, captureId: c.id, observedAt: iso(observed), liveAccepted: !superseded && !archived, archived, liveReason: superseded ? 'superseded' : archived ? 'stale' : 'accepted' };
  }

  // ---------- routes ----------
  app.route('POST', '/api/history', async ctx => {
    if (/spreadsheetml|octet-stream/.test(ctx.type)) return importWorkbook(ctx);
    let b;
    try { b = JSON.parse(new TextDecoder().decode(ctx.raw) || '{}'); } catch { fail(400, 'invalid_json'); }
    if (b.action === 'token') {
      await app.requireAdmin(ctx, 'write');
      return issueCollector(ctx.now);
    }
    if (b.action === 'refresh') {
      const row = await db.prepare('SELECT * FROM collector_tokens WHERE refresh_hash = ?').get(sha256(String(b.refreshToken || '')));
      // Karim 09-11 («انتظار العملاء مش قاري»): a refresh whose answer was lost (a server error, a dropped connection)
      // used to burn the link for good, and the live queue stopped until someone re-linked the connector. The same
      // refresh is accepted again for 10 minutes, and the old one is closed and the new one opened together.
      // The Cloudflare copy (Karim 11-18): a link made on the old server is checked there once, then a new one is issued here.
      if (!row && app.adoptCollector && await app.adoptCollector(String(b.refreshToken || ''))) {
        const token = (ctx.now + TOKEN_MS) + '.' + randomToken(24), refresh = (ctx.now + REFRESH_MS) + '.' + randomToken(24);
        await db.prepare('INSERT INTO collector_tokens (token_hash, refresh_hash, created_at, token_expires_at, refresh_expires_at) VALUES (?,?,?,?,?)')
          .run(sha256(token), sha256(refresh), ctx.now, ctx.now + TOKEN_MS, ctx.now + REFRESH_MS);
        return { token, refreshToken: refresh };
      }
      if (!row || row.refresh_expires_at <= ctx.now || (row.revoked_at && ctx.now - row.revoked_at > 10 * 60000)) fail(401, 'collector_refresh_invalid');
      const token = (ctx.now + TOKEN_MS) + '.' + randomToken(24), refresh = (ctx.now + REFRESH_MS) + '.' + randomToken(24);
      await db.batch([
        db.prepare('UPDATE collector_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?').bind(ctx.now, row.id),
        db.prepare('INSERT INTO collector_tokens (token_hash, refresh_hash, created_at, token_expires_at, refresh_expires_at) VALUES (?,?,?,?,?)')
          .bind(sha256(token), sha256(refresh), ctx.now, ctx.now + TOKEN_MS, ctx.now + REFRESH_MS),
      ]);
      return { token, refreshToken: refresh };
    }
    if (b.action === 'upgrade') {
      const row = await requireCollector(ctx);
      await db.prepare('UPDATE collector_tokens SET revoked_at = ? WHERE id = ?').run(ctx.now, row.id);
      return issueCollector(ctx.now);
    }
    if (b.action === 'revoke') {
      // An explicit unlink is final (the refresh is also expired, so the 10-minute grace above never applies).
      await db.prepare('UPDATE collector_tokens SET revoked_at = COALESCE(revoked_at, ?), refresh_expires_at = ? WHERE refresh_hash = ?').run(ctx.now, ctx.now, sha256(String(b.refreshToken || '')));
      return { ok: true };
    }
    await requireCollector(ctx);
    if (b.action === 'live') return ingestLive(b, ctx.now);
    if (b.action === 'ivr') {
      // Karim 12-11: the voice-menu drops of one calendar date, read from Arabicss «Not Queued» by the supervisor's Firefox.
      if (!validDate(b.date)) fail(400, 'invalid_date');
      const rows = cleanIvrRows(b.rows);
      await db.prepare('INSERT INTO ivr_days (date, data, at) VALUES (?,?,?) ON CONFLICT(date) DO UPDATE SET data = excluded.data, at = excluded.at').run(b.date, JSON.stringify(rows), ctx.now);
      return { ok: true, rows: rows.length };
    }
    if (b.action === 'agents') {
      // Karim 12-12: the business day's logins and breaks, read from Arabicss «Agent Data» by the supervisor's Firefox.
      if (!validDate(b.date)) fail(400, 'invalid_date');
      const data = cleanAgentRows({ sessions: b.sessions, breaks: b.breaks });
      await db.prepare('INSERT INTO agent_days (date, data, at) VALUES (?,?,?) ON CONFLICT(date) DO UPDATE SET data = excluded.data, at = excluded.at').run(b.date, JSON.stringify(data), ctx.now);
      return { ok: true, sessions: data.sessions.length, breaks: data.breaks.length, skipped: data.skipped };
    }
    if (b.action === 'follow') {
      // Karim 12-12: Arabicss's «Missed Follow-up» list for a business day, read by the supervisor's Firefox.
      if (!validDate(b.date)) fail(400, 'invalid_date');
      const items = cleanFollowItems(b.items);
      await db.prepare('INSERT INTO follow_days (date, data, at) VALUES (?,?,?) ON CONFLICT(date) DO UPDATE SET data = excluded.data, at = excluded.at').run(b.date, JSON.stringify(items), ctx.now);
      return { ok: true, items: items.length };
    }
    if (b.action === 'trace_missing') {
      // Which of the day's calls have no stored trace yet (the collector reads only those, newest first).
      if (!validDate(b.date) || !Array.isArray(b.ids)) fail(400, 'invalid_trace');
      const ids = [...new Set(b.ids.map(x => String(x).slice(0, 40)))].slice(0, 3000);
      // Karim 12-12 (the screen map): the day's number as Arabicss lists it, kept to set against Marsad's own count.
      // A calendar date holds two business days' calls: before 09:00 (the day before's tail) and from 09:00 on.
      const am = Number.isInteger(b.am) && b.am >= 0 && b.am <= ids.length ? b.am : 0, pm = ids.length - am;
      await db.prepare('INSERT INTO arabicss_day_counts (day, am, pm, at) VALUES (?,?,?,?) ON CONFLICT(day) DO UPDATE SET am = excluded.am, pm = excluded.pm, at = excluded.at').run(b.date, am, pm, ctx.now);
      const have = new Set((await db.prepare('SELECT uniqueid FROM call_traces WHERE day IN (?, ?)').all(b.date, addDays(b.date, -1))).map(r => r.uniqueid));
      return { ok: true, missing: ids.filter(x => !have.has(x)) };
    }
    if (b.action === 'traces') {
      if (!validDate(b.date) || !Array.isArray(b.items)) fail(400, 'invalid_trace');
      let n = 0; const got = [];
      for (const raw of b.items.slice(0, 100)) {
        const t = cleanTrace(raw); if (!t) continue; got.push(t);
        // The business day of the call itself (a call at 01:00 belongs to the day before), not the calendar date it was read under.
        await db.prepare('INSERT INTO call_traces (uniqueid, day, phone, data, at) VALUES (?,?,?,?,?) ON CONFLICT(uniqueid) DO UPDATE SET data = excluded.data, at = excluded.at').run(t.u, t.at ? businessDay(t.at) : b.date, t.who, JSON.stringify(t), ctx.now); n++; traceVer++;
        const full = rawTrace(raw);
        if (full) await db.prepare('INSERT INTO call_trace_raw (uniqueid, day, data, at) VALUES (?,?,?,?) ON CONFLICT(uniqueid) DO UPDATE SET data = excluded.data, at = excluded.at').run(t.u, t.at ? businessDay(t.at) : b.date, full, ctx.now);
      }
      if (n) await db.prepare("INSERT INTO settings (key, value) VALUES ('call_traces_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(ctx.now)).catch(() => {});
      await hungNews(got, ctx.now).catch(() => {});
      // Old full traces go by themselves (the days to keep are in the operating settings).
      if (n) await db.prepare('DELETE FROM call_trace_raw WHERE day < ?').run(addDays(businessDay(ctx.now), -TUNE.traceRawKeepDays)).catch(() => {});
      return { ok: true, stored: n };
    }
    if (b.action === 'pages') {
      if (!validDate(b.date) || !b.pages || typeof b.pages !== 'object') fail(400, 'invalid_pages');
      let n = 0;
      for (const [view, v] of Object.entries(b.pages).slice(0, 12)) {
        if (!/^[a-z_]{3,20}$/.test(view) || !v || !Array.isArray(v.rows)) continue;
        const data = JSON.stringify({ cols: Array.isArray(v.cols) ? v.cols.slice(0, 40).map(c => String(c).slice(0, 60)) : [], rows: v.rows });
        if (data.length > 400000) continue;
        await db.prepare('INSERT INTO arabicss_pages (day, view, data, at) VALUES (?,?,?,?) ON CONFLICT(day, view) DO UPDATE SET data = excluded.data, at = excluded.at').run(b.date, view, data, ctx.now); n++;
      }
      if (n) await db.prepare('DELETE FROM arabicss_pages WHERE day < ?').run(addDays(businessDay(ctx.now), -TUNE.traceRawKeepDays)).catch(() => {});
      return { ok: true, stored: n };
    }
    if (b.action === 'status') {
      // What the collector PC last saw (its own errors included), for the system page.
      const st = b.state && typeof b.state === 'object' ? b.state : {};
      const clip = v => v == null ? null : String(v).slice(0, 400);
      const value = { receivedAt: iso(ctx.now), version: clip(st.version), recordingsRoot: /^https:\/\/[\w.\-]+(:\d+)?\/[\w\/.\-]*$/.test(String(st.recordingsRoot || '')) ? String(st.recordingsRoot).slice(0, 200) : null, lastHistory: clip(st.lastHistory), historyError: clip(st.historyError), liveError: clip(st.liveError),
        historyDays: Array.isArray(st.historyDays) ? st.historyDays.slice(0, 10).map(clip) : [], lastIvr: clip(st.lastIvr), ivrError: clip(st.ivrError), lastAgents: clip(st.lastAgents), agentsError: clip(st.agentsError), lastFollow: clip(st.lastFollow), followError: clip(st.followError), lastTrace: clip(st.lastTrace), traceError: clip(st.traceError), liveSource: clip(st.liveSource), historySource: clip(st.historySource), newSiteError: clip(st.newSiteError) };
      await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('collector_status', JSON.stringify(value));
      return { ok: true };
    }
    if (!Array.isArray(b.rows) || b.rows.length < 1 || !validDate(b.reportDate)) fail(400, 'invalid_report');
    const [header, ...rows] = b.rows;
    if (!Array.isArray(header) || rows.some(r => !Array.isArray(r) || r.length !== header.length)) fail(400, 'invalid_report');
    if (Number(b.expectedCount) !== rows.length) fail(400, 'report_count_mismatch');
    const stored = await storeReport(b.reportDate, header.map(String), rows.map(r => r.map(v => String(v ?? ''))), { source: 'collector', verified: true, expected: rows.length, now: ctx.now });
    // The dates of the last days it never finished: the supervisor's PC reads them too (its own place is lost when the connector is linked again).
    const missing = b.reportDate === cairoDateOf(ctx.now) ? (await logGaps(addDays(b.reportDate, -5), b.reportDate, ctx.now).catch(() => [])).map(g => g.day) : [];
    return { ok: true, ...stored, ...(missing.length ? { missing } : {}) };
  }, { raw: true, limit: 8 * 1024 * 1024 });

  async function importWorkbook(ctx) {
    await app.requireAdmin(ctx, 'write');
    if (ctx.raw.length > 2.5 * 1024 * 1024) fail(413, 'الملف أكبر من المسموح');
    let values;
    try { values = await readSheet(ctx.raw); } catch { fail(400, 'الملف ليس Excel صالحًا'); }
    if (!values.length) fail(400, 'الملف فارغ');
    const h = values.findIndex(r => r.some(v => /call\s*date/i.test(v)));
    if (h < 0) fail(400, 'لم يتم العثور على عمود Call Date');
    const header = values[h], map = A.mapHeader(header), byDate = new Map();
    for (const r of values.slice(h + 1)) {
      const row = header.map((_, i) => r[i] ?? '');
      const date = A.normalizeDate(row[map.date]);
      if (!date) continue;
      row[map.date] = date;
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push(row);
    }
    if (!byDate.size) fail(400, 'لا توجد صفوف بتاريخ صالح');
    let duplicate = true;
    for (const [date, rows] of byDate) duplicate = (await storeReport(date, header, rows, { source: 'xlsx', verified: false, now: ctx.now })).duplicate && duplicate;
    const first = [...byDate.keys()].sort()[0];
    return { ok: true, date: first, duplicate, dates: [...byDate.keys()].sort() };
  }

  // A day's call traces, read once and shared by every page that needs them (they were read again for each of them), each ring
  // set against the other calls of the same phone. What is returned is shared: never changed by its readers.
  const traceMemo = memo(null, 4); let traceVer = 0;
  const dayTraces = (day, now) => traceMemo(day + '|' + traceVer, day >= businessDay(now) ? 20000 : 180000, now, async () => linkRings((await db.prepare('SELECT data FROM call_traces WHERE day = ?').all(day)).map(r => JSON.parse(r.data))));
  app.dayTraces = dayTraces;
  const heldNames = async (from, to) => { const own = (await db.prepare("SELECT s.extension AS ext, s.employee_id AS eid, e.name AS name, s.work_started_at AS f, COALESCE(s.revoked_at, s.last_seen) AS t FROM employee_sessions s JOIN employees e ON e.id = s.employee_id WHERE s.extension != '' AND s.work_started_at IS NOT NULL AND s.work_started_at < ? AND COALESCE(s.revoked_at, s.last_seen) > ?").all(to, from).catch(() => [])).map(r => ({ ext: r.ext, eid: r.eid, name: r.name, from: r.f, to: r.t })), at = ownerFinder(own), nm = new Map(own.map(r => [r.eid, r.name])); return (ext, ms) => nm.get(at(ext, ms)) || ''; };
  app.heldNames = heldNames;
  // Yesterday's calls in the new terms, for the morning message: who answered and hung up at once, who let it ring, the customers nobody answered after all.
  app.callsDayNotes = async (day, now) => {
    const traces = await dayTraces(day, now); if (!traces.length) return null;
    const w = dayWindow(day), names = await marsadNames(now), held = await heldNames(w.start, w.end), nameAt = (e, at) => held(e, at) || names[e] || e;
    const hung = new Map(), rang = new Map(), open = new Set(), add = (m, n) => m.set(n, (m.get(n) || 0) + 1);
    for (const c of lostCalls(traces, names, { quickSec: TUNE.missQuickSec, hangSec: TUNE.hangSec, nameAt })) {
      if (c.hung) add(hung, c.answeredBy.name || c.answeredBy.ext);
      if (!c.answeredBy && c.cause !== 'afterHours' && c.ph && c.after && !c.after.answeredAt) open.add(c.ph.replace(/\D/g, '').slice(-10));
    }
    for (const t of traces) { const busy = new Set(busyOf(t).map(String)); if (missCause(t, {}) !== 'afterHours') for (const e of new Set((t.path || []).filter(x => x && x.kind === 'ring' && x.action !== 'cutoff' && String(x.ext) !== String(t.ext) && !busy.has(String(x.ext))).map(x => String(x.ext)))) add(rang, nameAt(e, t.at)); }
    const top = m => [...m].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n }));
    return { hung: top(hung), rang: top(rang), lost: open.size };
  };
  // A trace just arrived: the employee answered and hung up at once → told with who and after how long; when that customer is answered by
  // someone later, the reply says so. Only calls of the last 20 minutes (an old day read again says nothing).
  const last10 = v => String(v || '').replace(/\D/g, '').slice(-10);
  async function hungNews(list, now) {
    const recent = list.filter(t => t.at && t.ext && now - t.at < 20 * 60000); if (!recent.length || !(TUNE.hangSec > 0)) return;
    const c = await db.prepare('SELECT rules FROM telegram_config WHERE id = 1').get().catch(() => null);
    let r = {}; try { r = JSON.parse(c?.rules || '{}'); } catch {}
    if (r.agentHung === false) return;
    const open = (await db.prepare("SELECT l.key, l.created_at FROM telegram_log l WHERE l.kind = 'agentHung' AND l.created_at > ? AND l.reply_to IS NULL AND NOT EXISTS (SELECT 1 FROM telegram_log x WHERE x.key = 'resolved:' || l.key)").all(now - 3 * 3600000)).map(x => ({ key: x.key, p: x.key.split(':')[1], at: Number(x.key.split(':')[2]) }));
    if (!open.length && !recent.some(t => hungAfter(t, TUNE.hangSec))) return;
    const at0 = recent.map(t => t.at), held = await heldNames(Math.min(...at0) - 3600000, Math.max(...at0) + 3600000), names = await marsadNames(now), nm = t => held(String(t.ext), t.at) || names[t.ext] || 'تحويلة ' + t.ext;
    const clock = ms => new Date(ms).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const put = (key, text, replyTo) => db.prepare("INSERT OR IGNORE INTO telegram_log (key, kind, employee_id, text, created_at, reply_to) VALUES (?, 'agentHung', NULL, ?, ?, ?)").run(key, text, now, replyTo || null);
    for (const t of recent.sort((a, b) => a.at - b.at)) {
      const p = last10(t.ph);
      if (hungAfter(t, TUNE.hangSec)) {
        const key = 'hung:' + p + ':' + t.at;
        await put(key, '📞 أرابيكس | ⚠️ ' + nm(t) + ' رد على العميل ' + fullPhone(p) + ' وقفل المكالمة بعد ' + t.talk + ' ث\nالساعة ' + clock(t.at) + (t.wait != null ? ' · العميل كان مستني ' + t.wait + ' ث' : '') + '\nاسمعوا التسجيل قبل أي قرار');
        if (p.length >= 8) open.push({ key, p, at: t.at });
      } else if (p.length >= 8) for (const o of open.filter(o => o.p === p && t.at > o.at && !o.done)) {
        o.done = true;
        await put('resolved:' + o.key, '📞 أرابيكس | ✅ العميل ' + fullPhone(p) + ' رجع اتصل ورد عليه ' + nm(t) + ' بعد ' + Math.max(1, Math.round((t.at - o.at) / 60000)) + ' دقيقة', o.key);
      }
    }
  }
  // How each answered call of the day reached the employee: how long it rang, who it rang before him, who hung up.
  app.route('GET', '/api/call-paths', async ctx => {
    await app.requireAdmin(ctx);
    const day = ctx.query.day || businessDay(ctx.now);
    if (!validDate(day)) fail(400, 'تاريخ غير صحيح');
    const w = dayWindow(day), names = await marsadNames(ctx.now), held = await heldNames(w.start, w.end);
    return { day, hangSec: TUNE.hangSec, list: callPaths(await dayTraces(day, ctx.now), (e, at) => held(e, at) || names[e] || '') };
  });

  // Karim 12-11: calls that left the voice menu before a queue, for one business day (the follow-up list and the counts).
  app.route('GET', '/api/ivr-drops', async ctx => {
    await app.requireAdmin(ctx);
    const day = ctx.query.day || businessDay(ctx.now);
    if (!validDate(day)) fail(400, 'تاريخ غير صحيح');
    const dates = [day, addDays(day, 1)];
    const got = await Promise.all(dates.map(d => db.prepare('SELECT data, at FROM ivr_days WHERE date = ?').get(d)));
    const byDate = {}; dates.forEach((d, i) => { byDate[d] = got[i] ? JSON.parse(got[i].data) : []; });
    const h = await dayHistory(day, ctx.now);
    const answered = h.records.filter(r => A.classify(r).answered && r.startMs != null && r.phone).map(r => ({ phone: digits(r.phone), at: r.startMs }));
    const at = got.filter(Boolean).reduce((m, g) => Math.max(m, g.at), 0);
    return { ...buildIvrDay(day, byDate, { minSec: TUNE.ivrMinSec, answered }), kinds: IVR_KINDS, receivedAt: at ? iso(at) : null, serverNow: iso(ctx.now) };
  });

  // Karim 12-12: hours logged in, breaks, net time and the share spent talking, per extension, from Arabicss, set against Marsad's own sessions.
  // Karim 12-12: the missed calls and whether the customer came back (Arabicss's own follow-up list).
  // Karim 12-12: who ended each call, how fast it was answered, who refused it and who was free when it was missed (Arabicss's call traces).
  app.route('GET', '/api/trace-day', async ctx => {
    await app.requireAdmin(ctx);
    const day = ctx.query.day || businessDay(ctx.now);
    if (!validDate(day)) fail(400, 'تاريخ غير صحيح');
    const rows = await dayTraces(day, ctx.now);
    const names = {};
    for (const r of await db.prepare('SELECT data FROM agent_days WHERE date = ?').all(day)) for (const s of (JSON.parse(r.data).sessions || [])) if (s.ext) names[s.ext] = s.name || '';
    await marsadNames(ctx.now, names);
    const w = dayWindow(day);
    const own = (await db.prepare('SELECT s.extension AS ext, s.employee_id AS eid, s.work_started_at AS f, COALESCE(s.revoked_at, s.last_seen) AS t FROM employee_sessions s WHERE s.extension != \'\' AND s.work_started_at IS NOT NULL AND s.work_started_at < ? AND COALESCE(s.revoked_at, s.last_seen) > ?').all(w.end, w.start)).map(r => ({ ext: r.ext, eid: r.eid, from: r.f, to: r.t }));
    return { day, ...summarizeTraces(rows, names, ownerFinder(own), { hangSec: TUNE.hangSec }), hangSec: TUNE.hangSec, serverNow: iso(ctx.now) };
  });

  // Karim 12-12: one line per customer we lost (voice menu, rang out, follow-up board) and whether he got through afterwards.
  app.route('GET', '/api/unanswered-day', async ctx => {
    await app.requireAdmin(ctx);
    const day = ctx.query.day || businessDay(ctx.now);
    if (!validDate(day)) fail(400, 'تاريخ غير صحيح');
    const dates = [day, addDays(day, 1)];
    const ivrRows = await Promise.all(dates.map(d => db.prepare('SELECT data FROM ivr_days WHERE date = ?').get(d)));
    const byDate = {}; dates.forEach((d, i) => { byDate[d] = ivrRows[i] ? JSON.parse(ivrRows[i].data) : []; });
    const h = await dayHistory(day, ctx.now);
    const ph = r => digits(r.phone);
    const answered = h.records.filter(r => A.classify(r).answered && r.startMs != null && r.phone).map(r => ({ phone: ph(r), at: r.startMs }));
    const abandoned = h.records.filter(r => A.classify(r).abandoned && r.phone).map(r => ({ phone: ph(r), at: r.startMs ?? r.endMs }));
    const { numbers: ivr, short } = buildIvrDay(day, byDate, { minSec: TUNE.ivrMinSec, answered });
    const fol = await db.prepare('SELECT data FROM follow_days WHERE date = ?').get(day);
    const follow = fol ? followCallers(day, JSON.parse(fol.data)) : [];
    return { day, ...buildUnanswered({ abandoned, answered, ivr, follow, short }), serverNow: iso(ctx.now) };
  });

  // Karim 12-12: the same customer's calls, online orders, complaints and missed calls, linked by a hash of the phone (no numbers are kept).
  app.route('GET', '/api/link-day', async ctx => {
    await app.requireAdmin(ctx);
    const day = ctx.query.day || businessDay(ctx.now);
    if (!validDate(day)) fail(400, 'تاريخ غير صحيح');
    const traces = await dayTraces(day, ctx.now);
    const names = {};
    for (const r of await db.prepare('SELECT data FROM agent_days WHERE date = ?').all(day)) for (const s of (JSON.parse(r.data).sessions || [])) if (s.ext) names[s.ext] = s.name || '';
    await marsadNames(ctx.now, names);
    const notes = await db.prepare('SELECT source, ref, phone_hash FROM apex_customer_notes WHERE day = ? AND phone_hash IS NOT NULL').all(day).catch(() => []);
    const site = new Map((await db.prepare('SELECT id, status FROM site_orders WHERE day = ?').all(day).catch(() => [])).map(o => [String(o.id), o.status]));
    const tal = new Map((await db.prepare('SELECT id, status FROM talabat_orders WHERE day = ?').all(day).catch(() => [])).map(o => [String(o.id), o.status]));
    const orders = notes.map(n => ({ who: n.phone_hash, source: n.source, ref: n.ref, status: (n.source === 'site' ? site : tal).get(String(n.ref)) || '' }));
    const complaints = await db.prepare('SELECT phone FROM cs_entries WHERE day = ? AND phone IS NOT NULL AND phone != ?').all(day, '').catch(() => []);
    const fol = await db.prepare('SELECT data FROM follow_days WHERE date = ?').get(day);
    const quality = await db.prepare("SELECT phone, pct FROM qa_scores WHERE day = ? AND phone IS NOT NULL AND phone != ''").all(day).catch(() => []);
    const hot = await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(day).catch(() => null);
    const hotline = hot ? Number(((JSON.parse(hot.data).totals || {}).kinds || {}).Hotline) : NaN;
    const rep = (await dayHistory(day, ctx.now)).report;
    const conversion = { hotlineOrders: Number.isFinite(hotline) ? hotline : null, answered: rep ? rep.answered : null, calls: rep ? rep.calls : null };
    const csr = await db.prepare("SELECT value FROM settings WHERE key = 'collector_status'").get().catch(() => null);
    let recordingsRoot = null; try { recordingsRoot = JSON.parse(csr?.value || '{}').recordingsRoot || null; } catch {}
    const lw = dayWindow(day);
    const lown = (await db.prepare("SELECT s.extension AS ext, s.employee_id AS eid, e.name AS name, s.work_started_at AS f, COALESCE(s.revoked_at, s.last_seen) AS t FROM employee_sessions s JOIN employees e ON e.id = s.employee_id WHERE s.extension != '' AND s.work_started_at IS NOT NULL AND s.work_started_at < ? AND COALESCE(s.revoked_at, s.last_seen) > ?").all(lw.end, lw.start).catch(() => [])).map(r => ({ ext: r.ext, eid: r.eid, name: r.name, from: r.f, to: r.t }));
    const lOwner = ownerFinder(lown), lNames = new Map(lown.map(r => [r.eid, r.name]));
    return { day, conversion, recordingsRoot, ...linkDay({ traces, orders, complaints, missed: fol ? JSON.parse(fol.data) : [], quality, names }, { repeatAlert: TUNE.linkRepeatCalls, ownerAt: lOwner, nameAt: (e, at) => lNames.get(lOwner(e, at)) || '' }), serverNow: iso(ctx.now) };
  });

  // Karim 12-12: the stored call traces, read two ways: why calls were missed, and calls caused by order delays.
  app.route('GET', '/api/insights-day', async ctx => {
    await app.requireAdmin(ctx);
    const day = ctx.query.day || businessDay(ctx.now);
    if (!validDate(day)) fail(400, 'تاريخ غير صحيح');
    const traces = await dayTraces(day, ctx.now);
    const ad = await db.prepare('SELECT data FROM agent_days WHERE date = ?').get(day), agentData = ad ? JSON.parse(ad.data) : { sessions: [], breaks: [] };
    const names = {}; for (const x of agentData.sessions || []) if (x.ext) names[x.ext] = x.name || '';
    await marsadNames(ctx.now, names);
    const notes = await db.prepare('SELECT source, ref, phone_hash FROM apex_customer_notes WHERE day = ? AND phone_hash IS NOT NULL').all(day).catch(() => []);
    const site = new Map((await db.prepare('SELECT id, status, created_at, branch, delivered_at FROM site_orders WHERE day = ?').all(day).catch(() => [])).map(o => [String(o.id), o]));
    const tal = new Map((await db.prepare('SELECT id, status, placed_at, store, delivered_at, cancelled_at FROM talabat_orders WHERE day = ?').all(day).catch(() => [])).map(o => [String(o.id), o]));
    const orders = notes.map(n => {
      if (n.source === 'site') { const o = site.get(String(n.ref)); return o && { who: n.phone_hash, createdAt: o.created_at, deliveredAt: o.delivered_at, branch: o.branch, cancelled: /cancel|failed|refund/i.test(o.status || '') }; }
      const o = tal.get(String(n.ref)); return o && { who: n.phone_hash, createdAt: o.placed_at, deliveredAt: o.delivered_at, branch: o.store, cancelled: !!o.cancelled_at || /cancel/i.test(o.status || '') };
    }).filter(Boolean);
    const w = dayWindow(day), roster = await db.prepare('SELECT * FROM roster WHERE day = ?').all(day).catch(() => []);
    const ownRows = (await db.prepare("SELECT s.extension AS ext, s.employee_id AS eid, e.name AS name, s.work_started_at AS f, COALESCE(s.revoked_at, s.last_seen) AS t FROM employee_sessions s JOIN employees e ON e.id = s.employee_id WHERE s.extension != '' AND s.work_started_at IS NOT NULL AND s.work_started_at < ? AND COALESCE(s.revoked_at, s.last_seen) > ?").all(w.end, w.start).catch(() => [])).map(r => ({ ext: r.ext, eid: r.eid, name: r.name, from: r.f, to: r.t }));
    const ownerAt = ownerFinder(ownRows), empName = new Map(ownRows.map(r => [r.eid, r.name])), nameAt = (ext, ms) => empName.get(ownerAt(ext, ms)) || '';
    const msess = (await db.prepare('SELECT work_started_at AS a, last_seen AS l, revoked_at AS r, expires_at AS x FROM employee_sessions WHERE work_started_at IS NOT NULL AND work_started_at < ? AND COALESCE(revoked_at, expires_at) > ?').all(w.end, w.start).catch(() => []))
      .map(x => ({ from: x.a, to: Math.min(x.r || x.x, Math.max(x.l || 0, x.a) + 5 * 60000) }));   // a session counts as present until 5 min after Marsad last heard from it
    return { day, misses: summarizeMisses(traces, { quickSec: TUNE.missQuickSec, hangSec: TUNE.hangSec }), hangSec: TUNE.hangSec, lost: corroborate(lostCalls(traces, names, { quickSec: TUNE.missQuickSec, hangSec: TUNE.hangSec, nameAt }), { day, roster, sessions: msess }), causes: callCauses(traces, orders, { lateMin: TUNE.orderLateMin }), traced: traces.length, serverNow: iso(ctx.now) };
  });

  // Karim 12-12: everything Marsad knows about one customer, found by his phone (hashed on arrival, never stored or returned).
  app.route('GET', '/api/customer-story', async ctx => {
    await app.requireAdmin(ctx);
    const digits = String(ctx.query.phone || '').replace(/\D/g, ''), who = phoneHash(ctx.query.phone);
    if (!who || digits.length < 8) fail(400, 'اكتب رقم موبايل صحيح');
    const last = digits.slice(-8), ev = [];
    const mine = (await db.prepare('SELECT data FROM call_traces WHERE phone = ? ORDER BY day DESC LIMIT 100').all(who)).map(r => JSON.parse(r.data)), names = await marsadNames(ctx.now), times = mine.map(t => t.at).filter(Boolean);
    const held = times.length ? await heldNames(Math.min(...times) - 3600000, Math.max(...times) + 3600000) : () => '';
    for (const t of mine) {
      const nm = e => held(String(e), t.at) || names[e] || e, others = (t.rang || []).filter(e => e !== t.ext).map(nm);
      ev.push({ at: t.at, kind: 'call', text: t.ext ? 'رد عليه ' + nm(t.ext) + (t.wait != null ? ' بعد ' + t.wait + ' ث' : '') + (t.talk != null ? '، والمكالمة ' + (t.talk < 60 ? t.talk + ' ث' : Math.floor(t.talk / 60) + ' د ' + t.talk % 60 + ' ث') : '') + (t.by === 'agent' ? '، الموظف قفل' : t.by === 'caller' ? '، العميل قفل' : '') + (others.length ? ' (رنّت قبله على: ' + others.join('، ') + ')' : '')
        : 'محدش رد عليه' + (t.gave != null ? '، استنى ' + t.gave + ' ث' : '') + (others.length ? '، رنّت على: ' + others.join('، ') : '، ماتوزّعتش على حد') });
    }
    for (const n of await db.prepare('SELECT source, ref, day FROM apex_customer_notes WHERE phone_hash = ? ORDER BY day DESC LIMIT 50').all(who)) {
      const o = n.source === 'site' ? await db.prepare('SELECT status, created_at, delivered_at FROM site_orders WHERE id = ?').get(n.ref) : await db.prepare('SELECT status, placed_at AS created_at, delivered_at, cancelled_at FROM talabat_orders WHERE id = ?').get(n.ref);
      if (o && o.created_at) ev.push({ at: o.created_at, kind: 'order', text: 'أوردر ' + (n.source === 'site' ? 'الموقع' : 'طلبات') + ' (' + (o.status || '—') + ')' + (o.delivered_at ? '' : ' — لسه ماوصلش') });
    }
    for (const c of await db.prepare('SELECT day, platform, complaint, rating, created_at FROM cs_entries WHERE phone LIKE ? ORDER BY day DESC LIMIT 50').all('%' + last).catch(() => []))
      ev.push({ at: c.created_at, kind: 'complaint', text: 'خدمة العملاء (' + c.platform + ')' + (c.complaint ? ': ' + String(c.complaint).slice(0, 120) : '') + (c.rating ? ' — تقييم ' + c.rating : '') });
    for (const q of await db.prepare('SELECT day, pct, employee_name FROM qa_scores WHERE phone LIKE ? ORDER BY day DESC LIMIT 20').all('%' + last).catch(() => []))
      ev.push({ at: dayWindow(q.day).start, kind: 'quality', text: 'تقييم جودة ' + Math.round(q.pct) + '٪ للموظف ' + q.employee_name });
    for (const f of await db.prepare('SELECT date, data FROM follow_days ORDER BY date DESC LIMIT 14').all()) for (const i of JSON.parse(f.data)) if (String(i.caller || '').slice(-8) === last)
      ev.push({ at: i.last || i.entered, kind: 'missed', text: 'فايت في المتابعة (' + (i.status || '') + ')' });
    ev.sort((a, b) => (b.at || 0) - (a.at || 0));
    return { events: ev.slice(0, 150), total: ev.length };
  });

  app.route('GET', '/api/follow-day', async ctx => {
    await app.requireAdmin(ctx);
    const day = ctx.query.day || businessDay(ctx.now);
    if (!validDate(day)) fail(400, 'تاريخ غير صحيح');
    const got = await db.prepare('SELECT data, at FROM follow_days WHERE date = ?').get(day);
    const out = buildFollowDay(day, got ? JSON.parse(got.data) : [], { now: ctx.now, fastSec: TUNE.followFastSec });
    return { ...out, receivedAt: got ? iso(got.at) : null, serverNow: iso(ctx.now) };
  });

  const midnightAfter = day => cairoToUtc(...parseDate(addDays(day, 1)), 0);
  // The day's calls: Arabicss's own list against what Marsad recorded. A gap means calls missing from the collector.
  app.route('GET', '/api/recon-day', async ctx => {
    await app.requireAdmin(ctx);
    const day = ctx.query.day || businessDay(ctx.now);
    if (!validDate(day)) fail(400, 'تاريخ غير صحيح');
    // The business day = the calls from 09:00 of its date + the calls before 09:00 of the next date (once that date has been read).
    const a = await db.prepare('SELECT pm, at FROM arabicss_day_counts WHERE day = ?').get(day), n = await db.prepare('SELECT am, at FROM arabicss_day_counts WHERE day = ?').get(addDays(day, 1));
    if (!a || (!n && day < businessDay(ctx.now))) return { day, known: false };
    const h = await dayHistory(day, ctx.now), midnight = midnightAfter(day);
    // Karim 12-24 («763 ↔ 780» at 00:57): after midnight Arabicss's next date is not read before 09:00, and each count is as old as its
    // reading, while Marsad's log goes on. Only the calls that had started when each part was counted are set against it.
    const arabicss = a.pm + (n ? n.am : 0), started = r => r.startMs ?? r.endMs;
    const marsad = h.records.filter(r => { const t = started(r); return t == null || (t < midnight ? t <= a.at : !!n && t <= n.at); }).length, diff = arabicss - marsad;
    // On the running day the log is some minutes older than the count: the calls of those minutes are not missing (12-29: «313 ↔ 309»). As many as
    // came in the half hour before the log's last pull, by the minutes between them.
    const read = Date.parse(h.report?.importedAt || ''), lag = day === businessDay(ctx.now) && read ? Math.max(0, a.at - read) : 0;
    const between = lag ? Math.ceil(h.records.filter(r => { const t = started(r); return t != null && t > read - 1800000 && t <= read; }).length * lag / 1800000 * 1.5) : 0;
    return { day, known: true, arabicss, marsad, diff, ok: diff <= TUNE.reconTolerance + between && -diff <= TUNE.reconTolerance, tolerance: TUNE.reconTolerance, at: iso(a.at), serverNow: iso(ctx.now) };
  });

  // Queues with callers waiting and nobody available — shown on the live page, on screen only.
  app.route('GET', '/api/queue-state', async ctx => {
    await app.requireAdmin(ctx);
    const got = await db.prepare('SELECT data, at FROM queue_state WHERE id = 1').get();
    if (!got) return { known: false };
    const queues = JSON.parse(got.data), latest = await latestLive(), stale = !latest || ctx.now - latest.observed_at > 30000;
    return { known: true, stale, queues: Object.entries(queues).map(([q, v]) => ({ queue: q, ...v, nobody: v.w > 0 && v.a === 0 })), at: iso(got.at), serverNow: iso(ctx.now) };
  });

  // Karim 12-12: show the Arabic names Marsad uses for people, not Arabicss's English ones: extension → name from the last 60 days of Marsad sessions.
  const marsadNames = async (now, into = {}) => {
    const rows = await db.prepare("SELECT s.extension AS ext, e.name AS name FROM employee_sessions s JOIN employees e ON e.id = s.employee_id WHERE s.extension != '' AND s.issued_at > ? ORDER BY s.issued_at").all(now - 60 * 86400000).catch(() => []);
    for (const r of rows) if (r.ext && r.name) into[String(r.ext)] = r.name;
    return into;
  };
  // One call's full trace as Arabicss gave it (kept for a while apart from the short record), with Marsad's names for the team.
  app.route('GET', '/api/trace-raw', async ctx => {
    await app.requireAdmin(ctx);
    const u = String(ctx.query.u || '').slice(0, 40);
    if (!/^[\d.]+$/.test(u)) fail(400, 'رقم مكالمة غير صحيح');
    const row = await db.prepare('SELECT data FROM call_trace_raw WHERE uniqueid = ?').get(u);
    if (!row) return { found: false };
    const names = await marsadNames(ctx.now);
    let d = {}; try { d = JSON.parse(row.data); } catch {}
    return { found: true, call: d.call || null, steps: d.steps || [], team: (d.team || []).map(t => ({ ...t, name: names[String(t.ext)] || t.name || '' })) };
  });

  // The other Arabicss pages the collector keeps day by day (agent totals, inbound, outbound, softphone, overview, outbound and transfer calls).
  app.route('GET', '/api/arabicss-page', async ctx => {
    await app.requireAdmin(ctx);
    const day = ctx.query.day || businessDay(ctx.now), view = String(ctx.query.view || '');
    if (!validDate(day)) fail(400, 'تاريخ غير صحيح');
    if (!/^[a-z_]{3,20}$/.test(view)) fail(400, 'صفحة غير معروفة');
    const row = await db.prepare('SELECT data, at FROM arabicss_pages WHERE day = ? AND view = ?').get(day, view);
    if (!row) return { found: false, day, view };
    let d = {}; try { d = JSON.parse(row.data); } catch {}
    const names = await marsadNames(ctx.now), byEn = {};
    for (const r of await db.prepare('SELECT data FROM agent_days WHERE date = ?').all(day)) for (const x of (JSON.parse(r.data).sessions || [])) if (x.ext && x.name && names[String(x.ext)]) byEn[String(x.name).trim()] = names[String(x.ext)];
    return { found: true, day, view, cols: d.cols || [], rows: d.rows || [], at: iso(row.at), names, byEn };
  });

  app.route('GET', '/api/agent-day', async ctx => {
    await app.requireAdmin(ctx);
    const day = ctx.query.day || businessDay(ctx.now);
    if (!validDate(day)) fail(400, 'تاريخ غير صحيح');
    const w = dayWindow(day);
    const got = await db.prepare('SELECT data, at FROM agent_days WHERE date = ?').get(day);
    const data = got ? JSON.parse(got.data) : { sessions: [], breaks: [] };
    const h = await dayHistory(day, ctx.now), talk = {}, calls = {};
    const own = (await db.prepare('SELECT s.extension AS ext, s.employee_id AS eid, e.name AS name, s.work_started_at AS f, COALESCE(s.revoked_at, s.last_seen) AS t FROM employee_sessions s JOIN employees e ON e.id = s.employee_id WHERE s.work_started_at IS NOT NULL AND s.work_started_at < ? AND COALESCE(s.revoked_at, s.last_seen) > ?').all(w.end, w.start))
      
      .filter(r => r.ext).map(r => ({ ext: r.ext, eid: r.eid, name: r.name, from: r.f, to: r.t }));
    const ownerAt = ownerFinder(own), empName = new Map(own.map(r => [r.eid, r.name]));
    for (const r of h.records) if (A.classify(r).answered && r.extension) { const k = r.extension + '#' + (ownerAt(r.extension, r.startMs) ?? ''); talk[k] = (talk[k] || 0) + (r.durationSeconds || 0); calls[k] = (calls[k] || 0) + 1; }
    const out = buildAgentDay(day, data, { talk, calls, marsad: own }, { now: ctx.now, breakFlagMin: TUNE.agentBreakFlagMin, openBreakMin: TUNE.agentOpenBreakMin, ownerAt, readAt: got ? got.at : null });
    // Why the numbers may be empty: the collector's own last error for this page's source (Karim 12-12: a silent screen of zeros hid it).
    let sourceError = null;
    if (!got || !out.agents.length) { const cs = await db.prepare("SELECT value FROM settings WHERE key = 'collector_status'").get().catch(() => null); try { sourceError = (cs && JSON.parse(cs.value).agentsError) || null; } catch { sourceError = null; } }
    const arNames = await marsadNames(ctx.now);
    return { ...out, sourceError, agents: out.agents.map(a => ({ ...a, name: (a.employeeId != null && empName.get(a.employeeId)) || arNames[String(a.ext)] || a.name })), receivedAt: got ? iso(got.at) : null, serverNow: iso(ctx.now), breakFlagMin: TUNE.agentBreakFlagMin };
  });

  app.route('GET', '/api/history', async ctx => {
    await app.requireAdmin(ctx);
    const q = ctx.query, today = businessDay(ctx.now), date = q.date || today;
    if (!validDate(date)) fail(400, 'تاريخ غير صحيح');
    const latest = await latestLive();
    const live = latest ? { observedAt: iso(latest.observed_at), stale: ctx.now - latest.observed_at > 30000, records: JSON.parse(latest.rows) } : null;
    // The admin page asks for this every second on the live view: only the live snapshot (as the old server did).
    if (q.live === '1' && q.missedIndex === undefined && q.contexts !== '1' && q.all !== '1')
      return { live, report: null, reports: [], queues: [], missed: [], records: [], liveOnly: true };
    const h = await dayHistory(date, ctx.now);
    const out = {
      report: h.report, queues: h.queues, missed: h.missed,
      live,
    };
    if (q.reportId && h.report && q.reportId !== h.report.id) fail(409, 'وصل سجل أحدث؛ أعد فتح التفاصيل');
    if (q.all === '1') out.records = h.records.map(r => ({ queue: r.queue, accountName: r.accountName, date: r.date, start: r.start, end: r.end,
      durationSeconds: r.durationSeconds, waitSeconds: r.waitSeconds, phone: r.phone, status: r.status, outsideHours: A.classify(r).outside }));
    return out;
  });
}

export { setup };

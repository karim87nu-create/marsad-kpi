// مرصد الأداء — calculation engine. Every number the admin page shows comes from here.
//
// Inputs: employee sessions and the events the connector sent for them, plus the Arabicss call
// history (calls, waits, missed calls) and the live queue.
//
// Rules (see also attendance-rules.js):
// • State over time comes from what Arabicss showed: available, on a call, on break. A state lasts
//   until the next evidence, at most 90 s after the last signal.
// • A shift ends at its logout when the time is known, otherwise at the last real state + 90 s.
// • A call is the connector's call start → end on that employee's extension. A call answered in the
//   Arabicss history but missed by the connector is added to the employee who was working on that
//   extension at that moment (only when exactly one employee was).
// • A missed call is judged against everyone in their shift between the moment the customer entered
//   the queue and the moment they hung up.
// • Totals use operating hours (09:00 → 03:00); the data day runs 09:00 → 09:00.
import { RULES, dayWindow, businessDay, iso, addDays } from './time.js';
import { attendance, mergeBreaks, breakTotals, KNOWN_CLOSE, nextDayLogin, outKind } from './attendance-rules.js';
import * as A from './arabicss.js';
import { shiftWindow } from './perf.js';
import { TUNE } from './tune.js';
import { whyOfEvent, whyOfSilence } from './gap-reason.js';

const GAP_MS = RULES.presenceStaleMs;
const WORK = new Set(['ready', 'on_call', 'break']);
const canonical = id => (String(id ?? '').match(/(?:incoming-q\d+-|outgoing-)?(\d+)$/) || [])[1] || String(id ?? '');
const digits = p => String(p || '').replace(/\D/g, '').slice(-9);
const numeric = x => /^\d{1,10}$/.test(String(x || ''));

// State shown by one event, or null when the event says nothing about the state.
function stateOf(e) {
  switch (e.event_type) {
    case 'heartbeat': return ['ready', 'on_call', 'break', 'unknown', 'logged_in'].includes(e.state) ? e.state : e.state === 'post_call' ? 'ready' : 'unknown';
    case 'session_login': case 'arabicss_login': return 'logged_in';
    case 'break_start': case 'break_observed': return 'break';
    case 'break_end': case 'break_end_unknown': return 'ready';
    case 'agentlinked': case 'call_observed': return 'on_call';
    case 'agentunlinked': case 'call_observed_end': return 'ready';
    default: return null;
  }
}

// Consecutive evidence of the same state (no silence over 90 s) → one span.
function spansOf(session, events) {
  const out = [];
  for (const e of events) {
    const state = stateOf(e);
    if (!state) continue;
    const at = e.occurred_at, last = out.at(-1), why = state === 'unknown' ? whyOfEvent(e) : undefined;
    if (last && last.state === state && last.why === why && at - last.lastEvidence < GAP_MS) last.lastEvidence = at;
    else out.push({ sessionId: String(session.id), employeeId: session.employee_id, extension: e.extension || session.extension, state, started: at, lastEvidence: at, ...(why ? { why } : {}) });
  }
  return out;
}

// Calls from the connector's events, per session.
function callsOf(session, events) {
  const calls = new Map(), order = [];
  const get = (id, e) => { const k = canonical(id); if (!calls.has(k)) { calls.set(k, { callId: k, employeeId: session.employee_id, extension: e.extension, sessionId: session.id, phone: '', queue: '', callType: null, startedAt: null, endedAt: null, durationSeconds: null, complete: false, source: 'connector', startKnown: false }); order.push(k); } return calls.get(k); };
  for (const e of events) {
    if (e.event_type === 'agentlinked' && e.call_id) {
      const c = get(e.call_id, e);
      if (c.startedAt == null) { c.startedAt = e.occurred_at; c.startKnown = true; }
      c.phone ||= e.phone || ''; c.queue ||= e.queue || ''; c.callType ||= e.call_type || null;
    } else if (e.event_type === 'agentunlinked' && e.call_id) {
      const c = get(e.call_id, e);
      c.endedAt = e.occurred_at; c.complete = true;
      c.durationSeconds = Number.isFinite(e.duration_seconds) && e.duration_seconds > 0 ? e.duration_seconds : c.startedAt != null ? Math.round((e.occurred_at - c.startedAt) / 1000) : 0;
      if (c.startedAt == null) c.startedAt = e.occurred_at - c.durationSeconds * 1000;
      c.phone ||= e.phone || ''; c.queue ||= e.queue || ''; c.callType ||= e.call_type || null;
    } else if (e.event_type === 'call_observed' || e.event_type === 'call_observed_end') {
      let p = {}; try { p = JSON.parse(e.payload || '{}'); } catch {}
      const id = p.callId || p.payload?.callId || e.call_id;
      if (!id) continue;
      const c = get(id, e);
      if (e.event_type === 'call_observed') c.startedAt ??= e.occurred_at;   // already running when first seen
      else if (!c.complete) { c.endedAt = e.occurred_at; }
    }
  }
  return order.map(k => calls.get(k)).filter(c => c.startedAt != null);
}

// Half-hour slots of the data day: the Arabicss history's numbers for calls that started in the slot,
// how many employees were (on average) available / on a call / on break, and the queue samples.
const SLOT_MS = 30 * 60000;
function slotsOf(w, records, states, samples) {
  const out = [];
  for (let t = w.start; t < w.end; t += SLOT_MS) {
    const end = t + SLOT_MS;
    const mine = records.filter(r => { const at = r.startMs ?? r.endMs; return at != null && at >= t && at < end; });
    const m = A.summarize(mine).report;
    const share = state => states.reduce((n, s) => {
      if (s.state !== state) return n;
      const a = Math.max(t, Date.parse(s.startedAt)), b = Math.min(end, Date.parse(s.endedAt));
      return b > a ? n + (b - a) : n;
    }, 0) / SLOT_MS;
    const q = samples.filter(x => x.observed_at >= t && x.observed_at < end);
    out.push({ start: iso(t), operating: t < w.operatingEnd, calls: m.calls, answered: m.answered, abandoned: m.abandoned, shortAbandoned: m.shortAbandoned, pendingCalls: m.pendingCalls, sla: m.sla, asa: m.asa,
      ready: Math.round(share('ready') * 10) / 10, onCall: Math.round(share('on_call') * 10) / 10, onBreak: Math.round(share('break') * 10) / 10,
      waitingMax: q.length ? Math.max(...q.map(x => x.waiting)) : null, longestWait: q.length ? Math.max(...q.map(x => x.longest_wait ?? 0)) : null, samples: q.length });
  }
  return out;
}

function setup(app) {
  const { db } = app;
  const cache = new Map();
  const names = async () => new Map((await db.prepare('SELECT id, name, employee_code, active, deleted_at FROM employees').all()).map(e => [e.id, e]));
  // Events of many sessions in one query, grouped by session.
  const bySession = rows => { const m = new Map(); for (const e of rows) { if (!m.has(e.session_id)) m.set(e.session_id, []); m.get(e.session_id).push(e); } return m; };
  // Karim 12-24 (full review; 503 at 17:00–19:30): the open day was worked out from every signal of the day (27,000 rows) on each refresh,
  // and the live view from the last 4 hours (9,000 rows) every 5 seconds. Signals are only ever added, so this copy keeps the ones of
  // the sessions it needs and reads only what is newer. A settled day is not kept here (its result is cached by day()).
  // Every request does its own reads (one that is cut off must not hold the others); what it read is added in one step, never twice.
  const kept = { maxId: null, sessions: new Map() };
  const inOrder = (a, b) => a.occurred_at - b.occurred_at || a.id - b.id;
  async function openEvents(ids) {
    const at = Date.now(), out = new Map();
    if (kept.maxId == null) { const m = (await db.prepare('SELECT MAX(id) m FROM events').get())?.m || 0; kept.maxId ??= m; }
    else if (kept.sessions.size) {
      const fresh = await db.prepare('SELECT * FROM events WHERE id > ? ORDER BY id').all(kept.maxId), unsorted = new Set();
      for (const e of fresh) {
        kept.maxId = Math.max(kept.maxId, e.id);
        const s = kept.sessions.get(e.session_id); if (!s || e.id <= s.lastId) continue;
        if (s.rows.length && inOrder(s.rows.at(-1), e) > 0) unsorted.add(s);
        s.rows.push(e); s.lastId = e.id;
      }
      for (const s of unsorted) s.rows.sort(inOrder);
    }
    const missing = ids.filter(id => !kept.sessions.has(id));
    for (let i = 0; i < missing.length; i += 40) {
      const part = missing.slice(i, i + 40), known = kept.maxId;
      const got = bySession(await db.prepare('SELECT * FROM events WHERE session_id IN (' + part.map(() => '?').join(',') + ') ORDER BY occurred_at, id').all(...part));
      for (const id of part) {
        const rows = got.get(id) || [];
        // Another request moved past newer signals meanwhile: this list may miss them later, so it serves this answer only.
        if (kept.maxId === known && !kept.sessions.has(id)) kept.sessions.set(id, { rows, lastId: rows.reduce((m, e) => Math.max(m, e.id), 0), used: at });
        else if (!kept.sessions.has(id)) out.set(id, rows);
      }
    }
    for (const id of ids) { const s = kept.sessions.get(id); if (s) { s.used = at; out.set(id, s.rows.slice()); } }
    for (const [id, s] of kept.sessions) if (at - s.used > 30 * 60000) kept.sessions.delete(id);
    return out;
  }
  const sessionRow = s => ({ id: String(s.id), employeeId: s.employee_id, extension: s.extension, issuedAt: s.issued_at, lastSeen: s.last_seen, expiresAt: s.expires_at,
    revokedAt: s.revoked_at ?? null, reason: s.revoke_reason || null, workStartedAt: s.work_started_at ?? null });

  // Everything for one data day.
  async function day(date, now = app.now()) {
    const w = dayWindow(date), from = w.start - 12 * 3600000;
    const [ev, ses, h, dec, asg, rost] = await Promise.all([db.prepare('SELECT MAX(id) m FROM events').get(), db.prepare('SELECT MAX(COALESCE(revoked_at, 0)) m, COUNT(*) n FROM employee_sessions').get(), app.dayHistory(date, now),
      db.prepare('SELECT MAX(id) m FROM shift_decisions').get(), db.prepare('SELECT MAX(decided_at) m, COUNT(*) n FROM call_assignments').get(),
      db.prepare('SELECT employee_id, start, end, off FROM roster WHERE day = ?').all(date)]);
    const rosterSig = rost.map(r => r.employee_id + ':' + (r.off ? 'off' : r.start + '-' + r.end)).join(',') + '|' + TUNE.shiftEndAuto + '|' + TUNE.shiftEndGraceMin;
    // Karim 12-05: a day that ended more than 12 hours ago is settled — a new call today must not throw away last week's work
    // (a KPI week plus the week before is 14 days and took 40 s+ because every day was worked out again).
    const settled = now >= w.end + 12 * 3600000;
    const key = (settled ? [date, h.key, dec.m, asg.m, asg.n, rosterSig, 'settled'] : [date, ev.m, ses.m, ses.n, h.key, dec.m, asg.m, asg.n, rosterSig, Math.floor(now / 5000)]).join('|');
    if (cache.has(key)) return cache.get(key);
    const [people, rows, settledEvents, decisions, samples, agentDay] = await Promise.all([names(),
      db.prepare('SELECT * FROM employee_sessions WHERE issued_at < ? AND COALESCE(revoked_at, expires_at) > ? ORDER BY issued_at').all(w.end, from),
      !settled ? null : db.prepare(`SELECT * FROM events WHERE session_id IN (SELECT id FROM employee_sessions WHERE issued_at < ? AND COALESCE(revoked_at, expires_at) > ?) ORDER BY occurred_at, id`).all(w.end, from),
      db.prepare(`SELECT d.* FROM shift_decisions d JOIN employee_sessions s ON s.id = d.session_id WHERE s.issued_at < ? AND COALESCE(s.revoked_at, s.expires_at) > ? ORDER BY d.decided_at`).all(w.end, from),
      db.prepare('SELECT observed_at, waiting, longest_wait FROM live_snapshots WHERE observed_at >= ? AND observed_at < ? ORDER BY observed_at').all(w.start, w.end),
      db.prepare('SELECT data, at FROM agent_days WHERE date = ?').get(date)]);
    const grouped = settled ? bySession(settledEvents) : await openEvents(rows.map(s => s.id));
    const sessions = [], spans = [], calls = [], breakEvents = [], breakStarts = [], logins = [];
    for (const s of rows) {
      const events = grouped.get(s.id) || [], sp = spansOf(s, events);
      const firstWork = sp.find(p => WORK.has(p.state) && p.state !== 'break' && numeric(p.extension));
      sessions.push({ ...sessionRow(s), workStartedAt: firstWork ? firstWork.started : null, extension: firstWork?.extension || s.extension });
      spans.push(...sp);
      calls.push(...callsOf(s, events));
      for (const e of events) {
        if (e.event_type === 'break_end' && e.duration_seconds > 0) breakEvents.push({ employeeId: s.employee_id, extension: e.extension, startedAt: iso(e.occurred_at - e.duration_seconds * 1000), endedAt: iso(e.occurred_at), running: false });
        if (e.event_type === 'break_start' || e.event_type === 'break_observed') {
          let x = {}; try { x = JSON.parse(e.extra || e.payload || '{}'); } catch {}
          breakStarts.push({ employeeId: s.employee_id, at: e.occurred_at, kind: e.event_type === 'break_observed' ? 'observed' : x.breakPolicyKind === 'approved' ? 'extra' : 'regular', allowed: Number(x.breakAllowedSeconds) > 0 ? Number(x.breakAllowedSeconds) : null });
        }
        if (e.event_type === 'session_login' && numeric(e.extension)) logins.push(e);
      }
    }
    const at = attendance(sessions.filter(s => s.issuedAt < w.end), spans, { start: w.start, operatingEnd: w.operatingEnd, end: w.end, now });
    const states = mergeBreaks(at.states, breakEvents.filter(b => Date.parse(b.endedAt) > w.start && Date.parse(b.startedAt) < w.end), w.operatingEnd);
    let agentData = null; try { agentData = agentDay ? JSON.parse(agentDay.data) : null; } catch {}
    for (const s of states) if (s.state === 'unknown' && !s.why) s.why = whyOfSilence(s.extension, Date.parse(s.startedAt), Date.parse(s.endedAt), agentData, agentDay?.at);
    const totals = breakTotals(states);
    // Which break each one was (regular, approved extra, or seen on Arabicss without asking) and what it was allowed.
    const startsOf = new Map(); for (const b of breakStarts) (startsOf.get(b.employeeId) || startsOf.set(b.employeeId, []).get(b.employeeId)).push(b);
    for (const s of states) if (s.state === 'break') {
      const a = Date.parse(s.startedAt), z = Date.parse(s.endedAt), hit = (startsOf.get(s.employeeId) || []).find(b => b.at >= a - GAP_MS && b.at < z);
      if (hit) { s.breakKind = hit.kind; s.allowedSeconds = hit.allowed; }
    }

    // ---- calls of the day (by start time), plus Arabicss history matching ----
    const dayCalls = calls.filter(c => c.startedAt >= w.start && c.startedAt < w.end);
    const assignments = new Map((await db.prepare('SELECT * FROM call_assignments WHERE call_key >= ? AND call_key < ?').all(date, addDays(date, 2))).map(a => [a.call_key, a]));
    const matched = matchHistory(h.records, dayCalls, at.sessions, people, states, assignments);
    const allCalls = [...dayCalls, ...matched.recovered].map(c => ({ ...c, employee: people.get(c.employeeId)?.name || '', outsideHours: c.startedAt >= w.operatingEnd || A.purpose(c.queue) === '0',
      startedAt: iso(c.startedAt), endedAt: iso(c.endedAt) })).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));

    // ---- per employee ----
    const decided = new Map(decisions.map(d => [String(d.session_id), { action: d.action, note: d.note, decidedAt: iso(d.decided_at), decidedBy: d.decided_by }]));
    // Karim 12-13 («ليه مش عارفين مين خلص شيفت»): with no supervisor decision, the shift table says it — a session that ended at or after
    // the employee's shift end (less the grace) is a finished shift; one that ended before it is counted on him. Marked auto, never overrides a decision.
    const shiftOfEmp = new Map(); for (const r of rost) if (!r.off) { const sw = shiftWindow(date, r.start, r.end); if (sw) shiftOfEmp.set(r.employee_id, sw); }
    const autoDecision = s => {
      if (!TUNE.shiftEndAuto || s.running || s.workStartedAt == null) return null;
      const sw = shiftOfEmp.get(s.employeeId); if (!sw) return null;
      // He came back later (another session of his after this one ended): that was a pause, not the end of the shift.
      if (at.sessions.some(x => x.employeeId === s.employeeId && x.id !== s.id && x.workStartedAt != null && x.workStartedAt >= Date.parse(s.observedThrough) && x.workStartedAt < sw.end)) return null;
      const ended = Date.parse(s.observedThrough), hh = new Date(sw.end).toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
      return ended >= sw.end - TUNE.shiftEndGraceMin * 60000
        ? { action: 'exclude', auto: true, note: 'من الجدول: الشيفت بينتهي ' + hh + ' والجلسة خلصت بعده', decidedAt: null, decidedBy: 'الجدول' }
        : { action: 'include', auto: true, note: 'من الجدول: الشيفت بينتهي ' + hh + ' والجلسة خلصت قبله', decidedAt: null, decidedBy: 'الجدول' };
    };
    const daySessions = at.sessions.filter(s => (s.workStartedAt ?? s.issuedAt) < w.end && Date.parse(s.observedThrough) > w.start).map(s => ({ ...s, shiftEnd: shiftOfEmp.get(s.employeeId)?.end ?? null, decision: decided.get(s.id) || autoDecision(s) || null }));
    const ids = new Set([...daySessions.filter(s => s.workStartedAt != null && s.daySeconds > 0).map(s => s.employeeId), ...allCalls.map(c => c.employeeId).filter(Boolean)]);
    const employees = [...ids].map(id => {
      const mine = allCalls.filter(c => c.employeeId === id && !c.outsideHours), done = mine.filter(c => c.complete);
      const st = states.filter(s => s.employeeId === id && !s.outsideHours), sum = k => st.filter(s => s.state === k).reduce((n, s) => n + s.durationSeconds, 0);
      const ses = daySessions.filter(s => s.employeeId === id && s.workStartedAt != null && !nextDayLogin(s.workStartedAt, w));
      const t = totals.find(x => x.employeeId === id) || {};
      const logouts = ses.filter(s => s.revokedAt != null && KNOWN_CLOSE.has(s.reason || '')).map(s => s.revokedAt);
      // Outside the extension: shown for explanation, never part of work time or any other total.
      const out = k => st.filter(s => (s.state === 'offline' || s.state === 'unknown') && (s.outKind || 'gap') === k).reduce((n, s) => n + s.durationSeconds, 0);
      const ready = sum('ready'), onCall = sum('on_call'), brk = t.totalBreakSeconds || 0;
      return { employeeId: id, name: people.get(id)?.name || 'حساب محذوف', calls: mine.length, inbound: mine.filter(c => c.callType === 'incoming').length, outbound: mine.filter(c => c.callType === 'outgoing').length,
        answered: done.length, fromHistory: mine.filter(c => c.source === 'history').length, assignedCalls: mine.filter(c => c.source === 'manual').length, talkSeconds: done.reduce((n, c) => n + c.durationSeconds, 0),
        averageCallSeconds: done.length ? Math.round(done.reduce((n, c) => n + c.durationSeconds, 0) / done.length) : null, longCalls: done.filter(c => c.durationSeconds > RULES.callAlertSeconds).length,
        workSeconds: ready + onCall + brk, readySeconds: ready, callSeconds: onCall, breakSeconds: brk, breakCount: t.breakCount || 0,
        ongoingBreakSeconds: t.ongoingBreakSeconds || 0, gapSeconds: out('gap'), gapWhy: st.filter(s => s.state === 'unknown').reduce((o, s) => { o[s.why || 'silent'] = (o[s.why || 'silent'] || 0) + s.durationSeconds; return o; }, {}), outArabicssSeconds: out('arabicss'), outExtensionSeconds: out('extension'), outBrowserSeconds: out('browser'),
        firstLogin: ses.length ? iso(Math.min(...ses.map(s => s.workStartedAt))) : null, lastLogout: logouts.length ? iso(Math.max(...logouts)) : null };
    }).sort((a, b) => a.name.localeCompare(b.name, 'ar'));

    const out = { date, window: { start: iso(w.start), operatingEnd: iso(w.operatingEnd), end: iso(w.end) }, sessions: daySessions, states, calls: allCalls, employees,
      history: { report: h.report, queues: h.queues, missed: h.missed, attribution: matched.summary, unattributed: matched.unattributed, assigned: matched.assigned }, slots: slotsOf(w, h.records, states, samples), serverNow: iso(now) };
    Object.defineProperty(out, 'raw', { value: { sessions, states, records: h.records } });
    if (cache.size > 12)   // each day holds its signals and calls: 40 of them were three times a copy's memory (12-29)
      cache.delete(cache.keys().next().value);
    cache.set(key, out);
    return out;
  }

  // Arabicss history ↔ connector calls. Answered history calls are matched by phone and time; an
  // answered call the connector did not see goes to the one employee working on that extension then,
  // or to the employee the supervisor assigned it to. The rest are listed with ranked suggestions.
  const callKey = r => [r.date, r.start || '', digits(r.phone), r.queue].join('|');
  function matchHistory(records, calls, sessions, people, states = [], assignments = new Map()) {
    const used = new Set(), recovered = [], unattributed = [], assigned = [];
    let already = 0;
    const toCall = (r, employeeId, t, source) => {
      const end = r.endMs ?? (t + (r.durationSeconds || 0) * 1000);
      return { callId: 'history:' + r.index, employeeId, extension: r.extension, phone: r.phone, queue: r.queue, callType: 'incoming', startedAt: t, endedAt: end,
        durationSeconds: r.durationSeconds ?? Math.round((end - t) / 1000), complete: true, source, startKnown: r.precision === 'second' };
    };
    for (const r of records) {
      if (String(r.status).toLowerCase() !== 'success' || r.startMs == null) continue;
      const tolerance = (r.precision === 'minute' ? 60000 : 0) + ((r.waitSeconds || 0) + 120) * 1000;
      const phone = digits(r.phone);
      const hit = calls.find(c => !used.has(c) && phone && digits(c.phone) === phone && Math.abs(c.startedAt - r.startMs) <= tolerance);
      if (hit) { used.add(hit); already++; continue; }
      const t = r.startMs + (r.waitSeconds || 0) * 1000, key = callKey(r);
      const manual = assignments.get(key);
      if (manual) {
        recovered.push({ ...toCall(r, manual.employee_id, t, 'manual'), assignedBy: manual.decided_by || null });
        assigned.push({ key, index: r.index, time: r.start, at: iso(t), phone: r.phone, extension: r.extension, queue: r.queue, employeeId: manual.employee_id, name: people.get(manual.employee_id)?.name || '', by: manual.decided_by || '', decidedAt: iso(manual.decided_at), note: manual.note || '' });
        continue;
      }
      const owners = r.extension ? sessions.filter(s => s.extension === r.extension && s.workStartedAt != null && s.workStartedAt - 60000 <= t
        && t <= (s.running ? Infinity : Date.parse(s.observedThrough) + GAP_MS)) : [];
      let who = [...new Set(owners.map(s => s.employeeId))];
      // Nobody logged in on the extension at that moment, but the same employee was on it just before and just after.
      if (!who.length && r.extension) {
        const on = sessions.filter(s => s.extension === r.extension && s.workStartedAt != null);
        const before = on.filter(s => Date.parse(s.observedThrough) <= t && t - Date.parse(s.observedThrough) <= 1800000).sort((a, b) => Date.parse(b.observedThrough) - Date.parse(a.observedThrough))[0];
        const after = on.filter(s => s.workStartedAt >= t && s.workStartedAt - t <= 1800000).sort((a, b) => a.workStartedAt - b.workStartedAt)[0];
        if (before && after && before.employeeId === after.employeeId) who = [before.employeeId];
      }
      if (who.length === 1) recovered.push(toCall(r, who[0], t, 'history'));
      else unattributed.push({ key, index: r.index, time: r.start, at: t, phone: r.phone, extension: r.extension, queue: r.queue, owners: who, reason: !r.extension ? 'no_extension' : who.length ? 'several_employees' : 'nobody_on_extension' });
    }
    suggest(unattributed, sessions, states, [...calls, ...recovered], assigned, people);
    for (const u of unattributed) { u.at = iso(u.at); delete u.owners; }
    return { recovered, unattributed, assigned, summary: { alreadySeen: already, recovered: recovered.length, unattributed: unattributed.length, assigned: assigned.length } };
  }

  // Who most likely answered each unattributed call, from what the day shows. Calls on the same extension
  // less than 30 minutes apart form one stretch (usually one person working without signing in), ranked together.
  const span = v => { const lo = Math.min(...v), hi = Math.max(...v); return lo === hi ? lo + ' د' : lo + '–' + hi + ' د'; };
  const reasonText = ([k, v]) => ({ owner: 'كان مسجل على التحويلة دي وقتها', before: 'كان على التحويلة دي قبلها بـ ' + (v.length ? span(v) : ''), after: 'دخل التحويلة دي بعدها بـ ' + (v.length ? span(v) : ''),
    sameDay: 'اشتغل على التحويلة دي النهارده', gap: 'كانت حالته مش واصلة للمرصد وقتها', out: 'كان برّه التحويلة في المرصد وقتها', past: 'اتنسبله ' + Math.max(0, ...v) + ' مكالمة قبل كده على التحويلة دي' })[k];
  function suggest(list, sessions, states, calls, assigned, people) {
    const worked = sessions.filter(s => s.workStartedAt != null);
    const ids = [...new Set(worked.map(s => s.employeeId))];
    const min = ms => Math.round(ms / 60000);
    const scoreOne = (u, id) => {
      const t = u.at, mine = worked.filter(s => s.employeeId === id), reasons = [];
      // Working, on record, on another extension at that very moment, or on a call the connector saw: not them.
      const busy = states.find(x => x.employeeId === id && ['ready', 'on_call', 'break'].includes(x.state) && Date.parse(x.startedAt) <= t && t < Date.parse(x.endedAt) && x.extension !== u.extension);
      if (busy || calls.some(c => c.employeeId === id && c.extension !== u.extension && c.startedAt - 5000 <= t && t <= (c.endedAt ?? c.startedAt) + 5000)) return null;
      let score = 0;
      if (u.owners.includes(id)) { score += 60; reasons.push(['owner']); }
      const onExt = mine.filter(s => s.extension === u.extension);
      const before = onExt.filter(s => Date.parse(s.observedThrough) <= t).sort((a, b) => Date.parse(b.observedThrough) - Date.parse(a.observedThrough))[0];
      const after = onExt.filter(s => s.workStartedAt >= t).sort((a, b) => a.workStartedAt - b.workStartedAt)[0];
      const gb = before ? t - Date.parse(before.observedThrough) : null, ga = after ? after.workStartedAt - t : null;
      if (gb != null && gb <= 7200000) { score += Math.max(10, 50 - min(gb) / 2); reasons.push(['before', min(gb)]); }
      if (ga != null && ga <= 7200000) { score += Math.max(8, 40 - min(ga) / 2); reasons.push(['after', min(ga)]); }
      if (gb != null && ga != null && gb <= 7200000 && ga <= 7200000) score += 30;
      if (!score && onExt.length) { score += 12; reasons.push(['sameDay']); }
      const out = states.find(x => x.employeeId === id && ['offline', 'unknown'].includes(x.state) && Date.parse(x.startedAt) <= t && t < Date.parse(x.endedAt));
      if (out) { score += out.state === 'unknown' ? 15 : 20; reasons.push([out.state === 'unknown' ? 'gap' : 'out']); }
      const past = assigned.filter(a => a.employeeId === id && a.extension === u.extension).length;
      if (past) { score += 25; reasons.push(['past', past]); }
      return score > 0 ? { score, reasons } : null;
    };
    const sorted = [...list].sort((a, b) => a.at - b.at);
    let group = 0;
    for (let i = 0; i < sorted.length; i++) {
      const u = sorted[i], prev = sorted[i - 1];
      u.group = prev && prev.extension && prev.extension === u.extension && u.at - prev.at <= 1800000 ? prev.group : ++group;
    }
    const groups = new Map();
    for (const u of sorted) { if (!groups.has(u.group)) groups.set(u.group, []); groups.get(u.group).push(u); }
    for (const items of groups.values()) {
      const totals = new Map();
      for (const u of items) for (const id of ids) {
        const r = scoreOne(u, id);
        if (r === null) { if (!totals.has(id)) totals.set(id, { score: 0, reasons: new Map(), blocked: 0 }); totals.get(id).blocked++; continue; }
        if (!totals.has(id)) totals.set(id, { score: 0, reasons: new Map(), blocked: 0 });
        const x = totals.get(id); x.score += r.score;
        for (const [k, v] of r.reasons) { if (!x.reasons.has(k)) x.reasons.set(k, []); if (v != null) x.reasons.get(k).push(v); }
      }
      const ranked = [...totals.entries()].filter(([, x]) => x.score > 0 && x.blocked < items.length)
        .map(([id, x]) => ({ employeeId: id, name: people.get(id)?.name || '', score: Math.round(x.score / items.length), reasons: [...x.reasons].map(reasonText).slice(0, 3), conflicts: x.blocked }))
        .sort((a, b) => b.score - a.score).slice(0, 3);
      const top = ranked[0], second = ranked[1];
      const confidence = !top ? 'none' : top.score >= 60 && (!second || top.score >= second.score * 1.6) && !top.conflicts ? 'high' : top.score >= 30 ? 'medium' : 'low';
      for (const u of items) Object.assign(u, { groupSize: items.length, groupKeys: items.map(x => x.key), groupFrom: items[0].time, groupTo: items.at(-1).time, suggestions: ranked, confidence });
    }
  }

  // State of one employee at a moment, from the day's states.
  function stateAt(states, sessions, employeeId, t) {
    const s = states.find(x => x.employeeId === employeeId && x.state !== 'offline' && Date.parse(x.startedAt) <= t && t < Date.parse(x.endedAt));
    if (s) return { state: s.state, since: s.startedAt, extension: s.extension };
    const inShift = sessions.find(x => x.employeeId === employeeId && x.workStartedAt != null && x.workStartedAt <= t && t <= Date.parse(x.observedThrough) + GAP_MS);
    if (inShift) return { state: 'unknown', since: null, extension: inShift.extension };
    const left = sessions.filter(x => x.employeeId === employeeId && x.workStartedAt != null && Date.parse(x.observedThrough) < t).sort((a, b) => Date.parse(b.observedThrough) - Date.parse(a.observedThrough))[0];
    // A supervisor's decision on the end of that shift: still responsible (left early), or the shift really ended.
    // Karim 12-15: a disconnect before the shift end only keeps him responsible until the shift end; after it the shift is over unless a supervisor decided «include» himself (an approved extension).
    const over = left && left.decision?.action === 'include' && left.decision.auto && left.shiftEnd != null && t >= left.shiftEnd;
    if (left) { const kind = outKind(left.reason); return { state: over ? 'shift_ended' : left.decision?.action === 'include' ? 'left_responsible' : left.decision?.action === 'exclude' ? 'shift_ended' : kind === 'gap' ? 'disconnected' : 'out_' + kind, since: left.observedThrough, extension: left.extension }; }
    return { state: 'not_started', since: null, extension: '' };
  }

  // Who could have answered a missed call.
  app.missedContext = async function missedContext(date, index, now = app.now()) {
    const d = await day(date, now), r = d.raw.records[index];
    if (!r || String(r.status).toLowerCase() !== 'abandoned') return null;
    const entry = r.startMs, exit = r.endMs ?? (r.startMs != null && r.waitSeconds != null ? r.startMs + r.waitSeconds * 1000 : null);
    if (entry == null) return { call: r, employees: [], note: 'وقت المكالمة غير موجود في السجل' };
    const slack = r.precision === 'minute' ? 59000 : 0, people = await names();
    const skip = new Set(await Promise.resolve(app.managerIds ? app.managerIds() : []).catch(() => []));   // 12-03: a management user is never listed as «who was available»
    const ids = [...new Set(d.sessions.filter(s => s.workStartedAt != null).map(s => s.employeeId))].filter(id => !skip.has(id));
    const employees = ids.map(id => {
      const a = stateAt(d.states, d.sessions, id, entry), b = stateAt(d.states, d.sessions, id, exit ?? entry);
      const readyDuring = d.states.find(s => s.employeeId === id && s.state === 'ready' && Date.parse(s.startedAt) < (exit ?? entry) + slack && Date.parse(s.endedAt) > entry - slack);
      const changed = slack && d.states.some(s => s.employeeId === id && Date.parse(s.startedAt) > entry - slack && Date.parse(s.startedAt) < entry + slack);
      return { employeeId: id, name: people.get(id)?.name || '', atEntry: a.state, atExit: b.state, extension: a.extension || b.extension, since: a.since,
        sinceSeconds: a.since ? Math.round((entry - Date.parse(a.since)) / 1000) : null, readyDuringWait: !!readyDuring, readyAt: readyDuring ? iso(Math.max(Date.parse(readyDuring.startedAt), entry)) : null, uncertain: !!changed };
    }).filter(e => !['not_started'].includes(e.atEntry) || !['not_started'].includes(e.atExit))
      .sort((x, y) => Number(y.readyDuringWait) - Number(x.readyDuringWait) || x.name.localeCompare(y.name, 'ar'));
    return { call: { index, date: r.date, start: r.start, end: r.end, phone: r.phone, queue: r.queue, queueLabel: A.queueLabel(r.queue), waitSeconds: r.waitSeconds, precision: r.precision,
      enteredAt: iso(entry), leftAt: iso(exit) }, employees, readyCount: employees.filter(e => e.readyDuringWait).length };
  };

  // The team while one customer waited (from entering the queue to leaving it): each worker's state when the customer
  // came in, and who was available at any moment of the wait. Used by the Telegram follow-ups.
  app.waitContext = async function waitContext(entry, exit, now = app.now()) {
    const d = await day(businessDay(entry), now), people = await names();
    const skip = new Set(await Promise.resolve(app.managerIds ? app.managerIds() : []).catch(() => []));
    const ids = [...new Set(d.sessions.filter(s => s.workStartedAt != null).map(s => s.employeeId))].filter(id => !skip.has(id));
    return ids.map(id => {
      const a = stateAt(d.states, d.sessions, id, entry);
      const readyDuring = d.states.some(s => s.employeeId === id && s.state === 'ready' && Date.parse(s.startedAt) < exit && Date.parse(s.endedAt) > entry);
      return { employeeId: id, name: people.get(id)?.name || '', atEntry: a.state, extension: a.extension, readyDuringWait: readyDuring };
    }).filter(e => e.readyDuringWait || !['not_started', 'shift_ended'].includes(e.atEntry)).sort((x, y) => x.name.localeCompare(y.name, 'ar'));
  };

  // The last hours minute by minute, for the "now" screen's pulse bar and time travel: each worker's state per minute
  // (r available, c on a call, b break, u unknown, o out, - not started / ended), the queue per minute, and the missed calls.
  const PULSE_CODE = { ready: 'r', on_call: 'c', break: 'b', unknown: 'u', disconnected: 'u', not_started: '-', shift_ended: '-' };
  app.pulse = async function pulse(now = app.now(), minutes = 180) {
    const date = businessDay(now), w = dayWindow(date), step = 60000;
    const to = Math.floor(Math.min(now, w.end) / step) * step, from = Math.max(w.start, to - (Math.max(10, Math.min(360, minutes)) - 1) * step);
    const [d, people, samples] = await Promise.all([day(date, now), names(),
      db.prepare('SELECT observed_at, waiting, longest_wait FROM live_snapshots WHERE observed_at >= ? AND observed_at <= ? ORDER BY observed_at').all(from, to + step)]);
    // Karim 12-12 «رجوع الدقائق اللي فاتت»: who was ringing in each minute, only from the snapshots that carry a «Ringing» row (a few, not all of them).
    const ringSamples = await db.prepare("SELECT observed_at, rows FROM live_snapshots WHERE observed_at >= ? AND observed_at <= ? AND rows LIKE '%\"Ringing\"%' ORDER BY observed_at LIMIT 3000").all(from, to + step).catch(() => []);
    const ids = [...new Set(d.sessions.filter(s => s.workStartedAt != null).map(s => s.employeeId))];
    const times = []; for (let t = from; t <= to; t += step) times.push(t);
    const people2 = ids.map(id => {
      const st = d.states.filter(s => s.employeeId === id), ses = d.sessions.filter(s => s.employeeId === id);
      return { employeeId: id, name: people.get(id)?.name || '', s: times.map(t => PULSE_CODE[stateAt(st, ses, id, t).state] || 'o').join('') };
    }).filter(p => /[rcbu]/.test(p.s)).sort((x, y) => x.name.localeCompare(y.name, 'ar'));
    const queue = times.map(t => { const q = samples.filter(x => x.observed_at >= t && x.observed_at < t + step); return q.length ? [Math.max(...q.map(x => x.waiting)), Math.max(...q.map(x => x.longest_wait ?? 0))] : null; });
    const missed = d.history.missed.map(m => ({ ...m, at: d.raw.records[m.index]?.startMs ?? null })).filter(m => m.at != null && m.at >= from && m.at < to + step && m.classification === 'counted')
      .map(m => ({ index: m.index, at: iso(m.at), phone: m.phone, queue: m.queueLabel, waitSeconds: m.waitSeconds }));
    const ring = times.map(() => null);
    for (const r of ringSamples) {
      const i = Math.floor((r.observed_at - from) / step); if (i < 0 || i >= ring.length) continue;
      let rows; try { rows = JSON.parse(r.rows); } catch { continue; }
      for (const x of rows) if (String(x[10]).trim() === 'Ringing' && /^\d{1,8}$/.test(String(x[1]))) (ring[i] ||= []).includes(String(x[1])) || ring[i].push(String(x[1]));
    }
    return { date, from: iso(from), step: 60, count: times.length, people: people2, queue, ring, missed, serverNow: iso(now) };
  };

  // Right now: each active employee's state, how long, and the current call.
  // The last 4 hours of a session's events are enough to tell its current state (the admin page asks every second).
  const LIVE_WINDOW_MS = 4 * 3600000;
  app.live = async function live(now = app.now()) {
    const today = businessDay(now), w = dayWindow(today);
    const latestSql = 'SELECT s.*, (SELECT d.action FROM shift_decisions d WHERE d.session_id = s.id ORDER BY d.id DESC LIMIT 1) AS shift_decision FROM employees e JOIN employee_sessions s ON s.id = (SELECT id FROM employee_sessions x WHERE x.employee_id = e.id ORDER BY issued_at DESC, id DESC LIMIT 1)';
    const [people, latest] = await Promise.all([names(), db.prepare(latestSql).all()]);
    // Recent events of today's latest sessions (kept in this copy, only the new ones are read).
    const wanted = latest.filter(s => (s.revoked_at ?? s.expires_at) >= w.start), from = new Map(wanted.map(s => [s.id, Math.max(s.issued_at, now - LIVE_WINDOW_MS)]));
    const recent = new Map([...await openEvents(wanted.map(s => s.id))].map(([id, list]) => [id, list.filter(e => e.occurred_at >= from.get(id))]));
    const out = [];
    for (const [id, e] of people) {
      if (!e.active || e.deleted_at) continue;
      const s = latest.find(x => x.employee_id === id);
      const base = { employeeId: id, name: e.name, extension: s?.extension || '', state: 'no_session', since: null, phone: '', queue: '', callId: '', lastEvidence: null };
      if (!s || (s.revoked_at ?? s.expires_at) < w.start && s.issued_at < w.start) { out.push(base); continue; }
      const open = !s.revoked_at && s.expires_at > now;
      const events = recent.get(s.id) || [], sp = spansOf(s, events), last = sp.at(-1);
      const lastAt = events.length ? events.at(-1).occurred_at : s.issued_at;
      if (!open && s.shift_decision === 'exclude') { out.push({ ...base, state: 'shift_ended', reason: s.revoke_reason || null, since: iso(s.revoked_at ?? s.expires_at), lastEvidence: iso(lastAt) }); continue; }
      if (!open) { const kind = outKind(s.revoke_reason); out.push({ ...base, state: kind === 'gap' ? 'disconnected' : 'logged_out', outKind: kind, reason: s.revoke_reason || null, since: iso(s.revoked_at ?? s.expires_at), lastEvidence: iso(lastAt) }); continue; }
      if (!numeric(s.extension)) { out.push({ ...base, state: 'logged_in', since: iso(s.issued_at), lastEvidence: iso(lastAt) }); continue; }
      if (!last || now - last.lastEvidence >= GAP_MS) { out.push({ ...base, state: 'unknown', why: 'silent', since: iso(last ? last.lastEvidence : s.issued_at), lastEvidence: iso(lastAt) }); continue; }
      // Since when: the start of the uninterrupted run of this state (a break or call keeps its start across short silences).
      let since = last.started;
      for (let i = sp.length - 2; i >= 0 && sp[i].state === last.state && since - sp[i].lastEvidence < GAP_MS * 20 && ['break', 'on_call'].includes(last.state); i--) since = sp[i].started;
      if (last.state === 'unknown') for (let i = sp.length - 2; i >= 0 && sp[i].state === 'unknown' && since - sp[i].lastEvidence < GAP_MS; i--) since = sp[i].started;   // the reason may change; the time without a state goes on
      const call = last.state === 'on_call' ? callsOf(s, events).filter(c => !c.complete).at(-1) : null;
      if (call?.startedAt && call.startedAt < since) since = call.startedAt;
      out.push({ ...base, state: last.state, ...(last.why ? { why: last.why } : {}), since: iso(since), phone: call?.phone || '', queue: call?.queue || '', callId: call?.callId || '', lastEvidence: iso(lastAt) });
    }
    return out;
  };

  // Break allowance for today (2 regular breaks, 30 minutes in total; the first up to 15 + 5 minutes,
  // the second gets what is left). A break seen without a permission counts at least 15 minutes;
  // a supervisor-approved extra break does not use the allowance. No regular break after 03:00.
  app.breakPolicy = async (employeeId, now = app.now()) => (await app.breakLedger(employeeId, now)).policy;
  // The same reading with the breaks one by one and the work around them (break-facts.js).
  app.breakLedger = async function breakLedger(employeeId, now = app.now()) {
    const w = dayWindow(businessDay(now)), until = Math.min(now, w.operatingEnd);
    const [events, perms] = await Promise.all([
      // Only what is used (Karim 09-11, D1 overloaded): the bodies are read for break starts alone.
      db.prepare(`SELECT id, event_type, occurred_at, state, call_id, duration_seconds, CASE WHEN event_type IN ('break_start','break_observed') THEN extra END AS extra,
        CASE WHEN event_type IN ('break_start','break_observed') THEN payload END AS payload
        FROM events WHERE employee_id = ? AND occurred_at >= ? AND occurred_at <= ? ORDER BY occurred_at, id`).all(employeeId, w.start, until),
      db.prepare('SELECT id, request_id FROM break_permissions WHERE employee_id = ? AND request_id IS NOT NULL AND created_at >= ?').all(employeeId, w.start - 3600000)]);
    const approved = new Map(perms.map(p => [p.id, p.request_id]));
    const periods = [];
    let open = null, lastBreakSign = null;
    // A break ends at its recorded end, or at the first sign of work after it (available, a call, a logout),
    // or when the next break starts: a break whose end was never recorded must not run on all day.
    const close = at => { periods.push({ ...open, seconds: Math.max(0, Math.round((at - open.at) / 1000)) }); open = null; };
    for (const e of events) {
      if (e.event_type === 'break_start' || e.event_type === 'break_observed') {
        if (open) close(lastBreakSign ?? e.occurred_at);
        let p = {}; try { p = JSON.parse(e.extra || e.payload || '{}'); } catch {}
        open = { at: e.occurred_at, estimated: e.event_type === 'break_observed', approved: p.breakPolicyKind === 'approved' || approved.has(p.breakPermissionId || p.permissionId),
          requestId: approved.get(p.breakPermissionId || p.permissionId) || null, allowed: Number(p.breakAllowedSeconds) > 0 ? Number(p.breakAllowedSeconds) : null };   // the grace is already in it
      } else if (open && (e.event_type === 'break_end' || e.event_type === 'break_end_unknown' || ['ready', 'on_call', 'logged_in'].includes(stateOf(e)) || KNOWN_CLOSE.has(e.event_type))) close(e.occurred_at);
      else if (open && stateOf(e) === 'break') lastBreakSign = e.occurred_at;
      if (open && (e.event_type === 'break_start' || e.event_type === 'break_observed')) lastBreakSign = e.occurred_at;
    }
    // Still open: running while the connector keeps showing it, otherwise it ended 90 s after the last sign.
    if (open && lastBreakSign != null && until - lastBreakSign > GAP_MS) close(lastBreakSign + GAP_MS);
    if (open) periods.push({ ...open, seconds: Math.round((until - open.at) / 1000), running: true });
    const regular = periods.filter(p => !p.approved).map(p => ({ ...p, seconds: p.estimated ? Math.max(p.seconds, RULES.breakPeriodSeconds) : p.seconds }));
    const used = regular.reduce((n, p) => n + p.seconds, 0), remaining = Math.max(0, RULES.breakBudgetSeconds - used), starts = regular.length;
    const next = starts === 0 ? Math.min(RULES.breakPeriodSeconds + RULES.breakGraceSeconds, remaining) : starts === 1 ? remaining : 0;
    const regularAvailable = now < w.operatingEnd && starts < 2 && next > 0 && !regular.some(p => p.running);
    // Work on the extension between two moments: silences over 90 seconds and breaks are taken out.
    const seen = events.filter(e => stateOf(e) && stateOf(e) !== 'logged_in' && stateOf(e) !== 'unknown'), startedAt = seen.find(e => ['ready', 'on_call'].includes(stateOf(e)))?.occurred_at ?? null;
    const between = (from, to) => {
      let prev = from, out = 0, calls = 0, talk = 0; const ids = new Set(), pause = periods.reduce((n, p) => n + Math.max(0, Math.min(to, p.at + p.seconds * 1000) - Math.max(from, p.at)), 0);
      const inBreak = t => periods.some(p => t >= p.at && t < p.at + p.seconds * 1000);
      for (const e of seen) {
        if (e.occurred_at < from || e.occurred_at > to) continue;
        if (e.occurred_at - prev > GAP_MS && !inBreak(prev)) out += e.occurred_at - prev;
        prev = e.occurred_at;
        if (e.event_type === 'agentunlinked' && e.call_id && !ids.has(canonical(e.call_id))) { ids.add(canonical(e.call_id)); calls++; talk += Number(e.duration_seconds) || 0; }
      }
      if (to - prev > GAP_MS && !inBreak(prev)) out += to - prev;
      return { seconds: Math.max(0, Math.round((to - from - out - pause) / 1000)), out: Math.round(out / 1000), calls, talk: Math.round(talk) };
    };
    const list = periods.map((p, i) => ({ ...p, n: i + 1, kind: p.approved ? 'extra' : p.estimated ? 'observed' : 'regular' }));
    const policy = { startsUsed: starts, usedSeconds: used, remainingSeconds: remaining, nextAllowedSeconds: regularAvailable ? next : 0, secondRemainingSeconds: starts <= 1 ? remaining : 0,
      regularAvailable, requiresApproval: !regularAvailable, graceSeconds: starts === 0 ? RULES.breakGraceSeconds : 0, estimated: regular.some(p => p.estimated), activeRegular: regular.some(p => p.running) };
    return { policy, periods: list, work: { startedAt, between } };
  };

  // Is this session showing "available" right now (fresh evidence)?
  app.sessionReady = async function sessionReady(session, now = app.now()) {
    const sp = spansOf(session, await db.prepare('SELECT * FROM events WHERE session_id = ? AND occurred_at >= ? ORDER BY occurred_at, id').all(session.id, now - 3600000)), last = sp.at(-1);
    return !!last && last.state === 'ready' && now - last.lastEvidence <= 15000;
  };

  app.day = day;
}

export { setup, stateOf, spansOf, callsOf, canonical };

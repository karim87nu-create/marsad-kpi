// Karim 12-12: the employees' logins and breaks as Arabicss itself records them (its «Agent Data» pages), read by the supervisor's
// Firefox, set against what Marsad knows: hours logged in, break time, net time available, the share of it spent talking, and the
// differences between the two systems. Pure functions: the extension sends the pages' rows as text, the server turns them into
// instants (Cairo wall time) and cuts them to the 09:00 business day.
import { cairoToUtc, parseDate, dayWindow } from './time.js';

const MAX_ROWS = 4000;
const text = (v, n = 80) => String(v ?? '').trim().slice(0, n);

// "2026-12-10" + "23:23:08" → ms; a logout/end that is "ongoing" → null; "11/12 02:03:25" (day/month, the next day) → ms.
function stamp(date, value, loginMs) {
  const s = text(value, 40);
  if (!s || /^ongoing$/i.test(s) || s === '—' || s === '-') return null;
  let m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(s), y, mo, d;
  const p = parseDate(date);
  if (!p) return undefined;
  if (m) { [y, mo, d] = p; }
  else if ((m = /^(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})$/.exec(s))) {
    y = p[0]; d = Number(m[1]); mo = Number(m[2]);
    m = [null, m[3], m[4], m[5]];
    if (mo < p[1] - 6) y += 1;   // a session over New Year's night
  } else return undefined;
  const ms = cairoToUtc(y, mo, d, Number(m[1]), Number(m[2]), Number(m[3]));
  // A bare time after a login is on the same day, or the next one if it is earlier than the login.
  return loginMs != null && ms < loginMs && !/\//.test(s) ? ms + 86400000 : ms;
}

// "10h 18m", "31m 58s", "15m", "2s", "0", "—" → seconds (null when it is not a duration)
function durationSeconds(value) {
  const s = text(value, 30);
  if (s === '0' || s === '—' || s === '-' || s === '') return 0;
  let t = 0, any = false;
  for (const [, n, u] of s.matchAll(/(\d+)\s*([dhms])/g)) { t += Number(n) * { d: 86400, h: 3600, m: 60, s: 1 }[u]; any = true; }
  return any ? t : null;
}

function cleanAgentRows({ sessions, breaks }) {
  const out = { sessions: [], breaks: [], skipped: 0 };
  const seen = new Set();
  for (const r of (Array.isArray(sessions) ? sessions : []).slice(0, MAX_ROWS)) {
    // [date, ext, name, login, logout]
    if (!Array.isArray(r) || r.length < 5) { out.skipped++; continue; }
    const [date, ext, name, login, logout] = r.map(v => text(v));
    const a = stamp(date, login), b = stamp(date, logout, a);
    if (!/^\d{2,6}$/.test(ext) || a == null || a === undefined || b === undefined) { out.skipped++; continue; }
    const key = ext + '|' + a; if (seen.has(key)) continue; seen.add(key);
    out.sessions.push({ ext, name, from: a, to: b });
  }
  const seenB = new Set();
  for (const r of (Array.isArray(breaks) ? breaks : []).slice(0, MAX_ROWS)) {
    // [date, ext, name, type, start, end]
    if (!Array.isArray(r) || r.length < 6) { out.skipped++; continue; }
    const [date, ext, name, type, start, end] = r.map(v => text(v));
    const a = stamp(date, start), b = stamp(date, end, a);
    if (!/^\d{2,6}$/.test(ext) || a == null || a === undefined || b === undefined) { out.skipped++; continue; }
    const key = ext + '|' + a; if (seenB.has(key)) continue; seenB.add(key);
    out.breaks.push({ ext, name, type, from: a, to: b });
  }
  return out;
}

const clip = (from, to, w, now) => {
  const a = Math.max(from, w.start), b = Math.min(to == null ? now : to, w.end, now);
  return b > a ? Math.round((b - a) / 1000) : 0;   // seconds
};

// One business day. data = cleanAgentRows output; talk = {ext: seconds on answered calls}; calls = {ext: answered calls};
// marsad = [{ext, name, from, to}] work sessions in Marsad (ms); opts = {now, breakFlagMin, openBreakMin}
// Karim 12-15: several people log in on the same Arabicss extension at different times (4338 was Zeinab in the morning and Yassin later), so Arabicss's
// numbers are split by WHO held the extension at that moment, read from Marsad's own sessions on it. No match → the numbers stay on the bare extension.
function ownerFinder(own = []) {
  const by = new Map(); for (const r of own) { const k = String(r.ext); (by.get(k) || by.set(k, []).get(k)).push(r); }
  return (ext, ms) => {
    const list = by.get(String(ext)); if (!list || ms == null) return null;
    if (new Set(list.map(r => r.eid)).size === 1) return list[0].eid;
    const SLACK = 5 * 60000, inside = list.filter(r => r.from - SLACK <= ms && ms <= (r.to ?? Infinity) + SLACK).sort((a, b) => b.from - a.from)[0];
    if (inside) return inside.eid;
    return list.map(r => ({ r, d: ms < r.from ? r.from - ms : ms - (r.to ?? r.from) })).sort((a, b) => a.d - b.d)[0].r.eid;
  };
}
function buildAgentDay(day, data, { talk = {}, calls = {}, marsad = [] } = {}, { now = Date.now(), breakFlagMin = 90, openBreakMin = 180, ownerAt = () => null, readAt = null } = {}) {
  // A login or break still open in the last reading is known open until that reading, not until now (Karim 12-29: «لسه داخل 21 ساعة»).
  const seen = Math.min(now, readAt ?? now);
  const w = dayWindow(day), by = new Map();
  const row = (ext, eid) => { const key = ext + '#' + (eid ?? ''); if (!by.has(key)) by.set(key, { key, ext, eid: eid ?? null, name: '', workSec: 0, breakSec: 0, longestBreakSec: 0, breaks: 0, openBreak: false, logins: 0, stillIn: false, marsadSec: 0, first: null, last: null }); return by.get(key); };
  for (const s of data.sessions) {
    const sec = clip(s.from, s.to, w, seen); if (!sec) continue;
    const r = row(s.ext, ownerAt(s.ext, s.from)); r.name = r.name || s.name; r.workSec += sec; r.logins++;
    r.first = r.first == null ? Math.max(s.from, w.start) : Math.min(r.first, Math.max(s.from, w.start));
    const end = Math.min(s.to == null ? seen : s.to, w.end, seen); r.last = r.last == null ? end : Math.max(r.last, end);
    if (s.to == null) r.stillIn = true;
  }
  for (const b of data.breaks) {
    const sec = clip(b.from, b.to, w, seen); if (!sec) continue;
    const r = row(b.ext, ownerAt(b.ext, b.from)); r.name = r.name || b.name; r.breakSec += sec; r.breaks++; r.longestBreakSec = Math.max(r.longestBreakSec, sec);
    if (b.to == null && sec >= openBreakMin * 60) r.openBreak = true;
  }
  for (const s of marsad) {
    const sec = clip(s.from, s.to, w, now); if (!sec) continue;
    const r = row(String(s.ext), s.eid ?? null); r.name = r.name || s.name; r.marsadSec += sec;
    // Set against Arabicss only up to its last reading: what Marsad saw after it is not a difference between them.
    const same = clip(s.from, s.to, w, seen); r.marsadSame = (r.marsadSame || 0) + same; if (same) r.marsadSeen = true;
  }
  const agents = [...by.values()].map(r => {
    const net = Math.max(0, r.workSec - r.breakSec), talkSec = talk[r.key] ?? talk[r.ext] ?? 0;
    const flags = [];
    if (r.openBreak) flags.push('openBreak');
    else if (r.longestBreakSec >= breakFlagMin * 60) flags.push('longBreak');
    if (r.workSec && !r.marsadSec) flags.push('arabicssOnly');
    if (!r.workSec && r.marsadSeen) flags.push('marsadOnly');
    if (r.workSec && r.marsadSeen && Math.abs(r.workSec - r.marsadSame) > 30 * 60) flags.push('hoursDiffer');
    return { key: r.key, ext: r.ext, employeeId: r.eid, name: r.name, logins: r.logins, stillIn: r.stillIn, workSec: r.workSec, breakSec: r.breakSec, breaks: r.breaks, longestBreakSec: r.longestBreakSec,
      netSec: net, talkSec, calls: calls[r.key] ?? calls[r.ext] ?? 0, occupancy: net ? Math.min(1, talkSec / net) : null, marsadSec: r.marsadSec, first: r.first, last: r.last, flags };
  }).sort((a, b) => a.ext.localeCompare(b.ext) || (a.first ?? 0) - (b.first ?? 0));
  const sum = f => agents.reduce((n, a) => n + a[f], 0), net = sum('netSec');
  return { day, agents, totals: { workSec: sum('workSec'), breakSec: sum('breakSec'), netSec: net, talkSec: sum('talkSec'), occupancy: net ? Math.min(1, sum('talkSec') / net) : null, flagged: agents.filter(a => a.flags.length).length } };
}

const validAgentDate = d => !!parseDate(d);
export { ownerFinder, cleanAgentRows, buildAgentDay, stamp, durationSeconds, validAgentDate, MAX_ROWS };

// ملف قرار البريك (Karim 12-22: «عايز اعرف اللي طلب بريك بعد قد إيه شغل، وده البريك الكام، واللي فات كان قد إيه، وفاضل قد إيه»):
// everything a supervisor needs to accept or refuse a break request, in one small object. It is worked out when the
// request is made and again when it is decided, and kept with the request (break_requests.facts), so the record shows
// what was known at the time and reading the log costs nothing. Only a request still waiting is worked out live.
import { businessDay, dayWindow, iso } from './time.js';
import { shiftWindow } from './perf.js';
import { TUNE } from './tune.js';
import { unpackWaitState, waitsForDay } from './queue-wait.js';

const TEAM_MS = 10000, LIVE_MS = 15000, KEEP_BREAKS = 12;

function setup(app) {
  const { db } = app;
  // The team is the same for every waiting request: read once in 10 seconds.
  let team = null;
  async function teamNow(now) {
    if (team && now >= team.at && now - team.at < TEAM_MS) return team.v;
    const [people, snap] = await Promise.all([app.live(now), app.latestLive()]);
    const fresh = snap && now - snap.observed_at <= 30000, w = fresh ? waitsForDay(unpackWaitState(snap), now).waiting : null;
    const v = { people, waiting: w ? w.length : null, longestWait: w ? Math.max(0, ...w.map(r => r.enteredAt == null ? 0 : Math.round((now - r.enteredAt) / 1000))) : null };
    team = { at: now, v };
    return v;
  }

  async function facts(employeeId, now, minutes) {
    const day = businessDay(now), w = dayWindow(day);
    const [ledger, t, shift, week] = await Promise.all([app.breakLedger(employeeId, now), teamNow(now),
      db.prepare('SELECT start, end, off FROM roster WHERE employee_id = ? AND day = ?').get(employeeId, day),
      db.prepare('SELECT status, created_at FROM break_requests WHERE employee_id = ? AND created_at >= ?').all(employeeId, w.start - 6 * 86400000)]);
    const { policy, periods, work } = ledger;
    const last = periods.at(-1) || null, sinceAt = last ? (last.running ? null : last.at + last.seconds * 1000) : work.startedAt;
    const sum = kind => periods.filter(p => p.kind === kind).reduce((n, p) => n + p.seconds, 0);
    const total = periods.reduce((n, p) => n + p.seconds, 0), window = shift && !shift.off ? shiftWindow(day, shift.start, shift.end) : null;
    const me = t.people.find(p => p.employeeId === employeeId), ready = t.people.filter(p => p.state === 'ready').length;
    const onBreak = t.people.filter(p => p.state === 'break' && p.employeeId !== employeeId);
    const after = sinceAt == null ? null : work.between(sinceAt, now), whole = work.startedAt == null ? null : work.between(work.startedAt, now);
    const older = week.filter(r => r.created_at < w.start), today = week.filter(r => r.created_at >= w.start), of = (list, ...st) => list.filter(r => st.includes(r.status)).length;
    const f = {
      at: iso(now), number: periods.length + 1, startedAt: iso(work.startedAt), state: me?.state || null,
      // Work = the time on the extension: breaks and the time outside it are taken out.
      workSeconds: whole?.seconds ?? null, calls: whole?.calls ?? null, talkSeconds: whole?.talk ?? null, outSeconds: whole?.out ?? null,
      since: after ? { from: iso(sinceAt), afterBreak: !!last, seconds: after.seconds, calls: after.calls } : null,
      breaks: periods.slice(-KEEP_BREAKS).map(p => ({ n: p.n, kind: p.kind, from: iso(p.at), seconds: p.seconds, allowed: p.allowed, running: !!p.running, estimated: !!p.estimated })),
      totalSeconds: total, regularSeconds: policy.usedSeconds, remainingSeconds: policy.remainingSeconds, extraSeconds: sum('extra'), regularUsed: policy.startsUsed,
      requestedSeconds: minutes * 60, totalAfterSeconds: total + minutes * 60,
      shift: window ? { start: iso(window.start), end: iso(window.end), leftSeconds: Math.max(0, Math.round((window.end - now) / 1000)), lateSeconds: work.startedAt ? Math.max(0, Math.round((work.startedAt - window.start) / 1000)) : null } : null,
      team: { ready, readyAfter: Math.max(0, ready - (me?.state === 'ready' ? 1 : 0)), onCall: t.people.filter(p => p.state === 'on_call').length,
        onBreak: onBreak.map(p => ({ name: p.name, since: p.since })), waiting: t.waiting, longestWait: t.longestWait },
      requests: { today: today.length, approved: of(today, 'approved', 'starting', 'completed'), rejected: of(today, 'rejected'), week: older.length, weekApproved: of(older, 'approved', 'starting', 'completed') },
    };
    // Points to look at (not a verdict): the limits are set in «إعدادات التشغيل».
    f.flags = [f.team.readyAfter < TUNE.breakMinReady && 'team', f.team.waiting > 0 && 'waiting', f.since?.afterBreak && f.since.seconds < TUNE.breakMinGapMin * 60 && 'soon',
      f.shift && f.shift.leftSeconds < TUNE.breakShiftEndMin * 60 && 'shiftEnd', f.breaks.some(b => b.allowed && b.seconds > b.allowed + 60) && 'over'].filter(Boolean);
    return f;
  }
  // Never in the way of the request itself: without the facts the request still goes through.
  app.breakFacts = (employeeId, now, minutes) => facts(employeeId, now, minutes).catch(() => null);

  const live = new Map();
  app.breakFactsLive = async (r, now) => {
    const c = live.get(r.id);
    if (c && now >= c.at && now - c.at < LIVE_MS) return c.v;
    const v = await app.breakFacts(r.employee_id, now, r.requested_minutes);
    if (live.size > 100) live.clear();
    if (v) live.set(r.id, { at: now, v });
    return v;
  };
}

const span = s => { s = Math.max(0, Math.round(Number(s) || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? h + ' س' + (m ? ' ' + m + ' د' : '') : m ? m + ' د' : s + ' ث'; };
const clock = v => new Date(v).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' });
// The same facts in a few lines, for the supervisors' Telegram group.
function factsText(f) {
  if (!f) return '';
  const lines = [], s = f.since;
  lines.push('• البريك رقم ' + f.number + (s ? ' — بعد شغل ' + span(s.seconds) + (s.afterBreak ? ' من آخر بريك' : ' من بداية الشيفت') + ' (' + s.calls + ' مكالمة)' : ''));
  if (f.breaks.length) lines.push('• اللي فات: ' + f.breaks.map(b => (b.kind === 'extra' ? 'إضافي ' : '') + span(b.seconds)).join('، ') + ' — الإجمالي ' + span(f.totalSeconds) + ' · فاضل من الـ30: ' + span(f.remainingSeconds));
  if (f.shift) lines.push('• الشيفت بينتهي ' + clock(f.shift.end) + ' (فاضل ' + span(f.shift.leftSeconds) + ')');
  lines.push('• الفريق: متاح ' + f.team.ready + ' · في مكالمة ' + f.team.onCall + ' · في بريك ' + f.team.onBreak.length + (f.team.waiting == null ? '' : ' · عملاء منتظرين ' + f.team.waiting));
  return lines.join('\n');
}

export { setup, factsText };

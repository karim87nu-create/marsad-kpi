// Karim 12-12: what the stored call traces and their links say — why calls were missed, how many agents each half hour needs, which
// calls an online order's delay caused, one customer's whole story, and which calls are worth a quality review. Pure functions.
import { phoneHash } from './call-traces.js';

export const MISS_CAUSES = {
  quick: 'العميل قفل بسرعة', nobody: 'مفيش موظف داخل', freeNotRung: 'موظف متاح والمكالمة ماتوزّعتش عليه', ringedNoAnswer: 'رنّ على موظف ومردّش',
  busy: 'كل الموظفين على مكالمات', breaks: 'الموظفين على بريك والطابور مستني', other: 'سبب غير واضح',
};
export function missCause(t, { quickSec = 10 } = {}) {
  const s = t.team || {}, loggedIn = (s.available || 0) + (s.onCall || 0) + (s.onBreak || 0) + (s.other || 0);
  if (t.gave != null && t.gave <= quickSec) return 'quick';
  if (loggedIn === 0) return 'nobody';
  if ((t.rang || []).length) return 'ringedNoAnswer';
  if ((s.available || 0) > 0) return 'freeNotRung';
  if ((s.onBreak || 0) > 0 && !(s.onCall || 0)) return 'breaks';
  if ((s.onCall || 0) > 0) return 'busy';
  return 'other';
}
export function summarizeMisses(traces, opts = {}) {
  const missed = traces.filter(t => t && !t.ext && t.by !== 'agent'), causes = {}, byHour = {};
  for (const t of missed) {
    const c = missCause(t, opts); causes[c] = (causes[c] || 0) + 1;
    if (t.at) { const h = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' }).format(new Date(t.at)); (byHour[h] = byHour[h] || {})[c] = (byHour[h][c] || 0) + 1; }
  }
  const list = Object.entries(causes).map(([k, n]) => ({ key: k, label: MISS_CAUSES[k], n, pct: missed.length ? Math.round(100 * n / missed.length) : 0, real: k !== 'quick' })).sort((a, b) => b.n - a.n);
  return { missed: missed.length, causes: list, byHour: Object.entries(byHour).sort().map(([h, c]) => ({ hour: Number(h), ...c })) };
}

// Erlang C: the least agents for `calls` arriving in `slotSec` (average talk `aht` seconds) so that `pct`% are answered within `target` seconds.
export function agentsNeeded(calls, aht, { slotSec = 1800, target = 20, pct = 80, maxOcc = 85 } = {}) {
  if (!(calls > 0) || !(aht > 0)) return 0;
  const a = calls * aht / slotSec;   // offered load in erlangs
  for (let n = Math.max(1, Math.ceil(a)); n < 200; n++) {
    if (a >= n) continue;
    let term = 1, sum = 1;
    for (let k = 1; k < n; k++) { term *= a / k; sum += term; }
    term *= a / n;
    const top = term * n / (n - a), pw = top / (sum + top), sl = 1 - pw * Math.exp(-(n - a) * target / aht);
    if (sl * 100 >= pct && a / n * 100 <= maxOcc) return n;
  }
  return 200;
}
// records: the day's call records (startMs, durationSeconds, status); sessions/breaks: from agent_days (ms ranges). One row per half hour.
export function staffing({ records, sessions, breaks, from, to }, opts = {}) {
  const slotMs = 1800000, rows = [];
  const talk = records.filter(r => /^success$/i.test(r.status) && r.durationSeconds > 0), aht = talk.length ? talk.reduce((s, r) => s + r.durationSeconds, 0) / talk.length : 0;
  for (let t = from; t < to; t += slotMs) {
    const calls = records.filter(r => r.startMs != null && r.startMs >= t && r.startMs < t + slotMs).length;
    let have = 0;
    for (const s of sessions) { const a = Math.max(s.from, t), b = Math.min(s.to ?? t + slotMs, t + slotMs); if (b > a) have += (b - a) / slotMs; }
    for (const s of breaks) { const a = Math.max(s.from, t), b = Math.min(s.to ?? t + slotMs, t + slotMs); if (b > a) have -= (b - a) / slotMs; }
    rows.push({ at: t, calls, need: agentsNeeded(calls, aht, opts), have: Math.max(0, Math.round(have * 10) / 10) });
  }
  return { aht: Math.round(aht), slots: rows.filter(r => r.calls || r.have) };
}

// orders: [{ who, source, ref, branch, createdAt, deliveredAt, cancelled }] — which stage was each customer's order in when he called?
export function callCauses(traces, orders, { lateMin = 60 } = {}) {
  const by = new Map();
  for (const o of orders) if (o.who) (by.get(o.who) || by.set(o.who, []).get(o.who)).push(o);
  const out = { late: 0, cancelled: 0, afterDelivery: 0, normal: 0, branches: {} };
  for (const t of traces) {
    const list = t && t.who && by.get(t.who); if (!list || !t.at) continue;
    const o = list.slice().sort((a, b) => Math.abs((a.createdAt || 0) - t.at) - Math.abs((b.createdAt || 0) - t.at))[0];
    if (!o.createdAt || t.at < o.createdAt) continue;
    const kind = o.cancelled ? 'cancelled' : o.deliveredAt && o.deliveredAt <= t.at ? 'afterDelivery' : t.at - o.createdAt > lateMin * 60000 ? 'late' : 'normal';
    out[kind]++;
    const b = o.branch || 'غير محدد'; const e = out.branches[b] || (out.branches[b] = { branch: b, late: 0, cancelled: 0, afterDelivery: 0, normal: 0 }); e[kind]++;
  }
  return { ...out, branches: Object.values(out.branches).sort((a, b) => (b.late + b.cancelled) - (a.late + a.cancelled)) };
}

// Calls worth a quality review, most worrying first.
export function qaPicks(traces, { complaintWho = new Set(), shortTalk = 20, slowRing = 15, count = 15, names = {} } = {}) {
  const byCust = new Map();
  for (const t of traces) if (t && t.who) (byCust.get(t.who) || byCust.set(t.who, []).get(t.who)).push(t);
  const picks = [];
  for (const t of traces) {
    if (!t || !t.ext) continue;
    const why = [];
    if (t.by === 'agent' && t.talk != null && t.talk < shortTalk) why.push('الموظف قفل المكالمة بعد ' + t.talk + ' ثانية');
    if (t.by === 'agent' && t.talk == null) why.push('الموظف قفل المكالمة');
    const again = (byCust.get(t.who) || []).some(x => x !== t && x.at > t.at && x.at - t.at < 7200000);
    if (again) why.push('العميل كرّر الاتصال بعدها');
    if (complaintWho.has(t.who)) why.push('العميل عنده شكوى');
    if (t.ringMs != null && t.ringMs / 1000 >= slowRing) why.push('رنّ ' + Math.round(t.ringMs / 1000) + ' ثانية قبل الرد');
    if (t.refused || t.declined) why.push('اتعرضت على موظف قبله ورفض');
    if (why.length) picks.push({ u: t.u, at: t.at, ext: t.ext, name: names[t.ext] || t.ext, talk: t.talk, why, score: why.length * 10 + (again ? 5 : 0) + (complaintWho.has(t.who) ? 8 : 0) });
  }
  return picks.sort((a, b) => b.score - a.score || (b.at || 0) - (a.at || 0)).slice(0, count);
}

export { phoneHash };

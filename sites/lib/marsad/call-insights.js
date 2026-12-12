// Karim 12-12: what the stored call traces say — why calls were missed and which calls an online order's delay caused. (Agents needed per
// half hour is forecast.js's job, and calls to review is qa.js's: not repeated here.) Pure functions.
import { phoneHash } from './call-traces.js';
import { isOperating } from './time.js';

export const MISS_CAUSES = {
  afterHours: 'برّه ساعات الشغل', quick: 'العميل قفل بسرعة', nobody: 'جوه ساعات الشغل ومفيش موظف مسجّل دخول على الطابور', freeNotRung: 'موظف متاح والمكالمة ماتوزّعتش عليه', refused: 'موظف رفض المكالمة', ringedNoAnswer: 'رنّ على موظف ومردّش',
  busy: 'كل الموظفين على مكالمات', breaks: 'الموظفين على بريك والطابور مستني', other: 'سبب غير واضح',
};
export function missCause(t, { quickSec = 10 } = {}) {
  const s = t.team || {}, loggedIn = (s.available || 0) + (s.onCall || 0) + (s.onBreak || 0) + (s.other || 0);
  if (t.at && !isOperating(t.at)) return 'afterHours';   // Karim 12-12: «مفيش موظف داخل» at 4 AM is just closing time
  if (t.gave != null && t.gave <= quickSec) return 'quick';
  if (loggedIn === 0) return 'nobody';
  if ((t.refused || 0) + (t.declined || 0) > 0) return 'refused';
  if ((t.rang || []).length) return 'ringedNoAnswer';
  if ((s.available || 0) > 0) return 'freeNotRung';
  if ((s.onBreak || 0) > 0 && !(s.onCall || 0)) return 'breaks';
  if ((s.onCall || 0) > 0) return 'busy';
  return 'other';
}
// Each lost call with its ring path: who it rang at (and who of them was already on a call), for the missed-calls page.
export function lostCalls(traces, names = {}, opts = {}) {
  return traces.filter(t => t && !t.ext && t.by !== 'agent').map(t => {
    const c = missCause(t, opts), busy = new Set(t.busy || []);
    return { u: t.u || '', at: t.at || 0, queue: t.q || '', gave: t.gave, cause: c, label: MISS_CAUSES[c], kind: c === 'refused' ? 'refused' : 'missed', rings: t.rings || 0, refused: (t.refused || 0) + (t.declined || 0),
      rang: (t.rang || []).map(e => ({ ext: e, name: names[e] || '', busy: busy.has(e) })), free: (t.team || {}).available || 0, team: t.team || null,
      path: (t.path || []).map(x => ({ ...x, name: x.ext != null ? names[String(x.ext)] || '' : undefined })) };
  }).sort((a, b) => b.at - a.at).slice(0, 300);
}
export function summarizeMisses(traces, opts = {}) {
  const missed = traces.filter(t => t && !t.ext && t.by !== 'agent'), causes = {}, byHour = {};
  for (const t of missed) {
    const c = missCause(t, opts); causes[c] = (causes[c] || 0) + 1;
    if (t.at) { const h = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' }).format(new Date(t.at)); (byHour[h] = byHour[h] || {})[c] = (byHour[h][c] || 0) + 1; }
  }
  const list = Object.entries(causes).map(([k, n]) => ({ key: k, label: MISS_CAUSES[k], n, pct: missed.length ? Math.round(100 * n / missed.length) : 0, real: k !== 'quick' && k !== 'afterHours' })).sort((a, b) => b.n - a.n);
  const refusals = causes.refused || 0;   // Karim 12-12: every lost call is either missed or refused by an employee, from Arabicss's own trace
  return { missed: missed.length - refusals, refused: refusals, lost: missed.length, causes: list, byHour: Object.entries(byHour).sort().map(([h, c]) => ({ hour: Number(h), ...c })) };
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

export { phoneHash };

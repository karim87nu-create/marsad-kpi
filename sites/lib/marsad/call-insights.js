// Karim 12-12: what the stored call traces say — why calls were missed and which calls an online order's delay caused. (Agents needed per
// half hour is forecast.js's job, and calls to review is qa.js's: not repeated here.) Pure functions.
import { phoneHash, busyOf, hungAfter } from './call-traces.js';
import { isOperating, cairoToUtc, parseDate, addDays } from './time.js';

export const MISS_CAUSES = {
  afterHours: 'برّه ساعات الشغل', quick: 'العميل قفل بسرعة', nobody: 'جوه ساعات الشغل ومفيش موظف مسجّل دخول على الطابور', freeNotRung: 'موظف متاح والمكالمة ماتوزّعتش عليه', refused: 'موظف رفض المكالمة', ringedNoAnswer: 'رنّ على موظف ومردّش',
  passedOn: 'رنّت على موظف فاضي ومردّش، وفلان تاني رد عليها', twoAtOnce: 'مكالمتين وصلوا لنفس الموظف في نفس اللحظة: رد على واحدة والتانية راحت لغيره', hungAfter: 'الموظف رد وقفل المكالمة على طول',
  busy: 'كل الموظفين على مكالمات', breaks: 'الموظفين على بريك والطابور مستني', other: 'سبب غير واضح',
};
// Karim 12-12 «يعني اي مدى صحة الأسباب / مين اللي قفل»: how sure each cause is, and who closed the line, both from the trace itself.
//   sure = read straight from the call's own path (ring / refusal / hang-up time); team = from the team's state at that moment; guess = inferred, no direct evidence.
export const CAUSE_SURE = { passedOn: 'sure', twoAtOnce: 'sure', hungAfter: 'sure', afterHours: 'sure', quick: 'sure', refused: 'sure', ringedNoAnswer: 'sure', nobody: 'team', freeNotRung: 'team', breaks: 'team', busy: 'team', other: 'guess' };
export const SURE_LABEL = { both: 'مؤكد من مصدرين (أرابيكس + مرصد)', sure: 'مؤكد من مسار المكالمة', team: 'من حالة الفريق وقتها', guess: 'تقدير', clash: 'أرابيكس ومرصد مش متفقين' };
export function endedBy(t) {
  const quit = (t.path || []).some(x => x && x.kind === 'abandon');
  if (t.by === 'caller' || t.by === 'abandoned' || quit) return { key: 'caller', label: 'العميل هو اللي قفل' };
  if (t.by === 'agent') return { key: 'agent', label: 'الموظف هو اللي قفل' };
  if (t.by === 'other') return { key: 'system', label: 'السيستم قفلها (مش العميل ولا موظف)' };
  return { key: '', label: 'أرابيكس ماقالش مين قفل' };
}
export function missCause(t, { quickSec = 10 } = {}) {
  const s = t.team || {}, loggedIn = (s.available || 0) + (s.onCall || 0) + (s.onBreak || 0) + (s.other || 0);
  if (t.at && !isOperating(t.at)) return 'afterHours';   // Karim 12-12: «مفيش موظف داخل» at 4 AM is just closing time
  if (t.gave != null && t.gave <= quickSec) return 'quick';
  if (loggedIn === 0 && !(t.rang || []).length) return 'nobody';   // it rang someone: the team's state is what is missing, not the team
  // Karim 12-18: a refusal means someone FREE was rung and did not answer; if everyone rung was already on a call, nobody was free to refuse it.
  const rang = t.rang || [], busy = busyOf(t), allBusy = rang.length > 0 && rang.every(e => busy.includes(e));
  if ((t.refused || 0) + (t.declined || 0) > 0 && !allBusy) return 'refused';
  if (allBusy) return 'busy';
  if (rang.length) return 'ringedNoAnswer';
  if ((s.available || 0) > 0) return 'freeNotRung';
  if ((s.onBreak || 0) > 0 && !(s.onCall || 0)) return 'breaks';
  if ((s.onCall || 0) > 0) return 'busy';
  return 'other';
}
// Each lost call with its ring path: who it rang at (and who of them was already on a call), for the missed-calls page.
// Karim 12-15: a call that rang a FREE (not busy) employee who did not answer, then went on and someone else answered, is listed with the refusals too.
// 12-26: only when what that employee was doing is known (his own ring step, or the team's state); a ring with neither proves no refusal.
export const passedOn = t => {
  if (!t || !t.ext) return false;
  const s = t.team || {}, teamKnown = ['available', 'onCall', 'onBreak', 'out', 'other'].some(k => s[k] > 0), busy = busyOf(t);
  const said = new Set((t.path || []).filter(x => x && x.kind === 'ring' && x.st).map(x => String(x.ext)));
  return (t.rang || []).some(e => e !== t.ext && !busy.includes(e) && (teamKnown || said.has(String(e))));
};
// Rang someone whose phone was, at that moment, ringing with another customer he answered: shown so it can be understood, never counted against him.
export const twoAtOnce = t => !!(t && t.ext && !passedOn(t) && (t.path || []).some(x => x && x.kind === 'ring' && x.other && !x.other.talking && !/^oncall/.test(x.st || '')));
// Who a lost call rang at and what happened at each, in Arabicss's own facts (for the Telegram message).
export function ringText(t, nameOf = e => e) {
  const by = new Map();
  for (const x of (t && t.path) || []) if (x && x.kind === 'ring' && x.ext != null) {
    const busy = x.other || /^oncall/.test(x.st || ''), a = String(x.action || '').toLowerCase(), s = /^\d+(?:\.\d+)?s$/.test(String(x.dur || '')) ? Math.round(parseFloat(x.dur)) : 0;
    const what = x.other && !x.other.talking ? 'كان بيرد على عميل تاني في نفس اللحظة' : busy ? 'كان في مكالمة' : /reject/.test(a) ? 'التليفون رفضها في لحظتها' : a === 'cutoff' ? 'العميل قفل وهي بترنّ عنده' : 'مردّش';
    const k = x.ext + '|' + what, o = by.get(k) || by.set(k, { n: nameOf(String(x.ext)) || x.ext, what, s: 0 }).get(k); o.s += s;
  }
  return by.size ? '📞 رنّت على: ' + [...by.values()].map(o => o.n + ' (' + (o.s ? o.s + ' ث، ' : '') + o.what + ')').join('، ') : '📞 ماترنّتش على حد';
}
export function lostCalls(traces, names = {}, opts = {}) {
  const byWho = new Map(); for (const t of traces) if (t && t.who && t.at) (byWho.get(t.who) || byWho.set(t.who, []).get(t.who)).push(t);
  // What became of the customer after the call was lost: his next answered call, and how often he tried before it.
  const afterOf = t => { if ((t.ext && !hungAfter(t, opts.hangSec)) || !t.who) return null; const later = (byWho.get(t.who) || []).filter(x => x.u !== t.u && x.at > t.at).sort((a, b) => a.at - b.at), ok = later.find(x => x.ext && !hungAfter(x, opts.hangSec)); return { tries: ok ? later.indexOf(ok) : later.length, answeredAt: ok ? ok.at + (ok.wait || 0) * 1000 : null, ext: ok ? ok.ext : '', name: ok ? (opts.nameAt && opts.nameAt(String(ok.ext), ok.at)) || names[ok.ext] || ok.ext : '' }; };
  return traces.filter(t => t && ((!t.ext && t.by !== 'agent') || passedOn(t) || twoAtOnce(t) || hungAfter(t, opts.hangSec))).map(t => {
    const nm = e => (opts.nameAt && opts.nameAt(String(e), t.at)) || names[e] || '';   // who held that extension at that moment (extensions are shared between people)
    const hung = hungAfter(t, opts.hangSec), on = passedOn(t), passed = !!t.ext, two = twoAtOnce(t), c = hung && !on ? 'hungAfter' : two ? 'twoAtOnce' : passed ? 'passedOn' : missCause(t, opts), busy = new Set(busyOf(t));
    return { answeredBy: passed ? { ext: t.ext, name: nm(t.ext) } : null, u: t.u || '', ph: t.ph || '', after: afterOf(t), talk: t.talk ?? null, at: t.at || 0, queue: t.q || '', gave: t.gave, cause: c, label: MISS_CAUSES[c], hung, kind: hung && !on ? 'hung' : two ? 'two' : c === 'refused' || passed ? 'refused' : 'missed', sure: CAUSE_SURE[c], sureLabel: SURE_LABEL[CAUSE_SURE[c]], endedBy: endedBy(t), rings: t.rings || 0, refused: (t.refused || 0) + (t.declined || 0),
      rang: (t.rang || []).map(e => ({ ext: e, name: nm(e), busy: busy.has(e) })), free: (t.team || {}).available || 0, team: t.team || null,
      path: (t.path || []).map(x => ({ ...x, name: x.ext != null ? nm(x.ext) : undefined })) };
  }).sort((a, b) => b.at - a.at).slice(0, 400);
}
export function summarizeMisses(traces, opts = {}) {
  const missed = traces.filter(t => t && !t.ext && t.by !== 'agent'), causes = {}, byHour = {};
  for (const t of missed) {
    const c = missCause(t, opts); causes[c] = (causes[c] || 0) + 1;
    if (t.at) { const h = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' }).format(new Date(t.at)); (byHour[h] = byHour[h] || {})[c] = (byHour[h][c] || 0) + 1; }
  }
  const list = Object.entries(causes).map(([k, n]) => ({ key: k, label: MISS_CAUSES[k], n, pct: missed.length ? Math.round(100 * n / missed.length) : 0, real: k !== 'quick' && k !== 'afterHours', sure: CAUSE_SURE[k], sureLabel: SURE_LABEL[CAUSE_SURE[k]] })).sort((a, b) => b.n - a.n);
  const refusals = causes.refused || 0;   // Karim 12-12: every lost call is either missed or refused by an employee, from Arabicss's own trace
  const passed = traces.filter(passedOn).length, hung = traces.filter(t => hungAfter(t, opts.hangSec)).length;
  return { missed: missed.length - refusals, refused: refusals, passedOn: passed, hung, lost: missed.length, causes: list, byHour: Object.entries(byHour).sort().map(([h, c]) => ({ hour: Number(h), ...c })) };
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

// Karim 12-12 «عندنا بيانات تقوّي بعض»: each lost call is checked against Marsad's own records at that minute — who was on the roster and who had a Marsad work session open —
// and against Arabicss's team state. Agreement upgrades the cause; disagreement is shown, never hidden.
function shiftWindow(day, r) {
  const mins = x => { const m = /^(\d{1,2}):(\d{2})/.exec(String(x || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const a = mins(r.start), b = mins(r.end); if (a == null || b == null) return null;
  const at = m => { const next = m < 9 * 60, [y, mo, d] = parseDate(next ? addDays(day, 1) : day); return cairoToUtc(y, mo, d, Math.floor(m / 60), m % 60); };
  const s0 = at(a); let e0 = at(b); if (e0 <= s0) e0 += 24 * 3600000;
  return [s0, e0];
}
export function corroborate(lost, { day, roster = [], sessions = [] } = {}) {
  const shifts = roster.filter(r => !r.off).map(r => shiftWindow(day, r)).filter(Boolean);
  return lost.map(c => {
    const t = c.at; if (!t) return c;
    const scheduled = shifts.filter(([a, b]) => a <= t && t < b).length;
    const marsadIn = sessions.filter(x => x.from <= t && t <= x.to).length;
    const tm = c.team || {}, arabIn = (tm.available || 0) + (tm.onCall || 0) + (tm.onBreak || 0) + (tm.other || 0);
    const agree = (arabIn > 0) === (marsadIn > 0);
    let note = '', sure = c.sure;
    if (c.cause === 'nobody') {
      if (scheduled > 0 && marsadIn === 0) { note = 'الجدول فيه ' + scheduled + ' موظف في الوقت ده ومحدش منهم دخل على مرصد ولا أرابيكس: غياب أو تأخير فعلي.'; sure = 'both'; }
      else if (scheduled === 0 && marsadIn === 0) { note = 'مفيش حد في جدول المواعيد في الوقت ده: ثغرة في الجدول مش تقصير موظف.'; sure = 'both'; }
      else if (marsadIn > 0) { note = 'مرصد شايف ' + marsadIn + ' موظف شغّال وأرابيكس شايف ولا حد على الطابور: راجع تسجيل الدخول على الطابور.'; sure = 'clash'; }
    } else if (c.cause !== 'afterHours' && c.cause !== 'quick' && c.cause !== 'passedOn' && c.cause !== 'twoAtOnce' && c.cause !== 'hungAfter') {
      if (!agree) { note = arabIn ? 'أرابيكس شايف ' + arabIn + ' موظف ومرصد مش شايف حد شغّال.' : 'مرصد شايف ' + marsadIn + ' موظف شغّال وأرابيكس مش شايف حد على الطابور.'; sure = 'clash'; }
      else if (sure === 'team' && marsadIn > 0) { note = 'أرابيكس ومرصد متفقين: ' + marsadIn + ' موظف شغّال.'; sure = 'both'; }
    }
    return { ...c, sure, sureLabel: SURE_LABEL[sure], cross: { scheduled, marsadIn, arabicssIn: arabIn, note } };
  });
}

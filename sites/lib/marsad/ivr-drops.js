// Karim 12-11: calls that reached the call center's voice menu (IVR) and never entered a queue. Arabicss lists them on its
// «Not Queued» page; the supervisor's Firefox reads that page and sends the rows here. Nothing is asked of Arabicss by the
// server. A call is put in one kind and only some kinds go to the follow-up list:
//   timeout  heard the whole message, the menu waited 10 seconds for 1/2/3, nothing was pressed   -> follow-up
//   invalid  pressed a choice that does not exist                                               -> follow-up
//   menu     hung up while the message was playing, after at least `minSec` seconds              -> follow-up
//   short    the same, but sooner than `minSec` (a wrong number, a call that dropped)           -> counted only
//   instant  gone in the first second or two                                                    -> counted only
//   other    anything else (a call answered without a queue…)                                   -> counted only
import { cairoToUtc, parseDate, businessDay, addDays, validDate } from './time.js';

export const IVR_MAX_ROWS = 3000;
export const IVR_KINDS = {
  timeout: 'سمع الرسالة كلها وماختارش',
  invalid: 'ضغط اختيار غلط',
  menu: 'قفل والرسالة شغالة',
  short: 'قفل بسرعة (أقل من الحد)',
  instant: 'قفل في أول ثانية',
  other: 'حالة تانية',
};
const FOLLOW = new Set(['timeout', 'invalid', 'menu']);
export const digits = p => String(p || '').replace(/\D/g, '').slice(-10);

// The rows the supervisor's Firefox sends, kept to what is used (a page can carry a lot more).
export function cleanIvrRows(rows) {
  const out = [], seen = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r !== 'object') continue;
    const id = String(r.id ?? '').slice(0, 40), time = String(r.time ?? '').trim();
    if (!id || seen.has(id) || !/^\d{1,2}:\d{2}(:\d{2})?$/.test(time)) continue;
    seen.add(id);
    out.push({ id, time: time.split(':').map(x => x.padStart(2, '0')).concat(time.split(':').length === 2 ? ['00'] : []).join(':'), caller: String(r.caller ?? '').replace(/[^\d+]/g, '').slice(0, 20),
      dur: Math.max(0, Math.min(86400, Math.round(Number(r.dur) || 0))), app: String(r.app ?? '').slice(0, 30), data: String(r.data ?? '').slice(0, 80), outcome: String(r.outcome ?? '').slice(0, 60) });
    if (out.length >= IVR_MAX_ROWS) break;
  }
  return out;
}

export function ivrKind(r, minSec) {
  const app = String(r.app || ''), data = String(r.data || '');
  if (/no-valid|invalid/i.test(data)) return 'invalid';
  if (app === 'WaitExten') return 'timeout';
  if (app === 'Answer' || /no queue/i.test(r.outcome || '')) return 'other';
  if (app === 'Wait' || r.dur <= 2) return 'instant';
  return r.dur >= minSec ? 'menu' : 'short';
}

// The call's own moment (Cairo wall time of its calendar date) and the business day it belongs to (the day starts 09:00).
export const ivrAt = (date, time) => { const [y, m, d] = parseDate(date) || []; const [h, mi, s] = String(time).split(':').map(Number); return y ? cairoToUtc(y, m, d, h, mi, s || 0) : null; };

// `byDate`: { 'YYYY-MM-DD': rows } as stored (the day's calendar date and the next one hold the business day's rows).
// `answered`: [{ phone, at }] answered calls of the business day, so a caller who got through afterwards is told apart.
export function buildIvrDay(day, byDate, { minSec = 15, answered = [] } = {}) {
  const list = [];
  for (const date of [day, addDays(day, 1)]) for (const r of byDate[date] || []) {
    const at = ivrAt(date, r.time);
    if (at == null || businessDay(at) !== day) continue;
    const kind = ivrKind(r, minSec), follow = FOLLOW.has(kind);
    const p = digits(r.caller), later = follow && p ? answered.some(a => a.phone === p && a.at > at) : false;
    list.push({ id: r.id, at, time: r.time, caller: r.caller, dur: r.dur, kind, follow, answeredLater: later });
  }
  list.sort((a, b) => b.at - a.at);
  const counts = {}; for (const k of Object.keys(IVR_KINDS)) counts[k] = 0;
  for (const x of list) counts[x.kind]++;
  const followUp = list.filter(x => x.follow);
  // One line per number: the last time it dropped, how many times, and whether anyone answered it since.
  const byNumber = new Map();
  for (const x of followUp) {
    const k = digits(x.caller) || x.id, e = byNumber.get(k) || { caller: x.caller, times: 0, last: x, answeredLater: false };
    e.times++; e.answeredLater = e.answeredLater || x.answeredLater; if (x.at > e.last.at) e.last = x; byNumber.set(k, e);
  }
  const numbers = [...byNumber.values()].map(e => ({ caller: e.caller, times: e.times, lastAt: e.last.at, time: e.last.time, dur: e.last.dur, kind: e.last.kind, answeredLater: e.answeredLater }))
    .sort((a, b) => b.lastAt - a.lastAt);
  const lost = new Set(numbers.map(n => digits(n.caller))), short = [...new Set(list.filter(x => !x.follow).map(x => digits(x.caller)))].filter(p => p && !lost.has(p));
  return { day, short, total: list.length, counts, followUp: followUp.length, numbers, open: numbers.filter(n => !n.answeredLater).length, minSec };
}

export const validIvrDate = validDate;

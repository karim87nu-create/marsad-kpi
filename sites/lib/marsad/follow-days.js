// Karim 12-12: Arabicss's «Missed Follow-up» board lists every call that entered a queue (or never reached one) and nobody answered,
// and sees by itself when the customer called back and was answered. The supervisor's Firefox sends its list; this turns one business
// day of it into counts and a time-to-return. Calls the team makes from mobile phones are invisible to Arabicss, so «not returned»
// means «not returned through Arabicss» — the screen says so.
import { cairoToUtc, dayWindow } from './time.js';

const MAX_ITEMS = 3000;
const text = (v, n = 60) => String(v ?? '').trim().slice(0, n);
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const FOLLOW_STATUS = {
  new: 'جديد — ماحدش لمسه', assigned: 'اتحوّل لموظف', calling: 'موظف بيكلمه دلوقتي', tried: 'اتحاول ومارديش',
  answered: 'موظف كلمه واتردّ', returned: 'العميل رجع واتردّ عليه', closed: 'اتقفل',
};
// "2026-12-12 01:16:42" (Cairo wall time) → ms
function wall(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(text(v, 30));
  return m ? cairoToUtc(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) : null;
}

function cleanFollowItems(items) {
  const out = [], seen = new Set();
  for (const x of (Array.isArray(items) ? items : []).slice(0, MAX_ITEMS)) {
    if (!x || typeof x !== 'object') continue;
    const id = text(x.id, 20), entered = wall(x.entered);
    if (!/^\d+$/.test(id) || entered == null || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, caller: text(x.caller, 25).replace(/\D/g, ''), queue: text(x.queue, 20), qname: text(x.qname, 40), count: Math.max(1, num(x.count)), status: text(x.status, 20).toLowerCase(),
      how: text(x.how, 20).toLowerCase(), entered, ended: wall(x.ended), last: wall(x.last), at: wall(x.at), wait: num(x.wait), by: text(x.byL || x.by, 40), owner: text(x.ownerL || x.owner, 40),
      assigned: text(x.assignedL || x.assigned, 40), attempts: num(x.attempts), note: text(x.note, 200), oow: num(x.oow) ? 1 : 0 });
  }
  return out;
}

const pct = (n, d) => (d ? Math.round(n * 100 / d) : null);
const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null);

// One business day: items whose call entered inside [09:00, next 09:00).
// Every customer of the day on the board, open or back, for the one-line-per-customer list.
function followCallers(day, items) {
  const w = dayWindow(day);
  return items.filter(i => i.entered >= w.start && i.entered < w.end && i.status !== 'closed').map(i => ({ caller: i.caller, queue: i.queue, count: i.count, entered: i.entered, last: i.last, status: i.status,
    label: FOLLOW_STATUS[i.status] || i.status, owner: i.owner || i.assigned || '', back: i.status === 'returned' || i.status === 'answered', backAt: i.at }));
}
function buildFollowDay(day, items, { now = Date.now(), fastSec = 300, listMax = 60 } = {}) {
  const w = dayWindow(day);
  const mine = items.filter(i => i.entered >= w.start && i.entered < w.end);
  const notQueued = mine.filter(i => i.queue === 'notq'), queued = mine.filter(i => i.queue !== 'notq');
  const isBack = i => i.status === 'returned' || (i.status === 'answered');
  const back = mine.filter(isBack), open = mine.filter(i => !isBack(i) && i.status !== 'closed');
  const times = back.filter(i => i.at != null && i.ended != null && i.at >= i.ended).map(i => Math.round((i.at - i.ended) / 1000)).sort((a, b) => a - b);
  const byStatus = {};
  for (const i of mine) byStatus[i.status || '—'] = (byStatus[i.status || '—'] || 0) + 1;
  const group = list => ({ total: list.length, back: list.filter(isBack).length, open: list.filter(i => !isBack(i) && i.status !== 'closed').length });
  const rows = open.sort((a, b) => b.entered - a.entered).slice(0, listMax).map(i => ({ id: i.id, caller: i.caller, qname: i.qname, count: i.count, entered: i.entered, wait: i.wait,
    ageSec: Math.max(0, Math.round((now - (i.last ?? i.entered)) / 1000)), status: i.status, label: FOLLOW_STATUS[i.status] || i.status, repeated: i.count > 1 }));
  return { day, total: mine.length, queued: group(queued), notQueued: group(notQueued), back: back.length, open: open.length, backPct: pct(back.length, mine.length),
    returnSec: { n: times.length, median: quantile(times, 0.5), p90: quantile(times, 0.9), fastPct: pct(times.filter(t => t <= fastSec).length, times.length), fastSec },
    byStatus, repeatedCallers: mine.filter(i => i.count > 1).length, staffHandled: mine.filter(i => i.owner || i.assigned || i.attempts || (i.by && i.by !== 'Auto')).length, list: rows,
    listTruncated: open.length > listMax };
}

export { cleanFollowItems, buildFollowDay, followCallers, FOLLOW_STATUS, MAX_ITEMS };

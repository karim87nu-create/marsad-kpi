// Combine operating days without averaging daily percentages or counting nights as work.
import { addDays, validDate, businessDay, iso } from './time.js';
import { queueLabel } from './arabicss.js';
import { addReports, addSlots } from './day-sums.js';
const FIELDS = ['calls','inbound','outbound','answered','fromHistory','talkSeconds','longCalls','workSeconds','readySeconds','callSeconds','breakSeconds','breakCount','ongoingBreakSeconds','gapSeconds','outArabicssSeconds','outExtensionSeconds','outBrowserSeconds'];
export function setup(app) {
  const check = (from, to, now, most, text) => {
    if (!validDate(from) || !validDate(to) || to < from || to > businessDay(now)) app.fail(400, 'اختار فترة صحيحة من وإلى');
    const dates = []; for (let d = from; d <= to; d = addDays(d, 1)) { dates.push(d); if (dates.length > most) app.fail(400, text); }
    return dates;
  };
  // A period's totals from the kept days (day-sums.js): every number of the pages, without the calls and states row by row.
  // detail: the missed calls, the calls without an employee and the half hours too. ready: null instead of working out days that are not kept yet.
  app.rangeSum = async (from, to, now = app.now(), { detail = true, ready = false } = {}) => {
    const dates = check(from, to, now, 93, 'أكبر فترة 93 يوم؛ قسّمها على مرتين');
    const got = await app.daySums(from, to, now, { detail, ready });
    if (!got) return null;
    const days = got.map(x => x.core), details = got.map(x => x.detail), employees = new Map(), queues = new Map();
    const reports = days.map(d => d.report).filter(Boolean);
    const names = new Map((await app.db.prepare('SELECT id, name FROM employees').all()).map(e => [e.id, e.name]));
    for (const d of days) for (const e of d.employees) {
      let out = employees.get(e.employeeId);
      if (!out) { out = { employeeId: e.employeeId, name: names.get(e.employeeId) || e.name, firstLogin: null, lastLogout: null, overBreakDays: 0, daysWorked: 0, ...Object.fromEntries(FIELDS.map(k => [k, 0])) }; employees.set(e.employeeId, out); }
      out.daysWorked++; if (e.breakSeconds > 1800) out.overBreakDays++;
      for (const k of FIELDS) out[k] += e[k] || 0;
      for (const [k, v] of Object.entries(e.gapWhy || {})) (out.gapWhy ||= {})[k] = (out.gapWhy[k] || 0) + v;
      if (e.firstLogin && (!out.firstLogin || e.firstLogin < out.firstLogin)) out.firstLogin = e.firstLogin;
      if (e.lastLogout && (!out.lastLogout || e.lastLogout > out.lastLogout)) out.lastLogout = e.lastLogout;
    }
    for (const e of employees.values()) e.averageCallSeconds = e.answered ? Math.round(e.talkSeconds / e.answered) : null;
    for (const d of days) for (const q of d.queues || []) (queues.get(q.queue) || queues.set(q.queue, []).get(q.queue)).push(q);
    const flat = key => details.flatMap((x, i) => (x?.[key] || []).map(row => ({ ...row, businessDate: dates[i] })));
    return { date: from, from, to, days: dates.length, lean: true, serverNow: iso(now), window: { start: days[0].window.start, end: days.at(-1).window.end, operatingEnd: days.at(-1).window.operatingEnd },
      employees: [...employees.values()], sessions: [], states: [], calls: [], slots: detail ? addSlots(details.map(x => x.slots)) : [],
      history: { report: reports.length ? { ...addReports(reports), date: from, from, to, importedAt: reports.map(r => r.importedAt).sort().at(-1), verifiedTotal: reports.length === dates.length && reports.every(r => r.verifiedTotal), missingCalendarDates: [...new Set(days.flatMap(d => d.report?.missingCalendarDates || (d.report ? [] : [d.date])))] } : null,
        queues: [...queues].map(([queue, list]) => ({ queue, label: queueLabel(queue), ...addReports(list) })), missed: flat('missed'), unattributed: flat('unattributed'),
        attribution: Object.fromEntries(['alreadySeen','recovered','unattributed'].map(k => [k, days.reduce((n, d) => n + (d.attribution?.[k] || 0), 0)])) } };
  };
  // The calls, states and sessions of a few days, row by row. The page asks for a long period piece by piece.
  app.rangeRows = async (from, to, now = app.now()) => {
    const out = { from, to, calls: [], states: [], sessions: [] };
    for (const date of check(from, to, now, 7, 'تفاصيل المكالمات لحد 7 أيام في الطلب الواحد')) {
      const d = await app.day(date, now);
      for (const k of ['calls', 'states', 'sessions']) for (const row of d[k]) out[k].push({ ...row, businessDate: date });
    }
    return out;
  };
}

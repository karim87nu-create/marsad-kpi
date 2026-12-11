// Karim 12-12: one link between the call centre and everything else. The key is the customer's phone as a one-way hash (Marsad keeps no
// numbers), so a call, an online order, a complaint and a missed call of the same customer meet in one place. Pure function: the route
// loads the day's rows and this joins them.
import { phoneHash } from './call-traces.js';

// traces: call_traces records; orders: [{ who, source, ref, status }] online orders of the day (hash of the customer's phone);
// complaints: [{ phone, platform, complaintType, orderNo }]; missed: follow items [{ caller, status }]; names: { ext: name }
export function linkDay({ traces = [], orders = [], complaints = [], missed = [], quality = [], names = {} }, { repeatAlert = 3 } = {}) {
  const orderBy = new Map(), cmpBy = new Map(), missedBy = new Map();
  for (const o of orders) if (o.who) (orderBy.get(o.who) || orderBy.set(o.who, []).get(o.who)).push(o);
  for (const c of complaints) { const h = phoneHash(c.phone); if (h) (cmpBy.get(h) || cmpBy.set(h, []).get(h)).push(c); }
  for (const m of missed) { const h = phoneHash(m.caller); if (h) (missedBy.get(h) || missedBy.set(h, []).get(h)).push(m); }
  const qaBy = new Map();
  for (const q of quality) { const h = phoneHash(q.phone); if (h && Number.isFinite(q.pct)) (qaBy.get(h) || qaBy.set(h, []).get(h)).push(q.pct); }
  const byCust = new Map();
  for (const t of traces) if (t && t.who) (byCust.get(t.who) || byCust.set(t.who, []).get(t.who)).push(t);
  const agents = new Map(), ag = ext => { if (!agents.has(ext)) agents.set(ext, { ext, name: names[ext] || '', answered: 0, withOrder: 0, withComplaint: 0, repeatCalls: 0, evaluated: 0, qaSum: 0 }); return agents.get(ext); };
  const day = { calls: traces.length, customers: byCust.size, repeatCustomers: 0, callsFromOnlineOrderCustomers: 0, onlineOrderCustomers: 0, complaintCustomers: 0, evaluatedCustomers: qaBy.size, missedAndCalled: 0, handedAround: 0 };
  const repeat = [];
  for (const [who, list] of byCust) {
    list.sort((a, b) => (a.at || 0) - (b.at || 0));
    const ord = orderBy.get(who) || [], cmp = cmpBy.get(who) || [];
    if (ord.length) { day.onlineOrderCustomers++; day.callsFromOnlineOrderCustomers += list.length; }
    if (cmp.length) day.complaintCustomers++;
    if (missedBy.has(who)) day.missedAndCalled++;
    const exts = [...new Set(list.map(t => t.ext).filter(Boolean))];
    if (exts.length > 1) day.handedAround++;
    for (const t of list) if (t.ext) { const a = ag(t.ext); a.answered++; if (ord.length) a.withOrder++; if (cmp.length) a.withComplaint++; if (list.length > 1) a.repeatCalls++;
      const q = qaBy.get(who); if (q && t.by !== 'abandoned') { a.evaluated++; a.qaSum += q.reduce((x, y) => x + y, 0) / q.length; } }
    if (list.length > 1) {
      day.repeatCustomers++;
      repeat.push({ who: who.slice(0, 8), calls: list.length, answered: list.filter(t => t.ext).length, abandoned: list.filter(t => !t.ext).length, agents: exts.map(e => names[e] || e),
        onlineOrder: ord.length ? ord.map(o => o.status).filter(Boolean).slice(0, 2).join('، ') || 'عنده أوردر أونلاين' : null, complaint: cmp.length > 0, firstAt: list[0].at, lastAt: list[list.length - 1].at,
        endedByAgent: list.filter(t => t.by === 'agent').length });
    }
  }
  const alerts = [];
  for (const r of repeat) if (r.calls >= repeatAlert) alerts.push({ kind: 'repeat', text: 'عميل اتصل ' + r.calls + ' مرات' + (r.abandoned ? ' (منهم ' + r.abandoned + ' فاتت)' : '') + (r.complaint ? ' وعنده شكوى' : '') + (r.onlineOrder ? ' وعنده أوردر أونلاين (' + r.onlineOrder + ')' : ''), at: r.lastAt });
  const freeMiss = traces.filter(t => t && !t.ext && t.by !== 'agent' && t.team && t.team.available > 0).length;
  if (freeMiss) alerts.push({ kind: 'freeMiss', text: freeMiss + ' مكالمة فاتت وكان فيه موظف متاح في اللحظة دي', at: null });
  const refusedN = traces.reduce((n, t) => n + ((t && t.refused) || 0) + ((t && t.declined) || 0), 0);
  if (refusedN) alerts.push({ kind: 'refused', text: refusedN + ' مرة موظف رفض أو ماردّش على مكالمة بترنّ عليه', at: null });
  repeat.sort((a, b) => b.calls - a.calls || (b.complaint ? 1 : 0) - (a.complaint ? 1 : 0));
  return { ...day, alerts, agents: [...agents.values()].map(({ qaSum, ...a }) => ({ ...a, qaPct: a.evaluated ? Math.round(qaSum / a.evaluated * 10) / 10 : null })).sort((a, b) => b.answered - a.answered), repeat: repeat.slice(0, 50), repeatTruncated: repeat.length > 50 };
}

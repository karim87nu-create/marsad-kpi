// Karim 12-12: Arabicss keeps each call's trace (who ended it, how long it rang before it was answered, who refused it, and what every employee
// was doing at that moment) for about two days only. The supervisor's Firefox reads each call's trace once and the server keeps this short
// record of it, so the data outlives Arabicss's own retention and can be linked to orders, employees and complaints by the call's uniqueid.
import { cairoToUtc } from './time.js';
import { sha256 } from './security.js';
import { deliveryPhone } from './delivery-fields.js';

const text = (v, n = 80) => String(v ?? '').trim().slice(0, n);
const num = v => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n) : null; };
const wall = v => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(text(v, 30)); return m ? cairoToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6]) : null; };
const secOf = v => { let t = 0, any = false; for (const [, n, u] of String(v ?? '').matchAll(/(\d+)\s*([hms])/g)) { t += Number(n) * { h: 3600, m: 60, s: 1 }[u]; any = true; } return any ? t : null; };
const ENDED = new Set(['agent', 'caller', 'abandoned']);

// Marsad does not keep customers' phone numbers (the 10-28 clean-up): the caller is kept only as a one-way hash, enough to link the same
// customer's calls, orders and complaints without the number itself.
// A mobile may come without its first zero (the call history gives «1114494440»): the same number, written and matched one way.
export const fullPhone = v => { const p = String(deliveryPhone(v) || '').replace(/^(?=1[0125]\d{8}$)/, '0'); return p; };
export const phoneHash = v => { const p = fullPhone(v); return p ? sha256(p) : ''; };
// The call's steps in the order Arabicss gave them (Karim 12-12: «عايز اعرف مسار المكالمة»): each step keeps its simple fields only.
const PATH_KEYS = ['t', 'kind', 'ext', 'ringMs', 'who', 'action', 'cutoff', 'title', 'detail', 'dur', 'durKind', 'enterLabel'];
export function cleanPath(steps) {
  return (Array.isArray(steps) ? steps : []).slice(0, 24).filter(x => x && typeof x === 'object').map(x => {
    const o = {};
    for (const k of PATH_KEYS) { const v = x[k]; if ((typeof v === 'string' || typeof v === 'number') && String(v).length <= 80) o[k] = typeof v === 'number' ? v : text(v, 80); }
    if (x.status && typeof x.status === 'object' && x.status.code) o.st = text(x.status.code, 24);   // what the employee was doing when it rang
    return o;
  }).filter(o => o.kind);
}
// Karim 12-16: who of the rung employees was really on another call. Each ring step says what that employee was doing when it rang;
// only when a ring has no state do we fall back to the team snapshot. Someone who was free at any of his rings is not «busy».
export function busyOf(t) {
  const by = new Map();
  for (const x of t.path || []) if (x && x.kind === 'ring' && x.ext != null && (x.st || x.other)) { const k = String(x.ext); by.set(k, (by.get(k) ?? true) && (!!x.other || /^oncall/.test(x.st))); }
  return (t.rang || []).filter(e => by.has(String(e)) ? by.get(String(e)) : (t.busy || []).includes(e));
}
// Karim 12-28 «مي رفضت 3:49:45 وبعدها بثانية فيه مكالمة معاها»: one call's trace says «free, refused», while another call was at that very
// moment ringing on the same phone and she answered it. Read together, the day's calls say it: a ring that did not succeed gets
//   other = the call she was answering or already talking on then; next = the call she answered after it.
// Built from Arabicss's own times in the traces already read (no extra query); the records given are not changed.
const stepMs = x => wall(x && x.t);
const durMs = d => { const m = /^(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?$/.exec(String(d ?? '').trim()); return m ? (Number(m[1] || 0) * 60 + Number(m[2] || 0)) * 1000 : 0; };
export function linkRings(traces) {
  const taken = new Map(), also = new Map();
  for (const t of traces) {
    const c = t && t.ext && (t.path || []).find(x => x && x.kind === 'connect'), at = c ? stepMs(c) : null;
    if (at == null) continue;
    const e = String(c.ext ?? t.ext);
    (taken.get(e) || taken.set(e, []).get(e)).push({ u: t.u, ph: t.ph || '', from: at - (c.ringMs ?? t.ringMs ?? 0), at, to: at + (t.talk || 0) * 1000 });
  }
  for (const l of taken.values()) l.sort((a, b) => a.at - b.at);
  const out = traces.map(t => {
    if (!t || !Array.isArray(t.path) || !t.path.some(x => x && x.kind === 'ring')) return t;
    let changed = false;
    const path = t.path.map(x => {
      if (!x || x.kind !== 'ring' || x.ext == null || String(x.ext) === String(t.ext)) return x;
      const end = stepMs(x), list = end == null ? null : taken.get(String(x.ext)); if (!list) return x;
      const start = end - durMs(x.dur), y = list.find(v => v.u !== t.u && v.from <= end + 1000 && start < v.to), nx = list.find(v => v.u !== t.u && v.at >= start && v.at <= end + 600000);
      if (!y && !nx) return x;
      changed = true;
      const o = { ...x };
      if (y) { o.other = { u: y.u, ph: y.ph, at: y.at, talking: y.at <= start }; (also.get(y.u) || also.set(y.u, []).get(y.u)).push({ ph: t.ph || '', by: t.ext || '', at: t.at }); }
      else o.next = { ph: nx.ph, at: nx.at, same: !!t.who && nx.ph === t.ph };
      return o;
    });
    return changed ? { ...t, path } : t;
  });
  return also.size ? out.map(t => t && also.has(t.u) ? { ...t, also: also.get(t.u) } : t) : out;
}
// The answered calls, short: how each reached the employee who took it (for the calls lists).
export function callPaths(traces, nameOf = () => '') {
  return traces.filter(t => t && t.ext && t.at).map(t => {
    const c = (t.path || []).find(x => x && x.kind === 'connect'), nm = e => nameOf(String(e), t.at) || String(e), busy = new Set(busyOf(t).map(String));
    return { p: String(t.ph || '').replace(/\D/g, '').slice(-10), at: (c && stepMs(c)) || t.at + (t.wait || 0) * 1000, ext: t.ext, ring: t.ringMs, by: t.by, talk: t.talk, before: (t.rang || []).filter(e => String(e) !== String(t.ext)).map(e => ({ n: nm(e), busy: busy.has(String(e)) })),
      also: (t.also || []).map(a => ({ ph: a.ph, to: a.by ? nameOf(String(a.by), a.at) || String(a.by) : '' })) };
  });
}
// One Arabicss trace answer → the short record kept for the call (null when it is not a usable trace).
export function cleanTrace(raw) {
  const c = raw && raw.found !== false && raw.call;
  if (!c || !text(c.uniqueid, 40)) return null;
  const steps = Array.isArray(raw.steps) ? raw.steps : [], team = Array.isArray(raw.team) ? raw.team : [];
  const connect = steps.find(s => s && s.kind === 'connect');
  const rang = [...new Set(steps.filter(s => s && (s.kind === 'ring' || s.kind === 'connect') && s.ext != null).map(s => text(s.ext, 12)))];
  const by = text(c.endedBy, 20), quit = steps.find(x => x && x.kind === 'abandon');
  const queue = /^\d+/.exec(text(c.queue, 40));
  // Rang an employee who was already on another call: not a miss of theirs (Karim 12-12), so it is kept apart.
  const busyExt = new Set(team.filter(t => t && /^oncall/.test(text(t.code, 30)) && t.ext != null).map(t => text(t.ext, 12)));
  const busy = rang.filter(e => busyExt.has(e));
  const state = { available: 0, onCall: 0, onBreak: 0, out: 0, other: 0 };
  for (const t of team.slice(0, 80)) {
    const code = text(t && t.code, 30);
    if (code === 'available') state.available++; else if (code.startsWith('oncall')) state.onCall++;
    else if (code === 'break') state.onBreak++; else if (code === 'loggedout') state.out++; else state.other++;
  }
  const path = cleanPath(steps);
  return {
    u: text(c.uniqueid, 40), who: phoneHash(c.caller), ph: fullPhone(c.caller),   // Karim 12-12: the number is shown again on the customers screen (he chose it over the hash alone)
    q: queue ? queue[0] : '', at: wall(c.enteredAt),
    by: ENDED.has(by) ? by : (by ? 'other' : ''), ext: (/\((\d+)\)\s*$/.exec(text(c.answeredBy, 80)) || [])[1] || '',
    wait: num(c.waitSec), gave: quit ? (secOf(quit.dur) ?? num(c.waitTotal)) : null, talk: num(c.talkSec), rings: num(c.ringCount) ?? 0, refused: num(c.refusedCount) ?? 0, declined: num(c.declinedCount) ?? 0,
    ringMs: connect ? num(connect.ringMs) : null, rang, busy: busyOf({ rang, busy, path }), team: state, path,
  };
}

// Karim 12-28 «غلق المكالمة بعد الرد من الموظف … نربطها بوقت»: Arabicss says the employee hung up, and the talk lasted no more than the set seconds.
// A call whose talk time Arabicss did not give is not judged.
export const hungAfter = (t, sec) => !!(t && sec > 0 && t.ext && t.by === 'agent' && t.talk != null && t.talk <= sec);
// The trace records of a business day → what they say about the call centre and about each employee.
export function summarizeTraces(rows, names = {}, ownerAt = () => null, { hangSec = 0 } = {}) {
  const day = { calls: 0, answered: 0, endedByAgent: 0, endedByCaller: 0, abandoned: 0, abandonedWithFree: 0, refused: 0, declined: 0, ringMs: [] };
  const agents = new Map();
  const of = (ext, at) => { const eid = ownerAt(ext, at), key = ext + '#' + (eid ?? ''); if (!agents.has(key)) agents.set(key, { key, ext, employeeId: eid ?? null, name: names[ext] || '', answered: 0, endedByAgent: 0, endedByCaller: 0, ringMs: [], refused: 0, declined: 0, rangNotAnswered: 0, rangBusy: 0, hung: 0 }); return agents.get(key); };
  for (const r of rows) {
    if (!r) continue;
    day.calls++; day.refused += r.refused; day.declined += r.declined;
    if (r.by === 'abandoned' || (!r.ext && r.by !== 'agent' && r.by !== 'caller')) {
      day.abandoned++; if (r.team && r.team.available > 0) day.abandonedWithFree++;
    } else if (r.ext) {
      day.answered++; if (r.by === 'agent') day.endedByAgent++; else if (r.by === 'caller') day.endedByCaller++;
      const a = of(r.ext, r.at); a.answered++;
      if (hungAfter(r, hangSec)) a.hung++; if (r.by === 'agent') a.endedByAgent++; else if (r.by === 'caller') a.endedByCaller++;
      if (r.ringMs != null) { a.ringMs.push(r.ringMs); day.ringMs.push(r.ringMs); }
    }
    for (const e of r.rang || []) if (e !== r.ext) { if (busyOf(r).includes(e)) of(e, r.at).rangBusy++; else of(e, r.at).rangNotAnswered++; }
  }
  const avg = xs => xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null;
  return {
    ...day, ringMs: undefined, avgRingMs: avg(day.ringMs), traced: day.calls,
    agents: [...agents.values()].map(a => ({ ...a, ringMs: undefined, avgRingMs: avg(a.ringMs), agentEndPct: a.answered ? Math.round(100 * a.endedByAgent / a.answered) : null })).sort((x, y) => y.answered - x.answered),
  };
}

// The whole trace as Arabicss gave it (Karim 12-12: «كل حاجة»), cleaned to plain values and capped, kept apart from the short record above.
const plain = (v, depth = 0) => {
  if (typeof v === 'string') return v.slice(0, 200);
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (depth >= 3 || v == null) return undefined;
  if (Array.isArray(v)) return v.slice(0, 120).map(x => plain(x, depth + 1)).filter(x => x !== undefined);
  if (typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v).slice(0, 40)) { if (!/^[\w$-]{1,40}$/.test(k)) continue; const y = plain(x, depth + 1); if (y !== undefined) o[k] = y; } return o; }
  return undefined;
};
export function rawTrace(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let o = { call: plain(raw.call), steps: plain(raw.steps), team: plain(raw.team) };
  let json = JSON.stringify(o);
  if (json.length > 8000) { o = { call: o.call, steps: (o.steps || []).slice(0, 30), team: (o.team || []).slice(0, 40) }; json = JSON.stringify(o); }
  return json.length > 8000 ? null : json;
}

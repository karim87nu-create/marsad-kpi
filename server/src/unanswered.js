// Karim 12-12: one line per customer who was not answered, whichever way he was lost — the voice menu (IVR), a call that rang out in a queue,
// or the follow-up board — with how many times, the last time, and whether anyone answered him afterwards. Pure function.
const digits = v => String(v ?? '').replace(/\D/g, '').replace(/^0020|^20(?=1\d{9}$)/, '0').slice(-11);

// abandoned: [{ phone, at }] calls that rang out; answered: [{ phone, at }]; ivr: buildIvrDay().numbers; follow: buildFollowDay().list items
export function buildUnanswered({ abandoned = [], answered = [], ivr = [], follow = [] }) {
  const by = new Map();
  const row = (p, phone) => { if (!by.has(p)) by.set(p, { phone, queue: 0, menu: 0, board: 0, lastAt: 0, answeredAt: null, status: '', owner: '' }); return by.get(p); };
  for (const c of abandoned) { const p = digits(c.phone); if (!p) continue; const r = row(p, c.phone); r.queue++; r.lastAt = Math.max(r.lastAt, c.at || 0); }
  for (const n of ivr) { const p = digits(n.caller); if (!p) continue; const r = row(p, n.caller); r.menu += n.times || 1; r.lastAt = Math.max(r.lastAt, n.lastAt || 0); }
  for (const f of follow) { const p = digits(f.caller); if (!p) continue; const r = row(p, f.caller); r.board = Math.max(r.board, f.count || 1); r.lastAt = Math.max(r.lastAt, f.entered || 0); r.status = f.statusLabel || f.status || r.status; r.owner = f.owner || r.owner; }
  for (const a of answered) { const r = by.get(digits(a.phone)); if (r && a.at > r.lastAt && (r.answeredAt == null || a.at < r.answeredAt)) r.answeredAt = a.at; }
  const list = [...by.values()].map(r => ({ ...r, attempts: r.queue + r.menu + (r.board > r.queue ? r.board - r.queue : 0), back: r.answeredAt != null, backSec: r.answeredAt != null ? Math.round((r.answeredAt - r.lastAt) / 1000) : null }))
    .sort((a, b) => Number(a.back) - Number(b.back) || b.lastAt - a.lastAt);
  return { total: list.length, open: list.filter(r => !r.back).length, back: list.filter(r => r.back).length, repeat: list.filter(r => r.attempts > 1).length, list: list.slice(0, 300), truncated: list.length > 300 };
}

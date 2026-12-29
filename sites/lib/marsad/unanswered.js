// Karim 12-12: one line per customer who was not answered, whichever way he was lost — the voice menu (IVR), a call that rang out in a queue,
// or the follow-up board — with how many times, the last time, and whether anyone answered him afterwards. Pure function.
// 12-28: the key is the number without its leading zero. The history gives «1114494440», the board «01114494440»: with the zero kept, one customer
// stood on two lines and the one who came back and was answered stayed «لسه».
const digits = v => String(v ?? '').replace(/\D/g, '').replace(/^0020|^20(?=1\d{9}$)/, '').replace(/^0+/, '').slice(-10);
const shown = (a, b) => { const x = String(a || ''), y = String(b || ''), z = y.replace(/\D/g, '').length > x.replace(/\D/g, '').length ? y : x; return /^1[0125]\d{8}$/.test(z) ? '0' + z : z; };

// abandoned: [{ phone, at }] calls that rang out; answered: [{ phone, at }]; ivr: buildIvrDay().numbers; follow: buildFollowDay().list items
// 12-29: the board lists the calls that dropped in the voice menu too, so one lost call was counted twice (menu + board), those gone sooner than the
// set limit were counted as lost customers, and those the board itself saw come back were left out. short: numbers whose only drops were short ones.
export function buildUnanswered({ abandoned = [], answered = [], ivr = [], follow = [], short = [] }) {
  const quick = new Set(short.map(digits));
  const by = new Map();
  const row = (p, phone) => { if (by.has(p)) by.get(p).phone = shown(by.get(p).phone, phone); else by.set(p, { phone: shown('', phone), queue: 0, menu: 0, board: 0, lastAt: 0, boardBack: null, answeredAt: null, status: '', owner: '' }); return by.get(p); };
  for (const c of abandoned) { const p = digits(c.phone); if (!p) continue; const r = row(p, c.phone); r.queue++; r.lastAt = Math.max(r.lastAt, c.at || 0); }
  for (const n of ivr) { const p = digits(n.caller); if (!p) continue; const r = row(p, n.caller); r.menu += n.times || 1; r.lastAt = Math.max(r.lastAt, n.lastAt || 0); }
  for (const f of follow) { const p = digits(f.caller); if (!p || (f.queue === 'notq' && quick.has(p) && !by.has(p))) continue; const r = row(p, f.caller); r.board = Math.max(r.board, f.count || 1); if (f.back) { r.boardBack = Math.max(r.boardBack || 0, f.backAt || f.last || f.entered || 0); continue; } r.lastAt = Math.max(r.lastAt, f.last || f.entered || 0); r.status = f.label || f.status || r.status; r.owner = f.owner || r.owner; }
  for (const a of answered) { const r = by.get(digits(a.phone)); if (r && a.at > r.lastAt && (r.answeredAt == null || a.at < r.answeredAt)) r.answeredAt = a.at; }
  // The board saw him answered, and he was not lost again after that.
  for (const r of by.values()) if (r.answeredAt == null && r.boardBack != null && r.boardBack >= r.lastAt) { r.answeredAt = r.boardBack; r.lastAt = r.lastAt || r.boardBack; }
  const list = [...by.values()].map(({ boardBack, ...r }) => ({ ...r, attempts: Math.max(r.queue + r.menu, r.board), back: r.answeredAt != null, backSec: r.answeredAt != null ? Math.round((r.answeredAt - r.lastAt) / 1000) : null }))
    .sort((a, b) => Number(a.back) - Number(b.back) || b.lastAt - a.lastAt);
  return { total: list.length, open: list.filter(r => !r.back).length, back: list.filter(r => r.back).length, repeat: list.filter(r => r.attempts > 1).length, list: list.slice(0, 300), truncated: list.length > 300 };
}

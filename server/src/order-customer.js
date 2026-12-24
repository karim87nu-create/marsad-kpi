// بيانات العميل من أوردره على Apex (Karim 12-25: «بيانات العملاء ناقصه مع أن ممكن ناخدها من ابيكس»). A review says only the order's number and a
// complaint often no more: the customer's name, phone and area are the ones the order was written with on Apex — from the Marsad's own record of
// what it wrote, then the day's Apex orders (entered by hand), then the website's order. Only what an order's number ties; a name is never guessed.
import { addDays } from './time.js';
import { parseJson } from './order-match.js';

const SOURCE = { 'طلبات': 'talabat', 'الموقع': 'site' };
const phoneOf = c => { const d = String(c?.phone || c?.mobile || '').replace(/\D/g, ''); return /^1\d{9}$/.test(d) ? '0' + d : d || null; };
const nameOf = c => String(c?.name || '').split(/[\/\\]|#/)[0].replace(/\s+/g, ' ').trim() || null;   // Apex writes «محمد/موقع/كاش/#33149»
const chunks = l => Array.from({ length: Math.ceil(l.length / 90) }, (_, i) => l.slice(i * 90, i * 90 + 90));

// rows: [{ platform, orderNo, customer, phone, area, day }] — filled in place where empty.
export async function fillCustomers(db, rows) {
  const want = rows.map(r => ({ r, source: SOURCE[r.platform], ref: String(r.orderNo || '').replace(/\D/g, '') })).filter(x => x.source && x.ref && !(x.r.customer && x.r.phone && x.r.area));
  if (!want.length) return rows;
  const put = (x, c, area) => { x.r.customer ||= nameOf(c); x.r.phone ||= phoneOf(c); x.r.area ||= String(area || '').replace(/\.$/, '').replace(/\s+طلبات$/, '').trim() || null; };
  const qs = l => l.map(() => '?').join(','), left = () => want.filter(x => !(x.r.customer && x.r.phone));
  // Talabat's short number (#4125) → its order of that day.
  const short = want.filter(x => x.source === 'talabat' && x.ref.length < 7);
  for (const part of chunks([...new Set(short.map(x => x.ref))])) {
    const days = short.map(x => x.r.day).sort();
    const hits = await db.prepare('SELECT id, code, day FROM talabat_orders WHERE day BETWEEN ? AND ? AND code IN (' + qs(part) + ')').all(addDays(days[0], -1), days.at(-1), ...part);
    for (const x of short) { const h = [x.r.day, addDays(x.r.day, -1)].map(d => hits.filter(o => o.code === x.ref && o.day === d)).find(l => l.length); if (h?.length === 1) x.ref = h[0].id; }
  }
  const byRef = new Map(), places = new Map((parseJson((await db.prepare("SELECT json_extract(data, '$.locations') l FROM orders_days ORDER BY day DESC LIMIT 1").get())?.l, []) || []).map(l => [Number(l.no), l.name]));
  for (const source of ['talabat', 'site']) for (const part of chunks([...new Set(want.filter(x => x.source === source).map(x => x.ref))]))
    for (const j of await db.prepare("SELECT ref, json_extract(payload, '$.customer') c, json_extract(payload, '$.locationNo') loc FROM transfer_jobs WHERE source = ? AND ref IN (" + qs(part) + ') AND json_valid(payload)').all(source, ...part)) byRef.set(source + ':' + j.ref, j);
  for (const x of want) { const j = byRef.get(x.source + ':' + x.ref); if (j) put(x, parseJson(j.c, null), places.get(Number(j.loc))); }
  // Entered on Apex by hand: the day's Apex order with this hashtag.
  const hand = left().filter(x => x.source === 'talabat');
  if (hand.length) {
    const orders = new Map();
    for (const part of chunks([...new Set(hand.map(x => x.ref))])) for (const o of await db.prepare('SELECT id, code, day FROM talabat_orders WHERE id IN (' + qs(part) + ')').all(...part)) orders.set(o.id, o);
    for (const x of hand) x.o = orders.get(x.ref);
  }
  for (const x of left()) if (x.source === 'site') x.o = { code: x.ref, day: x.r.day };
  const byDay = new Map(); for (const x of left()) if (x.o?.code) for (const d of [x.o.day, ...(x.source === 'site' ? [addDays(x.o.day, -1)] : [])]) (byDay.get(d) || byDay.set(d, []).get(d)).push(x);
  for (const [day, list] of byDay) for (const part of chunks([...new Set(list.map(x => String(x.o.code)))])) {
    const hits = await db.prepare("SELECT json_extract(o.value, '$.kind') kind, json_extract(o.value, '$.tag') tag, json_extract(o.value, '$.no') no, json_extract(o.value, '$.customer') c FROM orders_days d, json_each(d.data, '$.online') o WHERE d.day = ? AND CAST(json_extract(o.value, '$.tag') AS TEXT) IN (" + qs(part) + ')').all(day, ...part);
    for (const x of list) { const h = hits.filter(o => String(o.tag) === String(x.o.code) && o.kind === x.r.platform); if (h.length === 1) put(x, parseJson(h[0].c, null)); }
  }
  // A website order not on Apex (cancelled before the branch).
  const site = left().filter(x => x.source === 'site');
  for (const part of chunks([...new Set(site.map(x => x.ref))])) for (const p of await db.prepare("SELECT ref, json_extract(data, '$.customer') c FROM match_profiles WHERE source = 'site' AND ref IN (" + qs(part) + ')').all(...part)) for (const x of site) if (x.ref === p.ref) put(x, parseJson(p.c, null), parseJson(p.c, null)?.area);
  return rows;
}

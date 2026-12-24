// من الأبلكيشن ولا من الموقع (Karim 12-25: «تقسيم اوردرات الويب والابلكيشن»). WooCommerce's created_via stopped coming on 12-05 with its key.
// The panel's own order says it in the customer's note: the new website writes «مصدر الطلب: موقع الدهان الجديد» on every order it takes; the
// app writes no such line (checked on 2,513 orders: «الموعد المطلوب» only comes with the line, the app's «موعد التوصيل: اليوم» only without it).
const FIRST = 30840;   // the first order with the line (11-12): before it nothing tells the two apart
export function channelOf(note, id) {
  const m = /مصدر\s+الطلب\s*[:：]?\s*([^|\n]*)/.exec(String(note || ''));
  if (m) return /تطبيق|[اأإ]بل[يى]?ك[يى]شن|موبايل|\bapp\b/i.test(m[1]) ? 'app' : 'checkout';
  return Number(id) >= FIRST ? 'app' : null;
}
// An Apex order's website number: its hashtag, else the «#33149» beside the customer's name (on 5, 7, 14 and 19 December the hashtags came empty).
export const siteNo = (tag, name) => /^\d{4,}$/.test(String(tag || '')) ? Number(tag) : Number(/#\s*(\d{4,7})/.exec(String(name || ''))?.[1]) || null;
// Website order ids → where each came from: as it was kept, else from the order the panel gave.
export async function siteVia(db, ids) {
  const out = new Map(), all = [...new Set(ids.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))];
  for (let i = 0; i < all.length; i += 90) {
    const part = all.slice(i, i + 90), qs = part.map(() => '?').join(',');
    for (const r of await db.prepare('SELECT id, via FROM site_channels WHERE id IN (' + qs + ')').all(...part).catch(() => [])) if (r.via) out.set(r.id, r.via);
    const rest = part.filter(id => !out.has(id)); if (!rest.length) continue;
    for (const r of await db.prepare("SELECT ref, json_extract(data, '$.payment.note') note FROM match_profiles WHERE source = 'site' AND ref IN (" + rest.map(() => '?').join(',') + ") AND json_type(data, '$.panel') = 'object'").all(...rest.map(String)).catch(() => [])) {
      const via = channelOf(r.note, r.ref); if (via) out.set(Number(r.ref), via);
    }
  }
  return out;
}

// من الأبلكيشن ولا من الموقع (Karim 12-25: «تقسيم اوردرات الويب والابلكيشن»). WooCommerce's created_via stopped coming on 12-05 with its key.
// The new website writes «مصدر الطلب: موقع الدهان الجديد» on every order it takes; the app never does. The panel shows that line only while the
// customer wrote no note of his own: his words take its place (12-25, against the website's own list of app orders of 22-23 December: all 14
// orders of our mistakes had such a note). The line then stays only in the order's internal WordPress note («ملاحظات التطبيق: …»), which the
// extension reads (appNote; appChecked = the notes were read whole).
const FIRST = 30840;   // the first order with the line (11-12): before it nothing tells the two apart
const LINE = /مصدر\s+الطلب\s*[:：]?\s*([^|\n]*)/;
export function channelOf(note, id, appNote = null, appChecked = false) {
  const m = LINE.exec(String(note || '')) || LINE.exec(String(appNote || ''));
  if (m) return /تطبيق|[اأإ]بل[يى]?ك[يى]شن|موبايل|\bapp\b/i.test(m[1]) ? 'app' : 'checkout';
  if (!(Number(id) >= FIRST)) return null;
  const text = String(note || '').trim();
  return !text || /^(?:موعد\s*التوصيل|فرع\s*الاستلام)\s*[:：]/.test(text) || appChecked ? 'app' : null;
}
// An Apex order's website number: its hashtag, else the «#33149» beside the customer's name (on 5, 7, 14 and 19 December the hashtags came empty).
export const siteNo = (tag, name) => /^\d{4,}$/.test(String(tag || '')) ? Number(tag) : Number(/#\s*(\d{4,7})/.exec(String(name || ''))?.[1]) || null;
// Website order ids → where each came from: as it was kept, else from the order the panel gave, else (an order with a customer's note from before
// the extension read the internal one) from the same phone's other orders when they all came one way. What none of these tells stays out.
export async function siteVia(db, ids) {
  const out = new Map(), all = [...new Set(ids.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))], phones = new Map();
  const PANEL = "source = 'site' AND json_type(data, '$.panel') = 'object'", FIELDS = "ref, json_extract(data, '$.payment.note') note, json_extract(data, '$.customer.phone') phone";
  for (let i = 0; i < all.length; i += 90) {
    const part = all.slice(i, i + 90), qs = part.map(() => '?').join(',');
    for (const r of await db.prepare('SELECT id, via FROM site_channels WHERE id IN (' + qs + ')').all(...part).catch(() => [])) if (r.via) out.set(r.id, r.via);
    const rest = part.filter(id => !out.has(id)); if (!rest.length) continue;
    for (const r of await db.prepare('SELECT ' + FIELDS + ' FROM match_profiles WHERE ref IN (' + rest.map(() => '?').join(',') + ') AND ' + PANEL).all(...rest.map(String)).catch(() => [])) {
      const via = channelOf(r.note, r.ref);
      if (via) out.set(Number(r.ref), via); else if (r.phone && Number(r.ref) >= FIRST) phones.set(Number(r.ref), String(r.phone));
    }
  }
  const list = [...new Set(phones.values())], seen = new Map();
  for (let i = 0; i < list.length; i += 90) {
    const part = list.slice(i, i + 90);
    for (const r of await db.prepare('SELECT ' + FIELDS + ' FROM match_profiles WHERE ' + PANEL + " AND json_extract(data, '$.customer.phone') IN (" + part.map(() => '?').join(',') + ')').all(...part).catch(() => [])) {
      const via = channelOf(r.note, r.ref); if (via) (seen.get(String(r.phone)) || seen.set(String(r.phone), new Set()).get(String(r.phone))).add(via);
    }
  }
  for (const [id, phone] of phones) if (seen.get(phone)?.size === 1) out.set(id, [...seen.get(phone)][0]);
  return out;
}

import { branchName } from './cs.js';

const cents = value => Math.round(Number(value) * 100);
const groupKey = row => JSON.stringify([row.branch, row.pay, row.trans]);
const windowMs = 90 * 60_000;
const activeSite = status => !/^(failed|wallet-failed|checkout-draft|trash|cancelled|refunded)$/i.test(status || '');
const activeTalabat = status => !/^(cancelled|rejected|الطلب مرفوض|طلب مرفوض)$/i.test(status || '');

export async function reclassifySales(db, full, day) {
  const sales = full?.sales || [], review = full?.salesReview || [];
  if (!review.length) return sales;

  const [talabat, website] = await Promise.all([
    db.prepare(`SELECT o.id, o.code, o.store AS branch, o.status, COALESCE(o.accepted_at,o.received_at,o.placed_at) AS at,
                       COALESCE(o.total,o.subtotal) AS amount, l.apex_no, l.talabat_id AS manual
                FROM talabat_orders o LEFT JOIN talabat_links l ON l.talabat_id = o.id WHERE o.day = ?`).all(day),
    db.prepare(`SELECT o.id, o.branch, o.status, COALESCE(o.scheduled_at,o.created_at) AS at,
                       o.total AS amount, l.apex_no, l.site_id AS manual
                FROM site_orders o LEFT JOIN site_links l ON l.site_id = o.id WHERE o.day = ?`).all(day),
  ]);
  const byRef = new Map(), manual = new Map(), taken = new Set();
  const add = (index, key, row) => {
    const list = index.get(key) || [];
    list.push(row);
    index.set(key, list);
  };
  for (const [rows, kind, active] of [[talabat, 'طلبات', activeTalabat], [website, 'الموقع', activeSite]]) {
    for (const row of rows) {
      const order = { ...row, kind, active: active(row.status) };
      for (const ref of new Set([String(row.id), String(row.code || '')])) if (ref) add(byRef, ref, order);
      if (row.apex_no) add(manual, String(row.apex_no), order);
    }
  }
  for (const row of full.online || []) if (row.tag) taken.add(String(row.tag));
  for (const row of full.cancels || []) if (row.tag) taken.add(String(row.tag));

  const reviewCount = new Map(), orderCount = new Map();
  for (const row of review) {
    const ref = String(row.ref), no = String(row.no);
    reviewCount.set(ref, (reviewCount.get(ref) || 0) + 1);
    orderCount.set(no, (orderCount.get(no) || 0) + 1);
  }
  const proposals = [];
  for (const row of review) {
    const ref = String(row.ref), no = String(row.no);
    if (orderCount.get(no) !== 1) continue;
    let candidates = manual.get(no);
    if (!candidates) {
      if (reviewCount.get(ref) !== 1) continue;
      candidates = byRef.get(ref);
      // A colliding identifier, an explicit no-link, or a link to another Apex order needs review.
      if (candidates?.length !== 1 || candidates[0].manual != null) continue;
      const match = candidates[0];
      const branch = branchName(row.branch);
      if (taken.has(String(match.id)) || taken.has(String(match.code || '')) || !branch || branch !== branchName(match.branch) || !match.at || !row.at ||
          Math.abs(match.at - row.at) > windowMs || match.amount == null || cents(match.amount) !== cents(row.sales)) continue;
    }
    if (candidates.length !== 1 || !candidates[0].active) continue;
    proposals.push({ row, match: candidates[0], explicit: manual.has(no) });
  }
  const byOrder = new Map();
  for (const proposal of proposals) add(byOrder, JSON.stringify([proposal.match.kind, proposal.match.id]), proposal);
  const result = sales.map(row => ({ ...row }));
  const hotline = new Map(result.filter(row => row.kind === 'Hotline').map(row => [groupKey(row), row]));
  for (const options of byOrder.values()) {
    const explicit = options.filter(p => p.explicit), resolved = explicit.length ? explicit : options;
    if (resolved.length !== 1) continue;
    const { row, match } = resolved[0];
    const group = hotline.get(groupKey(row));
    if (!group || group.orders < 1) continue;
    const value = cents(row.sales), discount = cents(row.discounts);
    if (!Number.isFinite(value) || !Number.isFinite(discount)) continue;
    const total = cents(group.sales), discounts = cents(group.discounts);
    if (discount >= 0 && discount > discounts + 1) continue;
    if (group.orders === 1 && (Math.abs(total - value) > 1 || Math.abs(discounts - discount) > 1)) continue;
    const moveValue = group.orders === 1 ? total : value, moveDiscount = group.orders === 1 ? discounts : discount;
    group.orders--;
    group.sales = (total - moveValue) / 100;
    group.discounts = (discounts - moveDiscount) / 100;
    result.push({ ...group, kind: match.kind, orders: 1, sales: moveValue / 100, discounts: moveDiscount / 100 });
  }
  return result.filter(row => row.orders || row.sales || row.discounts);
}

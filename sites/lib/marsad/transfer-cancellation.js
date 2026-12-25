// Talabat's Order History in Arabic writes «مُلغى» (with a damma): it was kept as it is, so the order was never a cancelled one — its reason was
// never read and the cancellations sheet missed it (30 orders on 5 and 6 December).
const TALABAT_AR = [[/^(?:الطلب |طلب )?مرفوض$|^تم رفض/, 'REJECTED'], [/^(?:الطلب |طلب )?ملغ[ىي]$|^تم الغاء/, 'CANCELLED'], [/^مكتمل$/, 'COMPLETED'], [/^تم التوصيل$|^تم التسليم$/, 'DELIVERED'],
  [/^تم الاستلام$|^تم استلام الطلب$/, 'PICKED UP'], [/^مقبول$|^تم القبول$/, 'ACCEPTED']];
export const talabatStatus = value => {
  const raw = String(value || '').trim().toUpperCase(), s = raw.replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/\s+/g, ' ');
  return TALABAT_AR.find(([re]) => re.test(s))?.[1] || raw;
};
export const CANCELLED_SQL = "LOWER(REPLACE(TRIM(COALESCE(status,'')),'wc-','')) IN ('cancelled','canceled','rejected','failed','wallet-failed','refunded','طلب مرفوض','الطلب مرفوض')";
export function isCancelled(status) {
  return ['cancelled','canceled','rejected','failed','wallet-failed','refunded','طلب مرفوض','الطلب مرفوض'].includes(String(status || '').trim().toLowerCase().replace(/^wc-/,''));
}
export async function sourceCanTransfer(db, source, ref) {
  if (!['site','talabat'].includes(source)) return false;
  const table = source === 'site' ? 'site_orders' : 'talabat_orders';
  const row = await db.prepare(`SELECT status FROM ${table} WHERE id=?`).get(ref);
  return !!row && !isCancelled(row.status);
}
// Single statement: cancellation arriving after the caller's check still wins.
// `mode`: the bridge's mode is read again in the same statement; `writer`: which PC took it (the job stays with it).
export async function handoffPending(db, source, ref, state, now, { mode = null, writer = '' } = {}) {
  const table = source === 'site' ? 'site_orders' : 'talabat_orders';
  return db.prepare(`UPDATE transfer_jobs SET state='auto_sending', at=?, result=CASE WHEN ?<>'' THEN json_set(COALESCE(result,'{}'),'$.writer',?) ELSE result END
    WHERE source=? AND ref=? AND state=? AND at<=?
    AND EXISTS (SELECT 1 FROM ${table} WHERE id=? AND NOT (${CANCELLED_SQL}))
    AND (? IS NULL OR COALESCE((SELECT value FROM settings WHERE key='apex_bridge_mode'),'shadow')=?)`)
    .run(now,writer,writer,source,ref,state,now,ref,mode,mode);
}

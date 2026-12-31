import { TUNE } from './tune.js';
import { withDeliveryPlaces } from './delivery-fields.js';
import { personName } from './person-names.js';
import { apexOrderNumber, talabatReference } from './order-identifiers.js';
// طلبات: one monitor screen (Firefox on a PC that stays on, signed in with the call center's Talabat account that sees
// every branch) reads Order History and each order's details, and pushes them here. Per order we keep the times
// (received, accepted and how fast, picked up, delivered, cancelled), the cancellation owner and reason, the items and
// the subtotal. Customer matching fields are kept separately, for matching only. Each order is then tied to its Apex order (who entered it and when).
import { addDays, businessDay, iso, validDate, isOperating } from './time.js';
import { sha256, randomToken } from './security.js';
import { compareItems, itemKey, SEED } from './items.js';
import { perDish } from './transfer.js';
import { talabatStatus } from './transfer-cancellation.js';
import { resolveOrders, customerOf, fullerAddress, parseJson, goneAtOnce } from './order-match.js';
import { TALABAT_PRODUCTS } from './menu-seed.js';
// Live orders carry Talabat's product number: the dish's menu name (English, as Order History and the item map use it).
const PRODUCT_NAME = new Map(TALABAT_PRODUCTS.map(p => [p[0], p[1]]));
// One spelling of a branch: the live screen writes «الدهان, مدينتي», Order History «الدهان، مدينتي».
import { canonicalStore } from './store-names.js';
import { OUTLET_BRANCH } from './branch-closures.js';
const storeSpelling = canonicalStore;

const NOT_ENTERED_MIN = 10, STALE_MS = 5 * 60000, WINDOW_MIN = 45;
const cancelReady = o => o.status === 'CANCELLED' && !!o.cancelled_at && !!o.store && !!o.cancel_owner?.trim() && !!o.cancel_reason?.trim();
const statusRank = s => ({ NEW: 0, 'PREORDER ACCEPTED': 1, ACCEPTED: 1, READY: 2, 'READY FOR PICKUP': 2, 'PICKED UP': 3, 'IN DELIVERY': 3, COMPLETED: 4, DELIVERED: 4, CANCELLED: 5, REJECTED: 5 })[s];
// Talabat's Arabic page writes the owner inside the reason («المالك: المنصة — تعديل الطلب غير ممكن»).
const OWNER_AR = [[/المنص|طلبات/, 'Platform'], [/العميل|الزبون/, 'Customer'], [/المطعم|المتجر|الفرع|الشريك/, 'Vendor'], [/الطيار|السائق|المندوب|التوصيل/, 'Transport']];
function cancelParts(d, listed) {
  let owner = String(d?.cancelOwner || '').trim(), reason = String(d?.cancelReason || '').trim();
  const m = !owner && reason.match(/^(?:المالك|Owner)\s*[:：]\s*([^—]+?)\s*(?:—\s*(.*))?$/i);
  if (m) { owner = m[1]; reason = m[2] || ''; }
  if (/[\u0600-\u06FF]/.test(owner)) owner = OWNER_AR.find(([re]) => re.test(owner))?.[1] || owner;
  if (['Vendor', 'Customer', 'Platform', 'Rider'].includes(listed)) owner = listed;   // the list's «Issues» column: whom Talabat charges it to
  return [owner.slice(0, 60) || null, reason.slice(0, 300) || null];
}
const FINAL = new Set(['COMPLETED', 'CANCELLED', 'REJECTED', 'DELIVERED']);
const KNOWN_STATUS = new Set([...FINAL, 'NEW', 'ACCEPTED', 'READY', 'READY FOR PICKUP', 'PICKED UP', 'IN DELIVERY', 'PREORDER ACCEPTED']);
const KNOWN_STEP = new Set(['DISPLAYED_AT_VENDOR', 'ACCEPTED', 'PICKED_UP', 'DELIVERED', 'COMPLETED', 'CANCELLED', 'REJECTED']);
const KNOWN_OWNER = new Set(['Customer', 'Vendor', 'Platform', 'Transport', 'Rider']);
const norm = x => String(x || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/^\s*(فرع|الدهان)[\s,،]*/g, '').trim();
// "الدهان، التجمع الخامس - البنفسج" ~ "التجمع"; "الدهان سيتي ستار مول" ~ "سيتي ستار".
// Talabat store names → the Apex branch they are (the stores do not carry the branch's name).
const STORE_AREA = [[/سيتي ستار|مكرم عبيد|makram|city ?stars|nasr|نصر/i, 'نصر'], [/مدينتي|madinaty|ساوث بارك/i, 'مدينتي'], [/التجمع|البنفسج|tagamo|banafseg|الخامس/i, 'التجمع']];
const area = s => STORE_AREA.find(([re]) => re.test(String(s || '')))?.[1] || null;
// One name per branch on the pages and in the messages (Talabat shows each store in Arabic and in English).
const BRANCH_NAME = { 'نصر': 'مدينة نصر', 'مدينتي': 'مدينتي', 'التجمع': 'التجمع' };
const storeName = s => BRANCH_NAME[area(s)] || s || null;
function sameBranch(a, b) {
  const ka = area(a), kb = area(b);
  if (ka && kb) return ka === kb;
  const x = norm(a), y = norm(b);
  if (!x || !y) return null;
  const words = s => s.split(/[\s،,\-]+/).filter(w => w.length > 2);
  return words(x).some(w => y.includes(w)) || words(y).some(w => x.includes(w));
}

function setup(app) {
  const { db, fail } = app;
  const setting = async k => (await db.prepare('SELECT value FROM settings WHERE key = ?').get(k))?.value ?? null;
  // Once: the statuses kept in Arabic before 12-24, so the past days' cancellations are counted too.
  let statusesDone = false;
  async function oldStatuses() {
    if (statusesDone) return;
    if (await setting('talabat_status_en')) { statusesDone = true; return; }
    const seen = (await db.prepare('SELECT DISTINCT status FROM talabat_orders WHERE status IS NOT NULL').all()).map(r => r.status).filter(s => talabatStatus(s) !== s).slice(0, 40);
    // One pass over the table, not one for each spelling.
    if (seen.length) await db.prepare(`UPDATE talabat_orders SET status = CASE status ${seen.map(() => 'WHEN ? THEN ?').join(' ')} ELSE status END WHERE status IN (${seen.map(() => '?').join(',')})`).run(...seen.flatMap(s => [s, talabatStatus(s)]), ...seen);
    await put('talabat_status_en', 1); statusesDone = true;
  }
  const put = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
  const ms = v => { const t = Date.parse(v); return Number.isFinite(t) ? t : null; };

  // ---- the monitor screen's key (made from the admin page, handed to the extension on that PC) ----
  app.route('GET', '/api/talabat/token', async ctx => {
    await app.requireAdmin(ctx);
    const last = Number(await setting('talabat_last_push')) || null;
    const screens = Object.entries(parseJson(await setting('talabat_screens'), {})).map(([id, x]) => ({ id, ...x, at: iso(x.at), ageSeconds: Math.round((ctx.now - x.at) / 1000) }));
    return { linked: !!await setting('talabat_token_hash'), lastPush: iso(last), ageSeconds: last ? Math.round((ctx.now - last) / 1000) : null, screens };
  });
  app.route('POST', '/api/talabat/token', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const token = 'tal_' + randomToken(24);
    // «extra»: one more Firefox profile showing a branch's Live Orders (Karim 31-10); it reads and acts on its own live
    // screen only. The main screen (Order History + WhatsApp) keeps its key. A new main key replaces only the main one.
    if (ctx.body?.extra === true) {
      const list = parseJson(await setting('talabat_token_extra'), []);
      await put('talabat_token_extra', JSON.stringify([sha256(token), ...list].slice(0, 10)));
    } else await put('talabat_token_hash', sha256(token));
    await app.audit('talabat_token_created', null, { actor: who.name, extra: ctx.body?.extra === true });
    return { token, extra: ctx.body?.extra === true };
  });

  // ---- the monitor pushes what it read ----
  // The extension's own key (a linked Talabat screen) or its device key: also used by the website's central panel (site.js).
  app.extensionAuth = async ctx => {
    const hash = await setting('talabat_token_hash'), given = ctx.header('x-talabat-token'), extras = parseJson(await setting('talabat_token_extra'), []);
    const main = !!hash && !!given && sha256(given) === hash;
    const device = !given && app.config.deviceTokens.includes(ctx.header('x-device-token') || '');
    if (!device && (!given || (!main && !extras.includes(sha256(given))))) fail(401, 'مفتاح شاشة طلبات غير صحيح');
    return { main, device };
  };
  app.route('POST', '/api/talabat/push', async ctx => {
    const hash = await setting('talabat_token_hash'), given = ctx.header('x-talabat-token'), extras = parseJson(await setting('talabat_token_extra'), []);
    const main = !!hash && !!given && sha256(given) === hash;
    // A Live Orders tab on any PC with the extension (not linked from admin) signs with the extension's device key.
    const device = !given && app.config.deviceTokens.includes(ctx.header('x-device-token') || '');
    if (!device && (!given || (!main && !extras.includes(sha256(given))))) fail(401, 'مفتاح شاشة طلبات غير صحيح');
    const now = ctx.now, list = (Array.isArray(ctx.body?.orders) ? ctx.body.orders : []).slice(0, 800), writes = [];
    // Each Talabat screen says it is alive every minute: its version, how many live orders it sees, the last detail read.
    const sc = ctx.body?.screen;
    let screenNow = null;
    if (sc && /^[a-z0-9]{4,12}$/.test(String(sc.id || ''))) {
      const all = parseJson(await setting('talabat_screens'), {});
      const before = all[sc.id];
      all[sc.id] = { at: now, version: String(sc.version || '').slice(0, 12), kind: ['main', 'extra', 'device'].includes(sc.kind) ? sc.kind : null, live: Number(sc.live) || 0,
        readAt: sc.readAt ? String(sc.readAt).slice(0, 30) : all[sc.id]?.readAt ?? null, readCode: sc.readCode ? String(sc.readCode).replace(/\D/g, '').slice(0, 10) : all[sc.id]?.readCode ?? null,
        readOk: sc.readAt ? sc.readOk === true : all[sc.id]?.readOk ?? null, readFail: sc.readAt ? (sc.readFail ? String(sc.readFail).slice(0, 80) : null) : all[sc.id]?.readFail ?? null,
        actionError: sc.actionError ? String(sc.actionError).slice(0, 100) : null };
      // The branch this screen shows, known also while it has no orders: its only outlet, or the store of its live orders.
      const outlets = [...new Set((Array.isArray(ctx.body?.availability) ? ctx.body.availability : []).map(x => String(x?.outlet || '').replace(/\D/g, '')).filter(Boolean))];
      const stores = [...new Set((Array.isArray(ctx.body?.codes) ? ctx.body.codes : []).map(c => c?.store && storeName(storeSpelling(c.store))).filter(Boolean))];
      const shown = stores.length ? stores : outlets.length === 1 && OUTLET_BRANCH[outlets[0]] ? [storeName(OUTLET_BRANCH[outlets[0]].replace(/ى$/, 'ي'))] : null;
      if (shown || before?.branches) all[sc.id].branches = shown ? shown.slice(0, 5) : before.branches;
      // Karim 12-31 (#2045): when this screen came back after being away, and its first push of the operating day.
      all[sc.id].backAt = !before || now - before.at > 4 * 60000 ? now : before.backAt ?? null;
      all[sc.id].dayAt = before && isOperating(now) && businessDay(before.at) !== businessDay(now) ? now : before?.dayAt ?? null;
      screenNow = all[sc.id];
      const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 20);
      await put('talabat_screens', JSON.stringify(Object.fromEntries(keep)));
    }
    // Each outlet's state on Talabat (open/closed/busy, reason, until): closure alerts and the closures report.
    if (Array.isArray(ctx.body?.availability) && app.talabatAvailability) await app.talabatAvailability(ctx.body.availability, now, sc?.id);
    // What is on a live screen right now (Karim 01-11: the transfer page lists only those): every screen sends its live
    // orders at least once a minute; an order not sent by any screen for 3 minutes has left the live screen.
    if (Array.isArray(ctx.body?.codes)) {
      const seenNow = parseJson(await setting('talabat_live_now'), {});
      for (const c of ctx.body.codes.slice(0, 200)) { const id = String(c?.id || '').replace(/\D/g, '').slice(0, 20); if (id.length >= 6) seenNow[id] = now; }
      seenNow._screen = now;
      for (const [k, v] of Object.entries(seenNow)) if (now - v > 30 * 60000) delete seenNow[k];
      await put('talabat_live_now', JSON.stringify(seenNow));
    }
    // From Live Orders: the short code (#2703) next to the full number; it is what is written on Apex next to the customer.
    for (const c of (Array.isArray(ctx.body?.codes) ? ctx.body.codes : []).slice(0, 200)) {
      const id = String(c.id || '').replace(/\D/g, '').slice(0, 20), code = String(c.code || '').replace(/\D/g, '').slice(0, 10);
      if (id.length < 6 || !code) continue;
      // First seen on a live screen: its time counts as received until Order History gives the real one, so the order shows
      // on the transfer page at once (Karim 31-10: live orders on other PCs never appeared until History caught up).
      writes.push(db.prepare('INSERT INTO talabat_orders (id, day, code, store, first_seen, updated_at, received_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET code = excluded.code, store = COALESCE(talabat_orders.store, excluded.store), received_at = CASE WHEN talabat_orders.received_at IS NULL AND talabat_orders.placed_at IS NULL THEN excluded.received_at ELSE talabat_orders.received_at END')
        .bind(id, businessDay(now), code, storeSpelling(c.store), now, now, now));
      // A payment badge seen on the live card (its exact words), kept for the transfer page.
      if (c.pay) writes.push(db.prepare(`INSERT INTO match_profiles (source, ref, data) VALUES ('talabat',?,?)
        ON CONFLICT(source, ref) DO UPDATE SET data = json_set(match_profiles.data, '$.livePay', json_extract(excluded.data, '$.livePay'))
        WHERE json_extract(match_profiles.data, '$.livePay') IS NOT json_extract(excluded.data, '$.livePay')`)
        .bind(id, JSON.stringify({ livePay: String(c.pay).slice(0, 40) })));
    }
    // Anything the screen showed that is not known yet is kept (listed under «اللي المرصد اتعلمه»), never dropped.
    const unknown = [];
    for (const o of list) {
      if (!o || typeof o !== 'object') continue;
      const st = talabatStatus(o.status);
      if (st && !KNOWN_STATUS.has(st)) unknown.push(['talabat', 'حالة: ' + st, o.id]);
      for (const k of Object.keys(o.detail?.milestones || {})) if (!KNOWN_STEP.has(k)) unknown.push(['talabat', 'خطوة: ' + k, o.id]);
      if (o.detail?.cancelOwner && !KNOWN_OWNER.has(o.detail.cancelOwner)) unknown.push(['talabat', 'الإلغاء على: ' + o.detail.cancelOwner, o.id]);
    }
    for (const u of unknown.slice(0, 20)) await app.learn?.unknown(...u, now);
    const accepted = [], priorRows = new Map(), seen = new Set();
    const ids = [...new Set(list.filter(o => o && typeof o === 'object').map(o => String(o.id || '').replace(/\D/g, '').slice(0, 20)).filter(id => id.length >= 6))];
    const priorSql = `SELECT t.id,t.status,t.items,t.cancel_owner,t.milestones,i.observed_at,p.data AS profile FROM talabat_orders t
      LEFT JOIN order_ingest i ON i.source='talabat' AND i.ref=t.id
      LEFT JOIN match_profiles p ON p.source='talabat' AND p.ref=t.id WHERE t.id IN `;
    for (let offset = 0; offset < ids.length; offset += 50) {
      const chunk = ids.slice(offset, offset + 50);
      for (const row of await db.prepare(priorSql + '(' + chunk.map(() => '?').join(',') + ')').all(...chunk)) priorRows.set(row.id, row);
    }
    let pendingWrites = [], pendingOrders = [];
    const flushOrders = async () => {
      if (!pendingWrites.length) return;
      const committed = await db.batch(pendingWrites);
      for (const item of pendingOrders) if (committed[item.orderIndex].changes) accepted.push(item.order);
      pendingWrites = []; pendingOrders = [];
    };
    for (const o of list) {
      if (!o || typeof o !== 'object') continue;
      const id = String(o.id || '').replace(/\D/g, '').slice(0, 20);
      if (id.length < 6) continue;
      if (seen.has(id)) {
        // Duplicate IDs in one input retain sequential semantics, without penalizing normal unique batches.
        await flushOrders();
        priorRows.set(id, await db.prepare(priorSql + '(?)').get(id));
      }
      seen.add(id);
      const prior = priorRows.get(id), meta = prior;
      const observed = ms(o.observedAt);
      if (o.observedAt && (!observed || observed > now + 300000)) continue;
      // Karim 12-24 (#4124…#4130 had only a code): a live screen's details carry no reading time, so once Order History had seen the order they
      // were thrown away and the screen never sent them again. They still fill an order that has no dishes or no phone; a status is never taken so.
      // 12-26 (#4430): the same for an order Order History read only by its look (no product ids): it has dishes and a phone, but no bill, area or payment.
      const whole = list => Array.isArray(list) && list.some(x => x?.productId);
      const fills = !o.observedAt && !o.status && o.detail && !ctx.body?.history && (!parseJson(prior?.items, [])?.length || !parseJson(prior?.profile, {})?.phone || (whole(o.detail.items) && !whole(parseJson(prior?.items, []))));
      if (meta?.observed_at && !fills && (!observed || observed < meta.observed_at)) continue;
      const incoming = talabatStatus(o.status);
      // The cancelled list read again: only what changed is written.
      if (ctx.body?.history && !o.detail && prior?.status === incoming && (!o.owner || prior.cancel_owner === o.owner) && (o.earnings == null || parseJson(prior.milestones, {})?.EARNINGS === o.earnings)) continue;
      if (prior?.status && incoming && statusRank(incoming) != null && statusRank(prior.status) != null && statusRank(incoming) < statusRank(prior.status)) continue;
      if (FINAL.has(prior?.status) && incoming && incoming !== prior.status && !(ctx.body?.history && incoming === 'CANCELLED')) continue;   // Talabat's own cancelled list is the last word
      // Optimistic guard makes the observation + order + profile one atomic update.
      const guard = "NOT EXISTS (SELECT 1 FROM order_ingest WHERE source = 'talabat' AND ref = ? AND COALESCE(observed_at, 0) > ?)";
      const orderWrites = [];
      const guardTime = observed || meta?.observed_at || 0;
      // The exact time comes with the details; until then the time shown on the list row (to the minute).
      const placed = ms(o.placedAt) || ms(o.receivedAt) || ms(o.listAt), d = o.detail || null;
      const fromSource = { ...(o.customer || {}), ...(d?.customer || {}) };
      const addresses = [fromSource.addressDetails, d?.address, fromSource.address, o.address, fromSource];
      const addressPart = (...keys) => {
        for (const a of addresses) for (const k of keys) {
          const v = a?.[k], text = typeof v === 'string' ? v : v?.name || v?.title || v?.label;
          if (typeof text === 'string' && text.trim()) return text.trim();
        }
        return '';
      };
      const rawAddress = typeof fromSource.address === 'string' && fromSource.address.trim() ? fromSource.address : addressPart('formattedAddress', 'address');
      const address = withDeliveryPlaces(rawAddress, {
        compound: addressPart('compound', 'compoundName'), mainStreet: addressPart('mainStreet', 'mainStreetName', 'mainRoad'),
        street: addressPart('street', 'streetName'),
      });
      const customer = customerOf({ ...fromSource, address, phone: d?.customer?.phone || o.customer?.phone || o.phone || '' });
      const bill = Array.isArray(d?.bill) ? d.bill.slice(0, 20).map(x => ({ k: String(x?.k || '').slice(0, 60), text: String(x?.text || '').slice(0, 200) })).filter(x => x.text) : null;
      if (Object.values(customer).some(Boolean) || bill?.length) {
        const old = parseJson(prior?.profile, {});
        for (const [k, v] of Object.entries(customer)) if (v) old[k] = k === 'address' ? fullerAddress(old.address, v) : v;
        if (typeof fromSource.nameEn === 'string' && fromSource.nameEn.trim()) { old.nameEn = fromSource.nameEn.trim().slice(0, 160); old.name = personName(old.nameEn); }   // the server's list, not the older one inside the extension
        else if (customer.name && customer.name !== parseJson(prior?.profile, {})?.name) delete old.nameEn;
        if (bill?.length) old.bill = bill;   // the bill lines as Talabat shows them, for the transfer page
        orderWrites.push(db.prepare("INSERT INTO match_profiles (source, ref, data) SELECT 'talabat',?,? WHERE " + guard + " ON CONFLICT(source, ref) DO UPDATE SET data = excluded.data").bind(id, JSON.stringify(old), id, guardTime));
      }
      const previousItems = parseJson(prior?.items, []);
      const readItems = Array.isArray(d?.items) ? d.items.filter(x => x && typeof x === 'object').slice(0, 60) : null;
      // 12-26: a reading without dishes, or one taken only for the missing phone (no reading time), never replaces dishes already read;
      // only a fuller one (Talabat's product ids where there were none) does.
      const keepItems = previousItems.length && (!readItems?.length || (fills && meta?.observed_at && !(readItems.some(x => x?.productId) && !previousItems.some(x => x?.productId))));
      const incomingItems = keepItems ? null : readItems;
      // Karim 12-08 (#8512, #8516): a screen that reads the order from the page's look (no product ids) must never replace the same
      // order already read whole from the page's data (product ids, add-ons, prices). The earlier full read is kept as it was.
      const downgrade = !!incomingItems?.length && !incomingItems.some(x => x?.productId) && previousItems.some(x => x?.productId);
      const itemName = item => String(item?.nameShown || item?.name || '').trim().toLowerCase();
      const previousNote = item => {
        // A drawer without the note must not erase it. Only carry it when the line is unambiguous in both reads.
        const sameLine = other => itemName(other) === itemName(item) && (Number(other.qty) || 1) === (Number(item.qty) || 1);
        const matches = previousItems.filter(sameLine);
        return matches.length === 1 && incomingItems.filter(sameLine).length === 1 ? matches[0].note : null;
      };
      const items = incomingItems && !downgrade ? JSON.stringify(incomingItems.map(x => {
        const note = String(x.note || previousNote(x) || '').replace(/^\s*\*+\s*/, '').trim().slice(0, 200);
        return { qty: Number(x.qty) || 1, name: String(PRODUCT_NAME.get(String(x.productId || '')) || x.name || '').slice(0, 120), ...(x.productId ? { productId: String(x.productId).slice(0, 20), nameShown: String(x.name || '').slice(0, 120) } : {}), price: Number(x.price) || null,
          modifiers: Array.isArray(x.modifiers) ? [...new Set(x.modifiers.map(v => String(v || '').trim().slice(0, 120)).filter(Boolean))].slice(0, 20) : [], modifierRead: x.modifierRead === true, modifierComplete: x.modifierComplete === true,
          // The customer's note under the dish (Karim 11-11, #753: «عايز سلطه زبادي بدل البطاطس ومخلل بدل طحينه» was lost).
          ...(note ? { note } : {}),
          options: Array.isArray(x.options) ? x.options.slice(0, 20).map(v => ({ qty: Number(v?.qty) > 0 ? Number(v.qty) : null, name: String(v?.name || '').slice(0, 120), price: Number(v?.price) || null, ...(v?.productId ? { productId: String(v.productId).slice(0, 20) } : {}) })).filter(v => v.name) : [],
          discountLines: Array.isArray(x.discountLines) ? x.discountLines.slice(0, 6).map(v => String(v || '').trim().slice(0, 160)).filter(Boolean) : [] };
      })) : null;
      orderWrites.push(db.prepare(`INSERT INTO talabat_orders (id, day, vendor_id, store, status, billable, placed_at, total, received_at, accept_seconds, accepted_at, picked_up_at, delivered_at,
          cancelled_at, cancel_owner, cancel_reason, items, subtotal, delivery_type, milestones, detail_at, first_seen, updated_at)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard}
        ON CONFLICT(id) DO UPDATE SET day = CASE WHEN excluded.placed_at IS NOT NULL THEN excluded.day ELSE talabat_orders.day END, vendor_id = COALESCE(excluded.vendor_id, talabat_orders.vendor_id), store = COALESCE(excluded.store, talabat_orders.store),
          status = COALESCE(excluded.status, talabat_orders.status), billable = COALESCE(excluded.billable, talabat_orders.billable), placed_at = CASE WHEN excluded.placed_at IS NOT NULL AND (talabat_orders.placed_at IS NULL OR talabat_orders.placed_at % 60000 = 0) THEN excluded.placed_at ELSE talabat_orders.placed_at END,
          total = COALESCE(excluded.total, talabat_orders.total), received_at = COALESCE(excluded.received_at, talabat_orders.received_at),
          accept_seconds = COALESCE(excluded.accept_seconds, talabat_orders.accept_seconds), accepted_at = COALESCE(excluded.accepted_at, talabat_orders.accepted_at),
          picked_up_at = COALESCE(excluded.picked_up_at, talabat_orders.picked_up_at), delivered_at = COALESCE(excluded.delivered_at, talabat_orders.delivered_at),
          cancelled_at = COALESCE(excluded.cancelled_at, talabat_orders.cancelled_at), cancel_owner = COALESCE(excluded.cancel_owner, talabat_orders.cancel_owner),
          cancel_reason = COALESCE(excluded.cancel_reason, talabat_orders.cancel_reason), items = COALESCE(excluded.items, talabat_orders.items), milestones = COALESCE(excluded.milestones, talabat_orders.milestones),
          subtotal = COALESCE(excluded.subtotal, talabat_orders.subtotal), delivery_type = COALESCE(excluded.delivery_type, talabat_orders.delivery_type),
          detail_at = CASE WHEN excluded.detail_at IS NOT NULL THEN excluded.detail_at WHEN excluded.status IS NOT talabat_orders.status THEN NULL ELSE talabat_orders.detail_at END,
          updated_at = excluded.updated_at`)
        .bind(id, businessDay(placed || now), o.vendorId ? String(o.vendorId).slice(0, 20) : null, storeSpelling(o.store), talabatStatus(o.status).slice(0, 40) || null,
          d?.billable ? String(d.billable).slice(0, 40) : null, placed, Number(o.total) || null, ms(d?.receivedAt), Number.isFinite(d?.acceptSeconds) ? d.acceptSeconds : null, ms(d?.acceptedAt),
          ms(d?.pickedUpAt), ms(d?.deliveredAt), ms(d?.cancelledAt), ...cancelParts(d, o.owner),
          items, Number(d?.subtotal) || null, d?.deliveryType ? String(d.deliveryType).slice(0, 60) : null, d?.milestones || Number.isFinite(o.earnings) ? JSON.stringify({ ...parseJson(prior?.milestones, {}), ...(d?.milestones || {}), ...(Number.isFinite(o.earnings) ? { EARNINGS: o.earnings } : {}) }).slice(0, 2000) : null, d ? now : null, now, now, id, guardTime));
      orderWrites.push(db.prepare("INSERT INTO order_ingest (source, ref, observed_at, updated_at) VALUES ('talabat',?,?,?) ON CONFLICT(source, ref) DO UPDATE SET observed_at = MAX(COALESCE(order_ingest.observed_at,0),COALESCE(excluded.observed_at,0)), updated_at = excluded.updated_at").bind(id, observed, now));
      pendingOrders.push({ order: o, orderIndex: pendingWrites.length + orderWrites.length - 2 });
      pendingWrites.push(...orderWrites);
      if (pendingOrders.length >= 25) await flushOrders();
    }
    await flushOrders();
    if (writes.length) await db.batch(writes);
    // Cancelled orders of past days being read (an order every few seconds): today's match is not worked out again for them, nor the alerts forced.
    const todays = !ctx.body?.history || accepted.some(o => businessDay(ms(o.placedAt) || ms(o.listAt) || ms(o.detail?.receivedAt) || now) === businessDay(now));
    if ((writes.length || accepted.length) && todays) { matchRevision++; matchCache.clear(); }
    await put('talabat_last_push', now);
    await oldStatuses();
    // What the monitor should open next: orders never read in detail or whose status changed since, and orders still
    // waiting at the branch (new / accepted / ready) read over a minute ago.
    const cancellationPending = "t.status = 'CANCELLED' AND (t.cancelled_at IS NULL OR NULLIF(TRIM(t.store),'') IS NULL OR NULLIF(TRIM(t.cancel_owner),'') IS NULL OR NULLIF(TRIM(t.cancel_reason),'') IS NULL)";
    // Only Order History can open an order: a live screen's push neither asks for one nor uses up its five tries (12-24: 8 of the 11
    // cancelled orders of 23 December were given up without ever being opened).
    // Today's only: the past days' cancellations are read by their own job (12-24: the month's 468 filled this list, and the live orders waiting
    // for their details were not opened). An order still to be made comes before a cancelled one.
    const history = list.some(o => o && (o.listAt || o.placedAt || o.status));
    const want = !history || ctx.body?.history ? [] : await db.prepare(`SELECT t.id FROM talabat_orders t LEFT JOIN order_ingest i ON i.source = 'talabat' AND i.ref = t.id
      WHERE t.updated_at >= ? AND t.day = ? AND (((${cancellationPending}) AND COALESCE(i.detail_attempts,0) < 5 AND COALESCE(i.detail_retry_at,0) <= ?)
      OR (t.status IS NOT 'CANCELLED' AND (t.detail_at IS NULL OR (t.status NOT IN ('COMPLETED','REJECTED','DELIVERED','PICKED UP') AND t.detail_at < ?))))
      ORDER BY (t.status IS NOT 'CANCELLED' AND t.detail_at IS NULL) DESC, t.status = 'CANCELLED' DESC, t.detail_at IS NOT NULL, t.placed_at DESC LIMIT 4`).all(now - 12 * 3600000, businessDay(now), now, now - 60000);
    // Retry only requested incomplete cancellations, bounded and persisted across restarts.
    if (want.length) await db.batch(want.map(({ id }) => db.prepare(`INSERT INTO order_ingest (source,ref,detail_attempts,detail_retry_at,updated_at)
      SELECT 'talabat',id,1,?,? FROM talabat_orders WHERE id=? AND status='CANCELLED'
      ON CONFLICT(source,ref) DO UPDATE SET detail_attempts=order_ingest.detail_attempts+1, detail_retry_at=excluded.detail_retry_at, updated_at=excluded.updated_at`).bind(now + 60000, now, id)));
    const alertWork = maybeAlerts(now, todays && accepted.some(o => talabatStatus(o.status) === 'CANCELLED'));
    if (db.kind === 'd1') ctx.waitUntil(alertWork.catch(error => console.error('Talabat alert pass failed', error?.message)));
    else await alertWork;
    // WhatsApp (when on): the customers' numbers for the welcome and the survey; «phones» tells the screen to read them.
    await app.whatsapp?.take(accepted, now);
    // Talabat's cancellations as a branch's screen reads them: whose reason is still missing, or that it is finished.
    let need = [];
    const past = ctx.body?.history;
    if (past) {
      if (past.done) await historyDone(past, now);
      else if (past.range === 'today') need = list.length && !list.some(o => o?.detail) ? await emptyToOpen(ids) : [];
      else if (list.length > 1) need = await cancelsToOpen(ids);
    }
    // This screen's live page shows a branch whose new orders it does not receive: the extension opens the page again (3.1.99).
    let reload = false;
    if (sc && isOperating(now)) {
      const shows = new Set([...(Array.isArray(ctx.body?.availability) ? ctx.body.availability : []).map(a => storeName(a?.name)), ...(Array.isArray(ctx.body?.codes) ? ctx.body.codes : []).map(c => storeName(c?.store))].filter(Boolean));
      if (shows.size) reload = (await frozenNow(now).catch(() => [])).some(f => shows.has(f.branch));
    }
    // Karim 12-24: orders this page shows and whose details never reached the Marsad. A page sends each order once; opened again, it sends them all
    // (the extension: at most every 5 minutes, never over an open window). Only the last half hour, so a page is not reloaded for nothing.
    if (sc && !reload && Array.isArray(ctx.body?.codes) && ctx.body.codes.length) {
      const shown = [...new Set(ctx.body.codes.map(c => String(c?.id || '').replace(/\D/g, '').slice(0, 20)).filter(id => id.length >= 6))].slice(0, 50);
      if (shown.length) reload = !!await db.prepare(`SELECT 1 AS x FROM talabat_orders WHERE id IN (${shown.map(() => '?').join(',')}) AND (items IS NULL OR items = '[]') AND first_seen BETWEEN ? AND ? LIMIT 1`).get(...shown, now - 30 * 60000, now - 90000);
    }
    // Karim 12-31: a page left open overnight may hold yesterday's connection and receive nothing: opened again once at the start of the day.
    if (sc && !reload && screenNow?.dayAt && now - screenNow.dayAt < 150000) reload = true;
    const job = sc && !past ? await nextHistory(sc, now, screenNow).catch(() => null) : null;
    return { ok: true, ...(reload ? { reload } : {}), ...(job ? { historyJob: job } : {}), ...(past ? { need } : {}), want: want.map(r => r.id), phones: main && !!await app.whatsapp?.wantPhones(), serverNow: iso(now) };
  }, { limit: 1024 * 1024 });

  // ---- Talabat's own cancellations (12-24) ----
  // Each branch's live screen reads its Order History, filtered to the cancelled orders: the last 30 days the first time, then the last 7,
  // every two hours. What is covered is kept per branch, so a report can say which days are not known yet.
  const versionOf = v => String(v || '').split('.').reduce((n, x) => n * 1000 + (Number(x) || 0), 0), READS_HISTORY = versionOf('3.1.100'), EVERY = 2 * 3600000;
  const historyState = async () => { const s = parseJson(await setting('talabat_cancels_read'), null); return { branches: {}, screens: {}, lease: {}, ...(s && typeof s === 'object' ? s : {}) }; };
  const READS_TODAY = versionOf('3.1.105');
  async function nextHistory(sc, now, screen) {
    if (versionOf(sc.version) < READS_HISTORY) return null;
    const branches = parseJson(await setting('talabat_screens'), {})[sc.id]?.branches || [];
    if (!branches.length) return null;
    const s = await historyState(), mine = s.screens[sc.id];
    if (Object.values(s.lease).some(l => l.until > now && (l.screen === sc.id || l.branches.some(b => branches.includes(b))))) return null;
    // An order of today that never came is read first: only this branch's screen can see it.
    const due = versionOf(sc.version) >= READS_TODAY && app.talabatTodayDue ? await app.talabatTodayDue(branches, screen, s, now) : null;
    if (due) {
      const was = s.today?.[due.branch] || {}, tries = Object.fromEntries(Object.entries(was.tries || {}).filter(([k]) => k.startsWith(businessDay(now))));
      for (const k of due.keys) tries[k] = (tries[k] || 0) + 1;
      s.today = { ...s.today, [due.branch]: { at: now, tries } };
      s.lease[sc.id] = { screen: sc.id, branches, until: now + 5 * 60000 };
      await put('talabat_cancels_read', JSON.stringify(s));
      return { range: 'today' };
    }
    // The same screen again: after two hours; after three minutes while reasons are left to read; after 20 when it failed.
    if (mine && now - mine.at < (mine.left ? 3 * 60000 : mine.ok ? EVERY : 20 * 60000)) return null;
    const late = branches.filter(b => { const x = s.branches[b]; return !x || x.left || now - x.at >= EVERY; });
    if (!late.length) return null;
    const recent = late.every(b => s.branches[b]?.ok && now - s.branches[b].at < 4 * 86400000);
    for (const [k, l] of Object.entries(s.lease)) if (l.until <= now) delete s.lease[k];
    // Reasons still missing may belong to the older weeks: the long period stays until none is left.
    s.lease[sc.id] = { screen: sc.id, branches, until: now + 15 * 60000 };
    await put('talabat_cancels_read', JSON.stringify(s));
    return { range: recent && late.every(b => !s.branches[b].left) ? 'last_7_days' : 'last_30_days' };
  }
  async function historyDone(m, now) {
    const s = await historyState(), id = String(m.screen || ''), lease = s.lease[id];
    if (!lease) return;
    delete s.lease[id];
    if (m.range === 'today') {   // today's orders, not a reading of the cancellations
      for (const b of lease.branches) if (s.today?.[b]) s.today[b] = { ...s.today[b], done: now, ok: m.ok === true, rows: Number(m.rows) || 0, read: Number(m.read) || 0, ...(m.note ? { note: String(m.note).slice(0, 160) } : {}) };
      await put('talabat_cancels_read', JSON.stringify(s)); return;
    }
    const ok = m.ok === true && validDate(String(m.from || '')), left = Math.max(0, Number(m.left) || 0), note = m.note ? { note: String(m.note).slice(0, 160) } : {};
    s.screens[id] = { at: now, ok, left, rows: Number(m.rows) || 0, ...note };
    for (const [k, x] of Object.entries(s.screens)) if (now - x.at > 7 * 86400000) delete s.screens[k];
    // Only the branches the list really held: an account that sees three may be standing on one.
    if (ok) for (const b of new Set((Array.isArray(m.stores) ? m.stores : []).map(x => storeName(storeSpelling(x))).filter(Boolean))) {
      const was = s.branches[b], joined = was?.ok && String(m.from) <= was.to;
      s.branches[b] = { at: now, ok: true, left, from: joined && was.from < m.from ? was.from : m.from, to: businessDay(now) };
    }
    await put('talabat_cancels_read', JSON.stringify(s));
  }
  // Today's list: the orders the Marsad has no dishes of (never seen on a live screen).
  async function emptyToOpen(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90);
      out.push(...await db.prepare(`SELECT id FROM talabat_orders WHERE id IN (${part.map(() => '?').join(',')}) AND (items IS NULL OR items = '[]') AND COALESCE(status,'') NOT IN ('CANCELLED','REJECTED')`).all(...part));
    }
    return out.map(r => r.id).slice(0, 8);
  }
  // Asked for in detail: the restaurant's own first, newest first; each order's reason is read once.
  async function cancelsToOpen(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90);
      out.push(...await db.prepare(`SELECT id, cancel_owner owner, placed_at at FROM talabat_orders WHERE id IN (${part.map(() => '?').join(',')}) AND status IN ('CANCELLED','REJECTED')
        AND NULLIF(TRIM(cancel_reason),'') IS NULL`).all(...part));
    }
    return out.sort((a, b) => (b.owner === 'Vendor') - (a.owner === 'Vendor') || (b.at || 0) - (a.at || 0)).slice(0, 200).map(r => r.id);
  }
  // For the reports: per branch, the first operating day known whole and the last one.
  app.talabatCancelsRead = async () => Object.fromEntries(Object.entries((await historyState()).branches).filter(([, x]) => x.ok).map(([b, x]) => [b, { from: addDays(x.from, 1), to: addDays(x.to, -1), at: x.at }]));

  // ---- Talabat order ↔ Apex order ----
  // Resolve links only from unique, full-evidence matches. Manual choices remain proposals.
  // Time-only and partial-code candidates remain unconfirmed and cannot teach.
  const matchCache = new Map(), matchFlights = new Map();
  let matchRevision = 0;
  async function matchDay(day, options = {}) {
    const teach = !!options.teach, cached = matchCache.get(day);
    if (!teach && !options.fresh && cached && Date.now() - cached.at < 8000) return cached.value;
    const running = db.kind === 'd1' ? null : matchFlights.get(day);
    if (running) { await running; if (!teach) return matchDay(day, options); }
    const revision = matchRevision;
    const flight = computeMatchDay(day, { teach });
    if (db.kind !== 'd1') matchFlights.set(day, flight);
    try {
      const value = await flight;
      if (revision === matchRevision) matchCache.set(day, { at: Date.now(), value });
      while (matchCache.size > 4) matchCache.delete(matchCache.keys().next().value);
      return value;
    } finally { if (matchFlights.get(day) === flight) matchFlights.delete(day); }
  }
  async function computeMatchDay(day, { teach = false } = {}) {
    const rows = await db.prepare('SELECT * FROM talabat_orders WHERE day = ? AND (placed_at IS NOT NULL OR received_at IS NOT NULL) ORDER BY placed_at').all(day);
    const r = await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(day);
    let d = null; try { d = r ? JSON.parse(r.data) : null; } catch {}
    // Apex orders of طلبات, and the ones deleted after the pilot took them (a Talabat order cancelled late is one of them).
    const apex = [...(d?.online || []).filter(a => a.kind === 'طلبات' && a.at), ...(d?.cancels || []).filter(a => a.kind === 'طلبات' && a.entry).map(a => ({ ...a, at: a.entry, cancelled: true }))]
      .map(a => ({ ...a, t: Date.parse(a.at), tag: a.tag || null }));
    const manual = new Map((await db.prepare('SELECT talabat_id, apex_no FROM talabat_links WHERE day = ?').all(day)).map(x => [x.talabat_id, x.apex_no]));
    const names = app.apexNameMap ? await app.apexNameMap() : {};
    const aliases = app.learn ? await app.learn.pairs('match-v2:branch:talabat') : new Map();
    const branchOk = (store, apexBranch) => {
      const known = aliases.get(store);
      if (known && [...known.values()].reduce((a, b) => a + b, 0) >= 3) return known.has(apexBranch);
      return sameBranch(store, apexBranch);
    };
    const windowFor = async store => {
      const v = app.learn ? await app.learn.values('match-v2:delay:talabat', store) : [];
      if (v.length < 10) return WINDOW_MIN * 60000;
      const s = [...v].sort((a, b) => a - b), p95 = s[Math.floor(s.length * 0.95)];
      return Math.min(90, Math.max(15, p95 / 60 * 1.5)) * 60000;
    };
    const learnedItems = new Map(), itemPairs = app.learn ? await app.learn.pairs('match-v2:item:talabat') : new Map();
    for (const [n, m] of itemPairs) { const ok = new Map([...m].filter(([, c]) => c >= 2)); if (ok.size) learnedItems.set(n, ok); }
    const ratios = app.learn ? await app.learn.values('match-v2:ratio:talabat', '-') : [], ratio = ratios.length >= 5 ? [...ratios].sort((x, y) => x - y)[Math.floor(ratios.length / 2)] : 1.13;
    const profiles = new Map((await db.prepare("SELECT ref, data FROM match_profiles WHERE source = 'talabat' AND ref IN (SELECT id FROM talabat_orders WHERE day = ?)").all(day)).map(x => [x.ref, parseJson(x.data, {})]));
    const windows = new Map(); for (const o of rows) if (!windows.has(o.store)) windows.set(o.store, await windowFor(o.store));
    const decision = resolveOrders(rows.map(o => ({ ...o, source: 'talabat', branch: o.store, anchor: o.accepted_at || o.received_at || o.placed_at,
      amount: o.total || o.subtotal, customer: profiles.get(o.id), items: parseJson(o.items, []), excluded: o.status === 'REJECTED' })), apex,
      { manual, branchOk, windowFor: o => windows.get(o.store), learned: learnedItems, ratio });
    const { matches, how } = decision, usedA = decision.used;
    const evidence = new Map(rows.map(o => [o.id, []]));
    const record = (kind,a,b,ref,value=null) => evidence.get(ref)?.push({kind,a,b,value});
    // Learning from independently confirmed links.
    if (teach && app.learn) for (const o of rows) {
      const a = matches.get(o.id), h = how.get(o.id);
      if (!a || (h !== 'code' && h !== 'evidence')) continue;
      if (o.store && a.branch) record('match-v2:branch:talabat', o.store, a.branch, o.id);
      const anchor = o.accepted_at || o.received_at;
      if (o.store && anchor) record('match-v2:delay:talabat', o.store, '-', o.id, Math.max(0, (a.t - anchor) / 1000));
    }
    // The items: what Talabat received against what was entered on Apex (translated, same quantity, a fitting price).
    const okReviews = new Set((await db.prepare("SELECT ref FROM exception_reviews WHERE source = 'talabatItems' AND day = ? AND verdict = 'ok'").all(day)).map(r => r.ref));
    const itemsOf = new Map();
    for (const o of rows) {
      const a = matches.get(o.id); let ti = null; try { ti = JSON.parse(o.items || 'null'); } catch {}
      if (!a || !Array.isArray(ti) || !ti.length || !Array.isArray(a.items) || !a.items.length) continue;
      const c = compareItems(perDish(ti, Number(o.subtotal)), a.items, { learned: learnedItems, ratio });
      c.reviewedOk = okReviews.has(o.id);
      itemsOf.set(o.id, c);
      const sure = how.get(o.id) === 'code' || how.get(o.id) === 'evidence';
      if (!teach || !app.learn || !sure || !c.ok) continue;   // only full-evidence automatic matches teach
      // Sure pairs teach the dish name and the price ratio. One left on each side with the same quantity and a fitting
      // price is the same dish under another name — also when the name is known with another Apex item (Talabat orders
      // are entered with Apex's own «طلبات» items); a wrong weight or dish has a price that does not fit, so it is never
      // learned. It counts once two orders showed it.
      for (const p of c.pairs) {
        record('match-v2:item:talabat', itemKey(p.talabat), String(p.apexNo).trim(), o.id);
        if (p.ratio && p.how === 'known') record('match-v2:ratio:talabat', '-', itemKey(p.talabat), o.id, p.ratio);
      }

    }
    if (teach && app.learn) await app.learn.replaceMany('talabat',evidence);
    const shape = (a, h, id) => a && { no: a.no, sn: a.sn ?? null, at: iso(a.t), user: names[a.user] || a.user || null, branch: a.branch, amount: a.amount ?? null, manual: h === 'manual', how: h || null, cancelled: !!a.cancelled,
      items: id && itemsOf.get(id) || null };
    return { rows, matches: new Map([...matches].map(([k, a]) => [k, shape(a, how.get(k), k)])), states: decision.states, hasApex: Array.isArray(d?.online), apexTags: apex.filter(a => a.tag).map(a => ({ tag: a.tag, branch: a.branch })), unmatchedApex: apex.filter(a => !usedA.has(String(a.no))).map(a => shape(a)) };
  }

  function talabatGaps(rows, now) {
    const by = new Map();
    // Orders seen with no hashtag (Order History only): one of them may be the «missing» one, so a gap around one is not alerted.
    const bare = new Map();
    const tOf = o => Number(o.placed_at || o.received_at || o.first_seen || 0);
    for (const o of rows) {
      if (!o.store) continue; const k = storeSpelling(o.store) || o.store, c = Number(o.code);
      if (!Number.isInteger(c) || c <= 0) { (bare.get(k) || bare.set(k, []).get(k)).push(tOf(o)); continue; }
      (by.get(k) || by.set(k, new Map()).get(k)).set(c, o);
    }
    const out = [];
    for (const [store, m] of by) {
      const codes = [...m.keys()].sort((a, b) => a - b); if (codes.length < 4) continue;
      const steps = codes.slice(1).map((c, i) => c - codes[i]);
      if (steps.filter(d => d === 1).length < steps.length * 0.6) continue;
      for (let i = 1; i < codes.length; i++) {
        const gap = codes[i] - codes[i - 1] - 1; if (gap < 1 || gap > 3) continue;
        const next = m.get(codes[i]), seen = Number(next.first_seen || next.placed_at || 0);
        const from = tOf(m.get(codes[i - 1])) - 2 * 60000, to = tOf(next) + 2 * 60000;
        if ((bare.get(store) || []).some(x => x >= from && x <= to)) continue;
        if (!seen || now - seen < 10 * 60000 || now - seen > 2 * 3600000) continue;
        for (let c = codes[i - 1] + 1; c < codes[i]; c++) out.push({ store, code: c, before: codes[i - 1], after: codes[i] });
      }
    }
    return out;
  }
  const ownerAr = v => { const t = String(v || '').replace(/^Owner:\s*/i, '').trim(); return /customer|عميل/i.test(t) ? 'العميل' : /rider|transport|طيار/i.test(t) ? 'طيار طلبات' : /vendor|restaurant|مطعم/i.test(t) ? 'المطعم' : /platform|talabat/i.test(t) ? 'طلبات' : t; };
  // ---- alerts: accepted and still not on Apex after 10 minutes (online group); cancelled (branches group) ----
  async function alerts(now) {
    const day = businessDay(now), m = await matchDay(day, { teach: true });
    const c = await db.prepare('SELECT rules FROM telegram_config WHERE id = 1').get();
    let r = {}; try { r = JSON.parse(c?.rules || '{}'); } catch {}
    const clock = t => new Date(t).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
    const out = [], det = app.apexDetails ? await app.apexDetails(day, { talabat: true }) : { extra: () => '' };
    // Cancelled on Talabat, still on Apex and not out: «لاغي» edit to the branch (apex-cancel.js), then the 5-minute cancel.
    if (app.talabatCancelNotes && m.hasApex) {
      const snap = parseJson((await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(day))?.data, {});
      const outNos = new Set([...(snap.lateOut || []), ...(snap.online || [])].filter(a => a.out).map(a => String(a.no)));
      await app.talabatCancelNotes(m.rows, m.matches, outNos, now).catch(() => 0);
    }
    // Karim 11-19 «راجع رسائل التيليجرام أنها تناسب اخر حاجه وصلنالها»: with the automatic transfer, «not on Apex» says
    // where the order stands on the transfer page (waiting for the cashier PC, stopped and why, taken by someone).
    // Karim 12-24: an order whose details never came has no acceptance time, so nobody was told and he found it himself. It counts from its arrival.
    const waitingSince = o => o.accepted_at || (!parseJson(o.items, [])?.length && !['CANCELLED', 'REJECTED', 'NEW', 'PENDING'].includes(o.status) ? o.received_at || o.placed_at : null);
    const where = app.transferWhere ? await app.transferWhere('talabat', m.rows.filter(o => waitingSince(o) && !m.matches.get(o.id) && o.status !== 'CANCELLED').map(o => o.id)) : () => '';
    for (const o of m.rows) {
      const store = o.store ? '\nالفرع: ' + storeName(o.store) : '', ref = o.id; // the short #code staff use; the long id only when there is no code
      // Written by the Marsad and Apex gave its number = entered, even while its row is not matched yet (12-24: 37 of 42 alerts said
      // «ولسه ماتضربش على Apex» and «اتسجل على Apex برقم 742» in the same message).
      const since = waitingSince(o);
      if (m.hasApex && !where.done?.(o.id) && since && !m.matches.get(o.id) && o.status !== 'CANCELLED' && now - since > TUNE.talabatNotEnteredMin * 60000 && now - since < 3 * 3600000)
        out.push({ key: 'talabat:notEntered:' + o.id, kind: 'talabatNotEntered', target: 'online', text: '🛵 طلبات | ⚠️ أوردر ' + (o.accepted_at ? 'اتقبل على طلبات' : 'وصل على طلبات من غير تفاصيل') + ' ولسه ماتضربش على Apex\n' + talabatReference(o) + store + '\n' + (o.accepted_at ? 'اتقبل' : 'وصل') + ' الساعة ' + clock(since) + '، وبقاله ' + Math.round((now - since) / 60000) + ' دقيقة' + (o.subtotal ? '\nقيمة الأوردر: ' + Math.round(o.subtotal) + ' ج' : '') + where(o.id) + (o.accepted_at ? '' : '\nافتحه على طلبات، ودوس «أنا هسجله بإيدي» في صفحة التحويل وسجله، واكتب الهاشتاج جنب الاسم') });
      if (cancelReady(o) && now - o.cancelled_at < 3 * 3600000) {
        const match = m.matches.get(o.id), apex = apexOrderNumber(match);
        out.push({ key: 'talabat:cancel:' + o.id + (apex ? '' : ':online'), kind: 'talabatCancel', target: apex ? 'branches' : 'online', branch: match?.branch || o.store || null, text: '🛵 طلبات | ❌ أوردر اتلغى على طلبات\n' + (apex ? 'رقم أوردر Apex: #' + apex : talabatReference(o)) + store + '\nاتلغى الساعة ' + clock(o.cancelled_at) + (o.cancel_owner ? '\nطلبات كاتبة الإلغاء على: ' + ownerAr(o.cancel_owner) : '') + (o.cancel_reason ? '\nالسبب: ' + o.cancel_reason : '') + (o.subtotal ? '\nقيمة الأوردر: ' + Math.round(o.subtotal) + ' ج' : '') +
          (match ? det.extra(match.no) : '') });
      }
    }
    // Karim 11-14: a branch's live screen stopped (its orders do not reach the transfer page): the online group hears it at
    // once, and again when it is back.
    const stalled = app.talabatScreensStalled ? await app.talabatScreensStalled(now).catch(() => []) : [];
    for (const x of stalled) out.push({ key: 'talabat:screen:' + x.id + ':' + x.since, kind: 'talabatScreen', target: 'online',
      text: '🛵 طلبات | ⚠️ شاشة لايف طلبات' + (x.branch ? ' بتاعة ' + x.branch : '') + (x.frozen ? ' فاتحة بس مش بتستقبل أوردرات من ' : ' واقفة من ') + clock(x.since) + ' (' + x.minutes + ' دقيقة)' + (x.frozen ? '\nدوسوا F5 على صفحة Live Orders بتاعة الفرع' : '') + '\nأوردرات ' + (x.branch || 'الفرع ده') + ' الجديدة مش هتظهر في صفحة التحويل — تابعوها على طلبات وسجلوها بإيد\nشوفوا الجهاز ده: نايم؟ فايرفوكس اتقفل؟ طلبات خرّج الحساب؟' });
    const still = new Set(stalled.map(x => 'talabat:screen:' + x.id + ':' + x.since));
    for (const r of await db.prepare("SELECT l.key FROM telegram_log l WHERE l.key LIKE 'talabat:screen:%' AND l.created_at >= ? AND NOT EXISTS (SELECT 1 FROM telegram_log x WHERE x.key = 'resolved:' || l.key)").all(now - 12 * 3600000))
      if (!still.has(r.key) && now - Number(parseJson(await setting('talabat_screens'), {})[r.key.split(':')[2]]?.at || 0) < 4 * 60000) out.push({ key: 'resolved:' + r.key, kind: 'talabatScreen', target: 'online', replyTo: r.key, text: '🛵 طلبات | ✅ شاشة اللايف رجعت تبعت الساعة ' + clock(now) });
    // «Accepted and not on Apex»: answered when it is entered on Apex, or cancelled on Talabat first.
    const open = new Set((await db.prepare("SELECT l.key FROM telegram_log l WHERE l.key LIKE 'talabat:notEntered:%' AND l.created_at >= ? AND NOT EXISTS (SELECT 1 FROM telegram_log x WHERE x.key = 'resolved:' || l.key)").all(now - 12 * 3600000)).map(x => x.key));
    for (const o of m.rows) {
      const key = 'talabat:notEntered:' + o.id; if (!open.has(key)) continue;
      const a = m.matches.get(o.id), ref = o.id;
      let text = null;
      if (a) text = '🛵 طلبات | ✅ أوردر طلبات ' + ref + ' اتسجل على Apex' + ' · ' + (a.branch || '') + '\nالساعة ' + clock(Date.parse(a.at)) +
        (o.accepted_at ? ' (بعد ' + Math.round((Date.parse(a.at) - o.accepted_at) / 60000) + ' دقيقة من القبول)' : '') + (a.user ? ' · ضربه ' + a.user : '');
      else if (o.status === 'CANCELLED' || o.status === 'REJECTED') text = '🛵 طلبات | 🔄 أوردر طلبات ' + ref + ' اتلغى على طلبات قبل ما يتضرب على Apex' + (o.cancelled_at ? ' — الساعة ' + clock(o.cancelled_at) : '') + (o.cancel_reason ? '\nالسبب: ' + o.cancel_reason : '');
      if (text && !text.includes('هاشتاج طلبات:')) text += '\n' + talabatReference(o);
      if (text) out.push({ key: 'resolved:' + key, kind: 'talabatNotEntered', target: 'online', replyTo: key, text });
    }
    // A dish on Talabat that is not what was entered on Apex (only for orders tied by the #code or by hand: sure links).
    const sent = new Set((await db.prepare("SELECT key FROM telegram_log WHERE (key LIKE 'talabat:items:%' OR key LIKE 'resolved:talabat:items:%') AND created_at >= ?").all(now - 6 * 3600000)).map(x => x.key));
    // Karim 10-11 review: 43 of 44 «صنف ممكن يكون متضرب غلط» on 10-11 were orders the Marsad wrote itself — the employee
    // chose each Apex item (and its add-ons) on the transfer page, so «أرز أبيض» → «ارز سادة» is not a mistake. Those are not alerted.
    const written = new Set((await db.prepare("SELECT ref FROM transfer_jobs WHERE source = 'talabat' AND state = 'auto_done' AND day = ?").all(day)).map(x => String(x.ref)));
    for (const o of m.rows) {
      const a = m.matches.get(o.id), c = a?.items, key = 'talabat:items:' + o.id;
      if (!c || !['code','evidence','manual'].includes(a.how) || written.has(String(o.id))) continue;
      if (!c.ok && !c.uncertain && !c.reviewedOk && !sent.has(key) && now - (o.accepted_at || o.placed_at || now) < 3 * 3600000)
        out.push({ key, kind: 'talabatItems', target: 'online', text: '🛵 طلبات | 🍽️ صنف ممكن يكون متضرب غلط على Apex\n' + talabatReference(o) + ' · ' + (a.branch || '') + (a.user ? '\nاللي ضرب الأوردر: ' + a.user : '') +
          (c.missingOnApex.length ? '\nعلى طلبات ومش على Apex: ' + c.missingOnApex.join('، ') : '') + (c.extraOnApex.length ? '\nعلى Apex ومش على طلبات: ' + c.extraOnApex.join('، ') : '') });
      else if ((c.ok || c.reviewedOk) && sent.has(key) && !sent.has('resolved:' + key))
        out.push({ key: 'resolved:' + key, kind: 'talabatItems', target: 'online', replyTo: key, text: '🛵 طلبات | ✅ أوردر طلبات ' + (o.code ? '#' + o.code : o.id) + ': الأصناف بقت مطابقة على Apex' + (c.reviewedOk && !c.ok ? ' (اتراجع: مش غلط)' : '') });
    }
    // «في الطريق» pressed on the branch's Talabat machine before the order left with a rider on Apex (Karim 01-11): the
    // customer sees it on the way while it is still in the kitchen. The call center hears it; the reply says when it left.
    // Our own presses (the live screen presses it when Apex shows the rider) and pickup orders are not counted.
    {
      const snap = parseJson((await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(day))?.data, {});
      const outOf = new Map([...(snap.lateOut || []), ...(snap.online || [])].filter(x => x.out).map(x => [String(x.no), Date.parse(x.out)]));
      const ours = new Set(parseJson((await db.prepare("SELECT value FROM settings WHERE key = 'talabat_actions_log'").get())?.value, []).filter(x => x.action === 'onTheWay' && x.ok).map(x => x.id));
      const early = new Set((await db.prepare("SELECT key FROM telegram_log WHERE (key LIKE 'talabat:early:%' OR key LIKE 'resolved:talabat:early:%') AND created_at >= ?").all(now - 6 * 3600000)).map(x => x.key));
      for (const o of m.rows) {
        const a = m.matches.get(o.id), picked = o.picked_up_at, key = 'talabat:early:' + o.id;
        if (!Array.isArray(snap.online) || !a || !picked || ours.has(String(o.id)) || (o.code && ours.has(String(o.code))) || /pick|استلام/i.test(String(o.delivery_type || '')) || now - picked > 3 * 3600000) continue;
        const left = outOf.get(String(a.no)), ref = o.code ? '#' + o.code : o.id;
        const tooEarly = left ? left - picked > 3 * 60000 : now - picked > 3 * 60000;
        if (tooEarly && !early.has(key))
          out.push({ key, kind: 'talabatEarly', target: 'online', text: '🛵 طلبات | ⚠️ أوردر ' + ref + ' اتعمل «في الطريق» على طلبات من مكنة الفرع وهو لسه ماخرجش مع طيار على Apex' +
            '\nالفرع: ' + (a.branch || storeName(o.store) || '') + '\n«في الطريق» على طلبات الساعة ' + clock(picked) + (left ? '\nخرج فعلاً على Apex الساعة ' + clock(left) + ' (بعدها بـ ' + Math.round((left - picked) / 60000) + ' دقيقة)' : '\nلسه ماخرجش على Apex') +
            '\nرقمه على Apex: ' + (a.sn ?? a.no) });
        else if (left && early.has(key) && !early.has('resolved:' + key))
          out.push({ key: 'resolved:' + key, kind: 'talabatEarly', target: 'online', replyTo: key, text: '🛵 طلبات | ✅ تحديث أوردر ' + ref + (a.branch ? ' · ' + a.branch : '') + '\nالأوردر خرج فعلاً مع طيار على Apex الساعة ' + clock(left) + '\nلكن «في الطريق» كان اتداس على طلبات بدري ' + Math.round((left - picked) / 60000) + ' دقيقة (الساعة ' + clock(picked) + ') — العميل شافه «في الطريق» وهو لسه في الفرع' });
      }
    }
    // Karim 11-11: a hashtag missing from a branch's sequence (#751, #753 seen, no #752) is an order the Talabat screens
    // never showed — maybe never entered on Apex. Told to that branch's group and the online group, once per hashtag.
    // Only for a branch whose hashtags really run one after another today (most steps are 1), a gap of up to 3, after
    // the next hashtag has been here 10 minutes (the missing one may still come), in the last 2 hours.
    for (const g of talabatGaps(m.rows, now)) {
      const text = '🛵 طلبات | ⚠️ هاشتاج ناقص في الترتيب: #' + g.code + '\nالفرع: ' + (storeName(g.store) || g.store) +
        '\nأوردرات طلبات للفرع ده جت #' + g.before + ' وبعدها #' + g.after + '، و#' + g.code + ' ماظهرش عندنا خالص' +
        '\nاتأكدوا إنه اتسجل على Apex (أو إنه اتلغى على طلبات)';
      out.push({ key: 'talabat:gap:' + g.store + ':' + g.code + ':online', kind: 'talabatGap', target: 'online', text });
    }
    if (out.length) await db.batch(out.map(a => db.prepare('INSERT OR IGNORE INTO telegram_log (key, kind, employee_id, text, created_at, sent_at, target, reply_to, branch) VALUES (?,?,?,?,?,?,?,?,?)').bind(a.key, a.kind, null, a.text, now, r[a.kind] === false && !a.replyTo ? now : null, a.target, a.replyTo || null, a.branch || null)));
  }

  // Order pushes arrive in bursts while the monitor reads details. Alert matching is expensive,
  // and the rules only change meaningfully every few seconds, so share one in-flight pass and cap it.
  let alertsAt = 0, alertsFlight = null;
  async function maybeAlerts(now, force = false) {
    if (db.kind === 'd1') {
      // Each Worker invocation owns its database I/O. Reserve the regular pass across isolates without sharing a promise.
      const claimed = await db.prepare(`INSERT INTO settings (key,value) VALUES ('talabat_alert_started_at',?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value
        WHERE CAST(settings.value AS INTEGER) <= ?`).run(String(now), now - 30000);
      if (claimed.changes || force) await alerts(now);
      return;
    }
    if (alertsFlight) { await alertsFlight; if (!force) return; }
    if (!force && now - alertsAt < 30000) return;
    alertsFlight = alerts(now).then(value => { alertsAt = now; return value; }).finally(() => { alertsFlight = null; });
    return alertsFlight;
  }

  // ---- the admin page ----
  // Karim 11-14 «كان فيه ٢٨ طلب مكنوش ظاهرين في التحويلات وظهرو متأخر»: one branch's live screen (#3054…#3063, التجمع,
  // 16:53–17:08) stopped sending while the others went on, and the check only asked «is any screen alive». Each screen that
  // was sending in the last 90 minutes and is silent 4 minutes or more is named, with the branch of the last order it read.
  // Karim 12-02 (Madinaty «واقفة من ١٢ دقيقة» while its orders kept coming): a screen that was restarted sends under a NEW id, and the
  // old id stayed named for 90 minutes. A silent screen is not named when another screen sent in the last 4 minutes with orders of the same branch.
  // Karim 12-23 (Madinaty «واقفة من 50 دقيقة» while it worked): the screen that replaced it had no order at that moment, so it was not
  // counted. A sending screen now counts for its branch with or without orders, and so does a live order of the branch that came
  // after the silent screen stopped.
  const frozenBranches = async now => {
    const rows = await db.prepare(`SELECT store, MIN(placed_at) AS since FROM talabat_orders WHERE day = ? AND code IS NULL AND store IS NOT NULL AND placed_at BETWEEN ? AND ?
      AND COALESCE(status,'') NOT IN ('CANCELLED','REJECTED','COMPLETED','DELIVERED') GROUP BY store`).all(businessDay(now), now - 60 * 60000, now - 3 * 60000);
    const by = new Map();
    for (const r of rows) { const b = storeName(r.store); if (b && !(by.get(b) <= r.since)) by.set(b, r.since); }
    // A later order of the same branch that did come with its #code: the page is receiving again.
    for (const [b, since] of [...by]) {
      const later = await db.prepare('SELECT store FROM talabat_orders WHERE day = ? AND code IS NOT NULL AND placed_at > ?').all(businessDay(now), since);
      if (later.some(x => storeName(x.store) === b)) by.delete(b);
    }
    return [...by].map(([branch, since]) => ({ branch, since }));
  };
  let frozenSeen = { at: 0, list: [] };
  const frozenNow = async now => { if (now - frozenSeen.at >= 30000 || now < frozenSeen.at) frozenSeen = { at: now, list: await frozenBranches(now) }; return frozenSeen.list; };
  app.talabatScreensStalled = async now => {
    const screens = Object.entries(parseJson(await setting('talabat_screens'), {}));
    const branchOf = async x => {
      if (x.branches?.length) return x.branches[0];
      const code = String(x.readCode || '').replace(/\D/g, '');
      const row = code ? await db.prepare('SELECT store FROM talabat_orders WHERE code = ? AND day >= ? ORDER BY first_seen DESC LIMIT 1').get(code, businessDay(now - 86400000)).catch(() => null) : null;
      return row?.store ? storeName(row.store) : null;
    };
    const out = [], aliveBranches = new Set();
    for (const [, x] of screens) if (now - Number(x.at || 0) < 4 * 60000) { if (x.branches?.length) x.branches.forEach(b => aliveBranches.add(b)); else { const b = await branchOf(x); if (b) aliveBranches.add(b); } }
    for (const [id, x] of screens) {
      const silent = now - Number(x.at || 0);
      if (!(silent >= 4 * 60000 && silent < 90 * 60000) || !isOperating(now) || (x.kind === 'device' && !(Number(x.live) > 0))) continue;
      const branch = await branchOf(x);
      if (branch && aliveBranches.has(branch)) continue;
      if (branch && (await db.prepare('SELECT DISTINCT store FROM talabat_orders WHERE day = ? AND code IS NOT NULL AND first_seen > ?').all(businessDay(now), Number(x.at) + 60000)).some(r => storeName(r.store) === branch)) continue;
      out.push({ id, branch, minutes: Math.floor(silent / 60000), since: Number(x.at) });
    }
    // Karim 12-23 (Nasr City 10:53, 11:06): the screens said «alive» while their page still held last night's orders. An order
    // Order History has and no live screen sent for 3 minutes means that branch's live page is open but receives nothing.
    for (const f of isOperating(now) && screens.some(([, x]) => now - Number(x.at || 0) < 4 * 60000) ? await frozenNow(now) : [])
      if (!out.some(x => x.branch === f.branch)) out.push({ id: 'frozen-' + f.branch, branch: f.branch, frozen: true, minutes: Math.floor((now - f.since) / 60000), since: f.since });
    return out;
  };
  app.talabat = { matchDay, alerts, storeName, invalidate: day => { matchRevision++; matchCache.delete(day); } };
  app.route('GET', '/api/talabat/day', async ctx => {
    await app.requireAdmin(ctx);
    const day = validDate(String(ctx.query.day || '')) ? ctx.query.day : businessDay(ctx.now);
    const m = await matchDay(day), last = Number(await setting('talabat_last_push')) || null;
    const ingestion = new Map((await db.prepare("SELECT ref, detail_attempts, detail_retry_at FROM order_ingest WHERE source = 'talabat' AND ref IN (SELECT id FROM talabat_orders WHERE day = ?)").all(day)).map(r => [r.ref,r]));
    let parse = x => { try { return JSON.parse(x); } catch { return null; } };
    return { day, linked: !!await setting('talabat_token_hash'), lastPush: iso(last), stale: !last || ctx.now - last > STALE_MS, apexLinked: m.hasApex, serverNow: iso(ctx.now),
      orders: m.rows.map(o => ({ id: o.id, cancellationReadiness: o.status !== 'CANCELLED' ? null : cancelReady(o) ? 'READY' : (ingestion.get(o.id)?.detail_attempts >= 5 ? 'FAILED' : 'PENDING'), detailAttempts: ingestion.get(o.id)?.detail_attempts || 0, store: storeName(o.store), status: o.status, notLoaded: ['CANCELLED', 'REJECTED'].includes(o.status) && !o.picked_up_at && !!(o.accepted_at || o.status === 'REJECTED' || goneAtOnce(o)) && !m.matches.get(o.id)?.cancelled, billable: o.billable, placedAt: iso(o.placed_at), total: o.total, receivedAt: iso(o.received_at), acceptSeconds: o.accept_seconds,
        acceptedAt: iso(o.accepted_at), pickedUpAt: iso(o.picked_up_at), deliveredAt: iso(o.delivered_at), cancelledAt: iso(o.cancelled_at), cancelOwner: o.cancel_owner, cancelReason: o.cancel_reason,
        code: o.code, steps: parse(o.milestones) || null, items: parse(o.items) || [], subtotal: o.subtotal, deliveryType: o.delivery_type, detailRead: !!o.detail_at, final: FINAL.has(o.status), apex: m.matches.get(o.id) || null, matching: m.states.get(o.id) || null })),
      unmatchedApex: m.unmatchedApex };
  });
  app.route('POST', '/api/talabat/link', async ctx => {
    const who = await app.requireAdmin(ctx, 'write');
    const id = String(ctx.body.talabatId || ''), no = ctx.body.apexNo == null || ctx.body.apexNo === '' ? null : String(ctx.body.apexNo);
    const o = await db.prepare('SELECT day FROM talabat_orders WHERE id = ?').get(id);
    if (!o) fail(404, 'الأوردر مش موجود');
    if (no != null && no !== 'none') {
      const snap = parseJson((await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(o.day))?.data, {});
      if (![...(snap.online || []), ...(snap.cancels || [])].some(a => String(a.no) === no && a.kind === 'طلبات')) fail(400, 'أوردر Apex غير موجود في نفس اليوم والمصدر');
      if (await db.prepare('SELECT talabat_id FROM talabat_links WHERE day = ? AND apex_no = ? AND talabat_id != ?').get(o.day, no, id)) fail(409, 'أوردر Apex مربوط يدويًا بأوردر آخر');
    }
    const before = await db.prepare('SELECT apex_no, set_by, set_at FROM talabat_links WHERE talabat_id = ?').get(id);
    // null clears a manual link; 'none' marks it as having no Apex order.
    if (no === null) await db.prepare('DELETE FROM talabat_links WHERE talabat_id = ?').run(id);
    else await db.prepare('INSERT INTO talabat_links (talabat_id, day, apex_no, set_by, set_at) VALUES (?,?,?,?,?) ON CONFLICT(talabat_id) DO UPDATE SET apex_no = excluded.apex_no, set_by = excluded.set_by, set_at = excluded.set_at')
      .run(id, o.day, no === 'none' ? null : no, who.name, ctx.now);
    matchRevision++; matchCache.delete(o.day);
    await app.audit('talabat_link', null, { actor: who.name, talabatId: id, apexNo: no, before: before || null, after: no, reason: String(ctx.body.reason || '').slice(0,500) || null });
    await matchDay(o.day, { teach: true });
    return { ok: true };
  });
}

export { setup, sameBranch };


import { channelOf } from './site-channel.js';
import { TUNE, prepStart } from './tune.js';
import { withDeliveryPlaces } from './delivery-fields.js';
import { wheelPrizeLabel } from './site-items.js';
import { branchByAddress } from './site-branch-rule.js';
import { isGardeniaCity } from './transfer-rules.js';
import { gardeniaBranch } from './site-address.js';
import { apexOrderNumber, dispatchActorLabel, referenceEvidence, siteReference } from './order-identifiers.js';
// الموقع (eldahan.com.eg): the server reads the WooCommerce orders and their notes with a read-only REST key, every
// minute, and keeps per order only the times the reports need (received, sent to the branch, out with the driver,
// delivered) plus the branch and driver names. Matching fields are stored separately for order reconciliation.
// The two reports («تقرير أداء الموقع للفروع» and «تقرير أداء الكول سنتر») are drawn from these rows on the admin page.
import { resolveOrders, customerOf, parseJson, fullerAddress } from './order-match.js';
import { businessDay, addDays, cairoToUtc, dayWindow, iso, validDate } from './time.js';

const OPEN_HOURS = 14;
const EXCLUDED = new Set(['cancelled', 'failed', 'wallet-failed']);
const PREP_MIN = 30, DELIVERY_MIN = 30, TRANSFER_MIN = 5;
const KINDS = ['sitePrep', 'siteTransfer'];

const westernDigits = value => String(value ?? '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0));
function scheduledAtFrom(value, anchor = Date.now()) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' || /^\d{10,13}$/.test(String(value).trim())) {
    const n = Number(value); if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
  }
  const text = westernDigits(typeof value === 'object' ? JSON.stringify(value) : value).replace(/[،]/g, ' ').replace(/[\u064B-\u065F]/g, '').trim();
  const exact = Date.parse(text);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text) && Number.isFinite(exact)) return exact;
  const months = new Map([['يناير',1],['فبراير',2],['مارس',3],['ابريل',4],['أبريل',4],['مايو',5],['يونيو',6],['يونيه',6],['يوليو',7],['أغسطس',8],['اغسطس',8],['سبتمبر',9],['أكتوبر',10],['اكتوبر',10],['نوفمبر',11],['ديسمبر',12]]);
  let y, m, d, hit = text.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (hit) [, y, m, d] = hit.map(Number);
  else if ((hit = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/))) { d = Number(hit[1]); m = Number(hit[2]); y = Number(hit[3]); }
  else if ((hit = text.match(/\b(\d{1,2})\s+([\u0600-\u06ff]+)\s+(20\d{2})\b/))) { d = Number(hit[1]); m = months.get(hit[2]); y = Number(hit[3]); }
  const withoutDate = hit ? text.replace(hit[0], ' ') : text;
  const tm = withoutDate.match(/(?:الساعة\s*|\b)(\d{1,2})(?:[:٫](\d{2}))\s*(صباح(?:اً|ا)?|مساء(?:اً|ا)?|ص|م|am|pm)?|الساعة\s*(\d{1,2})\s*(صباح(?:اً|ا)?|مساء(?:اً|ا)?|ص|م|am|pm)/i);
  let hour = tm ? Number(tm[1] || tm[4]) : 12, minute = tm?.[2] ? Number(tm[2]) : 0;
  const meridiem = String(tm?.[3] || tm?.[5] || '').toLowerCase();
  if (/(?:م|مساء|pm)/i.test(meridiem) && hour < 12) hour += 12;
  if (/(?:ص|صباح|am)/i.test(meridiem) && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) { hour = 12; minute = 0; }
  if (!hit) {
    const baseDay = businessDay(anchor);
    const offset = /بعد\s*(?:بكرة|غد)/.test(text) ? 2 : /بكرة|غد(?:اً|ا)?/.test(text) ? 1 : /اليوم/.test(text) ? 0 : null;
    if (offset === null) return null;
    [y, m, d] = addDays(baseDay, offset).split('-').map(Number);
  }
  const day = y && m && d ? `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}` : '';
  if (!validDate(day)) return null;
  return cairoToUtc(y, m, d, hour, minute);
}
function scheduledOrderAt(order, anchor = Date.now()) {
  for (const key of ['scheduledAt','scheduled_at','scheduledFor','scheduled_for','scheduleAt','schedule_at','scheduleDate','schedule_date','deliveryAt','delivery_at','deliveryDate','delivery_date','deliveryTime','delivery_time','appointmentAt','appointment_at','dateForDelivery','date_for_delivery','موعد_التوصيل','موعد التوصيل']) {
    const at = scheduledAtFrom(order?.[key], anchor); if (at) return at;
  }
  for (const meta of order?.meta_data || []) if (/(?:schedule|appointment|delivery.*(?:date|time)|(?:date|time).*delivery|موعد|تاريخ.*توصيل)/i.test(String(meta?.key || ''))) {
    const at = scheduledAtFrom(meta?.value, anchor); if (at) return at;
  }
  // Karim 11-20 (receipt #31688 «T15 الموعد المطلوب: 2026-11-20…»): the central panel sends the appointment only inside the customer's
  // note, as «الموعد المطلوب: 2026-11-20T15:00» (Cairo time).
  // 12-25: when the customer wrote a note of his own, that line is only in the internal one (appNote).
  const m = (String(order?.customer?.note || '') + '\n' + String(order?.appNote || '').slice(0, 400)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660)).match(/الموعد\s+المطلوب\s*[:：]?\s*(\d{4})-(\d{2})-(\d{2})[T\s]+(\d{1,2}):(\d{2})/);
  if (m) { const at = cairoToUtc(+m[1], +m[2], +m[3], +m[4], +m[5]); if (Number.isFinite(at) && at > 0) return at; }
  // Karim 12-18 (#34434): the app writes the appointment only in the website's internal order note («ملاحظات التطبيق: موعد التوصيل: اليوم - 3:00 مساءً»);
  // the Marsad extension reads that note from the order's WordPress page and sends it as appNote.
  const app = westernDigits(order?.appNote);
  if (/موعد\s*التوصيل/.test(app) && /\d{1,2}\s*[:٫]\s*\d{2}|\d{1,2}\s*(?:ص|م|صباح|مساء)/.test(app)) {
    const at = scheduledAtFrom(String(order.appNote).slice(0, 200), anchor); if (at) return at;
  }
  return null;
}
function isScheduledOrder(order) {
  if (order?.scheduled === true || order?.isScheduled === true || order?.is_scheduled === true) return true;
  return (order?.meta_data || []).some(meta => /(?:schedule|appointment|موعد)/i.test(String(meta?.key || '')) && meta?.value !== false && meta?.value !== '');
}

// The rules of the daily reports, applied to the order notes (exact seconds).
function readNotes(notes) {
  const list = notes.map(n => ({ at: Date.parse(String(n.date_created_gmt || n.date_created || '').replace(/Z?$/, 'Z')), text: String(n.note || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }))
    .filter(n => Number.isFinite(n.at)).sort((a, b) => a.at - b.at);
  const first = f => list.find(f)?.at ?? null, last = f => [...list].reverse().find(f);
  const transferNote = last(n => n.text.includes('تم إرسال الطلب إلى')), outNote = last(n => n.text.includes('خرج الطلب للتوصيل'));
  const firstOutNote = list.find(n => n.text.includes('خرج الطلب للتوصيل'));
  const driverOnNote = n => n?.text.match(/مع (.*?)\. وقت/)?.[1]?.trim() || null;
  const scheduledNote = last(n => n.text.includes('موعد التوصيل'));
  return {
    received: first(n => n.text.includes('to تم الاستلام') && !n.text.includes('من الفرع')),
    transfer: first(n => n.text.includes('تم إرسال الطلب إلى')),
    branch: transferNote?.text.match(/إلى (?:فرع )?(.*?) (?:من )?لوحة/)?.[1]?.trim() || null,
    out: firstOutNote?.at ?? null,
    driver: driverOnNote(outNote),
    firstDriver: driverOnNote(firstOutNote),
    delivered: first(n => /أكد المندوب تسليم|تم التوصيل/.test(n.text)),
    scheduled: !!scheduledNote,
    scheduledAt: scheduledNote ? scheduledAtFrom(scheduledNote.text, scheduledNote.at) : null,
    // Sent to more than one branch (moved between branches): how many different branches it went to.
    transfers: new Set(list.filter(n => n.text.includes('تم إرسال الطلب إلى')).map(n => n.text.match(/إلى (?:فرع )?(.*?) (?:من )?لوحة/)?.[1]?.trim() || n.text)).size,
  };
}

// Apex branch number (transfer page) → the website panel's branch key (its «الفرع المسؤول» list, 11-11).
// The delivery area the customer chose on the website (Karim 11-11 «المناطق معروفه»): the panel's own area field when
// it has one, else the address's last part («26 شارع أبو السعود، النزهة الجديدة» → النزهة الجديدة).
const textOf = v => typeof v === 'string' ? v : v && typeof v === 'object' ? String(v.name || v.title || v.label || v.nameAr || '') : '';
export function panelArea(o) {
  const c = o?.customer || {}, a = c.addressDetails || o?.address || {};
  for (const v of [c.area, c.zone, c.region, c.district, c.neighborhood, a.area, a.zone, a.region, a.district, o?.area, o?.zone, o?.deliveryArea, o?.deliveryZone, o?.shippingZone, o?.region]) {
    const t = textOf(v).trim(); if (t && t.length <= 80) return t;
  }
  const parts = String(c.address || '').split(/[،,;؛—|\n]/).map(x => x.trim()).filter(Boolean);
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  return last && last.length <= 60 && !/^[a-z]{0,4}[-/]?[0-9٠-٩۰-۹]+[a-z]?$/i.test(last) && !/^(?:الدور|الطابق|دور|الشقة|الشقه|شقة|شقه|floor|flat|apt|apartment|عمارة|عماره|مبنى|building|فيلا|villa|شارع|الشارع|الطريق|طريق|street|road|كمباوند|كمبوند|compound|بوابة|gate|علام[ةه] مميز[ةه]|landmark|directions|بجوار|بجانب|جنب|أمام|امام|خلف|ورا|عند|بالقرب|next to|near|behind|in front)(?=\s|[:：.]|$)/i.test(last) ? last : '';
}
function panelAddress(order) {
  const customer = order?.customer || {}, detail = customer.addressDetails || order?.address || {};
  const part = (...values) => values.map(v => typeof v === 'number' ? String(v) : textOf(v).trim()).find(Boolean) || '';
  const main = withDeliveryPlaces(part(customer.address, detail.formattedAddress, detail.address), {
    compound: part(detail.compound, detail.compoundName, customer.compound, customer.compoundName),
    mainStreet: part(detail.mainStreet, detail.mainStreetName, detail.mainRoad, customer.mainStreet, customer.mainStreetName, customer.mainRoad),
    street: part(detail.street, detail.streetName, customer.street, customer.streetName),
  });
  const moreStreet = part(detail.address2, detail.address_2, customer.address2);
  const fields = [
    ['مبنى', part(detail.building, detail.buildingNumber, customer.building, customer.buildingNumber)],
    ['الدور', part(detail.floor, detail.floorNumber, customer.floor, customer.floorNumber)],
    ['الشقة', part(detail.apartment, detail.apartmentNumber, detail.flat, detail.flatNumber, customer.apartment, customer.apartmentNumber, customer.flat, customer.flatNumber)],
    ['علامة مميزة', part(detail.landmark, detail.nearestLandmark, customer.landmark, customer.nearestLandmark)],
  ];
  const text = [main, moreStreet && !main.includes(moreStreet) ? moreStreet : ''].filter(Boolean).join('، ');
  return [text, ...fields.filter(([label, v]) => v && !/^[0٠۰]+$/.test(v) && !text.includes(label + ': ' + v)).map(([label, v]) => label + ': ' + v)].filter(Boolean).join(' — ');
}
const SITE_BRANCH_OF_APEX = { 1: 'tagamoa-cloud', 2: 'nasr-city', 3: 'madinaty-craft-zone' };
const SITE_BRANCH_NO = Object.fromEntries(Object.entries(SITE_BRANCH_OF_APEX).map(([no, key]) => [key, Number(no)]));
const APEX_BRANCH_LABELS = {
  'tagamoa-cloud': /^(?:فرع )?التجمع(?: |$)/,
  'nasr-city': /^(?:فرع )?مدين[ةه] نصر(?: |$)/,
  'madinaty-craft-zone': /^(?:فرع )?مدينت[يى](?: |$)/,   // Apex writes «مدينتى»
};
// Verified against the website's driver list. An Apex name can mean something different at another branch.
const SITE_DRIVER_NAMES = new Map([
  ['nasr-city', new Map([['رامي', 'رامي رمضان إبراهيم عبدالجليل']])],
  ['madinaty-craft-zone', new Map([['عمرو وعلي مدنتي', 'عمرو علي محمود احمد']])],
]);
// Paid website orders are loaded on Apex under generic «موقعنا…» / «فيزا…» / «استلام…» pilots (Karim 30-11): not a person, so there is nothing to copy.
// Karim 30-11: a website pickup order loaded on Apex under «استلام فرع…» = the customer collected it.
const PICKUP_PILOT = /^استلام(?: |$)/;
const GENERIC_SITE_PILOT = /^(?:موقعنا|فيزا|استلام)(?: |$)/;
const siteCancelled = (status, label) => /cancel|failed|refund/i.test(status) || /ملغ|اتلغ/.test(label);
const siteDelivered = (stage, status, label) => stage >= 4 || /(?:^|-)(?:complete|completed|delivered)$/i.test(status) || /تم التوصيل|تم التسليم/.test(label);

const DISPATCH_WINDOW = 3 * 60000;
const normalizeDriver = value => String(value || '').normalize('NFKC')
  .replace(/\s*[-–—]\s*\+?[\d٠-٩۰-۹][\d٠-٩۰-۹\s()-]*$/, '')
  .replace(/[\p{M}ـ\u200e\u200f]/gu, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/(^| )عبد +(?=\p{Script=Arabic})/gu, '$1عبد').replace(/\s+/g, ' ').trim().toLowerCase();
const siteOut = (stage, status, label) => stage >= 3 || siteDelivered(stage, status, label) ||
  /out[-_ ]for[-_ ]delivery|on[-_ ]the[-_ ]way/i.test(status) || /خرج .{0,10}للتوصيل|جاري التوصيل/.test(label);

function setup(app) {
  const { db, fail } = app;
  const setting = async k => (await db.prepare('SELECT value FROM settings WHERE key = ?').get(k))?.value ?? null;
  const put = (k, v) => v == null ? db.prepare('DELETE FROM settings WHERE key = ?').run(k) : db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));

  // Karim 10-11: the website's central panel (eldahan.com.eg/eldahan-operations-central) read by the extension from the
  // panel's own refresh — no request of ours ever reaches the website. Each push is what the panel showed: open orders
  // with customer, items, money, branch, driver and stage. Times the reports need are kept from the first push that saw
  // them (sent to a branch = the panel's own time; out / delivered = the first push at that stage).
  const num = v => {
    const text = westernDigits(v).replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069,٬]/g, '').replace(/٫/g, '.').replace(/−/g, '-');
    const m = text.match(/-?\s*\d+(?:\.\d+)?/);
    return m ? Number(m[0].replace(/\s/g, '')) : null;
  };
  async function dispatchFromApex(orders, now) {
    const open = orders.filter(o => Number.isSafeInteger(Number(o?.id)) && Number(o.id) > 0 && Number(o.createdAt) > 1e9 &&
      Object.hasOwn(APEX_BRANCH_LABELS, o.branchId) &&
      (/^delivery$/i.test(String(o.fulfillment || '').trim()) ? !textOf(o.driver).trim() && (Number(o.stage) || 0) < 3
        : /^pickup$/i.test(String(o.fulfillment || '').trim()) && (Number(o.stage) || 0) < 4) &&
      !siteCancelled(o.status, o.statusLabel) && !siteDelivered(Number(o.stage), o.status, o.statusLabel));
    const diag = { open: open.length, noApex: 0, noMatch: 0, many: 0, invalid: 0, sent: 0, blocked: {} };
    function block(reason) {
      diag.invalid++;
      diag.blocked[reason] = (diag.blocked[reason] || 0) + 1;
    }
    const done = list => Object.assign(list, { diag });
    if (!open.length) return done([]);
    const day = businessDay(now);
    const snapshots = (await db.prepare('SELECT data FROM orders_days WHERE day IN (?, ?) AND received_at >= ?')
      .all(day, addDays(day, -1), now - 5 * 60000)).map(r => parseJson(r.data, {}));
    const cancelled = new Set(snapshots.flatMap(d => [...(d?.cancels || []), ...(d?.cancelNotes || [])]).map(a => String(a.no)));
    const apex = new Map(snapshots.flatMap(d => d?.online || []).filter(a => a.kind === 'الموقع').map(a => [String(a.no), a]));
    if (!apex.size) { diag.noApex = open.length; return done([]); }
    const lateOut = new Map(snapshots.flatMap(d => d?.lateOut || []).filter(a => a.kind === 'الموقع').map(a => [String(a.no), a]));
    const names = app.apexNameMap ? await app.apexNameMap() : {};
    const dispatch = [], apexUses = new Map();
    for (let i = 0; i < open.length; i += 90) {
      const part = open.slice(i, i + 90), ids = part.map(o => Number(o.id)), qs = ids.map(() => '?').join(',');
      const manual = new Map((await db.prepare(`SELECT site_id, apex_no FROM site_links WHERE site_id IN (${qs})`).all(...ids))
        .map(r => [Number(r.site_id), r.apex_no]));
      const jobs = new Map((await db.prepare(`SELECT ref, state, payload, result FROM transfer_jobs WHERE source = 'site' AND ref IN (${qs})`).all(...ids.map(String)))
        .map(r => [Number(r.ref), r]));
      for (const o of part) {
        const id = Number(o.id), job = jobs.get(id), payload = parseJson(job?.payload, {}), result = parseJson(job?.result, {});
        const writerNo = job?.state === 'auto_done' && payload?.db === 'live' && (!result?.db || result.db === 'live') && !result?.preview &&
          SITE_BRANCH_OF_APEX[Number(payload.branchNo)] === o.branchId ? result?.orderNo : null;
        const hasManual = manual.has(id);
        const matches = [...apex.values()].filter(a => {
          if (!APEX_BRANCH_LABELS[o.branchId].test(String(a.branch || '').trim())) return false;
          if (hasManual) return String(a.no) === String(manual.get(id));
          const ref = referenceEvidence({ source: 'site', id }, a);
          if (ref.conflict) return false;
          if (writerNo != null) return String(a.no) === String(writerNo);
          return ref.exact || westernDigits(a.tag).trim().replace(/^#/, '') === String(id);
        });
        if (matches.length !== 1) { diag[matches.length ? 'many' : 'noMatch']++; continue; }
        const [a] = matches, fallback = lateOut.get(String(a.no));
        const departure = fallback && APEX_BRANCH_LABELS[o.branchId].test(String(fallback.branch || '').trim()) ? fallback : null;
        const out = Date.parse(a.out || departure?.out), entered = Date.parse(a.at);
        const pilot = a.out && a.pilot ? a.pilot : departure?.pilot;
        const pilotName = String(names[pilot] || pilot || '').trim();
        // The «الطيارين» page: an Apex name tied to a courier is loaded under his website name (settings row cached 30 s).
        const tied = app.courierSiteName ? await app.courierSiteName(pilot, SITE_BRANCH_NO[o.branchId]) : null;
        const driver = tied || SITE_DRIVER_NAMES.get(o.branchId)?.get(pilotName.replace(/\s+/g, ' ').replace(/ى/g, 'ي')) || pilotName;
        const pickup = /^pickup$/i.test(String(o.fulfillment || '').trim());
        // The platform and Apex may display different wall-clock times. Validate their own chronology and the exact link.
        if (cancelled.has(String(a.no))) { block('cancelled'); continue; }
        if (!Number.isFinite(out)) { block('missingDeparture'); continue; }
        if (out > now + 60000 || out < Number(o.createdAt) * 1000 - 3 * 3600000 ||
          (Number.isFinite(entered) && out < entered)) { block('departureTime'); continue; }
        if (pickup ? !PICKUP_PILOT.test(pilotName) : !/\p{L}/u.test(driver) || driver.length > 80 || GENERIC_SITE_PILOT.test(driver)) {
          block(pickup ? 'pickupPilot' : 'deliveryPilot');
          continue;
        }
        const apexNo = String(a.no);
        apexUses.set(apexNo, (apexUses.get(apexNo) || 0) + 1);
        dispatch.push({ orderId: id, driver: pickup ? null : driver, pickup, apexNo });
      }
    }
    const sent = dispatch.filter(a => apexUses.get(a.apexNo) === 1).map(({ orderId, driver, pickup }) => pickup ? { orderId, pickup: true } : { orderId, driver });
    diag.sent = sent.length;
    return done(sent);
  }

  async function writeBatches(writes) {
    for (let i = 0; i < writes.length; i += 40) await db.batch(writes.slice(i, i + 40));
  }

  async function dispatchEventsSince(now) {
    const rows = await db.prepare('SELECT site_id,branch,driver,actor,at FROM site_dispatch_events WHERE at >= ?').all(now - 2 * DISPATCH_WINDOW);
    const byId = new Map();
    for (const row of rows) {
      if (!byId.has(row.site_id)) byId.set(row.site_id, []);
      byId.get(row.site_id).push(row);
    }
    return byId;
  }
  function confirmDispatch(events, { id, branch, driver, outAt }) {
    const name = normalizeDriver(driver);
    if (!name || !outAt) return null;
    const actors = new Set((events.get(id) || []).filter(e => e.driver === name && (!branch || e.branch === branch) &&
      outAt >= e.at - 5000 && outAt <= e.at + DISPATCH_WINDOW).map(e => e.actor));
    if (actors.size !== 1) return null;
    return db.prepare('INSERT OR IGNORE INTO site_dispatch_actors (site_id,actor,at) VALUES (?,?,?)').bind(id, [...actors][0], outAt);
  }

  async function savePanel(list, board, now, dispatchActors = new Map()) {
    const writes = [];
    const dispatchEvents = list.some(o => textOf(o?.driver) && siteOut(Number(o.stage), o.status, o.statusLabel)) ? await dispatchEventsSince(now) : new Map();
    // The board can contain 300 orders and is resent every minute. Read saved order + profile state together, in bounded
    // groups; the D1 primary key on (source, ref) makes each profile lookup a point read.
    const ids = [...new Set(list.map(o => Number(o?.id)).filter(n => Number.isInteger(n) && n > 0))];
    const olds = new Map(), profs = new Map();
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90), qs = part.map(() => '?').join(',');
      for (const r of await db.prepare(`SELECT s.*, p.data AS profile_data FROM site_orders s LEFT JOIN match_profiles p ON p.source = 'site' AND p.ref = CAST(s.id AS TEXT) WHERE s.id IN (${qs})`).all(...part)) {
        olds.set(Number(r.id), r);
        if (r.profile_data != null) profs.set(String(r.id), r.profile_data);
      }
    }
    for (const o of list) {
      const id = Number(o?.id); if (!Number.isInteger(id) || id <= 0) continue;
      const created = Number(o.createdAt) > 1e9 ? Number(o.createdAt) * 1000 : null; if (!created) continue;
      const stage = Number(o.stage) || 0, status = String(o.status || '').slice(0, 40), label = String(o.statusLabel || '');
      const cancelled = siteCancelled(status, label);
      const done = !cancelled && siteDelivered(stage, status, label);
      const old = olds.get(id) || null;
      // 12-26: a reading older than the one that closed the order (another screen sending late) never opens it again.
      const acted = Number(o.lastActionAt) > 1e9 ? Number(o.lastActionAt) * 1000 : null;
      if (old && acted && acted < Number(old.modified_at) && !cancelled && !done && (EXCLUDED.has(old.status) || old.status === 'completed')) continue;
      if (!viaKept.has(id) && (!old || o.appNote || o.appChecked === true)) { const via = channelOf(o.customer?.note, id, o.appNote, o.appChecked === true); if (via) { if (viaKept.size > 3000) viaKept.clear(); viaKept.add(id); } if (via) writes.push(db.prepare('INSERT OR IGNORE INTO site_channels (id, via) VALUES (?, ?)').bind(id, via)); }
      const assigned = Number(o.branchAssignedAt) > 1e9 ? Number(o.branchAssignedAt) * 1000 : null;
      const scheduledAt = scheduledOrderAt(o, created) || old?.scheduled_at || null;
      const scheduled = isScheduledOrder(o) || !!scheduledAt || !!old?.scheduled ? 1 : 0;
      const driver = textOf(o.driver).trim().slice(0, 80) || null;
      const actor = dispatchActors.get(id);
      if (actor && !cancelled && stage >= 3 && driver && /^delivery$/i.test(String(o.fulfillment || '')) && Object.hasOwn(APEX_BRANCH_LABELS, o.branchId))
        writes.push(db.prepare('INSERT OR IGNORE INTO site_dispatch_actors (site_id,actor,at) VALUES (?,?,?)').bind(id, actor, now));
      const out = !cancelled && siteOut(stage, status, label);
      const outAt = old?.out_at || (out || driver ? now : null), deliveredAt = old?.delivered_at || (done ? now : null);
      if (!actor && out && driver && !/pick|استلام/i.test(String(o.fulfillment || old?.fulfillment || ''))) {
        const observedBranch = Object.hasOwn(APEX_BRANCH_LABELS, o.branchId) ? o.branchId :
          Object.keys(APEX_BRANCH_LABELS).find(b => APEX_BRANCH_LABELS[b].test(String(o.branchName || old?.branch || '').trim()));
        const confirmed = confirmDispatch(dispatchEvents, { id, branch: observedBranch, driver, outAt });
        if (confirmed) writes.push(confirmed);
      }
      const previousProfile = parseJson(profs.get(String(id)), {});
      const f = o.financial || {}, rows = Array.isArray(f.rows) ? f.rows : [];
      const onlinePaid = Math.max(0, num(f.onlinePaid) || 0);
      const explicitDue = num(f.due), totalDue = num(o.total);
      const payText = String(o.paymentMethod || ''), dueText = String(f.dueLabel || '');
      const saysOnline = /أون\s*لاين|أونلاين|اونلاين|online|visa|card|فيزا|بطاقة|instapay|انستاباي|محفظة إلكترونية|vodafone|فودافون/i.test(payText);
      const saysCash = /كاش|نقد|cash|عند الاستلام/i.test(payText);
      const cashDue = /(?:المطلوب تحصيله|متبقي كاش|باقي كاش|نقد|cash|عند الاستلام)/i.test(dueText);
      const onlineDue = /(?:متبق[يى]|متبقي|باقي|المطلوب).*(?:[أا]ون\s*لاين|online|فيزا|بالكارت)|(?:due|balance|remaining).*(?:online|card)/i.test(dueText);
      const paidInFull = /(?:مدفوع|تم الدفع|مدفوعة).*بالكامل|paid in full/i.test(dueText);
      const due = explicitDue ?? (paidInFull && !onlineDue && (saysOnline || onlinePaid > 0.01) ? 0 : totalDue ?? 0);
      // Never turn an outstanding online balance into cash for the driver. Mixed needs
      // an explicit remaining amount and positive evidence that it is collected in cash.
      const method = onlineDue ? 'online-unpaid'
        : onlinePaid > 0.01 && due > 0.01 ? (explicitDue != null && (saysCash || cashDue) ? 'mixed' : 'unknown')
        : onlinePaid > 0.01 && (explicitDue != null || paidInFull) && due >= 0 ? 'online'
        : saysOnline && !saysCash ? (explicitDue === 0 || paidInFull && explicitDue == null ? 'online' : 'online-unpaid')
        : (saysCash && !saysOnline || cashDue && !saysOnline && onlinePaid <= 0.01) ? 'cod' : 'unknown';
      const shipping = rows.filter(r => /توصيل|delivery|shipping/i.test(r?.label || '') && num(r.amount) > 0).reduce((a, r) => a + num(r.amount), 0);
      const minus = rows.filter(r => (num(r?.amount) || 0) < 0);
      const panelPay = { method, title: String(o.paymentMethod || '').slice(0, 120) || null, dueLabel: String(f.dueLabel || '').slice(0, 60) || null, paid: method === 'online', onlinePaid, due,
        discount: minus.length ? Math.abs(minus.reduce((a, r) => a + num(r.amount), 0)) : 0, discountLines: minus.map(r => ({ text: String(r.label || '').slice(0, 80), amount: Math.abs(num(r.amount)) })),
        shipping: shipping || null, total: num(o.total), coupons: [], fees: [], note: String(o.customer?.note || '').slice(0, 500) || null };
      const pay = Array.isArray(f.rows) || !previousProfile.payment ? panelPay : previousProfile.payment;
      const read = (Array.isArray(o.items) ? o.items : []).slice(0, 80).map(x => {
        const details = Array.isArray(x?.details) ? x.details : [], price = num(x?.total);
        const gift = price === 0 && details.some(d => wheelPrizeLabel(d?.label));
        const choices = details.filter(d => !wheelPrizeLabel(d?.label)).slice(0, 20);
        return { name: String(x?.name || '').slice(0, 160), qty: Number(x?.quantity) || 0, price: price ?? 0, ...(gift ? { wheelPrize: true } : {}),
          ...(x?.addon ? { parent: String(x.parent || '').slice(0, 160) } : {}),
          modifiers: choices.map(d => (String(d?.label || '').slice(0, 60) + ': ' + String(d?.value || '').replace(/<[^>]*>/g, '').slice(0, 120)).trim()),
          // The weight picks the Apex item; the other choices become notes.
          options: choices.map(d => {
            const label = String(d?.label || '').trim(), value = String(d?.value || '').replace(/<[^>]*>/g, '').trim();
            return { name: (/^(?:الوزن|الحجم|الكمية|weight|size)$/i.test(label) ? value : (label ? label + ': ' : '') + value).slice(0, 160), price: 0 };
          }).filter(v => v.name) };
      });
      const items = read.length ? read : previousProfile.items || [];   // a reading without the dishes keeps the ones already read
      const c = o.customer || {}, customer = customerOf({ name: String(c.name || '').slice(0, 120), phone: String(c.phone || '').slice(0, 30), address: panelAddress(o), area: panelArea(o) });
      const oldCustomer = previousProfile.customer || {};
      const delivery = { ...oldCustomer, ...Object.fromEntries(Object.entries(customer).filter(([, v]) => v)) };
      delivery.address = fullerAddress(oldCustomer.address, customer.address);
      const profile = { customer: delivery, items, payment: pay, panel: { number: String(o.number || id), stage, status, label, branchId: String(o.branchId || '').slice(0, 40) || null, fulfillment: String(o.fulfillment || '').slice(0, 20) || null } };
      const pj = JSON.stringify(profile);
      const profileChanged = profs.get(String(id)) !== pj;
      if (profileChanged) writes.push(db.prepare("INSERT INTO match_profiles (source, ref, data) VALUES ('site', ?, ?) ON CONFLICT(source, ref) DO UPDATE SET data = excluded.data").bind(String(id), pj));
      const day = businessDay(created), nextStatus = cancelled ? 'cancelled' : done ? 'completed' : status || 'processing';
      const fulfillment = String(o.fulfillment || '') || null, total = num(o.total), modified = Number(o.lastActionAt) > 1e9 ? Number(o.lastActionAt) * 1000 : (old?.modified_at ?? now);
      const branch = String(o.branchName || '').slice(0, 60) || null;
      const transfers = old?.branch && branch && old.branch !== branch ? (old.transfers || 1) + 1 : (assigned ? 1 : 0);
      const orderChanged = !old || old.day !== day || old.status !== nextStatus || old.fulfillment !== fulfillment || old.total !== total || old.modified_at !== modified ||
        old.received_at == null || (assigned != null && old.transfer_at == null) || (branch != null && old.branch !== branch) || old.out_at !== outAt || old.driver !== driver ||
        old.delivered_at !== deliveredAt || Number(old.scheduled || 0) !== scheduled || Number(old.scheduled_at || 0) !== Number(scheduledAt || 0) || Number(old.transfers || 0) !== Number(transfers || 0);
      if (profileChanged || orderChanged) writes.push(db.prepare(`INSERT INTO site_orders (id, day, status, fulfillment, total, created_at, modified_at, notes_at, received_at, transfer_at, branch, out_at, driver, delivered_at, scheduled, scheduled_at, transfers)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, fulfillment = excluded.fulfillment, total = excluded.total, modified_at = excluded.modified_at,
        notes_at = excluded.notes_at, received_at = COALESCE(site_orders.received_at, excluded.received_at), transfer_at = COALESCE(site_orders.transfer_at, excluded.transfer_at),
        branch = COALESCE(excluded.branch, site_orders.branch), out_at = COALESCE(site_orders.out_at, excluded.out_at), driver = COALESCE(excluded.driver, site_orders.driver),
        delivered_at = COALESCE(site_orders.delivered_at, excluded.delivered_at), scheduled = MAX(site_orders.scheduled, excluded.scheduled),
        scheduled_at = COALESCE(excluded.scheduled_at, site_orders.scheduled_at), transfers = MAX(site_orders.transfers, excluded.transfers)`)
        .bind(id, day, nextStatus, fulfillment, total, created, modified, now, created, assigned, branch, outAt, driver, deliveredAt, scheduled, scheduledAt, transfers));
    }
    // The central board lists every open order: one that was out with a driver and is gone from it was delivered.
    if (board === 'central' && list.length) {
      const seen = new Set(list.map(o => Number(o?.id)));
      // Karim 11-11 «بيتعامل ازاي مع اللاغي علي الموقع»: an order cancelled on the website mostly just leaves the central
      // board. Gone before it went out (no driver) for 3 minutes → cancelled: off the transfer page; if it is already on
      // Apex, the branch and the online group are told to void it there (once).
      // Drive all missing-order checks from the recent indexed order rows, joining profiles by their primary key.
      // The old IN(subquery) form scanned the full profile table on each minute's central-board refresh.
      const today = businessDay(now), window = dayWindow(today);
      const recent = await db.prepare("SELECT id, day, fulfillment, out_at, delivered_at, status, gone_at, branch, total, transfers, scheduled, scheduled_at FROM site_orders WHERE (created_at >= ? OR (scheduled_at >= ? AND scheduled_at < ?)) AND delivered_at IS NULL AND status NOT IN ('cancelled','failed','wallet-failed')")
        .all(now - 14 * 3600000, window.start, window.end);
      const recentProfiles = new Map(), recentIds = recent.map(r => Number(r.id)).filter(n => Number.isInteger(n) && n > 0);
      for (let i = 0; i < recentIds.length; i += 90) {
        const part = recentIds.slice(i, i + 90), qs = part.map(() => '?').join(',');
        for (const p of await db.prepare(`SELECT ref, data FROM match_profiles WHERE source = 'site' AND ref IN (${qs})`).all(...part.map(String))) recentProfiles.set(String(p.ref), parseJson(p.data, {}));
      }
      for (const r of recent) {
        if (seen.has(r.id)) { if (r.gone_at) writes.push(db.prepare('UPDATE site_orders SET gone_at = NULL WHERE id = ?').bind(r.id)); continue; }
        const panel = recentProfiles.get(String(r.id))?.panel || {};
        if ((r.fulfillment === 'pickup' && Number(panel.stage) >= 2) || r.out_at != null) {
          writes.push(db.prepare("UPDATE site_orders SET delivered_at = ?, status = 'completed' WHERE id = ? AND delivered_at IS NULL").bind(now, r.id)); continue;
        }
        if (r.status === 'completed' || (r.scheduled && (!r.scheduled_at || r.scheduled_at > now)) || panel.number == null) continue;
        if (!r.gone_at) { writes.push(db.prepare('UPDATE site_orders SET gone_at = ? WHERE id = ?').bind(now, r.id)); continue; }
        if (now - r.gone_at < 3 * 60000) continue;
        writes.push(db.prepare("UPDATE site_orders SET status = 'cancelled' WHERE id = ?").bind(r.id));
        await siteCancelledOnApex(r, now, writes);
      }
    }
    // An order the panel itself shows as cancelled, already on Apex: the same message.
    for (const o of list) {
      const id = Number(o?.id); if (!Number.isInteger(id)) continue;
      if (/cancel|failed|refund/i.test(String(o.status || '')) || /ملغ|اتلغ/.test(String(o.statusLabel || ''))) {
        const r = olds.get(id); if (r) await siteCancelledOnApex(r, now, writes);
      }
    }
    await writeBatches(writes);
    await put('site_panel_at', String(now));
    return writes.length > 0;
  }

  let shapeAt = 0;
  // The customers' ratings, from the website's own page when someone opens it (extension 3.1.101). The page writes the website's clock: UTC+3 all year.
  app.route('POST', '/api/site/ratings', async ctx => {
    await app.extensionAuth(ctx);
    const writes = [];
    for (const r of (Array.isArray(ctx.body?.rows) ? ctx.body.rows : []).slice(0, 200)) {
      const id = Number(r?.orderId), rating = Number(r?.rating), t = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(r?.at || ''));
      if (!Number.isSafeInteger(id) || id <= 0 || !(Number.isInteger(rating) && rating >= 1 && rating <= 5) || !t) continue;
      const at = Date.UTC(+t[1], t[2] - 1, +t[3], +t[4], +t[5]) - 3 * 3600000; if (!(at > 0) || at > ctx.now + 86400000) continue;
      const comment = typeof r.comment === 'string' && r.comment.trim() ? r.comment.trim().slice(0, 1000) : null;
      writes.push(db.prepare('INSERT INTO site_ratings (order_id, rating, comment, at) VALUES (?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment, at = excluded.at WHERE site_ratings.rating IS NOT excluded.rating OR site_ratings.comment IS NOT excluded.comment')
        .bind(id, rating, comment, Math.min(at, ctx.now)));
    }
    await writeBatches(writes);
    return { ok: true, saved: writes.length };
  });
  const viaKept = new Set();   // orders whose app/website origin is already kept, so a repeated picture writes nothing
  const boardBeat = new Map();
  const dayRefs = new Map();   // day → { at, refs: site order ids already on Apex }, one snapshot read a minute at most
  app.route('POST', '/api/site/panel', async ctx => {
    await app.extensionAuth(ctx);
    const list = (Array.isArray(ctx.body?.orders) ? ctx.body.orders : []).slice(0, 300), now = ctx.now, board = ctx.body?.board;
    // 12-05: what the panel's own order carries (field names only, plus short values of channel-like fields), so ratings, the
    // app/website channel and cancellation reasons can be taken from it instead of the cancelled WooCommerce key.
    if (list.length && now - shapeAt > 6 * 3600000) {
      shapeAt = now;
      const o = list.find(x => x && typeof x === 'object') || {}, pick = obj => Object.fromEntries(Object.entries(obj || {}).filter(([k, v]) => /source|channel|via|origin|platform|app|type|rating|review|cancel|reason|note/i.test(k) && v != null && typeof v !== 'object').map(([k, v]) => [k, String(v).slice(0, 40)]));
      await put('site_panel_shape', JSON.stringify({ at: now, board: board || null, keys: Object.keys(o), customer: Object.keys(o.customer || {}), financial: Object.keys(o.financial || {}), values: pick(o), customerValues: pick(o.customer) }));
    }
    const canDispatch = board === 'branch' && ctx.body?.dispatchFromApex === true;
    if (Array.isArray(ctx.body?.dispatchEvents)) {
      const branch = String(ctx.body.branch || '');
      if (!canDispatch || !Object.hasOwn(APEX_BRANCH_LABELS, branch)) fail(400, 'invalid_branch_board');
      const writes = [db.prepare('DELETE FROM site_dispatch_events WHERE at < ?').bind(now - 2 * DISPATCH_WINDOW)];
      for (const e of ctx.body.dispatchEvents.slice(0, 20)) {
        const id = Number(e?.id), at = Number(e?.at), actor = e?.actor, driver = normalizeDriver(e?.driver);
        if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(at) || at < now - DISPATCH_WINDOW || at > now + 5000 ||
          !['extension', 'branch'].includes(actor) || !driver || driver.length > 100) continue;
        writes.push(db.prepare('INSERT OR IGNORE INTO site_dispatch_events (site_id,branch,driver,actor,at) VALUES (?,?,?,?,?)')
          .bind(id, branch, driver, actor, at));
      }
      await writeBatches(writes);
      return { ok: true, dispatchEventAck: true };
    }
    const dispatch = canDispatch ? await dispatchFromApex(list, now) : [];
    // 12-05 (Karim: «تحميل الطيارين وخطوات الأوردر في صفحة الفرع مش شغالة»): each board's own heartbeat, so a branch board that is
    // not open, or one that finds nothing to load, is seen in the data-quality centre. At most one write a minute per board.
    {
      const ids = [...new Set(list.map(o => o?.branchId).filter(Boolean))];
      const declared = String(ctx.body?.branch || '');
      const reportBranch = board === 'branch' && canDispatch && Object.hasOwn(APEX_BRANCH_LABELS, declared) &&
        ids.every(id => id === declared) ? declared : null;
      const inferred = board === 'branch' && !declared && ids.length === 1 &&
        Object.hasOwn(APEX_BRANCH_LABELS, ids[0]) ? ids[0] : null;
      const key = board === 'central' ? 'central' : reportBranch || inferred;
      if (key && now - (boardBeat.get(key) || 0) > 60000) {
        boardBeat.set(key, now);
        await put('site_board_' + key + '_at', String(now)).catch(() => {});
        await put('site_board_' + key, JSON.stringify({ at: now, orders: list.length, dispatch: dispatch.diag || null, skips: ctx.body?.dispatchSkips && typeof ctx.body.dispatchSkips === 'object' ? Object.fromEntries(Object.entries(ctx.body.dispatchSkips).filter(([k, n]) => /^[A-Za-z]{2,20}$/.test(k) && Number.isSafeInteger(n) && n >= 0).slice(0, 16)) : null })).catch(() => {});
      }
    }
    // The branch already supplied the current order state. It can act on an exact Apex match
    // even if the write for reports has to wait until the next panel refresh.
    const actors = new Map((canDispatch && Array.isArray(ctx.body?.dispatchActors) ? ctx.body.dispatchActors.slice(0, 50) : [])
      .filter(d => ['extension', 'branch'].includes(d?.actor)).map(d => [Number(d.id), d.actor]));
    const save = savePanel(list, board, now, actors);
    const warm = changed => changed && !app.config.shadow ? app.warmTransferQueue?.(now) : null;
    if (canDispatch && !actors.size && db.kind === 'd1') ctx.waitUntil(save.then(warm).catch(e => console.error('Website branch snapshot failed', e?.message)));
    else if (await save) ctx.waitUntil(Promise.resolve(warm(true)));
    // Karim 11-11: «عايز الاوردر في الصفحه المركزيه برضو يتحول للفرع». An order the Marsad wrote on Apex and that is still
    // without a branch on the central panel: the extension picks that branch in the panel and presses «إرسال للفرع» itself
    // (the panel's own button, as an employee would). An order already sent to a branch is never changed.
    const assign = [];
    if (board === 'central') {
      const open = list.filter(o => Number.isInteger(Number(o?.id)) && !o.branchId && (Number(o.stage) || 0) < 3 && !/cancel|failed|refund/i.test(String(o.status || '')));
      if (open.length) {
        const ids = open.map(o => String(Number(o.id)));
        const jobs = [];
        for (let i = 0; i < ids.length; i += 60) {
          const group = ids.slice(i, i + 60);
          jobs.push(...await db.prepare(`SELECT ref, state, payload, result FROM transfer_jobs WHERE source = 'site'
            AND state IN ('auto_done', 'entered') AND ref IN (${group.map(() => '?').join(',')})`).all(...group));
        }
        for (const j of jobs) {
          let p = {}, r = {}; try { p = JSON.parse(j.payload || '{}'); r = JSON.parse(j.result || '{}') || {}; } catch {}
          // Karim 11-30: an order an employee entered on Apex by hand («سجلته على Apex») goes to its branch too. Only an automatic write
          // can have gone to Apex's test copy, so only that one is checked.
          if (j.state === 'auto_done' && (p.db !== 'live' || (r.db && r.db !== 'live'))) continue;   // written on Apex's test copy: the real order is not on Apex
          const branchId = SITE_BRANCH_OF_APEX[Number(p.branchNo)];
          if (branchId) assign.push({ orderId: Number(j.ref), branchId });
        }
      }
    }
    // Karim 12-05 (#33099, address «التجمع الاول» sent to Madinet Nasr): a delivery order the panel put on one branch while its own
    // address names exactly one other branch's district is moved to that branch, before the kitchen opens it and before Apex has it.
    // At most 3 per push, each order asked for 10 minutes at most, and an order a person moves back is not asked again.
    if (board === 'central') {
      const cand = list.filter(o => Number.isInteger(Number(o?.id)) && Object.hasOwn(APEX_BRANCH_LABELS, o.branchId) && (Number(o.stage) || 0) <= 1 && !textOf(o.driver).trim() &&
        /^delivery$/i.test(String(o.fulfillment || '').trim()) && !siteCancelled(o.status, o.statusLabel) && !siteDelivered(Number(o.stage), o.status, o.statusLabel));
      // 2027-01-01 (#35832): a place from Karim's address rules comes before the district the delivery zone names; a failed read moves nothing.
      const places = [];
      for (const o of cand) {
        const ruled = app.ruledSiteBranch ? await app.ruledSiteBranch(panelAddress(o), businessDay(now)).catch(() => null) : undefined;
        // «جاردينيا سيتي» is not served by Madinaty: the address says which of the other two.
        const side = ruled === undefined && o.branchId === 'madinaty-craft-zone' && isGardeniaCity(panelAddress(o), panelArea(o)) ? SITE_BRANCH_OF_APEX[gardeniaBranch(panelAddress(o), panelArea(o))] : null;
        places.push([o, side || (ruled === undefined ? branchByAddress(panelAddress(o), o.branchId, panelArea(o)) : ruled)]);
      }
      const want = places.filter(([o, b]) => b && b !== o.branchId);
      if (want.length) {
        const ids = want.map(([o]) => String(Number(o.id)));
        const done = new Set();
        for (let i = 0; i < ids.length; i += 40) {
          const group = ids.slice(i, i + 40), q = group.map(() => '?').join(',');
          const rows = await db.prepare(`SELECT ref FROM transfer_jobs WHERE source = 'site' AND ref IN (${q})
            UNION SELECT CAST(site_id AS TEXT) FROM site_links WHERE apex_no IS NOT NULL AND site_id IN (${q})`).all(...group, ...group);
          for (const r of rows) done.add(String(r.ref));
        }
        // A manual write on Apex may exist without a transfer job. A full source reference
        // in the monitor is sufficient to leave the current branch alone; never use receipt number alone.
        // One snapshot read per day a minute at most (the snapshot is a large JSON row, and this runs on every central push).
        // Only while some wanted order is still not settled; a read that fails settles nothing this round — never a guess.
        let unsure = false;
        if (ids.some(id => !done.has(id))) {
          const days = [...new Set([businessDay(now), ...want.filter(([o]) => Number(o.createdAt) > 1e9).map(([o]) => businessDay(Number(o.createdAt) * 1000))])].slice(0, 14);
          for (const day of days) {
            try {
              let hit = dayRefs.get(day);
              if (!hit || now - hit.at > 60000) {
                const snapshot = parseJson((await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(day))?.data, {}) || {};
                const refs = new Set();
                for (const a of [...(snapshot.online || []), ...(snapshot.cancels || [])]) {
                  const ref = String(a.sourceRefs?.site?.orderId || '');
                  if (a.kind === 'الموقع' && a.no && ref) refs.add(ref);
                }
                hit = { at: now, refs }; dayRefs.set(day, hit);
                if (dayRefs.size > 20) dayRefs.delete(dayRefs.keys().next().value);
              }
              for (const id of ids) if (hit.refs.has(id)) done.add(id);
            } catch { unsure = true; }
          }
        }
        if (unsure) want.length = 0;
        for (const [o, b] of want) {
          const id = Number(o.id); if (done.has(String(id)) || assign.length >= 3) continue;
          const key = 'site_rebranch_' + id, first = Number(await setting(key)) || 0;
          if (first && now - first > 10 * 60000) continue;
          if (!first) await put(key, String(now)).catch(() => {});
          assign.push({ orderId: id, branchId: b, change: true });
        }
      }
    }
    return { ok: true, saved: canDispatch && db.kind === 'd1' ? null : list.length, assign, dispatch };
  }, { limit: 2 * 1024 * 1024 });   // 11-11: the day's board passed 256 KB at 19:42 and every push was refused

  // ---- alerts: prep over 30 min to the branches, transfer over 5 min to the call center's online group ----
  async function alerts(now) {
    const day = businessDay(now), window = dayWindow(day);
    const rows = await db.prepare(`SELECT * FROM site_orders WHERE status NOT IN ('cancelled','failed','wallet-failed') AND delivered_at IS NULL
      AND ((created_at >= ? AND scheduled = 0) OR (scheduled_at >= ? AND scheduled_at < ? AND scheduled_at <= ?))`)
      // A set-time order is late when it has not left the prep limit (half an hour) before its time, as in the report: looked at from then on, not from its time.
      .all(now - OPEN_HOURS * 3600000, window.start, window.end, now + TUNE.sitePrepMin * 60000);
    const c = await db.prepare('SELECT rules FROM telegram_config WHERE id = 1').get();
    let r = {}; try { r = JSON.parse(c?.rules || '{}'); } catch {}
    const list = [], clock = ms => new Date(ms).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
    // Keep the linked Apex number, area and comments; Apex status summaries belong only in Apex messages.
    const det = app.apexDetails ? await app.apexDetails(day) : { extra: () => '' };
    let mt = new Map(); try { mt = (await apexMatch(day, rows, { teach: true })).matches; } catch {}
    const more = o => { const a = mt.get(o.id);
      return (o.total ? '\nقيمة الأوردر: ' + Math.round(o.total) + ' ج' : '') +
        (a ? '' : '\nلسه مش ظاهر على Apex') + (a ? det.extra(a.no) : ''); };
    const where = app.transferWhere ? await app.transferWhere('site', rows.filter(o => o.received_at && !o.transfer_at).map(o => o.id)) : () => '';
    for (const o of rows) {
      if (o.received_at && !o.transfer_at && now - o.received_at > TUNE.siteTransferMin * 60000)
        list.push({ key: 'site:transfer:' + o.id, kind: 'siteTransfer', target: 'online', text: '🌐 الموقع | ⏳ أوردر وصل على الموقع ولسه ماتحوّلش لأي فرع\nرقم أوردر الموقع: #' + o.id + '\nوصل الساعة ' + clock(o.received_at) + '، وبقاله ' + Math.round((now - o.received_at) / 60000) + ' دقيقة' + more(o) + where(o.id) });
      if (o.fulfillment === 'delivery' && o.transfer_at && !o.out_at && now - prepStart(o.transfer_at, o.scheduled_at) > TUNE.sitePrepMin * 60000) {
        // On Apex: the branch already gets Apex's «عدّى 30 دقيقة» for it; a second message for the same order is not sent.
        const apex = apexOrderNumber(mt.get(o.id)); if (apex) continue;
        list.push({ key: 'site:prep:' + o.id + ':online', kind: 'sitePrep', target: 'online', branch: o.branch || null, text: '🌐 الموقع | 🟠 أوردر عدّى ' + TUNE.sitePrepMin + ' دقيقة من التحويل ولسه ماخرجش للتوصيل\nالفرع: ' + (o.branch || 'غير معروف') + '\n' + (apex ? 'رقم أوردر Apex: #' + apex : 'رقم أوردر الموقع: #' + o.id) + '\nاتحوّل للفرع الساعة ' + clock(o.transfer_at) + '، وبقاله ' + Math.round((now - prepStart(o.transfer_at, o.scheduled_at)) / 60000) + ' دقيقة' + more(o) });
      }
    }
    // Each warning is answered when the order moves on: transferred, out for delivery, delivered, or cancelled.
    const waiting = await db.prepare("SELECT l.key, l.kind, l.target, l.branch, l.text FROM telegram_log l WHERE (l.key LIKE 'site:transfer:%' OR l.key LIKE 'site:prep:%') AND l.created_at >= ? AND NOT EXISTS (SELECT 1 FROM telegram_log x WHERE x.key = 'resolved:' || l.key)").all(now - 12 * 3600000);
    for (const w of waiting) {
      const o = await db.prepare('SELECT * FROM site_orders WHERE id = ?').get(Number(w.key.split(':')[2])); if (!o) continue;
      const branchMessage = w.target === 'branches';
      const apex = branchMessage ? apexOrderNumber(mt.get(o.id)) || /رقم أوردر Apex: #(\d+)/u.exec(w.text)?.[1] : null;
      if (branchMessage && !apex) continue;
      const ref = apex ? 'أوردر Apex #' + apex : 'أوردر الموقع #' + o.id;
      const mins = (a, b) => Math.round((b - a) / 60000);
      let text = null;
      if (EXCLUDED.has(o.status)) text = '🌐 الموقع | 🔄 ' + ref + ' اتلغى على الموقع';
      else if (w.kind === 'siteTransfer' && o.transfer_at) text = '🌐 الموقع | ✅ أوردر الموقع #' + o.id + ' اتحوّل لـ ' + (o.branch || 'الفرع') + ' الساعة ' + clock(o.transfer_at) + (o.received_at ? ' (بعد ' + mins(o.received_at, o.transfer_at) + ' دقيقة من الاستلام)' : '');
      else if (w.kind === 'sitePrep' && o.out_at) {
        const actor = (await db.prepare('SELECT actor FROM site_dispatch_actors WHERE site_id = ?').get(o.id))?.actor;
        text = '🌐 الموقع | ✅ ' + ref + ' خرج للتوصيل الساعة ' + clock(o.out_at) + (o.transfer_at ? ' (بعد ' + mins(o.transfer_at, o.out_at) + ' دقيقة من التحويل)' : '') + (o.driver ? ' · ' + o.driver : '') + (dispatchActorLabel(actor) ? '\nاللي حمّله على الطيار في الموقع: ' + dispatchActorLabel(actor) : '');
      }
      else if (w.kind === 'sitePrep' && o.delivered_at) text = '🌐 الموقع | ⚠️ ' + ref + ' اتقفل «تم التوصيل» الساعة ' + clock(o.delivered_at) + ' من غير «خروج للتوصيل» — محتاج مراجعة';
      if (text) list.push({ key: 'resolved:' + w.key, kind: w.kind, target: w.target, branch: w.branch, replyTo: w.key, text });
    }
    if (list.length) await db.batch(list.map(a => db.prepare('INSERT OR IGNORE INTO telegram_log (key, kind, employee_id, text, created_at, sent_at, target, branch, reply_to) VALUES (?,?,?,?,?,?,?,?,?)').bind(a.key, a.kind, null, a.text, now, r[a.kind] === false && !a.replyTo ? now : null, a.target, a.branch || null, a.replyTo || null)));
  }


  async function siteCancelledOnApex(r, now, writes) {
    const j = await db.prepare("SELECT state, payload, result FROM transfer_jobs WHERE source = 'site' AND ref = ? AND state IN ('auto_done', 'entered', 'auto_pending', 'auto_sending')").get(String(r.id));
    if (!j) return;
    let res = {}; try { res = JSON.parse(j.result || '{}'); } catch {}
    const p = await db.prepare("SELECT data FROM match_profiles WHERE source = 'site' AND ref = ?").get(String(r.id));
    let num = r.id; try { num = JSON.parse(p?.data || '{}').panel?.number || r.id; } catch {}
    const saved = parseJson(j.payload, {});
    const apex = apexOrderNumber(j.state === 'auto_done' && saved.db === 'live' && (!res.db || res.db === 'live') && !res.preview ? { no: res.orderNo, sn: res.shiftSerial } :
      r.day && (await apexMatch(r.day, await db.prepare('SELECT * FROM site_orders WHERE day = ?').all(r.day))).matches.get(r.id));
    const text = '🌐 الموقع | ❌ ' + (apex ? 'أوردر Apex #' + apex : 'أوردر الموقع #' + num) + ' اتلغى على الموقع' +
      (r.branch ? '\nالفرع: ' + r.branch : '') + (r.out_at ? '\nالأوردر خرج مع الطيار: كلموا الطيار يرجّعه، والغوه على Apex' : '\nالغوه على Apex وماتطلعوهوش');
    // The same «لاغي» edit as a Talabat cancel when the automatic cancel is on (not once it is with its pilot).
    if (j.state === 'auto_done' || j.state === 'entered') await app.siteCancelNote?.({ orderNo: res.orderNo, ref: r.id, code: num, sn: res.shiftSerial, branch: r.branch, out: !!r.out_at }, now).catch(() => 0);
    for (const [target, branch, suffix] of [...(apex ? [['branches', r.branch || null, '']] : []), ['online', null, ':online']])
      writes.push(db.prepare("INSERT OR IGNORE INTO telegram_log (key, kind, employee_id, text, created_at, sent_at, target, branch) VALUES (?, 'siteCancelled', NULL, ?, ?, NULL, ?, ?)").bind('site:cancel:' + r.id + suffix, text, now, target, branch));
  }

  // ---- admin: the key, the status, a manual sync ----
  // The website's link is the Firefox extension on the operations panel (the WooCommerce key was cancelled for good, 12-05).
  app.route('GET', '/api/site', async ctx => {
    await app.requireAdmin(ctx);
    const panelAt = Number(await setting('site_panel_at')) || null;
    return { linked: !!(panelAt && ctx.now - panelAt < 6 * 3600000), panelAt: iso(panelAt), url: 'https://eldahan.com.eg', shape: parseJson(await setting('site_panel_shape'), null), serverNow: iso(ctx.now) };
  });

  // ---- each site order matched to its Apex order (the monitor's list of online orders): who entered it and when ----
  // Same day, entered on Apex between 2 minutes before the site received it and 90 minutes after; the closest in time to
  // the branch transfer wins, with the branch and the amount as tie-breakers. One Apex order per site order.
  const norm = x => String(x || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/^(فرع|الدهان)\s*/g, '').trim();
  const sameBranch = (a, b) => { const x = norm(a), y = norm(b); if (!x || !y) return null; const fx = x.split(/[\s،,-]+/)[0], fy = y.split(/[\s،,-]+/)[0]; return x.includes(fy) || y.includes(fx); };
  const onVoid = a => /لاغ/.test(String(a?.pilot || ''));
  async function apexMatch(day, rows, { teach = false } = {}) {
    const r = await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(day);
    let d = null; try { d = r ? JSON.parse(r.data) : null; } catch {}
    const candidates = new Map([...(d?.cancels || []).filter(a => a.entry).map(a => ({ ...a, at: a.entry })), ...(d?.online || [])].map(a => [String(a.no), a]));
    const all = [...candidates.values()].filter(a => a.kind === 'الموقع' && a.at).map(a => ({ ...a, t: Date.parse(a.at) }));
    // Loaded on the «لاغي» pilot and entered again with the same number: the second one is the order.
    const live = new Set(all.filter(a => a.tag && !onVoid(a)).map(a => String(a.tag)));
    const apex = all.filter(a => !(onVoid(a) && a.tag && live.has(String(a.tag))));
    const names = app.apexNameMap ? await app.apexNameMap() : {};
    const profiles = new Map(), ids = rows.map(o => Number(o.id)).filter(n => Number.isInteger(n) && n > 0);
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90), qs = part.map(() => '?').join(',');
      for (const x of await db.prepare(`SELECT ref, data FROM match_profiles WHERE source = 'site' AND ref IN (${qs})`).all(...part.map(String))) profiles.set(x.ref, parseJson(x.data, {}));
    }
    const manual = new Map();
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90), qs = part.map(() => '?').join(',');
      for (const x of await db.prepare(`SELECT site_id, apex_no FROM site_links WHERE site_id IN (${qs})`).all(...part)) manual.set(x.site_id, x.apex_no);
    }
    const learned = app.learn ? await app.learn.pairs('match-v2:branch:site') : new Map();
    const branchOk = (s, b) => { const k = learned.get(s); return k && [...k.values()].reduce((x, y) => x + y, 0) >= 3 ? k.has(b) : sameBranch(s, b); };
    const decision = resolveOrders(rows.map(o => ({ ...o, source: 'site', anchor: o.scheduled_at || o.transfer_at || o.received_at || o.created_at,
      amount: o.total, ...profiles.get(String(o.id)), excluded: EXCLUDED.has(o.status) })), apex, { manual, branchOk, windowFor: () => 90 * 60000 });
    const matches = new Map();
    for (const [id, a] of decision.matches) {
      const how = decision.how.get(id), o = rows.find(o => o.id === id);

      matches.set(id, { no: a.no, sn: a.sn ?? null, at: iso(a.t), user: names[a.user] || a.user || null, amount: a.amount ?? null, branch: a.branch || null, how,
        ...(branchOk(o?.branch, a.branch) === false ? { moved: true } : {}), ...(onVoid(a) ? { voided: true } : {}) });
    }
    const taught = [];
    if (teach && app.learn) for (const o of rows) {
      const a = decision.matches.get(o.id), h = decision.how.get(o.id);
      const facts = a && h === 'code' && o.branch && a.branch && !matches.get(o.id)?.moved ? [{ kind:'match-v2:branch:site',a:o.branch,b:a.branch,value:null }] : [];
      taught.push([String(o.id),facts]);
    }
    if (taught.length) await app.learn.replaceMany('site',taught);
    return { matches, states: decision.states, apexCount: apex.length, unmatched: apex.filter(a => !decision.used.has(String(a.no))).map(a => ({ no: a.no, sn: a.sn ?? null, at: iso(a.t), branch: a.branch, user: names[a.user] || a.user, amount: a.amount })), hasList: Array.isArray(d?.online),
      voids: new Map([...(d?.online || []).filter(onVoid), ...(d?.cancels || [])].map(a => [String(a.no), { no: a.no, sn: a.sn ?? null, at: a.out || a.at || null, branch: a.branch || null, pilot: names[a.pilot] || a.pilot || null, tag: a.tag || null }])) };
  }
  // Karim 01-01: «delivered» on the website while its only order on Apex is on the «لاغي» pilot or cancelled: {siteId → that Apex order}.
  async function deliveredButVoid(rows, m) {
    const out = new Map(), want = rows.filter(o => (o.delivered_at || o.status === 'completed') && !EXCLUDED.has(o.status) && (!m.matches.has(o.id) || m.matches.get(o.id).voided));
    if (!want.length || !m.voids?.size) return out;
    const byTag = new Map([...m.voids.values()].filter(v => v.tag).map(v => [String(v.tag), v])), wrote = new Map();
    for (let i = 0; i < want.length; i += 90) {
      const part = want.slice(i, i + 90), qs = part.map(() => '?').join(',');
      for (const j of await db.prepare(`SELECT ref, result FROM transfer_jobs WHERE source = 'site' AND ref IN (${qs})`).all(...part.map(o => String(o.id)))) wrote.set(j.ref, parseJson(j.result, {})?.orderNo);
    }
    for (const o of want) { const v = m.voids.get(String(wrote.get(String(o.id)))) || byTag.get(String(o.id)); if (v) { const { tag, ...x } = v; out.set(o.id, x); } }
    return out;
  }
  app.site = { apexMatch };
  app.route('POST', '/api/site/link', async ctx => {
    const who = await app.requireAdmin(ctx, 'write'), id = Number(ctx.body.siteId);
    const no = ctx.body.apexNo == null || ctx.body.apexNo === '' ? null : String(ctx.body.apexNo);
    const o = await db.prepare('SELECT day FROM site_orders WHERE id = ?').get(id);
    if (!o) fail(404, 'الأوردر مش موجود');
    if (no != null && no !== 'none') {
      const snap = parseJson((await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(o.day))?.data, {});
      if (!(snap.online || []).some(a => String(a.no) === no && a.kind === 'الموقع')) fail(400, 'أوردر Apex غير موجود في نفس اليوم والمصدر');
      if (await db.prepare('SELECT site_id FROM site_links WHERE day = ? AND apex_no = ? AND site_id != ?').get(o.day, no, id)) fail(409, 'أوردر Apex مربوط يدويًا بأوردر آخر');
    }
    const before = await db.prepare('SELECT apex_no, set_by, set_at FROM site_links WHERE site_id = ?').get(id);
    if (no === null) await db.prepare('DELETE FROM site_links WHERE site_id = ?').run(id);
    else await db.prepare('INSERT INTO site_links (site_id, day, apex_no, set_by, set_at) VALUES (?,?,?,?,?) ON CONFLICT(site_id) DO UPDATE SET apex_no = excluded.apex_no, set_by = excluded.set_by, set_at = excluded.set_at').run(id, o.day, no === 'none' ? null : no, who.name, ctx.now);
    await apexMatch(o.day, await db.prepare('SELECT * FROM site_orders WHERE day = ?').all(o.day), { teach: true });
    await app.audit('site_link', null, { actor: who.name, siteId: id, apexNo: no, before: before || null, after: no, reason: String(ctx.body.reason || '').slice(0,500) || null });
    return { ok: true };
  });

  // ---- the day's rows for the two reports ----
  app.route('GET', '/api/site/day', async ctx => {
    await app.requireAdmin(ctx);
    const day = validDate(String(ctx.query.day || '')) ? ctx.query.day : businessDay(ctx.now);
    const rows = await db.prepare('SELECT s.*, d.actor AS dispatch_actor FROM site_orders s LEFT JOIN site_dispatch_actors d ON d.site_id = s.id WHERE s.day = ? ORDER BY s.id').all(day);
    const m = await apexMatch(day, rows), voided = await deliveredButVoid(rows, m).catch(() => new Map());
    return { day, apex: { linked: m.hasList, count: m.apexCount, unmatched: m.unmatched || [] }, linked: (Number(await setting('site_panel_at')) || 0) > ctx.now - 6 * 3600000, lastSync: iso(Number(await setting('site_panel_at')) || null), error: null, live: day === businessDay(ctx.now),
      orders: rows.map(o => ({ id: o.id, status: o.status, fulfillment: o.fulfillment, excluded: EXCLUDED.has(o.status), scheduled: !!o.scheduled, branch: o.branch, driver: o.driver, dispatchActor: o.dispatch_actor || null,
        total: o.total, transfers: o.transfers || 0, apex: m.matches.get(o.id) || null, apexVoid: voided.get(o.id) || null, matching: m.states?.get(o.id) || null, createdAt: iso(o.created_at), receivedAt: iso(o.received_at), transferAt: iso(o.transfer_at), scheduledAt: o.scheduled_at ? iso(o.scheduled_at) : null, outAt: iso(o.out_at), deliveredAt: iso(o.delivered_at), notesRead: !!o.notes_at })),
      rules: { prep: TUNE.sitePrepMin, delivery: DELIVERY_MIN, transfer: TUNE.siteTransferMin }, serverNow: iso(ctx.now) };
  });
  // Admin: today's website orders whose Apex pilot is a real name that differs from the website driver (nothing is changed).
  app.route('GET', '/api/site/pilot-diff', async ctx => {
    await app.requireAdmin(ctx);
    const day = validDate(String(ctx.query.day || '')) ? ctx.query.day : businessDay(ctx.now);
    const snaps = (await db.prepare('SELECT data FROM orders_days WHERE day = ?').all(day)).map(r => parseJson(r.data, {}));
    const names = app.apexNameMap ? await app.apexNameMap() : {};
    const rows = await db.prepare('SELECT id, branch, driver FROM site_orders WHERE day = ?').all(day);
    const site = new Map(rows.map(r => [String(r.id), r]));
    const seen = new Set(), out = [];
    for (const a of snaps.flatMap(d => [...(d?.online || []), ...(d?.lateOut || [])]).filter(a => a.kind === 'الموقع' && a.pilot)) {
      if (seen.has(String(a.no))) continue;
      seen.add(String(a.no));
      const pilot = String(names[a.pilot] || a.pilot).trim();
      const o = site.get(westernDigits(a.tag).trim().replace(/^#/, ''));
      if (!o || GENERIC_SITE_PILOT.test(pilot)) continue;
      const p = normalizeDriver(pilot).split(' ').filter(Boolean), d = normalizeDriver(o.driver).split(' ').filter(Boolean);
      if (d.length && p.every(w => d.includes(w))) continue;
      out.push({ siteId: o.id, branch: o.branch, apexPilot: pilot, siteDriver: o.driver || null, state: d.length ? 'مختلف' : 'الموقع فاضي' });
    }
    return { day, count: out.length, orders: out };
  });
  app.siteAlerts = alerts;
}

export { setup, readNotes, KINDS };

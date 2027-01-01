import { apexAlertText, apexReceipt } from './order-identifiers.js';
// مرصد الأوردرات: the monitor on the restaurant PC reads Apex (read-only) and pushes a summary of the
// operating day here every few seconds. The admin page shows it; its alerts go out through the appropriate
// department group, including replies when an alert changes state (each kind can be switched off from the Telegram settings).
import { addDays, businessDay, dayWindow, isOperating, iso, validDate } from './time.js';
import { sha256, randomToken } from './security.js';
import { parseJson } from './order-match.js';
import { entrySignature } from './reviews.js';

const KINDS = ['ordersLate', 'ordersCancel', 'ordersComment', 'ordersDiscount', 'ordersEntry', 'ordersEntryLate', 'ordersStale'];
// Karim 12-26: a reading comes every ~2 minutes at the rush, so one lost reading passed 3 minutes and was announced as a stop.
// Which group: delays leaving the branch and all cancellations go to the branch managers.
const STALE_MS = 10 * 60000, CHECK_MS = 60000;
const BRANCH_KINDS = new Set(['ordersLate', 'ordersCancel']);
const DELAY_KINDS = new Set(['ordersLate', 'ordersEntryLate']);

// An order collected from the branch: its Apex area (or the pilot it was loaded under) is «استلام فرع…».
const pickupRow = (o, details) => !!o && (/^استلام/.test(String(o.pilot || '').trim()) || /استلام/.test(String(details?.[String(o.no)]?.loc || '')));
// The late counts of a cashier PC that still counts pickups (from 12-29 it does not send them as late): taken out of the branch's and the day's numbers.
function withoutPickups(b) {
  const of = name => (b.branches || []).find(x => x.name === name), less = (x, k) => { if (x && Number(x[k]) > 0) x[k]--; };
  for (const o of b.lateOut || []) if (pickupRow(o, b.details)) for (const x of [of(o.branch), b.totals]) { less(x, 'outLate'); less(x, 'delayRateLate'); less(x, 'delayRateCount'); }
  for (const o of b.open || []) if (o.late && pickupRow(o, b.details)) for (const x of [of(o.branch), b.totals]) { less(x, 'late'); if (x !== b.totals && Number(x?.veryLate) > Number(x?.late)) x.veryLate = x.late; }
}

function setup(app) {
  const { db, fail } = app;
  const setting = async k => (await db.prepare('SELECT value FROM settings WHERE key = ?').get(k))?.value ?? null;
  const put = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
  const rulesOn = async () => {
    const c = await db.prepare('SELECT rules FROM telegram_config WHERE id = 1').get();
    let r = {}; try { r = JSON.parse(c?.rules || '{}'); } catch {}
    return k => r[k] !== false;
  };
  const queue = async (alerts, now) => {
    if (!alerts.length) return;
    const on = await rulesOn();
    await db.batch(alerts.map(a => db.prepare('INSERT OR IGNORE INTO telegram_log (key, kind, employee_id, text, created_at, reply_to, sent_at, target, branch) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(a.key, a.kind, null, a.text, now, a.replyTo || null, on(a.kind) || a.replyTo ? null : now, a.target || (BRANCH_KINDS.has(a.kind) ? 'branches' : 'online'), a.branch || null)));
  };

  // ---- the monitor's key: made once from the admin page, kept only as a hash ----
  app.route('GET', '/api/orders/token', async ctx => {
    await app.requireAdmin(ctx, 'admin');
    const last = Number(await setting('orders_last_push')) || null;
    return { linked: !!await setting('orders_token_hash'), lastPush: iso(last) };
  });
  app.route('POST', '/api/orders/token', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const token = 'ord_' + randomToken(24);
    await put('orders_token_hash', sha256(token));
    await app.audit('orders_token_created', null, { actor: who.name });
    return { token };
  });

  // Area, comments and the branch's current status for an Apex order, as sent by the monitor — the same lines the
  // monitor writes under its own branch messages, for the server's messages (website and Talabat orders).
  const fuzzy = x => String(x || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/^\s*(فرع|الدهان)[\s,،]*/g, '').trim();
  // A Talabat order entered on Apex has no area or comment there (Karim 01-11: «مش ظاهر المنطقه والكومنت»): they come
  // from the Talabat order it was matched to — the area of its address and the customer's note. Never the street or phone.
  const talabatSide = async day => {
    const out = new Map();
    if (!app.talabat?.matchDay) return out;
    const m = await app.talabat.matchDay(day).catch(() => null); if (!m) return out;
    const ids = m.rows.filter(o => m.matches.get(o.id)).map(o => o.id); if (!ids.length) return out;
    const prof = new Map();
    for (let i = 0; i < ids.length; i += 80) { const part = ids.slice(i, i + 80);
      for (const r of await db.prepare("SELECT ref, data FROM match_profiles WHERE source = 'talabat' AND ref IN (" + part.map(() => '?').join(',') + ')').all(...part)) prof.set(r.ref, r.data); }
    for (const id of ids) {
      let p = {}; try { p = JSON.parse(prof.get(id) || '{}') || {}; } catch {}
      const parts = String(p.address || '').split(' — ')[0].split('،').map(x => x.trim()).filter(Boolean);
      const area = String(p.area || '').trim() || (parts.length >= 3 ? parts[parts.length - 2] : '');
      const noteLine = (p.bill || []).find(x => x.k === 'ملاحظة العميل' || /^ملاحظة العميل\s*\|/.test(x.text || ''));
      const note = noteLine ? String(noteLine.text).replace(/^ملاحظة العميل\s*\|\s*/, '').trim() : '';
      if (area || note) out.set(String(m.matches.get(id).no), { area: area.slice(0, 80), note: note.slice(0, 300) });
    }
    return out;
  };
  app.apexDetails = async (day, options = {}) => {
    let d = null; try { const r = await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(day); d = r ? JSON.parse(r.data) : null; } catch {}
    const det = d?.details || {}, st = d?.branchStatus || {};
    const tal = options.talabat ? await talabatSide(day).catch(() => new Map()) : new Map();
    const extra = no => {
      const t = no == null ? null : tal.get(String(no));
      const x = { ...(no == null ? {} : det[String(no)] || {}) };
      if (t && !x.loc && t.area) x.loc = t.area + ' (من طلبات)';
      if (t && !x.note && t.note) x.note = t.note + ' (ملاحظة العميل على طلبات)';
      if (!x.loc && !x.note && !x.items?.length && !x.msgs?.length) return '';
      return (x.loc ? '\n📍 المنطقة: ' + x.loc : '') + (x.note ? '\n💬 ملاحظة الأوردر: ' + x.note : '') +
        (x.items?.length ? '\n🍽️ تعليقات على الأصناف:\n' + x.items.join('\n') : '') + (x.msgs?.length ? '\n📨 كومنتات اتبعتت بعد الضرب:\n' + x.msgs.join('\n') : '');
    };
    const status = branch => {
      if (!branch) return '';
      const key = st[branch] ? branch : Object.keys(st).find(k => { const a = fuzzy(k), b = fuzzy(branch); return a && b && (a.includes(b.split(/[\s،,-]+/)[0]) || b.includes(a.split(/[\s،,-]+/)[0])); });
      return key ? '\n\n' + st[key] : '';
    };
    return { extra, status };
  };

  // ---- the monitor pushes the day ----
  // Karim 11-16: after Apex closes its day its daily table is empty until the first order (about half an hour every
  // morning), and the monitor has nothing to send — it says it is reading anyway, so «مش بيقرا من Apex» means it is not.
  app.ordersSeen = async () => Math.max(Number(await setting('orders_last_push')) || 0, Number(await setting('orders_alive_at')) || 0) || null;
  app.route('POST', '/api/orders/alive', async ctx => {
    const hash = await setting('orders_token_hash'), given = ctx.header('x-orders-token');
    if (!hash || !given || sha256(given) !== hash) fail(401, 'مفتاح مرصد الأوردرات غير صحيح');
    await put('orders_alive_at', ctx.now);
    return { ok: true };
  });
  app.route('POST', '/api/orders/push', async ctx => {
    const hash = await setting('orders_token_hash'), given = ctx.header('x-orders-token');
    if (!hash || !given || sha256(given) !== hash) fail(401, 'مفتاح مرصد الأوردرات غير صحيح');
    let b = ctx.body;
    if (!validDate(String(b.day || ''))) fail(400, 'invalid_day');
    const existing = await db.prepare('SELECT data, received_at FROM orders_days WHERE day = ?').get(b.day);
    let before = {}; try { before = JSON.parse(existing?.data || '{}'); } catch {}
    const replay = b.replayAlerts === true;
    if (replay) {
      if (!existing) fail(409, 'snapshot_required_before_alert_replay');
      b = { ...before, day: b.day, alerts: b.alerts };
    }
    const sourceAt = Date.parse(b.generatedAt || ''), previousAt = Date.parse(before.generatedAt || '');
    if (b.generatedAt && !Number.isFinite(sourceAt)) fail(400, 'invalid_snapshot_time');
    if (Number.isFinite(previousAt) && (!Number.isFinite(sourceAt) || sourceAt < previousAt))
      return { ok: true, ignored: 'older_snapshot' };
    // 11-16 rush hour: the cashier sends only the orders that changed; «same» lists the numbers unchanged since its last
    // accepted push (the rows this server has), per list. A number this server does not have is reported back and the
    // cashier sends everything next time.
    const missingSame = [];
    if (!replay && b.same && typeof b.same === 'object') {
      for (const key of ['online', 'lateOut', 'open', 'issues']) {
        const nos = Array.isArray(b.same[key]) ? b.same[key].map(String) : [];
        if (!nos.length) continue;
        const prior = new Map((Array.isArray(before[key]) ? before[key] : []).map(o => [String(o?.no), o]));
        const got = Array.isArray(b[key]) ? b[key] : [];
        const kept = nos.map(n => prior.get(n) || (missingSame.push(key + ':' + n), null)).filter(Boolean);
        b[key] = [...got, ...kept].sort((x, y) => String(x?.at || x?.entry || '').localeCompare(String(y?.at || y?.entry || '')) || Number(x?.no) - Number(y?.no));
      }
      delete b.same;
    }
    // Lists sent only every 30 minutes (they rarely change): kept from the last push when absent.
    if (!replay) for (const key of ['locations', 'users']) if (!Object.hasOwn(b, key) && Object.hasOwn(before, key)) b[key] = before[key];
    // A legacy lightweight retry omits items. Absence is not an empty basket.
    if (Array.isArray(b.online)) {
      const old = new Map((before.online || []).map(o => [String(o.no), o]));
      b.online = b.online.map(o => {
        const prior = old.get(String(o.no));
        return { ...o, ...(!Object.hasOwn(o, 'customer') && prior?.customer ? { customer: prior.customer } : {}), // 12-24: on 5, 7, 14 and 19 December the last read of the day came with every basket empty ([null]) and wiped the day's items.
          ...((!Object.hasOwn(o, 'items') || (Array.isArray(o.items) && o.items.length && !o.items.some(Boolean))) && prior?.items ? { items: prior.items } : {}),
          ...(!Object.hasOwn(o, 'sourceRefs') && prior?.sourceRefs ? { sourceRefs: prior.sourceRefs } : {}) };
      });
    }
    // Apex empties a cancelled order's customer and items: what the day's earlier read had (name, area, dishes) stays with the cancellation,
    // for the area and the «واتساب / بيدج» columns of the cancellations report (12-24).
    if (!replay && Array.isArray(b.cancels) && b.cancels.length) {
      const was = new Map([...(before.open || []), ...(before.online || [])].map(o => [String(o?.no), o])), kept = new Map((before.cancels || []).map(c => [String(c?.no), c]));
      b.cancels = b.cancels.map(c => {
        const no = String(c?.no), o = was.get(no), k = kept.get(no), area = c.area || before.details?.[no]?.loc || k?.area;
        const customer = c.customer?.name ? c.customer : [o?.customer, k?.customer].find(x => x?.name) || c.customer;
        const items = c.items?.some?.(Boolean) ? c.items : [o?.items, k?.items].find(x => x?.some?.(Boolean)) || c.items;
        return { ...c, ...(area ? { area } : {}), ...(customer ? { customer } : {}), ...(items ? { items } : {}) };
      });
    }
    if (!replay) withoutPickups(b);
    const data = JSON.stringify({ ...b, alerts: undefined });
    if (data.length > 900000) fail(413, 'payload_too_large');
    const previous = Number(await setting('orders_last_push')) || null;
    const stored = replay ? { changes: 1 } : await db.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET data = excluded.data, received_at = excluded.received_at WHERE orders_days.received_at IS ?')
      // 11-16: the guard against a concurrent write compares the time of the row read (not the whole ~180 KB day again).
      .run(b.day, data, existing ? Math.max(ctx.now, Number(existing.received_at) + 1) : ctx.now, existing ? existing.received_at : null);
    if (!stored.changes) fail(409, 'snapshot_changed_retry');
    if (!replay) await put('orders_last_push', ctx.now);
    // The cashier monitor includes notes that say an Apex order is cancelled. Keep this
    // path connected so apex-cancel.js can start the five-minute timer and notify/cancel it.
    if (!replay && Array.isArray(b.cancelNotes)) await app.apexCancelNotes?.(b.cancelNotes, ctx.now);
    // Karim 10-11: an order the Marsad put on Apex that someone changed by hand afterwards is written in the Marsad's
    // log (الإدارة ← التشغيل التلقائي ← سجل الأخطاء) the moment the cashier PC sees it — once per change.
    if (!replay && Array.isArray(b.fixes) && b.fixes.length) {
      const seen = new Set((Array.isArray(before.fixes) ? before.fixes : []).map(f => String(f.no) + ':' + (f.what || []).length));
      const fresh = b.fixes.filter(f => f && f.no && !seen.has(String(f.no) + ':' + (f.what || []).length)).slice(0, 30);
      if (fresh.length) {
        let log = []; try { log = JSON.parse(await setting('system_log') || '[]'); } catch {}
        const keys = new Set(log.map(x => x.key));
        const add = fresh.map(f => ({ key: 'fix:' + b.day + ':' + f.no + ':' + (f.what || []).length, at: ctx.now,
          text: '✋ أوردر اتعدّل بإيد بعد المرصد — رقم ' + (f.sn ?? f.no) + (f.code ? ' (#' + f.code + ')' : '') + ' ' + (f.branch || '') + ' / ' + (f.pay || '') + '\n' +
            'بواسطة ' + (f.by || '—') + ': ' + (f.what || []).join('، ') + '\n' +
            'المرصد سجّله بـ ' + (f.wrote ?? '—') + (f.gap ? ' (فرق اتخصم ' + f.gap + ')' : '') + ' — دلوقتي ' + (f.now ?? '—') })).filter(x => !keys.has(x.key));
        if (add.length) await put('system_log', JSON.stringify([...add.reverse(), ...log].slice(0, 200)));
      }
    }
    app.talabat?.invalidate?.(b.day);
    const alerts = [], pickup = a => /أوردر استلام من الفرع/.test(String(a.text));
    // Persist each alert's last state per Apex day. A retry must not create a second reply.
    const stateKey = 'orders_alert_states:' + b.day;
    let states = {}; try { states = JSON.parse(await setting(stateKey) || '{}'); } catch {}
    const rows = name => Array.isArray(b[name]) ? b[name] : [];
    // The branch of an order, from any list of the day (for the branch's own Telegram group).
    const findNo = no => no && ['open', 'lateOut', 'cancels', 'online', 'issues'].map(k => rows(k).find(o => String(o.no) === no)).find(Boolean);
    const branchOfNo = no => no && ['open', 'lateOut', 'cancels', 'online', 'issues'].map(k => rows(k).find(o => String(o.no) === no)).find(Boolean)?.branch || null;
    const orderNo = a => String(a.orderNo ?? a.orderId ?? (/^(?:v?late|del|disc|pay|dup|entry|entrylate|lateentry|duplicate|cancel|note):([0-9]+)(?::|$)/i.exec(String(a.key))?.[1] || ''));
    // The Talabat side is looked up only when a delay message is about a Talabat order.
    const needTalabat = (rows('open').some(o => o.kind === 'طلبات') && (Array.isArray(b.alerts) ? b.alerts : []).some(a => a && DELAY_KINDS.has(a.kind))) ||
      Object.values(states).some(x => x?.kind === 'ordersLate' && !['resolved', 'deleted', 'merged', 'learned'].includes(x.status) && rows('lateOut').some(o => String(o.no) === x.no && o.out && o.kind === 'طلبات'));
    const apexDetails = app.apexDetails ? await app.apexDetails(b.day, { talabat: needTalabat }) : null;
    const withOrderContext = (text, no, kind) => {
      if (!DELAY_KINDS.has(kind) || !no || !apexDetails?.extra) return text;
      const lines = apexDetails.extra(no).split(/\r?\n/);
      let result = text;
      for (const prefix of ['📍 المنطقة:', '💬 ملاحظة الأوردر:']) {
        const line = lines.find(value => value.trimStart().startsWith(prefix));
        if (line && !result.split(/\r?\n/).some(value => value.trimStart().startsWith(prefix))) result += '\n' + line.trim();
      }
      return result;
    };
    // Comments never make a message of their own: the monitor writes them inside its alerts (area, order comment,
    // item comments, comments sent after entry). An «ordersComment» from an older monitor is ignored.
    delete states['context:comments'];
    // New warnings first, then the monitor's follow-ups (the current state of orders already warned about).
    for (const a of (Array.isArray(b.alerts) ? b.alerts : []).slice(0, 400).sort((x, y) => !!x?.follow - !!y?.follow)) {
      if (!a || !KINDS.includes(a.kind) || ['ordersStale', 'ordersComment'].includes(a.kind) || !a.key || !a.text) continue;
      if (a.follow && String(a.status || 'active') === 'active') continue;
      // Karim 12-29: a pickup from the branch, loaded or not, is never a delay.
      if (a.kind === 'ordersLate' && /^v?late:/.test(String(a.key)) && (pickup(a) || pickupRow(findNo(orderNo(a)), b.details))) continue;
      // The branch's closing report: its cancellations are rebuilt from what the server knows about each one.
      // A closing report is sent once; the monitor repeating it until acknowledged changes nothing.
      if (/^dayend\d*:/.test(String(a.key)) && states['orders:' + b.day + ':' + String(a.key).slice(0, 80)]) continue;
      if (/^dayend\d*:/.test(String(a.key)) && Array.isArray(a.cancels) && app.closingCancels) {
        try {
          const r = await app.closingCancels(b.day, a.branch, String(a.text), a.cancels, a.orders);
          a.text = r.text;
          const ck = 'orders:' + b.day + ':' + String(a.key).slice(0, 70) + ':center';
          // Sent once: the Telegram log keeps one row per key.
          if (r.center) alerts.push({ key: ck, kind: a.kind, text: r.center, target: 'online', branch: a.branch || null });
        } catch {}
      }
      const key = 'orders:' + b.day + ':' + String(a.key).slice(0, 80);
      // Marsad copies the platform's own discount, and never writes one platform order twice: neither is an entry mistake to ask about.
      const by = /^\s*اللي ضرب(?: الأوردر|هم):\s*(.+)$/mu.exec(String(a.text))?.[1];
      if (!states[key] && by && /^(?:disc|dup):/.test(String(a.key)) && by.split('/').every(u => /marsad|المرصد/i.test(u))) continue;
      const old = states[key], no = orderNo(a), branch = a.branch || branchOfNo(no);
      const plain = BRANCH_KINDS.has(a.kind) ? String(a.text) : String(a.text).replace(/\n+📊 حالة الفرع دلوقتي:[\s\S]*$/u, '')
        .replace(/كل رقم أوردر مستقل لازم يوصل[^\n]*/u, 'كل رقم منهم أوردر لوحده عند الفرع. لو المفروض يبقوا أوردر واحد راجعوا الموظف اللي ضربهم');
      const text = withOrderContext(apexAlertText(plain.slice(0, 3500), findNo(no) || { no, sn: a.sn }), no, a.kind);
      const target = BRANCH_KINDS.has(a.kind) ? 'branches' : 'online';
      const status = String(a.status || 'active').slice(0,80);
      const version = sha256(JSON.stringify([status, text]));
      if (!old) {
        if (status === 'resolved' || a.follow) continue; // No original warning to answer.
        // «Very late» answers the «late» warning of the same order instead of a new message.
        const lateKey = /^vlate:/.test(String(a.key)) ? 'orders:' + b.day + ':' + String(a.key).replace(/^v/, '') : null;
        if (lateKey && states[lateKey] && !['resolved', 'deleted'].includes(states[lateKey].status)) {
          alerts.push({ key: 'state:' + key, kind: a.kind, text, replyTo: lateKey, target: states[lateKey].target, branch: states[lateKey].branch });
          states[key] = { no, kind: a.kind, text, status: 'merged', version, target };
          continue;
        }
        // An entry issue whose pattern was answered «مش غلط» enough times is not alerted (it is still listed).
        if (a.kind === 'ordersEntry' && app.learnedOk) {
          const issue = rows('issues').find(i => String(i.no) === no);
          if (issue && await app.learnedOk(entrySignature(issue))) { states[key] = { no, kind: a.kind, text, status: 'learned', version, target }; continue; }
        }
        alerts.push({ key, kind: a.kind, text, target, branch });
        states[key] = { no, sn: a.sn ?? findNo(no)?.sn ?? null, kind: a.kind, text, status, version, target, branch };
        // Karim 12-30: a site order late out of the branch is also told to the online group, on its own, separate from طلبات.
        if (a.kind === 'ordersLate' && findNo(no)?.kind === 'الموقع') {
          const sk = key + ':siteload';
          if (!states[sk]) {
            const sn = a.sn ?? findNo(no)?.sn ?? null;
            const stext = '🌐 الموقع | 🟠 أوردر موقع عدّى وقت التحميل ولسه ماخرجش مع الطيار' + (branch ? ' — فرع ' + branch : '') + '\nأوردر ' + apexReceipt({ sn }) + (apexDetails ? apexDetails.extra(no) : '');
            alerts.push({ key: sk, kind: 'siteLoad', text: stext, target: 'online', branch });
            states[sk] = { no, sn, kind: 'siteLoad', text: stext, status, version: sha256(JSON.stringify(['siteLoad', status, stext])), target: 'online', branch };
          }
        }
      } else if (old.version !== version) {
        // Explicit state changes, including corrected entry errors, answer the original alert.
        // A changing duration in text alone is not a new state.
        // A discount warning sent before its amount was tracked takes the current amount silently (no change seen).
        // An order cancelled on Apex: no message (only Talabat cancellations are sent); the warning is closed quietly.
        const adopt = (a.follow && old.status === 'active' && /^d-?\d+$/.test(status)) || status === 'deleted';
        if (!adopt && (old.status !== status || a.changed === true)) alerts.push({ key: 'state:' + key + ':' + ((old.sequence || 0) + 1), kind: old.kind,
          text, replyTo: key, target: old.target, branch: old.branch });
        states[key] = { ...old, status, version, text, sequence: (old.sequence || 0) + (!adopt && (old.status !== status || a.changed === true) ? 1 : 0) };
      }
    }
    for (const [key, old] of Object.entries(states)) {
      // 'deleted': the monitor already answered that the order was cancelled; 'merged': answered under the late warning.
      if (old.kind === 'ordersComment' || ['resolved', 'learned', 'deleted', 'merged'].includes(old.status) || !old.no) continue;
      const out = rows('lateOut').find(o => String(o.no) === old.no && o.out);
      const cancel = rows('cancels').find(o => String(o.no) === old.no);
      let text = null;
      // The small serial staff use; the internal number only when the monitor never sent one.
      if (old.sn == null) old.sn = out?.sn ?? cancel?.sn ?? findNo(old.no)?.sn ?? null;
      const shown = apexReceipt({ sn: old.sn });
      const clockOf = v => new Date(v).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
      // Cancelled on Apex: closed without a message (only Talabat cancellations are sent).
      if ((old.kind === 'ordersLate' || old.kind === 'siteLoad') && cancel && !out) { old.status = 'resolved'; continue; }
      if ((old.kind === 'ordersLate' || old.kind === 'siteLoad') && out) text = (old.kind === 'siteLoad' ? '🌐 الموقع | ✅ أوردر موقع ' : '🖥️ Apex | ✅ أوردر ') + shown + ' خرج مع الطيار' + (out.pilot ? ' (' + out.pilot + ')' : '') + (out.out ? ' الساعة ' + clockOf(out.out) : '') + (out.wait != null ? '\nخرج بعد ' + out.wait + ' دقيقة من وقت الضرب' : '') + (out.sched ? '\nالميعاد المطلوب كان ' + clockOf(out.sched) : '')
        // Every message carries the same context (Karim 01-11): branch, area, comments, and how the branch stands now.
        + (old.branch ? '\nالفرع: ' + old.branch : '') + (apexDetails ? apexDetails.extra(old.no) + apexDetails.status(old.branch) : '');
      // Only a complete issues snapshot can prove that a recorded entry issue disappeared.
      if (old.kind === 'ordersEntry' && Array.isArray(b.issues) && Number.isInteger(b.totals?.issues) && b.totals.issues === b.issues.length &&
          old.observedIssue && !b.issues.some(o => String(o.no) === old.no)) text = '🖥️ Apex | ✅ أوردر ' + shown + ': غلطة الضرب اتصلّحت على Apex';
      if (old.kind === 'ordersEntry' && rows('issues').some(o => String(o.no) === old.no)) old.observedIssue = true;
      if (text) { alerts.push({ key: 'resolved:' + key + ':' + ((old.sequence || 0) + 1), kind: old.kind, text: withOrderContext(text, old.no, old.kind), replyTo: key, target: old.target, branch: old.branch }); old.status = 'resolved'; old.sequence = (old.sequence || 0) + 1; }
    }
    // The monitor was reported stopped: say it is back, as a reply to that alert.
    if (previous && !replay) {
      const gone = await db.prepare('SELECT key FROM telegram_log WHERE key = ?').get('orders:stale:' + previous);
      if (gone) alerts.push({ key: 'resolved:' + gone.key, kind: 'ordersStale', replyTo: gone.key,
        text: '🖥️ Apex | ✅ مرصد الأوردرات رجع يقرا من Apex — كان واقف ' + Math.round((ctx.now - previous) / 60000) + ' دقيقة' });
    }
    await queue(alerts, ctx.now);
    await put(stateKey, JSON.stringify(states));
    // Payment / service / platform values the admin marked as officer: the monitor keeps them out of every total.
    let officer = []; try { officer = JSON.parse(await setting('officer_values') || '[]'); } catch {}
    // follow: this server answers warnings from the monitor's follow-ups (status changes, reminders).
    return { ok: true, officer, follow: 1, kinds: KINDS, serverNow: iso(ctx.now), same: 1, ...(missingSame.length ? { missingSame: missingSame.slice(0, 50) } : {}),
      acknowledgedAlerts: (Array.isArray(b.alerts) ? b.alerts : []).slice(0, 400).map(a => a?.key).filter(Boolean) };
  }, { limit: 1024 * 1024 });

  // ---- the Talabat codes of past days, sent once by the monitor from Apex's archive (so old days link right too) ----
  app.route('POST', '/api/orders/tags', async ctx => {
    const hash = await setting('orders_token_hash'), given = ctx.header('x-orders-token');
    if (!hash || !given || sha256(given) !== hash) fail(401, 'مفتاح مرصد الأوردرات غير صحيح');
    const b = ctx.body || {};
    if (!validDate(String(b.day || ''))) fail(400, 'invalid_day');
    const r = await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(b.day);
    if (!r) return { ok: true, updated: 0 };
    let d; try { d = JSON.parse(r.data); } catch { return { ok: true, updated: 0 }; }
    const tags = b.tags && typeof b.tags === 'object' ? b.tags : {};
    const references = b.references && typeof b.references === 'object' ? b.references : {};
    let updated = 0;
    for (const list of ['online', 'cancels']) for (const o of Array.isArray(d[list]) ? d[list] : []) {
      let changed = false;
      const tg = tags[String(o.no)];
      if (tg && /^\d{3,12}$/.test(String(tg)) && o.tag !== String(tg)) { o.tag = String(tg); changed = true; }
      const source = o.kind === 'طلبات' ? 'talabat' : o.kind === 'الموقع' ? 'site' : null;
      const incoming = source && references[String(o.no)]?.[source];
      if (incoming) {
        const clean = {};
        for (const field of source === 'talabat' ? ['orderId','code'] : ['orderId'])
          if (/^\d{1,20}$/.test(String(incoming[field] ?? ''))) clean[field] = String(incoming[field]);
        if (Object.keys(clean).length) {
          const merged = { ...(o.sourceRefs?.[source] || {}), ...clean };
          if (JSON.stringify(merged) !== JSON.stringify(o.sourceRefs?.[source])) {
            o.sourceRefs = { ...(o.sourceRefs || {}), [source]: merged }; changed = true;
          }
        }
      }
      if (changed) updated++;
    }
    // 01-01: the Hotline orders taken on WhatsApp / the page and their money, by branch, for a day already closed.
    let split = 0;
    for (const s of Array.isArray(b.sources) ? b.sources.slice(0, 50) : []) {
      const row = (Array.isArray(d.branches) ? d.branches : []).find(x => x.name === s?.branch), clean = {};
      if (!row || !s.sources) continue;
      for (const k of ['whatsapp', 'page', 'whatsappSales', 'pageSales', 'waNotes']) { const n = Number(s.sources[k]); if (Number.isFinite(n) && n >= 0) clean[k] = n; }
      if (Object.keys(clean).length === 5 && JSON.stringify(row.sources) !== JSON.stringify(clean)) { row.sources = clean; split++; }
    }
    updated += split;
    if (updated) { await db.prepare('UPDATE orders_days SET data = ? WHERE day = ?').run(JSON.stringify(d), b.day); app.talabat?.invalidate?.(b.day); }
    if (split) await db.prepare('DELETE FROM report_days WHERE day = ?').run(b.day);   // the kept report is built again with them
    return { ok: true, updated };
  });

  // ---- officer values (not sales) ----
  app.route('GET', '/api/orders/officer', async ctx => {
    await app.requireAdmin(ctx);
    let v = []; try { v = JSON.parse(await setting('officer_values') || '[]'); } catch {}
    return { values: v };
  });
  app.route('PUT', '/api/orders/officer', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const values = [...new Set((Array.isArray(ctx.body.values) ? ctx.body.values : []).map(x => String(x).trim()).filter(Boolean).map(x => x.slice(0, 60)))].slice(0, 30);
    await put('officer_values', JSON.stringify(values));
    await app.audit('officer_values', null, { actor: who.name, values });
    return { ok: true, values };
  });

  // ---- the admin page ----
  app.route('GET', '/api/orders/period', async ctx => {
    await app.requireAdmin(ctx);
    const from = String(ctx.query.from || ''), to = String(ctx.query.to || '');
    if (!validDate(from) || !validDate(to) || from > to || to >= addDays(from, 31)) fail(400, 'اختار فترة لحد 31 يوم');
    const [rows, last, linked, apexNames] = await Promise.all([
      db.prepare(`SELECT day, received_at, json_extract(data, '$.settings') AS settings,
        json_extract(data, '$.totals') AS totals, json_extract(data, '$.branches') AS branches,
        json_extract(data, '$.staff') AS staff, json_extract(data, '$.cancels') AS cancels,
        json_extract(data, '$.sales') AS sales, json_extract(data, '$.officer') AS officer,
        json_extract(data, '$.issues') AS issues, json_extract(data, '$.lateOut') AS lateOut,
        json_extract(data, '$.hours') AS hours FROM orders_days WHERE day BETWEEN ? AND ? ORDER BY day`).all(from, to),
      app.ordersSeen(), setting('orders_token_hash'), app.apexNameMap ? app.apexNameMap() : {},
    ]);
    return { linked: !!linked, lastPush: iso(last), apexNames, days: rows.map(({ day, received_at, ...fields }) =>
      ({ day, receivedAt: iso(received_at), data: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, parseJson(value, undefined)])) })) };
  });

  app.route('GET', '/api/orders/live', async ctx => {
    await app.requireAdmin(ctx);
    // day=latest: the day the monitor pushed last (Apex closes its day on its own clock, not at 9 ص).
    const latest = ctx.query.day === 'latest' ? (await db.prepare('SELECT day FROM orders_days ORDER BY received_at DESC LIMIT 1').get())?.day : null;
    const day = latest || (validDate(String(ctx.query.day || '')) ? ctx.query.day : businessDay(ctx.now));
    const row = await db.prepare('SELECT data, received_at FROM orders_days WHERE day = ?').get(day);
    const w = dayWindow(day);
    const alerts = (await db.prepare("SELECT kind, text, created_at, sent_at, error FROM telegram_log WHERE kind LIKE 'orders%' AND created_at >= ? AND created_at < ? ORDER BY created_at DESC LIMIT 300").all(w.start, w.end))
      .map(r => ({ kind: r.kind, text: r.text, at: iso(r.created_at), sent: !!r.sent_at && !r.error }));
    const last = await app.ordersSeen();
    let data = null; try { data = row ? JSON.parse(row.data) : null; } catch {}
    return { day, data, receivedAt: iso(row?.received_at), lastPush: iso(last), ageSeconds: last ? Math.round((ctx.now - last) / 1000) : null,
      linked: !!await setting('orders_token_hash'), alerts, apexNames: app.apexNameMap ? await app.apexNameMap() : {}, serverNow: iso(ctx.now) };
  });

  // ---- the monitor stopped (someone closed it, the PC is off, the network is down) ----
  let lastCheck = 0;
  app.afterRequest(async now => {
    if (now - lastCheck < CHECK_MS) return;
    lastCheck = now;
    const last = await app.ordersSeen();
    if (!last || now - last < STALE_MS || !isOperating(now)) return;
    if (await db.prepare('SELECT 1 FROM telegram_log WHERE key = ?').get('orders:stale:' + last)) return;
    const at = new Date(last).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
    await queue([{ key: 'orders:stale:' + last, kind: 'ordersStale', text: '🖥️ Apex | ⚠️ مرصد الأوردرات مش بيقرا من Apex من ' + at + ' (' + Math.round((now - last) / 60000) + ' دقيقة)\nاتأكد إن جهاز الكاشير شغال ومتوصل بالنت' }], now);
  });
}

export { setup, KINDS };

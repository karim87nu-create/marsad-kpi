// مركز جودة البيانات (Karim 12-03, plan stage 2): one page that says what is missing or late before anyone trusts a number.
// Read-only: it only collects what the system already knows (connector signals, unlinked Apex names, unsent WhatsApp
// messages, ratings that were not read) and says in plain words what to do about each.
import { businessDay, iso } from './time.js';

const BRANCHES = ['التجمع', 'مدينة نصر', 'مدينتي'];

function setup(app) {
  const { db } = app;
  const setting = async k => (await db.prepare('SELECT value FROM settings WHERE key = ?').get(k))?.value ?? null;

  // Karim 12-04: the page is opened often and reads a week of order data, so one answer is kept for a minute.
  let cached = null;
  app.route('GET', '/api/data-quality', async ctx => {
    await app.requireAdmin(ctx);
    if (cached && ctx.now - cached.at < 60000 && !ctx.query?.fresh) return cached.v;
    const v = await build(ctx.now);
    cached = { at: ctx.now, v };
    return v;
  });
  async function build(now) {
    const day = businessDay(now), items = [];
    const add = (id, title, state, detail, fix, extra) => items.push({ id, title, state, detail, fix: state === 'ok' ? '' : fix, ...extra });
    const mins = t => t ? Math.round((now - t) / 60000) : null;

    // 1) Connectors: when each one last gave a signal.
    for (const p of await app.systemParts(now)) {
      if (['errors', 'autoTransfer', 'backup', 'disk', 'clock', 'telegram'].includes(p.id) && !p.bad) continue;
      const ago = mins(p.last);
      add('conn-' + p.id, p.name, p.bad ? 'bad' : p.noData ? 'warn' : 'ok',
        p.noData ? 'مفيش بيانات لسه' : p.bad ? 'واقف' + (ago != null ? ' من ' + (ago >= 60 ? Math.round(ago / 60) + ' ساعة' : ago + ' دقيقة') : '') + (p.error ? ' — ' + p.error : '') : 'شغال' + (ago != null ? ' (آخر إشارة من ' + ago + ' دقيقة)' : '') + (p.info ? ' — ' + p.info : ''),
        p.fix, { group: 'connectors', lastSignal: iso(p.last) });
    }

    // 1b) Karim 12-08 (#8512, #8516 reached Apex with no bill and a cut address): a Talabat order that came only from the page's
    // look (no product ids) has no discounts, fees or full address. Said per branch, for orders of the last 3 hours.
    const shallow = await db.prepare("SELECT store, COUNT(*) n, MAX(received_at) t FROM talabat_orders WHERE received_at > ? AND items IS NOT NULL AND items <> '[]' AND items NOT LIKE '%productId%' AND status IS NOT 'CANCELLED' AND status IS NOT 'REJECTED' GROUP BY store").all(now - 3 * 3600000);
    const shallowTotal = shallow.reduce((a, x) => a + x.n, 0);
    add('talabat-shallow', 'أوردرات طلبات اتقرت ناقصة (من شكل الصفحة)', shallowTotal ? 'warn' : 'ok',
      shallowTotal ? shallow.map(x => (x.store || 'فرع مش معروف') + ': ' + x.n + ' أوردر (آخرهم من ' + mins(x.t) + ' دقيقة)').join(' · ') + ' — الفاتورة والخصم والعنوان الكامل ممكن يكونوا ناقصين' : 'كل أوردرات آخر 3 ساعات اتقرت كاملة من بيانات الصفحة',
      'على جهاز الفرع المذكور: افتح «الأوردرات المباشرة» في طلبات (مش سجل الطلبات) وسيبها مفتوحة، وراجع الأوردرات دي على Apex قبل ما تتسلم', { group: 'connectors', count: shallowTotal });

    // 2) Apex names nobody linked yet (people only; branch accounts / couriers / unused ones are not counted).
    const linked = new Set((await db.prepare('SELECT apex_name FROM apex_names').all()).map(r => r.apex_name));
    let kinds = {}; try { kinds = JSON.parse(await setting('apex_name_kinds') || '{}'); } catch {}
    const seen = new Map();
    for (const r of await db.prepare('SELECT data FROM orders_days ORDER BY received_at DESC LIMIT 7').all()) {
      let d = null; try { d = JSON.parse(r.data); } catch {}
      for (const s of d?.staff || []) if (s?.name) seen.set(String(s.name), (seen.get(String(s.name)) || 0) + (Number(s.orders) || 0));
    }
    const unlinked = [...seen].filter(([n, o]) => o > 0 && !linked.has(n) && !kinds[n]).map(([name, orders]) => ({ name, orders }));
    const lost = unlinked.reduce((a, x) => a + (x.orders || 0), 0);
    add('apex-names', 'أسماء Apex غير مربوطة', unlinked.length ? 'warn' : 'ok',
      unlinked.length ? unlinked.length + ' اسم (' + lost + ' أوردر آخر 7 أيام): ' + unlinked.slice(0, 6).map(x => x.name).join('، ') : 'كل الأسماء مربوطة أو متصنفة',
      'افتح «الإدارة ← الموظفين» واربط الاسم بموظف أو صنّفه (حساب فرع / طيار / مش مستخدم)', { group: 'people', count: unlinked.length });

    // 3) WhatsApp messages whose sending was never confirmed.
    const wa = await db.prepare("SELECT COUNT(*) n, MIN(claimed_at) t FROM wa_claims WHERE state = 'unknown' OR (state = 'claimed' AND claimed_at < ?)").get(now - 180000);
    let waOn = false; try { waOn = !!(await db.prepare("SELECT 1 x FROM settings WHERE key = 'whatsapp_config'").get()); } catch {}
    add('whatsapp', 'رسايل واتساب غير مؤكدة', wa.n ? 'warn' : 'ok',
      wa.n ? wa.n + ' رسالة مش معروف اتبعتت ولا لأ' + (wa.t ? ' (أقدمها من ' + Math.round((now - wa.t) / 86400000) + ' يوم)' : '') + (waOn ? '' : ' — والإرسال متوقف') : 'مفيش رسايل معلّقة',
      'افتح «واتساب» في الإدارة وراجع كل رسالة: لو اتبعتت اضغط «اتبعتت» عشان العميل ما يتبعتلوش تاني', { group: 'whatsapp', count: wa.n });

    // 4) Ratings: the website's, and Talabat's rating page for each branch today.
    const siteErr = await setting('site_error'), siteLast = (await db.prepare('SELECT MAX(at) t FROM site_ratings').get())?.t || null;
    const siteWeek = (await db.prepare('SELECT COUNT(*) n FROM site_ratings WHERE at > ?').get(now - 7 * 86400000)).n;
    add('ratings-site', 'تقييمات الموقع', siteErr ? 'bad' : siteWeek ? 'ok' : 'warn',
      siteErr ? 'آخر قراية فشلت: ' + String(siteErr).slice(0, 120) : siteWeek ? siteWeek + ' تقييم آخر 7 أيام' + (siteLast ? ' (آخر واحد من ' + Math.round((now - siteLast) / 3600000) + ' ساعة)' : '') : 'مفيش تقييمات اتقرت آخر 7 أيام',
      'اتأكد إن إضافة فايرفوكس شغالة على موقع eldahan.com.eg — لو الخطأ "D1 overloaded" يبقى مؤقت وهيتعاد لوحده', { group: 'ratings' });
    const tr = await db.prepare("SELECT branch FROM talabat_ratings WHERE day = ? AND side = 'ours'").all(day);
    const have = new Set(tr.map(r => r.branch)), missing = BRANCHES.filter(b => !have.has(b));
    add('ratings-talabat', 'تقييم طلبات للفروع', missing.length ? 'warn' : 'ok',
      missing.length ? 'مفيش قراية النهاردة لـ: ' + missing.join('، ') : 'الفروع التلاتة اتقرت النهاردة',
      'اتأكد إن شاشة طلبات شغالة (بتقرا التقييم كل 3 ساعات)', { group: 'ratings' });

    const order = { bad: 0, warn: 1, ok: 2 };
    items.sort((a, b) => order[a.state] - order[b.state]);
    const out = { day, serverNow: iso(now), summary: { bad: items.filter(x => x.state === 'bad').length, warn: items.filter(x => x.state === 'warn').length, ok: items.filter(x => x.state === 'ok').length }, items };
    return out;
  }
}

export { setup };

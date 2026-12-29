'use strict';
// مرصد الدهان — بيانات أرابيكس الجديدة (Karim 12-12)، كل رقم في صفحته الأنسب:
//  أداء الموظفين: كارت واحد لكل موظف (الدخول والبريك والاشتغال وسرعة الرد ومين قفل ورفض الرد والجودة)
//  الفائتة: ليه فاتت المكالمات؟   خدمة العملاء: تكرار الاتصال + أوردراته وشكاواه + مكالمات سببها الأوردر + قصة العميل
//  أسباب المكالمات: نسبة أوردرات الكول سنتر للمكالمات.   (الموظفين المطلوبين: صفحة التوقع، ومكالمات التقييم: صفحة الجودة — موجودين هناك.)
window.MarsadAgents = function MarsadAgents(ctx) {
  const { api, $, table, kpi, state, pill, openProfile } = ctx;
  const number = new Intl.NumberFormat('ar-EG');
  const tk = {};
  const bump = k => (tk[k] = (tk[k] || 0) + 1);
  const hm = s => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? h + ' س ' + m + ' د' : m + ' د'; };
  // Any customer's number in any report: press it and see everything known about him (one small request, only when pressed).
  const KIND = { call: 'مكالمة', order: 'أوردر', complaint: 'شكوى / تقييم', quality: 'جودة', missed: 'فايت' };
  const storyColumns = [{ title: 'الوقت', get: e => e.at || 0, show: e => e.at ? new Date(e.at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'medium' }) : '—', type: 'num' },
    { title: 'النوع', get: e => KIND[e.kind] || e.kind }, { title: 'التفاصيل', get: e => e.text, cls: () => 'wrap' }];
  const fullPhone = v => { const d = String(v || '').replace(/\D/g, ''); return /^1[0125]\d{8}$/.test(d) ? '0' + d : String(v || ''); };
  window.MarsadPhone = v => {
    const n = fullPhone(v); if (n.replace(/\D/g, '').length < 8) return n || '—';
    const b = document.createElement('button'); b.type = 'button'; b.className = 'phone-link'; b.dir = 'ltr'; b.textContent = n; b.title = 'كل حاجة عن العميل ده';
    b.onclick = async e => {
      e.stopPropagation(); e.preventDefault();
      const dlg = $('contextDialog'), note = $('contextNote'); $('contextTitle').textContent = 'العميل ' + n; note.textContent = 'بنقرا…'; $('contextTable').replaceChildren(); if (!dlg.open) dlg.showModal();
      try { const d = await api('/api/customer-story?phone=' + encodeURIComponent(n)); note.textContent = d.total ? 'أحدث حاجة فوق.' : 'مفيش حاجة تانية متسجلة للعميل ده.'; table($('contextTable'), storyColumns, d.events, { empty: 'مفيش' }); }
      catch (x) { note.textContent = 'تعذّر القراءة: ' + (x.message || x); }
    };
    return b;
  };
  const phoneCell = v => window.MarsadPhone(v);
  const exact = ms => ms ? new Date(ms).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '—';
  // Arabicss's own words, in Arabic. A text not known here is shown as it is.
  const SAYS = [[/Phone rejected the call at once.*/i, 'التليفون رفضها في لحظتها (مشغول أو عدم إزعاج أو مفصول)'], [/^Phone rejected$/i, 'التليفون رفضها في لحظتها'], [/^Agent hung up$/i, 'الموظف قفل'], [/^(?:Caller|Customer) hung up$/i, 'العميل قفل'], [/^Answered$/i, 'رد عليها'], [/^No answer$/i, 'ماردّش'], [/^Talk time$/i, 'مدة الكلام'], [/^Was ringing$/i, 'كانت بترنّ عليه'], [/^Not rung$/i, 'ماترنّتش عليه'], [/^Not reached .*/i, '']];
  const say = v => { const t = String(v || '').trim(), m = SAYS.find(([r]) => r.test(t)); return m ? m[1] : t; };
  const isReject = x => /reject/i.test(String(x.action || '')) || /rejected the call at once/i.test(String(x.detail || ''));
  const sec = ms => ms == null ? '—' : (ms / 1000).toFixed(1).replace('.0', '') + ' ث';
  const clockOf = ms => ms ? new Date(ms).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' }) : '—';
  const FLAGS = {
    openBreak: ['بريك مفتوح ونسيان؟', 'bad'], longBreak: ['بريك طويل', 'warn'], arabicssOnly: ['دخل أرابيكس ومادخلش مرصد', 'warn'],
    marsadOnly: ['دخل مرصد ومادخلش أرابيكس', 'warn'], hoursDiffer: ['ساعات الدخول مختلفة بين مرصد وأرابيكس', 'warn'],
  };
  const columns = [
    { title: 'الموظف', get: a => a.name || a.ext, show: a => (a.name || '—') + ' (' + a.ext + ')' },
    { title: 'ساعات الدخول', get: a => a.workSec, show: a => hm(a.workSec) + (a.stillIn ? ' • لسه داخل' : ''), type: 'num' },
    { title: 'البريك', get: a => a.breakSec, show: a => hm(a.breakSec) + ' (' + number.format(a.breaks) + ') • أطول ' + hm(a.longestBreakSec), type: 'num' },
    { title: 'صافي المتاح', get: a => a.netSec, show: a => hm(a.netSec), type: 'num' },
    { title: 'وقت الكلام', get: a => a.talkSec, show: a => hm(a.talkSec) + ' (' + number.format(a.calls) + ' مكالمة)', type: 'num' },
    { title: 'نسبة الاشتغال', get: a => a.occupancy == null ? -1 : a.occupancy, show: a => a.occupancy == null ? '—' : Math.round(a.occupancy * 100) + '٪', type: 'num' },
    { title: 'سرعة الرد (متوسط الرنين)', get: a => a.avgRingMs == null ? -1 : a.avgRingMs, show: a => sec(a.avgRingMs), type: 'num' },
    { title: 'هو اللي قفل', get: a => a.agentEndPct == null ? -1 : a.agentEndPct, show: a => a.agentEndPct == null ? '—' : a.agentEndPct + '٪ (' + number.format(a.endedByAgent) + ')', type: 'num' },
    { title: 'رنّ عليه ومردّش (وهو فاضي)', get: a => a.rangNotAnswered || 0, show: a => number.format(a.rangNotAnswered || 0) + (a.rangBusy ? ' (+' + number.format(a.rangBusy) + ' كان مشغول)' : ''), type: 'num' },
    { title: 'رد وقفل على طول', get: a => a.hung || 0, show: a => a.hung ? pill(number.format(a.hung), 'bad') : number.format(0), type: 'num' },
    { title: 'جودة مكالماته المقيَّمة', get: a => a.qaPct == null ? -1 : a.qaPct, show: a => a.qaPct == null ? '—' : a.qaPct + '٪ (' + number.format(a.evaluated) + ')', type: 'num' },
    { title: 'ساعات مرصد', get: a => a.marsadSec, show: a => a.marsadSec ? hm(a.marsadSec) : '—', type: 'num' },
    { title: 'ملاحظات', get: a => a.flags.length, show: a => { const f = a.flags.map(k => FLAGS[k]).filter(Boolean); if (!f.length) return '—'; const s = document.createElement('span'); f.forEach(([t, c]) => s.append(pill(t, c), ' ')); return s; } },
  ];

  const staffRows = (d, tr, lk) => {
    const T = new Map(((tr && tr.agents) || []).map(a => [a.key || a.ext, a])), L = new Map(((lk && lk.agents) || []).map(a => [a.key || a.ext, a]));
    return d.agents.map(a => ({ ...a, avgRingMs: T.get(a.key || a.ext)?.avgRingMs ?? null, agentEndPct: T.get(a.key || a.ext)?.agentEndPct ?? null, endedByAgent: T.get(a.key || a.ext)?.endedByAgent ?? 0, answered: T.get(a.key || a.ext)?.answered ?? 0,
      rangNotAnswered: T.get(a.key || a.ext)?.rangNotAnswered ?? 0, rangBusy: T.get(a.key || a.ext)?.rangBusy ?? 0, hung: T.get(a.key || a.ext)?.hung ?? 0, qaPct: L.get(a.key || a.ext)?.qaPct ?? null, evaluated: L.get(a.key || a.ext)?.evaluated ?? 0, withOrder: L.get(a.key || a.ext)?.withOrder ?? 0, withComplaint: L.get(a.key || a.ext)?.withComplaint ?? 0, repeatCalls: L.get(a.key || a.ext)?.repeatCalls ?? 0 }));
  };
  // Karim 12-15: تفاصيل المكالمات اللي رنّت على الموظف وهو فاضي ومردّش (من تتبع أرابيكس نفسه)
  // The unsuccessful ring of this extension in a call, and what the same phone was doing, from the day's other calls.
  const ringOf = (c, ext) => { const l = (c.path || []).filter(x => x.kind === 'ring' && String(x.ext) === String(ext)); return l.find(x => x.other) || l.find(x => x.next) || l[0] || {}; };
  const gapText = s => s < 90 ? Math.max(0, Math.round(s)) + ' ث' : Math.round(s / 60) + ' د';
  function ringStory(x, c) {
    if (x.other) return (x.other.talking ? 'كان بيكلم عميل تاني ' : 'كانت بترنّ عنده مكالمة تانية في نفس اللحظة ورد عليها ') + exact(x.other.at) + (x.other.ph ? ' — العميل ' + fullPhone(x.other.ph) : '');
    const did = isReject(x) ? 'أرابيكس: ' + say('Phone rejected the call at once') : x.action === 'cutoff' ? 'العميل قفل وهي بترنّ' : 'مردّش';
    return did + (x.next ? '. بعدها رد على ' + (x.next.same ? 'نفس العميل' : 'عميل تاني' + (x.next.ph ? ' (' + fullPhone(x.next.ph) + ')' : '')) + ' الساعة ' + exact(x.next.at) : '');
  }
  function customerEnd(c) {
    const a = c.after, back = !a ? '' : a.answeredAt ? 'رجع اتصل ورد عليه ' + a.name + ' بعد ' + gapText((a.answeredAt - c.at) / 1000) + (a.tries ? ' (بعد ' + (a.tries + 1) + ' محاولات)' : '') : a.tries ? 'رجع اتصل ' + a.tries + ' مرة ومحدش كمّل معاه' : 'مارجعش اتصل لحد دلوقتي';
    if (c.hung) return (c.answeredBy.name || c.answeredBy.ext) + ' رد وقفل بعد ' + c.talk + ' ث' + (back ? '، والعميل ' + back : '');
    if (c.answeredBy) return 'رد عليه ' + (c.answeredBy.name || c.answeredBy.ext) + ' في نفس المكالمة' + (c.talk != null ? '، واتكلموا ' + gapText(c.talk) : '');
    return back ? 'قفل، و' + back : 'قفل ومحدش رد عليه';
  }
  function rangDetails(ext, day, from, to) {
    const box = el('details', 'rang-details'), sum = el('summary', '', 'شوف المكالمات اللي رنّت عليه ومردّش'), body = el('div');
    box.append(sum, body);
    box.addEventListener('toggle', async () => {
      if (!box.open || body.dataset.done) return; body.dataset.done = '1'; body.textContent = 'بنقرا…';
      try {
        const d = await api('/api/insights-day?day=' + day);
        const rows = (d.lost || []).filter(c => (c.rang || []).some(r => String(r.ext) === String(ext) && (!r.busy || c.kind === 'two')) && !(c.answeredBy && String(c.answeredBy.ext) === String(ext)) && (from == null || to == null || (c.at >= from - 300000 && c.at <= to + 300000)));
        table(body, [{ title: 'الساعة (توقيت القاهرة)', get: c => c.at, show: c => new Date(c.at).toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour12: false }), type: 'num' }, { title: 'الطابور', get: c => c.queue || '—' },
          { title: 'رقم العميل', get: c => fullPhone(c.ph) || '—', show: c => phoneCell(c.ph) },
          { title: 'محسوبة عليه؟', get: c => ringOf(c, ext).other ? 0 : 1, show: c => ringOf(c, ext).other ? pill('لأ', 'good') : pill('أيوه', 'warn') },
          { title: 'الموظف كان بيعمل إيه', get: c => ringStory(ringOf(c, ext)), type: 'text', cls: () => 'wrap' },
          { title: 'العميل حصله إيه', get: c => customerEnd(c), type: 'text', cls: () => 'wrap' },
          { title: 'استنى (ثانية)', get: c => c.gave == null ? -1 : c.gave, show: c => c.gave == null ? '—' : number.format(c.gave), type: 'num' },
          { title: 'مسار الرنين بالترتيب (من أرابيكس)', get: c => c.rang.length, type: 'text', show: c => {
            const ST = { available: 'متاح', oncall_in: 'في مكالمة', oncall_out: 'في مكالمة', break: 'في بريك', loggedout: 'خارج' }, clk = t => (/\d{2}:\d{2}:\d{2}/.exec(String(t || '')) || [''])[0];
            const steps = (c.path || []).filter(x => x.kind === 'ring' || x.kind === 'connect');
            const box = document.createElement('div');
            if (!steps.length) { box.textContent = c.rang.map(r => (r.name || r.ext) + (r.busy ? ' (مشغول)' : '')).join('، ') + ' — تفاصيل الخطوات مش محفوظة'; return box; }
            for (const x of steps) { const nm = x.name || x.who || x.ext, d = document.createElement('div'); d.textContent = (x.kind === 'connect' ? 'اتردّ عليها: ' : 'رنّت على ') + nm + ' — ' + [clk(x.t) && 'الساعة ' + clk(x.t), x.kind === 'ring' && x.dur ? 'رنّت ' + String(x.dur).replace('s', ' ث') : '', x.kind === 'connect' && x.ringMs ? 'رنّت ' + sec(x.ringMs) : '', x.st && ST[x.st] ? 'حالته وقتها: ' + ST[x.st] : ''].filter(Boolean).join('، '); box.append(d); }
            return box; } }], rows, { empty: 'مفيش تفاصيل محفوظة للمكالمات دي' });
      } catch (e) { body.textContent = 'تعذّر قراءة التفاصيل: ' + (e.message || e); }
    });
    return box;
  }
  // The calls he answered and hung up at once, and what became of each customer.
  function hungDetails(ext, day, from, to) {
    const box = el('details', 'rang-details'), body = el('div'); box.append(el('summary', '', 'شوف المكالمات اللي رد عليها وقفلها على طول'), body);
    box.addEventListener('toggle', async () => {
      if (!box.open || body.dataset.done) return; body.dataset.done = '1'; body.textContent = 'بنقرا…';
      try {
        const d = await api('/api/insights-day?day=' + day), rows = (d.lost || []).filter(c => c.hung && String(c.answeredBy?.ext) === String(ext) && (from == null || to == null || (c.at >= from - 300000 && c.at <= to + 300000)));
        table(body, [{ title: 'الساعة', get: c => c.at, show: c => exact(c.at), type: 'num' }, { title: 'رقم العميل', get: c => fullPhone(c.ph) || '—', show: c => phoneCell(c.ph) }, { title: 'الطابور', get: c => c.queue || '—' },
          { title: 'قفل بعد (ثانية)', get: c => c.talk, type: 'num' }, { title: 'العميل حصله إيه', get: c => customerEnd(c), cls: () => 'wrap' }], rows, { empty: 'مفيش تفاصيل محفوظة للمكالمات دي' });
      } catch (e) { delete body.dataset.done; body.textContent = 'تعذّر قراءة التفاصيل: ' + (e.message || e); }
    });
    return box;
  }
  // One employee who worked the day on more than one extension: his extensions as one line (sums; averages weighted by their calls).
  const oneOf = l => {
    if (l.length < 2) return l[0];
    const sum = f => l.reduce((n, a) => n + (a[f] || 0), 0), part = (f, by) => { const k = l.filter(a => a[f] != null && a[by]), n = k.reduce((s, a) => s + a[by], 0); return n ? Math.round(k.reduce((s, a) => s + a[f] * a[by], 0) / n) : null; };
    const o = { ...l[0], ext: l.map(a => a.ext).join('، '), stillIn: l.some(a => a.stillIn), longestBreakSec: Math.max(...l.map(a => a.longestBreakSec)), flags: [...new Set(l.flatMap(a => a.flags))] };
    for (const f of ['workSec', 'breakSec', 'breaks', 'netSec', 'talkSec', 'calls', 'marsadSec', 'endedByAgent', 'rangNotAnswered', 'rangBusy', 'hung', 'evaluated', 'withOrder', 'withComplaint', 'repeatCalls']) o[f] = sum(f);
    return { ...o, occupancy: o.netSec ? Math.min(1, o.talkSec / o.netSec) : null, avgRingMs: part('avgRingMs', 'answered'), agentEndPct: part('agentEndPct', 'answered'), qaPct: part('qaPct', 'evaluated') };
  };
  // ملف الموظف: نفس كارت الموظف من أرابيكس، للموظف المختار بس
  async function renderProfileCard(employeeId) {
    const my = bump('renderProfileCard'), day = state.to, box = $('profileArabicss');
    if (!box) return;
    let d, tr, lk;
    try { [d, tr, lk] = await Promise.all([api('/api/agent-day?day=' + day), api('/api/trace-day?day=' + day).catch(() => null), api('/api/link-day?day=' + day).catch(() => null)]); }
    catch (e) { box.textContent = 'تعذر قراءة بيانات أرابيكس: ' + (e.message || e); return; }
    if (my !== tk.renderProfileCard) return;
    const mine = staffRows(d, tr, lk).filter(x => x.employeeId === employeeId), a = oneOf(mine);
    if (!a) { box.replaceChildren(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'مفيش بيانات من أرابيكس للموظف ده في اليوم ده.' })); return; }
    const fl = a.flags.map(k => FLAGS[k]).filter(Boolean);
    const cards = document.createElement('div'); cards.className = 'cards';
    cards.append(kpi('ساعات الدخول (أرابيكس)', hm(a.workSec), 'info', a.marsadSec ? 'مرصد: ' + hm(a.marsadSec) : ''), kpi('البريك', hm(a.breakSec), 'break', number.format(a.breaks) + ' بريك • أطول ' + hm(a.longestBreakSec)),
      kpi('نسبة الاشتغال', a.occupancy == null ? '—' : Math.round(a.occupancy * 100) + '٪', '', 'وقت الكلام ÷ صافي المتاح'), kpi('سرعة الرد', sec(a.avgRingMs), '', 'متوسط الرنين قبل الرد'),
      kpi('هو اللي قفل', a.agentEndPct == null ? '—' : a.agentEndPct + '٪', '', number.format(a.endedByAgent) + ' مكالمة'), kpi('رنّ عليه ومردّش', number.format(a.rangNotAnswered), a.rangNotAnswered ? 'warn' : 'good'), ...(tr?.hangSec ? [kpi('رد وقفل على طول', number.format(a.hung), a.hung ? 'bad' : 'good', 'هو اللي قفل خلال ' + number.format(tr.hangSec) + ' ث من الرد')] : []),
      kpi('جودة مكالماته', a.qaPct == null ? '—' : a.qaPct + '٪', '', number.format(a.evaluated) + ' مقيَّمة'), kpi('عملاء عندهم أوردر / شكوى', number.format(a.withOrder) + ' / ' + number.format(a.withComplaint), '', number.format(a.repeatCalls) + ' مكالمة لعملاء كرّروا الاتصال'));
    const kids = [cards];
    for (const x of mine) { if (x.rangNotAnswered || x.rangBusy) kids.push(rangDetails(x.ext, day, x.first, x.last)); if (x.hung) kids.push(hungDetails(x.ext, day, x.first, x.last)); }
    if (fl.length) { const p = document.createElement('p'); fl.forEach(([t, c]) => p.append(pill(t, c), ' ')); kids.push(p); }
    // The card reads one day; over a period it said «0» beside a month's numbers without saying so (12-29).
    if (state.day !== state.to) kids.unshift(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'أرقام أرابيكس دي ليوم ' + day + ' بس. أرقام الفترة كلها تحت.' }));
    box.replaceChildren(...kids);
  }

  // أداء الموظفين: ثلاث قراءات (الدخول والبريك، التتبع، الجودة) بتتدمج في جدول واحد بالتحويلة.
  async function renderStaff() {
    const my = bump('renderStaff'), day = state.to, note = $('agentsNote');
    let d, tr, lk;
    try { [d, tr, lk] = await Promise.all([api('/api/agent-day?day=' + day), api('/api/trace-day?day=' + day).catch(() => null), api('/api/link-day?day=' + day).catch(() => null)]); }
    catch (e) { note.textContent = 'تعذر قراءة بيانات الموظفين من أرابيكس: ' + (e.message || e); return; }
    if (my !== tk.renderStaff) return;
    const bannerEl = $('agentsError');
    if (bannerEl) { const bad = !d.receivedAt || !d.agents.length; bannerEl.hidden = !bad; if (bad) bannerEl.textContent = 'مفيش بيانات موظفين من أرابيكس لليوم ده' + (d.sourceError ? ' — السبب: ' + d.sourceError : ' — لسه ماجتش قراءة من جهاز التجميع') + '. الأرقام تحت مش حقيقية.'; }
    const when = d.receivedAt ? new Date(d.receivedAt).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' }) : null;
    note.textContent = (state.day !== state.to ? 'المعروض يوم ' + day + ' بس. ' : '') + (when ? 'آخر قراءة من أرابيكس الساعة ' + when + '.' : 'لسه مفيش قراءة لليوم ده.')
      + ' نسبة الاشتغال = وقت الكلام ÷ (ساعات الدخول − البريك). سرعة الرد والقفل ورفض الرد من تتبع المكالمات' + (tr && tr.traced ? ' (' + number.format(tr.traced) + ' مكالمة)' : ' (لسه مفيش تتبع متسحوب)')
      + '. التنبيه على البريك الطويل بعد ' + number.format(d.breakFlagMin) + ' دقيقة (من إعدادات التشغيل).';
    const rows = staffRows(d, tr, lk);
    const t = d.totals, unanswered = rows.reduce((n, a) => n + a.rangNotAnswered, 0);
    $('agentsCards').replaceChildren(kpi('ساعات الدخول', hm(t.workSec), 'info'), kpi('البريك', hm(t.breakSec), 'break'),
      kpi('نسبة الاشتغال', t.occupancy == null ? '—' : Math.round(t.occupancy * 100) + '٪', '', 'وقت الكلام ÷ صافي المتاح'),
      kpi('متوسط الرنين قبل الرد', tr ? sec(tr.avgRingMs) : '—', '', 'من أول رنة لحد الرد'),
      kpi('رنّ على موظف فاضي ومردّش', tr ? number.format(unanswered) : '—', unanswered ? 'warn' : 'good', 'مجموع العمود اللي في الجدول؛ اللي كان مشغول مش محسوب'),
      kpi('موظفين عليهم ملاحظة', number.format(t.flagged), t.flagged ? 'warn' : 'good'));
    table($('agentsTable'), columns, rows, { empty: when ? 'مفيش دخول مسجّل لليوم ده' : 'مفيش بيانات لليوم ده', onRow: openProfile ? a => { if (a.employeeId != null) openProfile(a.employeeId); } : undefined });
  }


  // مسار المكالمة الضايعة: سطر لكل مكالمة، ولما تفتحه بتشوف خطواتها بالترتيب.
  let lostRows = [], lostKind = '';
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const STEP = { enter: 'دخلت الطابور', ring: 'رنّت على', connect: 'اتردّ عليها', answer: 'اتردّ عليها', abandon: 'العميل قفل', refuse: 'رفض المكالمة', refused: 'رفض المكالمة', decline: 'ماقبلش المكالمة', declined: 'ماقبلش المكالمة', noanswer: 'ماردّش', timeout: 'ماردّش', transfer: 'اتحوّلت', hold: 'استنى على الخط', leave: 'خرجت من الطابور', end: 'انتهت' };
  const TEAM = [['available', 'متاح'], ['onCall', 'في مكالمة'], ['onBreak', 'بريك'], ['out', 'خارج']];
  const isAfter = c => c.cause === 'afterHours';
  let dayStates = null;   // the day's employee states as Marsad saw them: { idOf: name → id, states }
  const secondsOf = d => { const m = /^(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?$/.exec(String(d ?? '').trim()); return d == null || d === '' || !m ? null : Number(m[1] || 0) * 60 + Number(m[2] || 0); };
  const wallMs = (t, c) => { const m = /(\d{2}):(\d{2}):(\d{2})/.exec(String(t || '')); if (!m || !c.at) return null; const p = new Date(c.at).toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo' }).split(':').map(Number);
    let d = (m[1] * 3600 + m[2] * 60 + +m[3]) - (p[0] * 3600 + p[1] * 60 + p[2]); if (d < -43200) d += 86400; return c.at + d * 1000; };
  // What Marsad saw of him when it rang, said only when it explains the silence (not connected, on a break, on a call).
  function seenAs(name, x, c) {
    const end = wallMs(x.t, c), at = end == null ? null : end - (secondsOf(x.dur) || 0) * 500, id = dayStates?.idOf.get(name); if (at == null || id == null) return '';
    const s = dayStates.states.find(v => v.employeeId === id && Date.parse(v.startedAt) <= at && at < Date.parse(v.endedAt));
    return s && s.state !== 'ready' ? ' · المرصد: ' + ctx.stateLabel(s) : '';
  }
  // Refused = the trace says so; a ring that ran out on a free employee is «not answered».
  const saidNo = c => !(c.path || []).some(x => x.kind === 'ring') ? c.refused > 0 : c.path.some(x => x.kind === 'ring' && /reject|declin|refus/i.test(String(x.action || '')));
  function ringSummary(c) {
    const by = new Map(), out = [];
    for (const x of c.path || []) {
      const nm = x.name || x.who || x.ext;
      if (x.kind === 'connect') { out.push({ tone: 'ok', text: 'رد: ' + nm + (x.ringMs ? ' بعد ' + sec(x.ringMs) : '') }); continue; }
      if (x.kind !== 'ring') continue;
      const st = x.st || '', act = String(x.action || '').toLowerCase();
      const why = act === 'cutoff' ? ['العميل قفل وهي بترنّ', 'info'] : x.other ? [x.other.talking ? 'كان في مكالمة' : 'كان بيرد على عميل تاني في نفس اللحظة', 'info'] : /reject/.test(act) ? ['التليفون رفضها في لحظتها', 'bad'] : /declin|refus/.test(act) ? ['رفضها', 'bad'] : /^oncall/.test(st) || act === 'busy' ? ['كان في مكالمة', 'info'] : st === 'break' ? ['كان في بريك', 'info'] : st === 'loggedout' ? ['كان خارج', 'info']
        : st === 'available' ? ['مردّش وهو متاح', 'bad'] : ['مردّش (حالته مش مسجلة)', 'warn'];
      const key = nm + '|' + why[0]; let g = by.get(key);
      if (!g) { g = { nm, why, n: 0, secs: null, seen: why[1] === 'bad' ? seenAs(nm, x, c) : '' }; by.set(key, g); out.push(g); }
      g.n++; const d = secondsOf(x.dur); if (d != null) g.secs = (g.secs || 0) + d;
    }
    return out.map(g => g.text ? g : { tone: g.why[1], text: g.nm + ': ' + (g.secs != null && (g.secs > 0 || g.why[1] !== 'info') ? 'رنّت ' + Math.round(g.secs) + ' ث' + (g.n > 1 ? ' في ' + g.n + ' مرات' : '') + ' — ' : g.n > 1 ? g.n + ' مرات — ' : '') + g.why[0] + g.seen });
  }
  function drawLost() {
    const box = $('lostList'); if (!box) return;
    const list = lostRows.filter(c => !lostKind || (lostKind === 'after' ? isAfter(c) : lostKind === 'hung' ? c.hung : lostKind === 'refused' ? c.kind === 'refused' : c.kind === 'missed' && !isAfter(c)));
    for (const b of document.querySelectorAll('#lostFilter button')) b.classList.toggle('on', b.dataset.k === lostKind);
    if (!list.length) { box.replaceChildren(el('p', 'muted', 'مفيش مكالمات من النوع ده')); return; }
    box.replaceChildren(...list.map(c => {
      const row = el('details', 'lost-row ' + (c.kind === 'refused' || c.kind === 'hung' ? 'is-refused' : isAfter(c) || c.kind === 'two' ? 'is-after' : 'is-missed'));
      const sum = el('summary');
      // Karim 12-23: before opening the row — everyone it rang, for how long, and why he did not answer, as Arabicss recorded it.
      const who = el('span', 'lost-who lost-rings'), rings = ringSummary(c);
      for (const r of rings) who.append(el('span', 'ring-chip ring-' + r.tone, r.text));
      if (!rings.length) who.textContent = c.rang.length ? c.rang.map(r => (r.name || r.ext) + (r.busy ? ' — كان في مكالمة' : ' — مدة الرنّة مش محفوظة')).join('، ') : 'ماحدش (ماتوزّعتش على حد)';
      const brief = rings.length > 0, done = rings.some(r => r.tone === 'ok');
      sum.append(el('b', 'lost-time', exact(c.at)), phoneCell(c.ph), pill(c.kind === 'hung' ? 'رد وقفل على طول' : c.kind === 'two' ? 'مكالمتين في نفس اللحظة' : c.kind === 'refused' ? (saidNo(c) ? 'رفض مكالمة' : 'رنّت ومردّش') : isAfter(c) ? 'برّه ساعات الشغل' : 'فاتت', c.kind === 'refused' || c.kind === 'hung' ? 'bad' : isAfter(c) || c.kind === 'two' ? '' : 'warn'),
        el('span', 'lost-wait', c.gave == null ? '' : 'استنى ' + c.gave + ' ث'), ...(c.hung ? [el('span', 'ring-chip ring-bad', 'قفل بعد ' + c.talk + ' ث من الرد')] : []), who, el('span', 'lost-why muted', brief && (done || c.answeredBy) ? '' : c.answeredBy ? 'رد عليها: ' + (c.answeredBy.name || c.answeredBy.ext) : c.label), pill(c.sureLabel || '', c.sure === 'sure' || c.sure === 'both' ? 'good' : c.sure === 'team' ? '' : 'warn'), el('span', 'lost-end muted', c.endedBy ? c.endedBy.label : ''));
      const body = el('div', 'lost-body'), tl = el('ol', 'lost-steps');
      const steps = (c.path || []).filter(x => x.kind);
      const ST = { available: 'متاح', oncall_in: 'في مكالمة', oncall_out: 'في مكالمة', break: 'في بريك', loggedout: 'خارج' };
      const clock = t => /\d{2}:\d{2}:\d{2}/.exec(String(t || ''))?.[0] || '';
      const stepLine = (kind, text, t, extra) => { const li = el('li', 'step step-' + kind); li.append(el('span', 'step-dot')); if (t) li.append(el('span', 'step-t muted', t)); li.append(el('span', 'step-text', text)); if (extra) li.append(el('span', 'step-extra muted', extra)); return li; };
      if (steps.length) for (const x of steps) {
        const nm = x.ext != null ? (x.name || x.who || x.ext) : '', stt = x.st && ST[x.st] ? 'كان ' + ST[x.st] : '';
        if (x.kind === 'enter') tl.append(stepLine('enter', 'دخلت الطابور' + (x.enterLabel ? ' ' + x.enterLabel : ''), clock(x.t)));
        else if (x.kind === 'ring') tl.append(stepLine('ring', x.action === 'cutoff' ? 'كانت بترنّ على ' + nm + ' لما العميل قفل' : 'رنّت على ' + nm, clock(x.t), [x.dur ? 'رنّت ' + String(x.dur).replace('s', ' ث') : '', stt, x.other || x.next || isReject(x) ? ringStory(x) : [say(x.title && x.title !== nm ? x.title : ''), say(x.detail)].filter(Boolean).join(' · ')].filter(Boolean).join(' · ')));
        else if (x.kind === 'abandon') tl.append(stepLine('abandon', 'العميل قفل' + (x.dur ? ' بعد ' + String(x.dur).replace('s', ' ث') : ''), clock(x.t)));
        else if (x.kind === 'connect') tl.append(stepLine('connect', 'اتردّ عليها: ' + nm, clock(x.t), x.ringMs ? 'رنّت ' + sec(x.ringMs) : ''));
        else tl.append(stepLine(x.kind, say(x.title) || STEP[x.kind] || x.kind, clock(x.t), c.talk != null && /talk/i.test(x.detail || '') ? 'اتكلموا ' + gapText(c.talk) : say(x.detail)));
      } else {
        tl.append(stepLine('enter', 'دخلت الطابور ' + (c.queue || '')));
        for (const r of c.rang) tl.append(stepLine('ring', 'رنّت على ' + (r.name || r.ext), '', r.busy ? 'كان في مكالمة تانية' : ''));
        if (c.refused) tl.append(stepLine('refuse', 'عدّاد الرفض في أرابيكس: ' + c.refused, '', 'التفاصيل مش محفوظة للمكالمة دي'));
        tl.append(stepLine('abandon', 'العميل قفل' + (c.gave != null ? ' بعد ' + c.gave + ' ث' : '')));
      }
      if (c.cross && c.cross.note) body.append(el('p', 'lost-cross', 'ربط البيانات: ' + c.cross.note + ' (الجدول ' + c.cross.scheduled + ' • مرصد ' + c.cross.marsadIn + ' • أرابيكس ' + c.cross.arabicssIn + ')'));
      const facts = el('div', 'lost-facts muted');
      facts.textContent = c.team ? 'حالة الموظفين وقت المكالمة: ' + TEAM.map(([k, l]) => (c.team[k] || 0) + ' ' + l).join('، ') + '.' : 'حالة الموظفين وقت المكالمة غير معروفة.';
      // جملة واحدة بالعربي البسيط تحكي اللي حصل، قبل التفاصيل (Karim 12-12 «مش فاهم حاجه من ده»)
      const names = c.rang.map(r => (r.name || r.ext) + (!r.busy ? '' : (c.path || []).some(x => x.other && !x.other.talking && String(x.ext) === String(r.ext)) ? ' (كان بيرد على عميل تاني)' : ' (كان في مكالمة)'));
      const parts = [c.kind === 'hung' ? customerEnd(c) + '.' : c.kind === 'two' ? 'وصلت مكالمتين لنفس الموظف في نفس اللحظة: رد على واحدة، ودي راحت لـ' + (c.answeredBy.name || c.answeredBy.ext) + ' ورد عليها. مش محسوبة رفض على حد.' : c.answeredBy ? 'المكالمة رنّت على موظف ومردّش، وبعدين اتحوّلت ورد عليها ' + (c.answeredBy.name || c.answeredBy.ext) + '.' : 'العميل اتصل ' + (c.gave != null ? 'واستنى ' + c.gave + ' ثانية' : '') + ' وبعدين قفل الخط ومحدش رد عليه.'];
      for (const x of steps) if (x.kind === 'ring' && (x.other || x.next)) parts.push((x.name || x.who || x.ext) + ': ' + ringStory(x) + '.');
      if (c.hung && c.kind !== 'hung') parts.push(customerEnd(c) + '.'); else if (!c.answeredBy) parts.push('العميل ' + customerEnd(c) + '.');
      parts.push(names.length ? 'السيستم رنّ على: ' + names.join('، ') + '.' : 'السيستم ماوزّعش المكالمة على أي موظف.');
      if (c.refused) parts.push('عدّاد الرفض في أرابيكس = ' + c.refused + (steps.length ? '.' : ' (من غير تفاصيل مين رفض ولا ليه، لأن المكالمة دي اتسحبت قبل التحديث. مش هنخمّن).'));
      if (c.team) parts.push('وقتها: ' + TEAM.filter(([k]) => c.team[k]).map(([k, l]) => c.team[k] + ' ' + l).join('، ') + '.');
      const story = el('p', 'lost-story', parts.join(' '));
      const teamBox = el('div', 'lost-team');
      row.addEventListener('toggle', async () => {
        if (!row.open || teamBox.dataset.done || !c.u) return; teamBox.dataset.done = '1';
        try {
          const r = await api('/api/trace-raw?u=' + encodeURIComponent(c.u));
          if (!r.found) { teamBox.textContent = 'تفاصيل حالة كل موظف مش محفوظة للمكالمة دي (اتسحبت قبل التحديث). هتلاقيها في المكالمات الجديدة.'; teamBox.classList.add('muted'); return; }
          const rows = r.team.map(t => ({ name: t.name || t.ext, state: ST[t.code] || t.label || t.code, rang: say(t.rang) || '—' }));
          table(teamBox, [{ title: 'الموظف', get: t => t.name }, { title: 'كان وقتها', get: t => t.state }, { title: 'المكالمة', get: t => t.rang }], rows, { empty: 'مفيش' });
        } catch { teamBox.textContent = 'تعذّر تحميل حالة الفريق.'; teamBox.classList.add('muted'); }
      });
      body.prepend(story); body.append(tl, facts, teamBox); row.append(sum, body); return row;
    }));
  }
  const lostFilter = $('lostFilter');
  if (lostFilter && !lostFilter.dataset.bound) { lostFilter.dataset.bound = '1'; lostFilter.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { lostKind = b.dataset.k; drawLost(); } }); }

  // الفائتة: ليه فاتت؟
  async function renderMisses() {
    const my = bump('renderMisses'), day = state.to;
    let d;
    try { d = await api('/api/insights-day?day=' + day); } catch (e) { $('missNote').textContent = 'تعذر قراءة أسباب الفوات: ' + (e.message || e); return; }
    if (my !== tk.renderMisses) return;
    const m = d.misses;
    $('missNote').textContent = d.traced ? 'كل رقم هنا مأخوذ من تتبع أرابيكس للمكالمة نفسها. «مؤكد من مسار المكالمة» = شفناه في خطوات المكالمة (رنّ/رفض/وقت القفل)، «من حالة الفريق وقتها» = مبني على حالة الموظفين لحظة المكالمة، «تقدير» = استنتاج من غير دليل مباشر. مبني على ' + number.format(d.traced) + ' مكالمة. «العميل قفل بسرعة» مش تقصير بالضرورة (الحد من إعدادات التشغيل).' : 'لسه مفيش تتبع متسحوب لليوم ده.';
    $('missCards').replaceChildren(kpi('فاتت', number.format(m.missed), m.missed ? 'warn' : 'good', 'العميل قفل ومحدش رفض'), kpi('رفض مكالمة', number.format(m.refused || 0), m.refused ? 'bad' : 'good', 'موظف رفض أو ماقبلش المكالمة (من تتبع أرابيكس)'), kpi('رنّت على موظف فاضي ومردّش', number.format(m.passedOn || 0), m.passedOn ? 'warn' : 'good', 'اتحوّلت وحد تاني رد (داخلة في قايمة «رفض أو مردّش»)'));
    if (d.hangSec) $('missCards').append(kpi('الموظف رد وقفل على طول', number.format(m.hung || 0), m.hung ? 'bad' : 'good', 'قفل خلال ' + number.format(d.hangSec) + ' ث من الرد (من إعدادات التشغيل)'));
    lostRows = d.lost || []; dayStates = null; drawLost();
    // The states are already on this page's day data (cached): the reasons are completed when they arrive.
    ctx.dayData?.().then(x => { if (my !== tk.renderMisses || !x) return; dayStates = { idOf: new Map((x.employees || []).map(e => [e.name, e.employeeId])), states: x.states || [] }; if (!document.querySelector('#lostList details[open]')) drawLost(); }).catch(() => {});
    table($('missTable'), [{ title: 'السبب', get: c => c.label }, { title: 'العدد', get: c => c.n, type: 'num' }, { title: 'النسبة', get: c => c.pct, show: c => c.pct + '٪', type: 'num' },
      { title: 'مدى التأكد', get: c => c.sureLabel || '', type: 'text' }, { title: 'تقصير؟', get: c => c.real ? 1 : 0, show: c => c.real ? 'يستحق مراجعة' : 'غالبًا لأ', type: 'num' }], m.causes, { empty: 'مفيش مكالمات فاتت متتبّعة' });
  }

  // خدمة العملاء: العملاء المتكرّرين + مكالمات سببها الأوردر
  let recordingsRoot = null;
  const repeatColumns = [
    { title: 'العميل', get: r => r.phone || r.who, show: r => r.phone ? phoneCell(r.phone) : ('عميل ' + r.who + ' (رقمه مش متسجل لسه)') },
    { title: 'التسجيل', get: r => r.phone ? 1 : 0, show: r => { if (!r.phone || !recordingsRoot) return '—'; const a = document.createElement('a'); a.href = recordingsRoot + 'recordings.php?allnum=' + encodeURIComponent(r.phone); a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'اسمع التسجيل'; return a; } },
    { title: 'مرات الاتصال', get: r => r.calls, type: 'num' },
    { title: 'اتردّ / فاتت', get: r => r.answered, show: r => number.format(r.answered) + ' / ' + number.format(r.abandoned), type: 'num' },
    { title: 'الموظفين', get: r => r.agents.join('، '), show: r => r.agents.join('، ') || '—' },
    { title: 'أوردر أونلاين', get: r => r.onlineOrder || '', show: r => r.onlineOrder || '—' },
    { title: 'شكوى', get: r => r.complaint ? 1 : 0, show: r => r.complaint ? 'عنده شكوى' : '—', type: 'num' },
    { title: 'من → إلى', get: r => r.firstAt, show: r => clockOf(r.firstAt) + ' → ' + clockOf(r.lastAt), type: 'num' },
  ];
  async function renderCustomers() {
    const my = bump('renderCustomers'), day = state.to, note = $('linkNote');
    let d, c;
    try { [d, c] = await Promise.all([api('/api/link-day?day=' + day), api('/api/insights-day?day=' + day)]); } catch (e) { note.textContent = 'تعذر قراءة الربط: ' + (e.message || e); return; }
    if (my !== tk.renderCustomers) return;
    recordingsRoot = d.recordingsRoot || null;
    note.textContent = d.calls ? 'الربط بيتم برقم العميل. الرقم بيظهر للمكالمات اللي اتسحبت بعد آخر تحديث للإضافة، وغيرها بيظهر بكود بس. الأوردرات هنا أوردرات الموقع وطلبات اللي عدّت على التحويل؛ أوردرات التليفون اللي بتتكتب في Apex مش بتوصل لمرصد.' : 'لسه مفيش تتبع متسحوب لليوم ده، فمفيش ربط.';
    $('linkAlerts').replaceChildren(...d.alerts.map(a => { const p = document.createElement('p'); p.append(pill('تنبيه', 'warn'), ' ' + a.text + ' '); if (a.phone) p.append(phoneCell(a.phone)); return p; }));
    $('linkCards').replaceChildren(kpi('عملاء اتصلوا', number.format(d.customers)), kpi('اتصلوا أكتر من مرة', number.format(d.repeatCustomers), d.repeatCustomers ? 'warn' : 'good'),
      kpi('عندهم أوردر أونلاين', number.format(d.onlineOrderCustomers), '', number.format(d.callsFromOnlineOrderCustomers) + ' مكالمة'),
      kpi('عندهم شكوى', number.format(d.complaintCustomers), d.complaintCustomers ? 'warn' : 'good'),
      kpi('اتصلوا بعد ما فاتهم', number.format(d.missedAndCalled), '', 'من لوحة متابعة الفايت'),
      kpi('اتنقلوا بين موظفين', number.format(d.handedAround), d.handedAround ? 'warn' : 'good', 'نفس العميل ردّ عليه أكتر من موظف'));
    table($('linkTable'), repeatColumns, d.repeat, { empty: 'مفيش عميل كرّر الاتصال' });
    const k = c.causes, total = k.late + k.cancelled + k.afterDelivery + k.normal;
    $('causeNote').textContent = total ? 'من مكالمات عملاء عندهم أوردر موقع أو طلبات: الأوردر كان متأخر (أكتر من الحد في إعدادات التشغيل ولسه ماوصلش) أو ملغي وقت المكالمة.' : 'مفيش مكالمات متربطة بأوردرات أونلاين لليوم ده.';
    $('causeCards').replaceChildren(kpi('بسبب تأخير', number.format(k.late), k.late ? 'warn' : 'good'), kpi('بعد إلغاء الأوردر', number.format(k.cancelled), k.cancelled ? 'warn' : 'good'),
      kpi('بعد التوصيل', number.format(k.afterDelivery)), kpi('أوردر لسه في وقته', number.format(k.normal)));
    table($('causeTable'), [{ title: 'الفرع', get: b => b.branch }, { title: 'بسبب تأخير', get: b => b.late, type: 'num' }, { title: 'بعد إلغاء', get: b => b.cancelled, type: 'num' },
      { title: 'بعد التوصيل', get: b => b.afterDelivery, type: 'num' }, { title: 'في الوقت', get: b => b.normal, type: 'num' }], k.branches, { empty: 'مفيش' });
  }

  // الفائتة: كل عميل ما اتردّش عليه سطر واحد (القائمة الصوتية + رنّ ومردّوش + لوحة المتابعة)
  async function renderUnanswered() {
    const my = bump('renderUnanswered'), day = state.to;
    let d; try { d = await api('/api/unanswered-day?day=' + day); } catch (e) { $('unNote').textContent = 'تعذر قراءة العملاء اللي ما اتردّش عليهم: ' + (e.message || e); return; }
    if (my !== tk.renderUnanswered) return;
    $('unNote').textContent = 'كل عميل مرة واحدة مهما ضاع بأكتر من طريقة (قايمة صوتية، رنّ ومردّش، لوحة المتابعة). «رجع» = اتردّ عليه بعد آخر مرة ضاع فيها. رجوعه على موبايل الموظف مش بيتحسب.' + (d.truncated ? ' (بعرض أحدث ٣٠٠)' : '');
    $('unCards').replaceChildren(kpi('عملاء ضاعوا', number.format(d.total)), kpi('لسه ماحدش رد عليهم', number.format(d.open), d.open ? 'bad' : 'good'), kpi('رجعوا واتردّ عليهم', number.format(d.back), 'good'),
      kpi('ضاعوا أكتر من مرة', number.format(d.repeat), d.repeat ? 'warn' : 'good'));
    table($('unTable'), [
      { title: 'الرقم', get: r => r.phone, show: r => phoneCell(r.phone) },
      { title: 'مرات الضياع', get: r => r.attempts, type: 'num' },
      { title: 'طريقة الضياع', get: r => r.queue * 4 + r.menu * 2 + (r.board ? 1 : 0), show: r => [r.menu ? 'قايمة صوتية ×' + r.menu : '', r.queue ? 'رنّ ومردّوش ×' + r.queue : '', r.board ? 'لوحة المتابعة ×' + r.board : ''].filter(Boolean).join('، ') || '—' },
      { title: 'آخر مرة', get: r => r.lastAt, show: r => clockOf(r.lastAt), type: 'num' },
      { title: 'الحالة', get: r => r.back ? 1 : 0, show: r => r.back ? 'رجع واتردّ عليه بعد ' + (r.backSec < 90 ? number.format(r.backSec) + ' ث' : number.format(Math.round(r.backSec / 60)) + ' د') : (r.status ? 'لسه — ' + r.status : 'لسه'), type: 'num' },
      { title: 'مين استلمه', get: r => r.owner, show: r => r.owner || '—' },
    ], d.list, { empty: 'مفيش عملاء ضاعوا' });
  }

  // أسباب المكالمات: أوردرات الكول سنتر مقابل المكالمات
  async function renderConversion() {
    const my = bump('renderConversion'), day = state.to;
    let d; try { d = await api('/api/link-day?day=' + day); } catch { return; }
    if (my !== tk.renderConversion) return;
    const cv = d.conversion, cn = $('convNote');
    if (cn) cn.textContent = 'النسبة دي ليوم ' + day + ' بس' + (state.day !== state.to ? ' (باقي الأرقام تحت للفترة ' + state.day + ' ← ' + state.to + ')' : '') + '. «أوردرات أبيكس» من الفروع، و«أوردرات الجدول» من مكالمات اتسجل سببها أوردر، فالرقمين مش لازم يتطابقوا.';
    $('convCards').replaceChildren(...(cv && cv.hotlineOrders != null && cv.answered ? [kpi('أوردرات هوتلاين (أبيكس) ÷ المكالمات المردود عليها', Math.round(cv.hotlineOrders / cv.answered * 100) + '٪', '',
      number.format(cv.hotlineOrders) + ' أوردر من ' + number.format(cv.answered) + ' مكالمة (تقريبي: المكالمات فيها استفسارات وشكاوى كمان)')] : []));
  }

  // Karim 12-12 (screen map): the day's call count at Arabicss against Marsad's own, and queues with callers waiting and nobody available.
  async function renderRecon() {
    const my = bump('renderRecon'), el = $('reconNote');
    let d; try { d = await api('/api/recon-day?day=' + state.to); } catch { return; }
    if (my !== tk.renderRecon || !el) return;
    if (!d.known || d.ok) { el.hidden = true; return; }
    el.hidden = false;
    el.textContent = 'تنبيه: أرابيكس مسجل ' + number.format(d.arabicss) + ' مكالمة في اليوم ده ومرصد مسجل ' + number.format(d.marsad) + ' (الفرق ' + number.format(Math.abs(d.diff)) + '). ' + (d.diff > 0 ? 'ممكن يكون فيه مكالمات لسه ما اتسحبتش لمرصد.' : 'مرصد عنده مكالمات أكتر من أرابيكس، راجع السجل.');
  }
  async function renderQueues() {
    const my = bump('renderQueues'), el = $('queueAlert');
    let d; try { d = await api('/api/queue-state'); } catch { return; }
    if (my !== tk.renderQueues || !el) return;
    const bad = d.known && !d.stale ? d.queues.filter(q => q.nobody) : [];
    el.hidden = !bad.length;
    if (bad.length) el.textContent = bad.map(q => 'طابور ' + q.queue + ': ' + number.format(q.w) + ' منتظر ومفيش موظف متاح').join(' — ');
  }

  const storyGo = $('storyGo');
  if (storyGo && !storyGo.dataset.bound) {
    storyGo.dataset.bound = '1';
    storyGo.addEventListener('click', async () => {
      const note = $('storyNote'); note.textContent = 'بدوّر…';
      try {
        const d = await api('/api/customer-story?phone=' + encodeURIComponent($('storyPhone').value));
        note.textContent = d.total ? 'لقيت ' + number.format(d.total) + ' حدث' + (d.total > d.events.length ? ' (بعرض أحدث ' + number.format(d.events.length) + ')' : '') + '.' : 'مفيش حاجة لعميل بالرقم ده في مرصد.';
        $('storyPhone').value = '';
        table($('storyTable'), storyColumns, d.events, { empty: 'مفيش' });
      } catch (e) { note.textContent = e.message || String(e); }
    });
  }
  return { renderStaff, renderProfileCard, renderMisses, renderUnanswered, renderCustomers, renderConversion, renderRecon, renderQueues };
};

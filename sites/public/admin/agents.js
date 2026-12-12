'use strict';
// مرصد الدهان — الدخول والبريك كما سجّلهم أرابيكس نفسه (Karim 12-12): ساعات الدخول، البريك، صافي الوقت المتاح، نسبة الاشتغال
// (وقت الكلام ÷ صافي الوقت المتاح)، ومطابقتها بجلسات مرصد. يوم التشغيل بيبدأ ٩ الصبح.
window.MarsadAgents = function MarsadAgents(ctx) {
  const { api, $, table, kpi, state, pill } = ctx;
  const number = new Intl.NumberFormat('ar-EG');
  let token = 0;
  const hm = s => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? h + ' س ' + m + ' د' : m + ' د'; };
  const FLAGS = {
    openBreak: ['بريك مفتوح ونسيان؟', 'bad'], longBreak: ['بريك طويل', 'warn'], arabicssOnly: ['دخل أرابيكس ومادخلش مرصد', 'warn'],
    marsadOnly: ['دخل مرصد ومادخلش أرابيكس', 'warn'], hoursDiffer: ['ساعات الدخول مختلفة بين مرصد وأرابيكس', 'warn'],
  };
  const columns = [
    { title: 'الموظف', get: a => a.name || a.ext, show: a => (a.name || '—') + ' (' + a.ext + ')' },
    { title: 'مرات الدخول', get: a => a.logins, type: 'num' },
    { title: 'ساعات الدخول', get: a => a.workSec, show: a => hm(a.workSec) + (a.stillIn ? ' • لسه داخل' : ''), type: 'num' },
    { title: 'البريك', get: a => a.breakSec, show: a => hm(a.breakSec) + ' (' + number.format(a.breaks) + ')', type: 'num' },
    { title: 'أطول بريك', get: a => a.longestBreakSec, show: a => hm(a.longestBreakSec), type: 'num' },
    { title: 'صافي المتاح', get: a => a.netSec, show: a => hm(a.netSec), type: 'num' },
    { title: 'وقت الكلام', get: a => a.talkSec, show: a => hm(a.talkSec) + ' (' + number.format(a.calls) + ' مكالمة)', type: 'num' },
    { title: 'نسبة الاشتغال', get: a => a.occupancy == null ? -1 : a.occupancy, show: a => a.occupancy == null ? '—' : Math.round(a.occupancy * 100) + '٪', type: 'num' },
    { title: 'ساعات مرصد', get: a => a.marsadSec, show: a => a.marsadSec ? hm(a.marsadSec) : '—', type: 'num' },
    { title: 'ملاحظات', get: a => a.flags.length, show: a => { const f = a.flags.map(k => FLAGS[k]).filter(Boolean); if (!f.length) return '—'; const s = document.createElement('span'); f.forEach(([t, c]) => s.append(pill(t, c), ' ')); return s; } },
  ];
  async function render() {
    const my = ++token, day = state.to, note = $('agentsNote');
    let d;
    try { d = await api('/api/agent-day?day=' + day); } catch (e) { note.textContent = 'تعذر قراءة بيانات الموظفين من أرابيكس: ' + (e.message || e); return; }
    if (my !== token) return;
    const when = d.receivedAt ? new Date(d.receivedAt).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' }) : null;
    note.textContent = (state.day !== state.to ? 'المعروض يوم ' + day + ' بس. ' : '') + (when ? 'آخر قراءة من أرابيكس الساعة ' + when + '.' : 'لسه مفيش قراءة لليوم ده.')
      + ' نسبة الاشتغال = وقت الكلام ÷ (ساعات الدخول − البريك). التنبيه على البريك الطويل بعد ' + number.format(d.breakFlagMin) + ' دقيقة (بتتغير من إعدادات التشغيل).';
    const t = d.totals;
    $('agentsCards').replaceChildren(kpi('ساعات الدخول', hm(t.workSec), 'info'), kpi('البريك', hm(t.breakSec), 'break'), kpi('صافي المتاح', hm(t.netSec)),
      kpi('نسبة الاشتغال', t.occupancy == null ? '—' : Math.round(t.occupancy * 100) + '٪', '', 'وقت الكلام ÷ صافي المتاح'),
      kpi('موظفين عليهم ملاحظة', number.format(t.flagged), t.flagged ? 'warn' : 'good'));
    table($('agentsTable'), columns, d.agents, { empty: when ? 'مفيش دخول مسجّل لليوم ده' : 'مفيش بيانات لليوم ده' });
  }
  const sec = ms => ms == null ? '—' : (ms / 1000).toFixed(1).replace('.0', '') + ' ث';
  const traceColumns = [
    { title: 'الموظف', get: a => a.name || a.ext, show: a => (a.name || '—') + ' (' + a.ext + ')' },
    { title: 'ردّ على', get: a => a.answered, type: 'num' },
    { title: 'سرعة الرد (متوسط الرنين)', get: a => a.avgRingMs == null ? -1 : a.avgRingMs, show: a => sec(a.avgRingMs), type: 'num' },
    { title: 'هو اللي قفل', get: a => a.endedByAgent, show: a => number.format(a.endedByAgent) + (a.agentEndPct == null ? '' : ' (' + a.agentEndPct + '٪)'), type: 'num' },
    { title: 'العميل اللي قفل', get: a => a.endedByCaller, type: 'num' },
    { title: 'رنّ عليه ومردّش', get: a => a.rangNotAnswered, type: 'num' },
  ];
  async function renderTraces() {
    const my = token, day = state.to, note = $('traceNote');
    let d;
    try { d = await api('/api/trace-day?day=' + day); } catch (e) { note.textContent = 'تعذر قراءة تتبع المكالمات: ' + (e.message || e); return; }
    if (my !== token) return;
    note.textContent = d.traced ? 'مبني على ' + number.format(d.traced) + ' مكالمة اتسحب تتبعها من أرابيكس (بيتسحب كل ٥ دقايق قبل ما أرابيكس يمسحه بعد يومين). «رنّ عليه ومردّش» = رنّ على الموظف والمكالمة اتردّ عليها من حد تاني أو فاتت.' : 'لسه مفيش تتبع متسحوب لليوم ده.';
    $('traceCards').replaceChildren(kpi('اتردّ عليها', number.format(d.answered)), kpi('قفلها الموظف', number.format(d.endedByAgent)), kpi('قفلها العميل', number.format(d.endedByCaller)),
      kpi('متوسط الرنين قبل الرد', sec(d.avgRingMs), '', 'من أول رنة لحد الرد'),
      kpi('فاتت والموظفين متاحين', number.format(d.abandonedWithFree), d.abandonedWithFree ? 'warn' : 'good', 'مكالمات فاتت وكان فيه موظف متاح في اللحظة دي'),
      kpi('رفض ورنّ ومردّش', number.format(d.refused + d.declined), d.refused + d.declined ? 'warn' : 'good'));
    table($('traceTable'), traceColumns, d.agents, { empty: 'مفيش بيانات' });
  }
  const clockOf = ms => ms ? new Date(ms).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' }) : '—';
  const repeatColumns = [
    { title: 'العميل', get: r => r.who, show: r => 'عميل ' + r.who },
    { title: 'مرات الاتصال', get: r => r.calls, type: 'num' },
    { title: 'اتردّ / فاتت', get: r => r.answered, show: r => number.format(r.answered) + ' / ' + number.format(r.abandoned), type: 'num' },
    { title: 'الموظفين', get: r => r.agents.join('، '), show: r => r.agents.join('، ') || '—' },
    { title: 'أوردر أونلاين', get: r => r.onlineOrder || '', show: r => r.onlineOrder || '—' },
    { title: 'شكوى', get: r => r.complaint ? 1 : 0, show: r => r.complaint ? 'عنده شكوى' : '—', type: 'num' },
    { title: 'من → إلى', get: r => r.firstAt, show: r => clockOf(r.firstAt) + ' → ' + clockOf(r.lastAt), type: 'num' },
  ];
  const linkAgentColumns = [
    { title: 'الموظف', get: a => a.name || a.ext, show: a => (a.name || '—') + ' (' + a.ext + ')' },
    { title: 'مكالمات اتردّ عليها', get: a => a.answered, type: 'num' },
    { title: 'لعملاء عندهم أوردر أونلاين', get: a => a.withOrder, type: 'num' },
    { title: 'لعملاء عندهم شكوى', get: a => a.withComplaint, type: 'num' },
    { title: 'لعملاء كرّروا الاتصال', get: a => a.repeatCalls, type: 'num' },
    { title: 'متوسط الجودة لمكالماته المقيَّمة', get: a => a.qaPct == null ? -1 : a.qaPct, show: a => a.qaPct == null ? '—' : a.qaPct + '٪ (' + number.format(a.evaluated) + ')', type: 'num' },
  ];
  const reasonColumns = [
    { title: 'الموظف', get: r => r.employee },
    { title: 'مكالمات مسجّل سببها', get: r => r.total, type: 'num' },
    { title: 'ناجحة', get: r => r.ok, show: r => number.format(r.ok) + ' (' + Math.round(100 * r.ok / (r.total || 1)) + '٪)', type: 'num' },
    { title: 'أكتر الأسباب', get: r => r.reasons.map(x => x.reason).join(''), show: r => r.reasons.map(x => x.reason + ' ' + number.format(x.n)).join('، ') },
  ];
  async function renderLinks() {
    const my = token, day = state.to, note = $('linkNote');
    let d;
    try { d = await api('/api/link-day?day=' + day); } catch (e) { note.textContent = 'تعذر قراءة الربط: ' + (e.message || e); return; }
    if (my !== token) return;
    note.textContent = d.calls ? 'الربط برقم العميل مشفّر (مرصد مش بيحتفظ بالأرقام نفسها). الأوردرات هنا هي أوردرات الموقع وطلبات اللي عدّت على التحويل؛ أوردرات التليفون اللي بتتكتب في Apex مش بتوصل لمرصد فمش داخلة.' : 'لسه مفيش تتبع متسحوب لليوم ده، فمفيش ربط.';
    $('linkCards').replaceChildren(kpi('عملاء اتصلوا', number.format(d.customers)), kpi('اتصلوا أكتر من مرة', number.format(d.repeatCustomers), d.repeatCustomers ? 'warn' : 'good'),
      kpi('عملاء عندهم أوردر أونلاين', number.format(d.onlineOrderCustomers), '', number.format(d.callsFromOnlineOrderCustomers) + ' مكالمة'),
      kpi('عملاء عندهم شكوى', number.format(d.complaintCustomers), d.complaintCustomers ? 'warn' : 'good'),
      kpi('اتصلوا بعد ما فاتهم', number.format(d.missedAndCalled), '', 'من لوحة متابعة الفايت'),
      kpi('اتنقل بين موظفين', number.format(d.handedAround), d.handedAround ? 'warn' : 'good', 'نفس العميل ردّ عليه أكتر من موظف'));
    const al = $('linkAlerts'); al.replaceChildren(...d.alerts.map(a => { const p = document.createElement('p'); p.append(pill('تنبيه', 'warn'), ' ' + a.text); return p; }));
    const cv = d.conversion;
    if (cv && cv.hotlineOrders != null && cv.answered) $('linkCards').append(kpi('أوردرات الكول سنتر ÷ المكالمات المردود عليها', Math.round(cv.hotlineOrders / cv.answered * 100) + '٪', '', number.format(cv.hotlineOrders) + ' أوردر من ' + number.format(cv.answered) + ' مكالمة (تقريبي: المكالمات فيها استفسارات وشكاوى كمان)'));
    table($('linkReasons'), reasonColumns, d.reasons, { empty: 'مفيش أسباب مسجّلة لليوم ده' });
    table($('linkTable'), repeatColumns, d.repeat, { empty: 'مفيش عميل كرّر الاتصال' });
    table($('linkAgents'), linkAgentColumns, d.agents, { empty: 'مفيش بيانات' });
  }
  const slotClock = ms => new Date(ms).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' });
  const pctOf = (n, t) => t ? Math.round(100 * n / t) + '٪' : '—';
  async function renderInsights() {
    const my = token, day = state.to;
    let d;
    try { d = await api('/api/insights-day?day=' + day); } catch (e) { $('missNote').textContent = 'تعذر قراءة التحليلات: ' + (e.message || e); return; }
    if (my !== token) return;
    const m = d.misses;
    $('missNote').textContent = d.traced ? 'مبني على تتبع ' + number.format(d.traced) + ' مكالمة. «العميل قفل بسرعة» مش تقصير بالضرورة (حد السرعة من إعدادات التشغيل).' : 'لسه مفيش تتبع متسحوب لليوم ده.';
    $('missCards').replaceChildren(kpi('مكالمات فاتت', number.format(m.missed), m.missed ? 'warn' : 'good'));
    table($('missTable'), [{ title: 'السبب', get: c => c.label }, { title: 'العدد', get: c => c.n, type: 'num' }, { title: 'النسبة', get: c => c.pct, show: c => c.pct + '٪', type: 'num' },
      { title: 'تقصير؟', get: c => c.real ? 1 : 0, show: c => c.real ? 'يستحق مراجعة' : 'غالبًا لأ', type: 'num' }], m.causes, { empty: 'مفيش مكالمات فاتت متتبّعة' });
    const st = d.staffing;
    $('staffNote').textContent = st.aht ? 'متوسط مدة المكالمة ' + number.format(st.aht) + ' ثانية. المطلوب محسوب بمعادلة Erlang C على هدف الرد وسقف الاشتغال من إعدادات التشغيل. الموجودين = ساعات الدخول − البريك.' : 'لسه مفيش مكالمات متردّ عليها لحساب المطلوب.';
    table($('staffTable'), [{ title: 'الفترة', get: r => r.at, show: r => slotClock(r.at), type: 'num' }, { title: 'المكالمات', get: r => r.calls, type: 'num' }, { title: 'المطلوب', get: r => r.need, type: 'num' },
      { title: 'الموجود', get: r => r.have, type: 'num' }, { title: 'الفرق', get: r => r.have - r.need, show: r => r.have - r.need < -0.5 ? 'ناقص ' + number.format(Math.round(r.need - r.have)) : r.have - r.need > 1.5 ? 'زيادة ' + number.format(Math.round(r.have - r.need)) : 'تمام', type: 'num' }], st.slots, { empty: 'مفيش بيانات' });
    const c = d.causes, total = c.late + c.cancelled + c.afterDelivery + c.normal;
    $('causeNote').textContent = total ? 'من مكالمات عملاء عندهم أوردر موقع أو طلبات: الأوردر كان متأخر (أكتر من الحد في إعدادات التشغيل ولسه ماوصلش) أو ملغي وقت المكالمة.' : 'مفيش مكالمات متربطة بأوردرات أونلاين لليوم ده.';
    $('causeCards').replaceChildren(kpi('مكالمات بسبب تأخير', number.format(c.late), c.late ? 'warn' : 'good'), kpi('بعد إلغاء الأوردر', number.format(c.cancelled), c.cancelled ? 'warn' : 'good'),
      kpi('بعد التوصيل', number.format(c.afterDelivery)), kpi('أوردر لسه في وقته', number.format(c.normal)));
    table($('causeTable'), [{ title: 'الفرع', get: b => b.branch }, { title: 'بسبب تأخير', get: b => b.late, type: 'num' }, { title: 'بعد إلغاء', get: b => b.cancelled, type: 'num' }, { title: 'بعد التوصيل', get: b => b.afterDelivery, type: 'num' }, { title: 'في الوقت', get: b => b.normal, type: 'num' }], c.branches, { empty: 'مفيش' });
    $('pickNote').textContent = d.qaPicks.length ? 'أهم ' + number.format(d.qaPicks.length) + ' مكالمة للتقييم. المفتاح بتدوّر بيه في تتبع أرابيكس أو في التسجيلات (مرصد مش بيحتفظ بالرقم).' : 'مفيش مكالمات مرشّحة لليوم ده.';
    table($('pickTable'), [{ title: 'الوقت', get: p => p.at || 0, show: p => p.at ? slotClock(p.at) : '—', type: 'num' }, { title: 'الموظف', get: p => p.name },
      { title: 'ليه مرشّحة', get: p => p.why.join('، ') }, { title: 'مفتاح المكالمة', get: p => p.u }], d.qaPicks, { empty: 'مفيش' });
  }
  const storyGo = $('storyGo');
  if (storyGo && !storyGo.dataset.bound) {
    storyGo.dataset.bound = '1';
    const KIND = { call: 'مكالمة', order: 'أوردر', complaint: 'شكوى / تقييم', quality: 'جودة', missed: 'فايت' };
    storyGo.addEventListener('click', async () => {
      const note = $('storyNote'); note.textContent = 'بدوّر…';
      try {
        const d = await api('/api/customer-story?phone=' + encodeURIComponent($('storyPhone').value));
        note.textContent = d.total ? 'لقيت ' + number.format(d.total) + ' حدث' + (d.total > d.events.length ? ' (بعرض أحدث ' + number.format(d.events.length) + ')' : '') + '.' : 'مفيش حاجة لعميل بالرقم ده في مرصد.';
        $('storyPhone').value = '';
        table($('storyTable'), [{ title: 'الوقت', get: e => e.at || 0, show: e => e.at ? new Date(e.at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }) : '—', type: 'num' },
          { title: 'النوع', get: e => KIND[e.kind] || e.kind }, { title: 'التفاصيل', get: e => e.text }], d.events, { empty: 'مفيش' });
      } catch (e) { note.textContent = e.message || String(e); }
    });
  }
  return { render: async () => { await render(); await renderTraces(); await renderLinks(); await renderInsights(); } };
};

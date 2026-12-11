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
  return { render };
};

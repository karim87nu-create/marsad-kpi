'use strict';
// مرصد الدهان — متابعة الفايت من لوحة أرابيكس (Karim 12-12): المكالمات اللي فاتت، ورجع العميل اتصل بنفسه ولا لأ وبعد قد إيه.
// اتصال الموظفين من الموبايلات مش بيظهر لأرابيكس، فـ«لسه ماتردّش عليه» معناها «على أرابيكس».
window.MarsadFollow = function MarsadFollow(ctx) {
  const { api, $, table, kpi, state, pill } = ctx;
  const number = new Intl.NumberFormat('ar-EG');
  let token = 0;
  const secs = s => { if (s == null) return '—'; s = Math.round(s); return s < 90 ? s + ' ث' : s < 5400 ? Math.round(s / 60) + ' د' : Math.round(s / 360) / 10 + ' س'; };
  const clock = ms => new Date(ms).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' });
  const columns = [
    { title: 'وقت المكالمة', get: r => r.entered, show: r => clock(r.entered), type: 'num' },
    { title: 'الرقم', get: r => r.caller, show: r => window.MarsadPhone ? window.MarsadPhone(r.caller) : r.caller }, { title: 'الطابور', get: r => r.qname },
    { title: 'مرات الاتصال', get: r => r.count, show: r => r.repeated ? pill('×' + number.format(r.count), 'warn') : number.format(r.count), type: 'num' },
    { title: 'استنّى', get: r => r.wait, show: r => secs(r.wait), type: 'num' },
    { title: 'من آخر مرة', get: r => r.ageSec, show: r => secs(r.ageSec), type: 'num' },
    { title: 'الحالة', get: r => r.label },
  ];
  async function render() {
    const my = ++token, day = state.to, note = $('followNote');
    let d;
    try { d = await api('/api/follow-day?day=' + day); } catch (e) { note.textContent = 'تعذر قراءة متابعة الفايت: ' + (e.message || e); return; }
    if (my !== token) return;
    const when = d.receivedAt ? new Date(d.receivedAt).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' }) : null;
    note.textContent = (state.day !== state.to ? 'المعروض يوم ' + day + ' بس. ' : '') + (when ? 'آخر قراءة من لوحة المتابعة في أرابيكس الساعة ' + when + '.' : 'لسه مفيش قراءة لليوم ده (اللوحة اشتغلت في أرابيكس يوم ١١/١٢).')
      + ' الاتصال بالعملاء من موبايلات الموظفين مش بيظهر على أرابيكس، فالأرقام دي «اتردّ عليه على أرابيكس» بس.';
    const r = d.returnSec;
    $('followCards').replaceChildren(
      kpi('مكالمات فاتت', number.format(d.total), '', 'منها ' + number.format(d.queued.total) + ' من طابور و' + number.format(d.notQueued.total) + ' قفلوا في القائمة'),
      kpi('رجع واتردّ عليه', d.backPct == null ? '—' : number.format(d.backPct) + '٪', d.backPct == null ? '' : d.backPct >= 50 ? 'good' : 'warn', number.format(d.back) + ' مكالمة'),
      kpi('لسه ماتردّش عليه', number.format(d.open), d.open ? 'bad' : 'good', 'على أرابيكس'),
      kpi('متوسط الرجوع', secs(r.median), '', r.n ? 'من ' + number.format(r.n) + ' عميل رجعوا' : 'لسه محدش رجع'),
      kpi('رجع خلال ' + secs(r.fastSec), r.fastPct == null ? '—' : number.format(r.fastPct) + '٪', '', 'من اللي رجعوا'),
      kpi('اتصل أكتر من مرة وماتردّش عليه', number.format(d.repeatedCallers), d.repeatedCallers ? 'warn' : 'good'));
    table($('followTable'), columns, d.list, { empty: when ? 'مفيش مكالمات فاتتة مستنية' : 'مفيش بيانات لليوم ده' });
  }
  return { render };
};

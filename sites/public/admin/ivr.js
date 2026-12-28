'use strict';
// مرصد الدهان — مكالمات وقفت في القائمة الصوتية قبل الطابور (Karim 12-11). Arabicss lists them on its «Not Queued» page; the
// supervisor's Firefox sends them. The page counts every kind and keeps a follow-up list of the callers who tried to get through
// (heard the whole message and pressed nothing, pressed a wrong choice, or hung up on the message after the admin's number of
// seconds), one line per number, with whether anyone answered that number afterwards.
window.MarsadIvr = function MarsadIvr(ctx) {
  const { api, h, $, table, kpi, state, pill } = ctx;
  const number = new Intl.NumberFormat('ar-EG');
  let token = 0;
  const clock = t => { const [hh, mm] = String(t).split(':').map(Number), p = hh >= 12 ? 'م' : 'ص'; return ((hh % 12) || 12) + ':' + String(mm).padStart(2, '0') + ' ' + p; };
  const columns = [
    { title: 'آخر مرة', get: n => n.lastAt, show: n => clock(n.time), type: 'num' },
    { title: 'الرقم', get: n => n.caller, show: n => window.MarsadPhone ? window.MarsadPhone(n.caller) : n.caller }, { title: 'مرات الوقوف', get: n => n.times, type: 'num' },
    { title: 'المدة', get: n => n.dur, show: n => number.format(n.dur) + ' ث', type: 'num' },
    { title: 'السبب', get: n => n.kind, show: n => n.label },
    { title: 'اتردّ عليه بعدها؟', get: n => n.answeredLater ? 1 : 0, show: n => pill(n.answeredLater ? 'أيوه' : 'لسه', n.answeredLater ? 'good' : 'bad') },
  ];
  async function render() {
    const my = ++token, day = state.to;
    const cards = $('ivrCards'), box = $('ivrTable'), note = $('ivrNote');
    let d;
    try { d = await api('/api/ivr-drops?day=' + day); } catch (e) { note.textContent = 'تعذر قراءة المكالمات الواقفة: ' + (e.message || e); return; }
    if (my !== token) return;
    const when = d.receivedAt ? new Date(d.receivedAt).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' }) : null;
    note.textContent = (state.day !== state.to ? 'المعروض يوم ' + day + ' بس. ' : '') + (when ? 'آخر قراءة من أرابيكس الساعة ' + when + '.' : 'لسه مفيش قراءة من أرابيكس لليوم ده (بتيجي من جهاز المشرف كل ربع ساعة).')
      + ' يوم التشغيل بيبدأ ٩ الصبح، فمكالمات بعد نص الليل بتتحسب على اليوم اللي قبله.';
    const c = d.counts, listed = d.numbers.map(n => ({ ...n, label: d.kinds[n.kind] || n.kind }));
    cards.replaceChildren(kpi('مكالمات وقفت قبل الطابور', number.format(d.total), '', 'من غير قايمة المتابعة'),
      kpi('في قايمة المتابعة', number.format(d.followUp), d.followUp ? 'bad' : 'good', number.format(d.numbers.length) + ' رقم'),
      kpi('لسه ماحدش ردّ عليهم', number.format(d.open), d.open ? 'bad' : 'good', 'أرقام'),
      kpi('سمع الرسالة كلها وماختارش', number.format(c.timeout)), kpi('ضغط اختيار غلط', number.format(c.invalid)),
      kpi('قفل والرسالة شغالة (أكتر من ' + d.minSec + ' ث)', number.format(c.menu)),
      kpi('قفل بسرعة (أقل من ' + d.minSec + ' ث)', number.format(c.short + c.instant), '', 'متعدّة بس'));
    table(box, columns, listed, { empty: d.receivedAt ? 'مفيش مكالمات في قايمة المتابعة' : 'مفيش بيانات لليوم ده' });
  }
  return { render };
};

'use strict';
// مرصد الدهان — رأس موحّد لكل صفحة إدارة (Karim 12-12: «اعمل اعادة تصميم لصفحات الاداره كلها»): اسم الصفحة، السؤال اللي بتجاوب عليه،
// وإزاي تتقرأ. الكلام هنا بس؛ الأرقام نفسها ما اتغيّرتش ومصدرها هو هو.
(function () {
  const P = {
    day: ['اليوم', 'المكالمات النهارده اتردّ عليها ولا لأ؟', 'الأرقام لليوم المحدد (من 9 الصبح لـ 9 الصبح). الأخضر على الهدف والأحمر محتاج تدخل. لو اخترت فترة، الأرقام بتتجمّع.'],
    trend: ['على مدار الوقت', 'الأداء بيتحسّن ولا بيسوء؟', 'كل صف مؤشر وكل عمود يوم. اللون بيقولك اليوم ده حقق الهدف ولا لأ، وآخر عمود هو اليوم الأحدث.'],
    exports: ['التقارير Excel', 'عايز الأرقام في ملف؟', 'اختار التقرير والفترة وحمّله. الملف بيطلع من اتجاه اليمين لليسار.'],
    missed: ['المكالمات الفائتة', 'مين مارجعش مكالمته ولاقى مين رفض يرد؟', 'ابدأ من الأرقام اللي فوق، وبعدين افتح أي مكالمة في «مسار كل مكالمة ضايعة» تشوف رنّت على مين وحصل إيه. المصدر تتبع أرابيكس.'],
    reasons: ['أسباب المكالمات', 'العملاء بيتصلوا ليه، وكام واحد بقى أوردر؟', 'كل الأرقام على نفس الفترة المختارة فوق. نسبة التحويل بتتحسب لليوم المكتوب جنبها بس.'],
    followup: ['المتابعة والاستثناءات', 'إيه اللي محتاج متابعة من الإدارة؟', 'الحالات المفتوحة فوق، واللي اتقفلت تحت. كل حالة ليها مسؤول وملاحظة.'],
    team: ['أداء الموظفين', 'مين شغّال كويس ومين محتاج مراجعة؟', 'كل صف موظف: ساعات الدخول والبريك ونسبة الاشتغال وسرعة الرد. الشارة الحمرا في «ملاحظات» معناها حاجة غريبة. دوس على أي صف يفتح ملف الموظف.'],
    profile: ['ملف الموظف', 'إيه الصورة الكاملة لموظف واحد؟', 'اختار الموظف. هتشوف شغله وبريكاته وجودة مكالماته وملاحظاته في مكان واحد.'],
    kpi: ['تقييم الموظفين والمشرفين', 'كل واحد مقابل الهدف؟', 'الأخضر على الهدف، الأصفر قريب، الأحمر بعيد. الأسهم بتقارن بالفترة اللي قبلها (للفترات الأقل من 4 أيام).'],
    qa: ['الجودة', 'مكالمات الموظفين اتقيّمت؟', 'المكالمات المقترحة للمراجعة فوق، والتقييمات المسجلة تحت. دوس «اسمع التسجيل» تفتح المكالمة في أرابيكس.'],
    breaks: ['البريك والحضور', 'مين خارج وقت أكتر من المسموح؟', 'طلبات البريك المعلقة فوق عشان تردّ عليها. الجدول تحتها بيقارن البريك الفعلي بالمسموح.'],
    roster: ['جدول المواعيد', 'مين شغّال إمتى؟', 'اكتب الشيفتات لكل يوم. نسبة الالتزام بالشيفت في باقي الصفحات بتتحسب منها، فمن غيرها ما بتبقاش ليها قيمة.'],
    forecast: ['التوقع والاحتياج', 'محتاجين كام موظف في كل نص ساعة؟', 'التوقع مبني على أيام شبه اليوم ده. قارنه بالموظفين المجدولين.'],
    arabicssData: ['بيانات أرابيكس', 'كل اللي أرابيكس بيسجّله عن الموظفين والمكالمات في مكان واحد', 'اختار الصفحة من الأزرار. الأسماء بتظهر بالعربي من مرصد. الأرقام زي ما أرابيكس سجّلها لليوم المحدد.'],
    messages: ['رسايل للموظفين', 'عايز تبعت تنبيه لموظف؟', 'اكتب الرسالة واختار الموظف. هتظهر له على شاشته.'],
    transfer: ['تحويل وضرب الأوردرات', 'أوردرات مستنية تتسجّل على أبيكس؟', 'الأحمر معناه الأوردر مستني أكتر من اللازم. اللي بيتسجّل آلي بيتعلّم.'],
    transferReport: ['مراجعة التحويل الآلي', 'التحويل الآلي بيشتغل صح؟', 'كل أوردر اتحوّل آلي أو بإيد، وسبب أي توقف. راجع الأسباب المتكررة.'],
    performance: ['أداء الفروع والكول سنتر', 'الفروع والكول سنتر عاملين إيه في الفترة دي؟', 'الأربع تقارير بتتحمّل مع بعض. آخر تحميل بيفضل ظاهر لحد ما يتحدّث.'],
    branches: ['الفروع', 'كل فرع بيخرّج بكام وبيتأخر قد إيه؟', 'متوسط وقت الخروج ونسبة المتأخر لكل فرع. الأحمر بعيد عن الهدف.'],
    sales: ['المبيعات', 'بعنا بكام؟', 'الإجمالي والخصومات والصافي لكل فرع ولكل قناة، من قراءة أبيكس.'],
    cancels: ['الإلغاءات', 'ليه الأوردرات اتلغت ومين السبب؟', 'السبب «مش واضح» معناه الإلغاء ماتسجلش سببه. قلّله بتسجيل السبب عند الإلغاء.'],
    cs: ['العملاء والشكاوى', 'مين اشتكى وإيه اللي اتعمل؟', 'سجّل الشكوى أو التقييم وحدّد المسؤول. العميل المتكرر بيظهر تحت مع رقمه.'],
    bot: ['بوت الفروع', 'الفروع بتطلب إيه من الكول سنتر؟', 'كل طلب من الفرع وحالته. اللي محتاج موافقة بيظهر فوق.'],
    people: ['الموظفين والمستخدمين', 'مين له دخول وبأي صلاحية؟', 'أضف موظف أو غيّر صلاحيته. التغييرات بتتسجّل.'],
    auto: ['التشغيل الآلي', 'إيه اللي شغّال لوحده؟', 'الإعدادات هنا بتغيّر سلوك السيستم كله. ما تغيّرش حاجة غير وانت متأكد.'],
    telegram: ['تليجرام', 'التنبيهات بتروح فين؟', 'ربط الجروبات وأنواع الرسايل. الجروب غير المربوط ما بيستلمش حاجة.'],
    system: ['حالة النظام', 'كل الأجزاء شغّالة؟', 'جهاز التجميع وأبيكس وأرابيكس. أي جزء واقف بيظهر بالأحمر مع آخر مرة اشتغل فيها.'],
    guide: ['طريقة الحساب', 'الرقم ده طلع منين؟', 'شرح كل مؤشر وقاعدته. افتحه لو رقم مش مفهوم.'],
  };
  function build() {
    for (const [id, [title, question, how]] of Object.entries(P)) {
      const view = document.getElementById('view-' + id);
      if (!view || view.querySelector(':scope > .pghead')) continue;
      const head = document.createElement('header'); head.className = 'pghead';
      const h1 = document.createElement('h1'); h1.textContent = title;
      const q = document.createElement('p'); q.className = 'pghead-q'; q.textContent = question;
      const det = document.createElement('details'); det.className = 'pghead-how';
      const sum = document.createElement('summary'); sum.textContent = 'إزاي أقرأ الصفحة دي؟';
      const body = document.createElement('p'); body.textContent = how;
      det.append(sum, body);
      const tools = document.createElement('div'); tools.className = 'pghead-tools';
      const bx = document.createElement('button'); bx.type = 'button'; bx.textContent = 'تصدير Excel';
      // The CS tables are paginated and combine several rating sources. Export the full selected period, not the visible page of rows.
      if (id === 'cs') {
        bx.textContent = 'تصدير الشكاوى والتقييمات Excel';
        bx.onclick = () => window.MarsadCsExport?.(bx);
      } else bx.onclick = () => exportView(view, title);
      const bp = document.createElement('button'); bp.type = 'button'; bp.textContent = 'طباعة';
      bp.onclick = () => window.print();
      tools.append(bx, bp);
      head.append(h1, q, tools, det); view.prepend(head);
    }
  }
  // Excel/print of the page's data only (Karim 12-13): every visible table becomes one RTL sheet; no prose.
  const AR = '٠١٢٣٤٥٦٧٨٩';
  const norm = (t) => String(t).replace(/[٠-٩]/g, (d) => AR.indexOf(d)).replace(/٫/g, '.').replace(/٬/g, ',').replace(/\s+/g, ' ').trim();
  function parseCell(raw) {
    const t = norm(raw);
    if (t === '' || t === '—' || t === '-') return { v: '', k: 'empty' };
    let m = /^([+-]?\d[\d,]*(?:\.\d+)?)\s*%$/.exec(t);
    if (m) return { v: Number(m[1].replace(/,/g, '')), k: 'percent', t };
    m = /^[+-]?\d[\d,]*(?:\.\d+)?$/.exec(t);
    if (m && !/^0\d/.test(t)) return { v: Number(t.replace(/,/g, '')), k: 'number', t };
    return { v: String(raw).replace(/\s+/g, ' ').trim(), k: 'text' };
  }
  function visible(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden || getComputedStyle(n).display === 'none') return false;
    }
    return true;
  }
  function sheetOf(tbl, view, used, i) {
    let name = '';
    const heads = view.querySelectorAll('h2,h3,.blockh,caption');
    for (const h of heads) {
      if (h.compareDocumentPosition(tbl) & Node.DOCUMENT_POSITION_FOLLOWING) name = h.textContent;
      else if (h === tbl.querySelector('caption')) name = h.textContent;
    }
    name = norm(name).replace(/[\\/?*\[\]:]/g, ' ').slice(0, 28).trim() || ('جدول ' + (i + 1));
    let n = name, k = 2;
    while (used.has(n)) n = name.slice(0, 26) + ' ' + k++;
    used.add(n); return n;
  }
  function exportView(view, title) {
    const used = new Set(); const sheets = [];
    [...view.querySelectorAll('table')].forEach((tbl, i) => {
      if (!visible(tbl)) return;
      const trs = [...tbl.querySelectorAll('tr')].filter((r) => r.querySelector('td,th') && visible(r));
      if (!trs.length) return;
      let headRow = trs.find((r) => r.querySelector('th'));
      const body = trs.filter((r) => r !== headRow && !r.querySelector('th:only-child[colspan]'));
      const cellsOf = (r) => [...r.children].filter((c) => /^T[DH]$/.test(c.tagName));
      const width = Math.max(...trs.map((r) => cellsOf(r).length));
      const titles = headRow ? cellsOf(headRow).map((c) => norm(c.textContent)) : [];
      while (titles.length < width) titles.push('');
      const data = body.map((r) => cellsOf(r).map((c) => parseCell(c.dataset.xv != null ? c.dataset.xv : c.textContent)));
      if (!data.length) return;
      const columns = titles.map((t, c) => {
        const kinds = new Set(data.map((r) => (r[c] ? r[c].k : 'empty')).filter((k) => k !== 'empty'));
        const type = kinds.size === 1 && kinds.has('number') ? 'number' : kinds.size === 1 && kinds.has('percent') ? 'percent' : 'text';
        return { title: t || ' ', type };
      });
      const rows = data.map((r) => columns.map((col, c) => {
        const x = r[c]; if (!x || x.k === 'empty') return '';
        return col.type === 'text' ? (typeof x.v === 'number' ? x.t : x.v) : x.v;
      }));
      sheets.push({ name: sheetOf(tbl, view, used, i), columns, rows });
    });
    if (!sheets.length) { window.alert('مفيش جداول ظاهرة في الصفحة دي للتصدير.'); return; }
    const val = (id) => (document.getElementById(id) || {}).value || '';
    const from = val('day'), to = val('dayTo') || from;
    const day = from ? (to && to !== from ? from + ' إلى ' + to : from) : new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    window.MarsadXlsx.download('مرصد - ' + title + ' - ' + day, sheets);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();

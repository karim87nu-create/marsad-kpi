'use strict';
// مرصد الدهان — بيانات أرابيكس الكاملة (Karim 12-12 «ابني كل الشاشات»): كل صفحة بتسحبها الإضافة من أرابيكس، زي ما هي، بالأسماء العربي من مرصد.
window.MarsadArabicssData = function MarsadArabicssData(ctx) {
  const { api, h, $, table, state } = ctx;
  const VIEWS = [
    ['summary', 'الملخص', 'أعلى موظف في كل مؤشر، وإجمالي الفريق.'],
    ['agent_total', 'إجمالي كل موظف', 'مرات الدخول وساعات الشغل والبريك وصافي المتاح والوارد والصادر وساعات السوفت فون.'],
    ['inbound', 'المكالمات الواردة', 'عدد المكالمات ووقت الكلام ومتوسط المكالمة لكل موظف.'],
    ['outbound', 'الإجمالي الصادر', 'المكالمات الصادرة لكل موظف.'],
    ['softphone', 'جلسات السوفت فون', 'من أمتى لأمتى كان كل موظف متصل بالتليفون.'],
    ['ch_outbound', 'سجل المكالمات الصادرة', 'كل مكالمة صادرة: الموظف والرقم والنتيجة.'],
    ['ch_transfers', 'سجل التحويلات', 'المكالمات اللي اتحوّلت بين الموظفين أو الأرقام.'],
  ];
  const HEAD = { Category: 'المؤشر', 'Total (all agents)': 'إجمالي الفريق', 'Top Agent': 'أعلى موظف', Best: 'القيمة', Agent: 'الموظف', Ext: 'التحويلة', Logins: 'مرات الدخول', 'Last Login': 'آخر دخول', 'Last Logout': 'آخر خروج',
    'Working Hours': 'ساعات الشغل', Breaks: 'البريك', 'Breaks (excl. Outbound)': 'البريك (من غير الصادر)', 'Breaks (Outbound only)': 'بريك الصادر', 'Net Available': 'صافي المتاح', Inbound: 'الوارد', Outbound: 'الصادر',
    Softphone: 'السوفت فون', 'Console + Softphone': 'الكونسول + السوفت فون', 'Inbound Calls': 'المكالمات الواردة', 'Talk Time': 'وقت الكلام', 'Avg / Call': 'متوسط المكالمة', 'Online From': 'متصل من', 'Online To': 'متصل لحد',
    Duration: 'المدة', Tech: 'النوع', 'Outbound Calls': 'المكالمات الصادرة',
    cdFull: 'الوقت', date: 'اليوم', time: 'الساعة', agent: 'التحويلة', aname: 'الموظف', dialed: 'الرقم', start: 'بدأت', end: 'انتهت', durs: 'المدة', ring: 'الرنين', rings: 'الرنين', dispLabel: 'النتيجة', cause: 'السبب', obClosedLabel: 'اتقفلت', whenFull: 'الوقت', from: 'من', to: 'إلى', caller: 'المتصل', queue: 'الطابور' };
  const SKIP = new Set(['id', 'disp', 'st', 'obClosed', 'xfer', 'dur', 'date', 'time', 'start', 'end', 'ring']);
  let view = 'summary', box;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function build() {
    const root = $('arabicssData'); if (!root || root.dataset.built) return; root.dataset.built = '1';
    const seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'الصفحة');
    for (const [k, t] of VIEWS) { const b = el('button', k === view ? 'on' : '', t); b.type = 'button'; b.dataset.k = k; seg.append(b); }
    seg.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; view = b.dataset.k; for (const x of seg.children) x.classList.toggle('on', x === b); render(); });
    box = el('div', 'arb-body');
    root.append(seg, el('p', 'muted', ''), box);
  }
  async function render() {
    build(); const root = $('arabicssData'), note = root.querySelector('p.muted'), day = state.to, mine = view;
    note.textContent = (VIEWS.find(v => v[0] === view) || [])[2] + ' — يوم ' + day + '.';
    box.textContent = 'جاري التحميل…';
    let d; try { d = await api('/api/arabicss-page?day=' + day + '&view=' + view); } catch (e) { box.textContent = 'تعذّر التحميل: ' + (e.message || e); return; }
    if (mine !== view) return;
    if (!d.found) { box.replaceChildren(el('p', 'muted', 'مفيش بيانات من أرابيكس للصفحة دي في اليوم ده. بتوصل بعد ما الإضافة 3.1.90 تتفعّل وتسحب (كل 30 دقيقة في وقت الشغل).')); return; }
    note.textContent += ' آخر قراءة ' + new Date(d.at).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' }) + '.';
    let cols, rows;
    if (d.rows.length && !Array.isArray(d.rows[0])) {   // call lists: every simple field of the call
      const keys = []; for (const r of d.rows) for (const k of Object.keys(r)) if (!SKIP.has(k) && !keys.includes(k)) keys.push(k);
      cols = keys; rows = d.rows.map(r => keys.map(k => r[k] ?? ''));
    } else { cols = d.cols; rows = d.rows; }
    const extAt = (cols || []).indexOf('Ext'), nameAt = (cols || []).indexOf('Agent'), anameAt = (cols || []).indexOf('aname'), agentAt = (cols || []).indexOf('agent');
    const fix = r => { const c = r.map(v => (typeof v === 'string' && d.byEn[v.trim()]) || v); if (nameAt >= 0 && extAt >= 0 && d.names[String(c[extAt])]) c[nameAt] = d.names[String(c[extAt])]; if (anameAt >= 0 && agentAt >= 0 && d.names[String(c[agentAt])]) c[anameAt] = d.names[String(c[agentAt])]; return c; };
    const table2 = (cols || []).map((c, i) => ({ title: HEAD[c] || c, get: r => { const v = r[i]; return v == null ? '' : (Number.isFinite(Number(v)) && String(v).trim() !== '' && !/^0\d/.test(String(v)) ? Number(v) : String(v)); }, show: r => (r[i] == null || r[i] === '' ? '—' : String(r[i])), type: i === nameAt || i === anameAt ? 'text' : undefined }));
    const holder = el('div'); box.replaceChildren(holder);
    table(holder, table2, rows.map(fix), { empty: 'مفيش بيانات', pageSize: 100 });
  }
  return { render };
};

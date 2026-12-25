'use strict';
// شيت خدمة العملاء (الشكاوى): the page is found by its columns, never by its name (Karim 12-25: «الصفحه ممكن ميبقاش اسمها كده»), and each column
// by its title. In the team's older file the titles stand over other things (under «الشكوي» only the kind, «جوده», and the words themselves under
// the second column), so what is under a title is looked at too.
(root => {
  const norm = t => String(t ?? '').normalize('NFKC').replace(/[\p{M}ـ]/gu, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
  const isPlatform = v => /هوت|لاين|طل?با?ات|طليات|موقع|وفرها|تطبيق|ابلكيشن|talabat|hotline|^(web|app)$|whats|واتس|بيدج|page/i.test(norm(v)), isBranch = v => /تجمع|نصر|مد[ي]?نت[ي]|مديني/.test(norm(v));
  const KIND = /^(?:ال)?(?:الغاء|جود|صنف|تاخير|اسلوب|تغليف|انسكاب|خطا|مفقود|ناقص|طيار|مندوب|مسئول|مسؤول)/;
  function dayOf(v) {
    if (typeof v === 'number') return v > 43000 && v < 60000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5).toISOString().slice(0, 10) : null;
    const t = String(v ?? '').replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x660).trim();
    const a = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t), b = !a && /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(t), p = a ? [a[1], a[2], a[3]] : b ? [b[3], b[2], b[1]] : null;
    if (!p || +p[1] < 1 || +p[1] > 12 || +p[2] < 1 || +p[2] > 31) return null;
    return p[0] + '-' + p[1].padStart(2, '0') + '-' + p[2].padStart(2, '0');
  }
  const TITLES = { type: /^نوع/, action: /حل|الاجراء|تم عمله/, complaint: /شكو|شكاو/, notes: /ملاحظ/, area: /منطق/, phone: /موبايل|تليفون|هاتف|رقم العميل/, orderNo: /رقم (?:ال)?(?:طلب|اوردر)/, customer: /اسم العميل|^العميل$/, platform: /منص|المصدر/, branch: /فرع/, date: /تاريخ|^اليوم$/ };
  function readSheet(rows) {
    let head = -1, cols = null;
    for (let i = 0; i < Math.min(rows.length, 20) && head < 0; i++) {
      const found = {};
      (rows[i] || []).forEach((v, c) => { const t = norm(v); if (!t || t.length > 40) return; for (const [k, re] of Object.entries(TITLES)) if (re.test(t)) { (found[k] ||= []).push(c); break; } });
      if (found.complaint && found.branch && found.platform) { head = i; cols = found; }
    }
    let data, at, topDay = null;
    if (cols) {
      data = rows.slice(head + 1); at = Object.fromEntries(Object.entries(cols).map(([k, l]) => [k, l[0]]));
      for (const r of rows.slice(0, head)) for (const v of r || []) topDay ||= dayOf(v);
      const cells = c => data.map(r => norm(r?.[c])).filter(Boolean), kinds = cells(at.complaint), len = c => { const l = cells(c); return l.length ? l.reduce((n, t) => n + t.length, 0) / l.length : 0; };
      // The older file: under «الشكوي» only the kind; the words are in the column titled as the area, and what was done in the notes'.
      if (at.type == null && at.area != null && kinds.length && kinds.filter(t => t.length <= 25 && KIND.test(t)).length >= kinds.length * 0.6 && len(at.area) >= 15)
        at = { ...at, type: at.complaint, complaint: at.area, action: at.notes, area: undefined, notes: undefined, customer: cols.customer?.at(-1) };
      if (at.date == null) {   // a date column with no title
        const width = Math.max(0, ...data.map(r => r?.length || 0)), used = new Set(Object.values(at)), full = data.filter(r => norm(r?.[at.complaint])).length;
        for (let c = 0; c < width; c++) if (!used.has(c) && full && data.filter(r => norm(r?.[at.complaint]) && dayOf(r?.[c])).length >= full * 0.6) { at.date = c; break; }
      }
    } else {   // no titles at all: the older file's own places
      data = rows; at = { action: 0, complaint: 1, type: 4, platform: 5, branch: 6, customer: 7, date: 8 };
      if (data.filter(r => dayOf(r?.[8]) && (isPlatform(r?.[5]) || isPlatform(r?.[6]))).length < 1) return [];
    }
    let day = null; const get = (r, k) => at[k] == null ? null : r?.[at[k]] ?? null, out = [];
    for (const r of data) {
      if (at.date != null) { const d = dayOf(get(r, 'date')); if (d) day = d; else if (!cols) day = null; }
      const complaint = String(get(r, 'complaint') ?? '').trim(), platform = get(r, 'platform'), branch = get(r, 'branch');
      if (!complaint || !(isPlatform(platform) || isPlatform(branch)) && !isBranch(branch) && !isBranch(platform)) continue;
      out.push({ day: day || topDay, complaint, platform, branch, action: get(r, 'action'), type: get(r, 'type'), customer: get(r, 'customer') || (cols?.customer?.length > 1 ? r?.[cols.customer.at(-1)] ?? null : null), area: get(r, 'area'), notes: get(r, 'notes'), phone: get(r, 'phone'), orderNo: get(r, 'orderNo') });
    }
    return out;
  }
  // sheets: [{ name, rows }] → the page with the most complaints: { name, list, undated }.
  const readComplaints = sheets => sheets.map(s => { const l = readSheet(s.rows); return { name: s.name, list: l.filter(x => x.day), undated: l.filter(x => !x.day).length }; })
    .sort((a, b) => b.list.length - a.list.length || b.undated - a.undated)[0] || { name: null, list: [], undated: 0 };
  root.MarsadComplaintsSheet = { read: readComplaints };
})(window);

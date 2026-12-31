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
  // The team's daily CS report has two independent tables side by side: the Talabat survey
  // on the left, and the complaints on the right. A row number does not link their customers.
  const surveyLayout = rows => {
    for (let i = 0; i + 1 < Math.min(rows.length, 20); i++) {
      const group = rows[i] || [], title = group.findIndex(v => /comments on talabat after our survey/i.test(norm(v)) || /(?:استبيان|استطلاع).*طلبات|طلبات.*(?:استبيان|استطلاع)/i.test(norm(v)));
      if (title < 0) continue;
      const right = group.findIndex((v, j) => j > title && /^(?:complaints?|الشكاو[يي]|الشكاوي|الشكو[يي])$/i.test(norm(v)));
      const header = rows[i + 1] || [], end = right > title ? right : header.length;
      const locate = re => header.findIndex((v, j) => j >= title && j < end && re.test(norm(v)));
      const comment = locate(/ملاحظ|تعليق|comment/i), branch = locate(/منطق|فرع|area|branch/i), customer = locate(/^(?:الاسم|اسم العميل|العميل|customer|name)$/i);
      const rating = locate(/^(?:التقييم|تقييم|عدد النجوم|rating|stars?)$/i), date = locate(/تاريخ|^اليوم$|^date$/i);
      if (comment < 0 && rating < 0 || branch < 0 || customer < 0) continue;
      return { head: i + 1, title, end, comment, branch, customer, rating, date, platform: 'طلبات', split: right > title };
    }
    return null;
  };
  const surveyBranch = v => { const t = norm(v); return /تجمع/.test(t) ? 'التجمع' : /نصر/.test(t) ? 'مدينة نصر' : /مد[ي]?نت[ي]|مديني/.test(t) ? 'مدينتي' : null; };
  const ratingOf = v => {
    const text = String(v ?? '').replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x660).trim(), n = Number(text);
    return text && Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
  };
  function readSurvey(rows, layout) {
    if (!layout) return [];
    let day = null; for (const r of rows.slice(0, layout.head)) for (const v of r || []) day ||= dayOf(v);
    const at = (r, k) => layout[k] < 0 ? null : r?.[layout[k]] ?? null, found = [], counts = new Map();
    const keyNorm = v => norm(v).replace(/\\/g, '');
    for (const r of rows.slice(layout.head + 1)) {
      day = dayOf(at(r, 'date')) || day;
      const comment = String(at(r, 'comment') ?? '').trim(), rating = ratingOf(at(r, 'rating'));
      // Blank templates and a customer's name alone are not feedback. A literal "review without comment"
      // is a recorded survey result, not evidence of a star score; keep its text and leave the rating blank.
      if (!comment && rating == null) continue;
      const location = at(r, 'branch'), branch = surveyBranch(location), area = branch ? null : location, customer = at(r, 'customer');
      const key = [day, layout.platform, branch, area, customer, comment, rating].map(keyNorm).join('|'), n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      found.push({ kind: 'survey', day, platform: layout.platform, branch, area, customer, notes: comment || null, rating, occurrence: n });
    }
    return found;
  }
  function readSheet(rows, survey) {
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
      if (survey?.split && survey.head === head) {
        // The survey's notes, area and name must never become fields of the complaint in the neighbouring table.
        for (const k of Object.keys(at)) if (at[k] >= survey.title && at[k] < survey.end) at[k] = cols[k]?.find(c => c >= survey.end);
      } else if (at.type == null && at.area != null && kinds.length && kinds.filter(t => t.length <= 25 && KIND.test(t)).length >= kinds.length * 0.6 && len(at.area) >= 15)
        at = { ...at, type: at.complaint, complaint: at.area, action: at.notes, area: undefined, notes: undefined, customer: cols.customer?.at(-1) };
      if (at.date == null) {   // a date column with no title
        const width = Math.max(0, ...data.map(r => r?.length || 0)), used = new Set(Object.values(at)), full = data.filter(r => norm(r?.[at.complaint])).length;
        for (let c = 0; c < width; c++) if (!used.has(c) && !(survey?.split && c >= survey.title && c < survey.end) && full && data.filter(r => norm(r?.[at.complaint]) && dayOf(r?.[c])).length >= full * 0.6) { at.date = c; break; }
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
      out.push({ day: day || topDay, complaint, platform, branch, action: get(r, 'action'), type: get(r, 'type'), customer: get(r, 'customer') || ((!survey?.split || cols?.customer?.at(-1) >= survey.end) && cols?.customer?.length > 1 ? r?.[cols.customer.at(-1)] ?? null : null), area: get(r, 'area'), notes: get(r, 'notes'), phone: get(r, 'phone'), orderNo: get(r, 'orderNo') });
    }
    return out;
  }
  // sheets: [{ name, rows }] → the page with the most complaints: { name, list, undated }.
  const readComplaints = sheets => {
    const parsed = sheets.map(s => { const layout = surveyLayout(s.rows), l = readSheet(s.rows, layout), feedback = readSurvey(s.rows, layout);
      return { name: s.name, list: l.filter(x => x.day), undated: l.filter(x => !x.day).length, feedback: feedback.filter(x => x.day), feedbackUndated: feedback.filter(x => !x.day).length }; });
    const best = parsed.sort((a, b) => b.list.length - a.list.length || b.undated - a.undated)[0] || { name: null, list: [], undated: 0 };
    const survey = best.feedback?.length || best.feedbackUndated ? best : parsed.sort((a, b) => b.feedback.length - a.feedback.length || b.feedbackUndated - a.feedbackUndated)[0];
    return { ...best, feedbackName: survey?.feedback?.length || survey?.feedbackUndated ? survey.name : null, feedback: survey?.feedback || [], feedbackUndated: survey?.feedbackUndated || 0 };
  };
  root.MarsadComplaintsSheet = { read: readComplaints };
})(window);

// تقييمات العملاء من لوحة إدارة التطبيق (Karim 12-25: «الشيت بتاع التقييمات الموقع فيه فاضي»): the website lists every rating a customer gave in its
// own page «إدارة التطبيق ← تقييمات العملاء». When someone opens that page, the list already on it is read and sent to the Marsad. Nothing is
// pressed or changed there, and no page is asked for: the read is only of what the person opened.
(() => {
  'use strict';
  const HEADS = { at: 'الوقت', order: 'الطلب', stars: 'التقييم', note: 'ملاحظة عامة', items: 'المنتج/الملحوظة' };
  const text = e => String(e?.textContent || '').replace(/\s+/g, ' ').trim();
  function readRatings(doc) {
    for (const table of doc.querySelectorAll('table')) {
      const heads = [...table.querySelectorAll('thead th')].map(text), at = {};
      for (const [k, name] of Object.entries(HEADS)) at[k] = heads.indexOf(name);
      if (Object.values(at).some(i => i < 0)) continue;
      const rows = [];
      for (const tr of table.querySelectorAll('tbody tr')) {
        const cells = [...tr.children]; if (cells.length < heads.length) continue;
        const orderId = Number(/#\s*(\d+)/.exec(text(cells[at.order]))?.[1]), time = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/.exec(text(cells[at.at]));
        const rating = (text(cells[at.stars]).match(/★/g) || []).length;
        if (!orderId || !time || rating < 1 || rating > 5) continue;
        const note = text(cells[at.note]).replace(/^[—–-]$/, '');
        // A dish's own remark: «ميكس جريل: لم يصل حتى الان».
        const dishes = [...cells[at.items].querySelectorAll('p')].map(p => { const said = text(p), dish = text(p.parentElement?.querySelector('strong')); return said && said !== note ? (dish ? dish + ': ' : '') + said : ''; }).filter(Boolean);
        rows.push({ orderId, at: time[1] + ' ' + time[2], rating, comment: [note, ...dishes].filter(Boolean).join(' | ').slice(0, 1000) || null });
      }
      return rows;
    }
    return null;
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { readRatings }; return; }
  const KEY = 'marsadSiteRatingsTo';
  const run = async () => {
    const rows = readRatings(document); if (!rows?.length) return;
    // Everything the first time; after it, what came since (and the two days before, for one that was edited).
    const last = (await browser.storage.local.get(KEY))[KEY] || '', from = last ? new Date(Date.parse(last.slice(0, 10) + 'T00:00:00Z') - 2 * 86400000).toISOString().slice(0, 10) : '';
    const send = rows.filter(r => r.at >= from).sort((a, b) => a.at.localeCompare(b.at));
    for (let i = 0; i < send.length; i += 200) {
      const part = send.slice(i, i + 200), r = await browser.runtime.sendMessage({ type: 'SITE_RATINGS', rows: part });
      if (!r?.ok) return;
      await browser.storage.local.set({ [KEY]: part.at(-1).at });
    }
  };
  setTimeout(() => run().catch(() => {}), 1500);
})();

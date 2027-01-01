// Karim 2027-01-01 «راجع أسباب توقف الأوردرات … عشان الفروع تتعرف حسب العناوين». 559 website orders of December stopped for the branch
// or the area; each rule below was replayed on them against what the employee registered in the end.
import { normArabic } from './apex-customer-notes.js';

const western = s => String(s || '').replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) - (c >= '۰' ? 0x6f0 : 0x660)));
export const plainAddress = s => normArabic(western(s).replace(/[\p{P}\p{S}]/gu, ' ')).replace(/\s+/g, ' ').trim();

// A pickup order comes without a branch; the one the customer chose is in the note: «فرع الاستلام: مدينة نصر مصدر الطلب: …».
// Only the words right after the label are read, and only when they name one branch.
export function pickupBranch(note) {
  const m = String(note || '').match(/فرع\s+الاستلام\s*[:：]\s*([^\n|،]{1,60})/); if (!m) return null;
  const t = ' ' + plainAddress(m[1].split(/مصدر\s+الطلب|الموعد|موعد|ملاحظ/)[0]) + ' ';
  const hits = [/ (?:ال)?تجمع /.test(t) && 1, / مدينه نصر /.test(t) && 2, / مدينتي /.test(t) && 3].filter(Boolean);
  return hits.length === 1 ? hits[0] : null;
}
// A pickup time written only as words («موعد الاستلام: اليوم - 3:00 مساءً») that was not read as a booking: staff register it.
export const untimedPickup = note => /(?:موعد|ميعاد)\s*(?:الاستلام|المطلوب)/.test(String(note || ''));

// «جاردينيا سيتي» with no branch from the website, or put on Madinaty (which does not serve it): the address says which side it is.
export function gardeniaBranch(address, area) {
  const t = ' ' + plainAddress([address, area].filter(Boolean).join(' ')) + ' ';
  if (/ (?:ال)?تجمع | هايتس | سبرنجز | heights | springs | settlement /.test(t)) return 1;
  return / مدينه نصر | nasr city /.test(t) ? 2 : null;
}

// Places inside «مدينة نصر» / «مصر الجديدة» as customers write them, when Apex spells the area another way or the address names only a
// street of it. Kept only where employees put that place on the same area in most of the past orders.
const PLACES = [
  [/(?:الحي|المنطقه|منطقه) (?:الثامنه?|التامنه?|8)|عاصم عبد ?الحميد|جمال الدين دويدار/, 213],
  [/(?:الحي|المنطقه|منطقه) (?:السادسه?|السادس|6)|عبد ?العزيز طلعت/, 241],
  [/(?:الحي|المنطقه) العاشر|دجله تاور/, 51],
  [/(?:الحي|المنطقه) السابعه?|ذاكر حسين/, 49],
  [/سانت فاتيما/, 40], [/ميدان الاسماعيليه/, 330], [/امتداد رمسيس/, 27],
  [/(?:عمارات|مدينه) التوفيق/, 18], [/مساكن (?:ال)?شروق/, 305], [/جرين هيلز/, 325],
  [/ابو داوو?د الظاهري|توفيق دياب|نور الدين بهجت/, 19], [/انور المفتي/, 137],
  [/احمد تيسير|حسن افلاطون|نبيل الوقاد|ارض (?:الجولف|الحولف)/, 13],
  [/(?:السيد )?(?:ال)?مي?رغني|merghany/, 24], [/كوبري سفير|ميدان سفير/, 43],
  [/شارع الثوره|الثوره شارع|el thawra|الوطني للعيون/, 324], [/ميدان صلاح الدين|صلاح الدين مصر الجديده/, 11], [/شارع الطي(?:ا)?ران/, 18],
];
export function placeArea(address) {
  const t = plainAddress(address); if (!t) return null;
  for (const [re, no] of PLACES) if (new RegExp('(?:^| )[وب]?(?:' + re.source + ')(?: |$)').test(t)) return no;
  return null;
}

// The same customer at the same address: what Apex got before. The registered address is shorter than the website's (no floor, no flat,
// no zone), so its words are looked for inside the new address, all of them, and at least two that say a place.
const WEAK = new Set('شارع ش عماره عمارات الدور دور شقه الشقه رقم مبني برج متفرع من امام بجوار بجانب جنب خلف عند في علي مدينه نصر مصر الجديده القاهره كمبوند كومباوند منطقه المنطقه الحي حي اول'.split(' '));
export function knownAddress(rows, address) {
  const now = new Set(plainAddress(address).split(' ')); if (now.size < 2) return null;
  for (const r of rows || []) {
    const w = [...new Set(plainAddress(r.address).split(' '))].filter(x => x && !WEAK.has(x));
    if (w.length >= 2 && w.some(x => /\p{L}{3}/u.test(x)) && w.every(x => now.has(x))) return r.no;
  }
  return null;
}

// Karim 2027-01-01 «اه ماشي منطقة عامة»: an address in «مدينة نصر» / «مصر الجديدة» whose street nobody taught goes to Madinet Nasr with one
// general area (202 of 204 such orders since November were Madinet Nasr's); the full address and the district stay on the receipt.
// Not for a compound or business park (customers of other branches pick «مدينة نصر» for them), nor an address that names no place at all.
export const GENERAL_AREAS = { 'مدينه نصر': 9, 'مصر الجديده': 136 };
export function generalArea(address, area) {
  const no = GENERAL_AREAS[plainAddress(area)]; if (!no) return null;
  const t = plainAddress(address);
  if (/كمبوند|كومباوند|كمباوند|كومبوند|compound|بيزنس|business|بارك|(?:^| )park(?: |$)|تجمع|settlement|مدينتي|madinaty|قطاميه|رحاب|شروق|مقطم|جاردينيا|gardenia|(?:^| )سيتي(?: |$)/.test(t)) return null;
  const said = t.split(' ').filter(w => /\p{L}{3}/u.test(w) && !WEAK.has(w) && !/^(?:القطعه|قطعه|مدخل|شمال|يمين|ارضي|الارضي|الاول|الثاني|التاني|الثالث|التالت|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر)$/.test(w));
  return said.length ? no : null;
}

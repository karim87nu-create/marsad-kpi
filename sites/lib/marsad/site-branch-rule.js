// Karim 12-05 (#33099: address «التجمع الاول» but the order went to Madinet Nasr — its delivery zone «النادي الاهلي» exists in both).
// The branch a website order's own address names, when the address names exactly one branch's district. Anything unclear → null
// and the order stays where the website put it. Only the customer's address text is read, never the zone label the panel appends.
import { normArabic } from './apex-customer-notes.js';
import { isGardeniaCity } from './transfer-rules.js';

const TAGAMOA = /(?:^| )[وب]?(?:ال)?تجمع (?:ال)?(?:اول|اولي|ثالث|تالت|خامس|[135])(?: |$)|(?:^| )(?:first|third|fifth|1st|3rd|5th) settlement(?: |$)|(?:^| )(?:جاردينيا سيتي|gardenia city|تاج سلطان|taj sultan)(?: |$)/;
const MADINATY = /(?:^| )[وب]?(?:ال)?مد[ي]?نتي(?: |$)|(?:^| )madinaty(?: |$)/;
const NASR = /(?:^| )[وب]?(?:مدينه نصر|nasr city|مصر الجديده|heliopolis)(?: |$)/;

export function branchByAddress(address, assignedBranch = null, area = null) {
  // Karim 12-10: a website order for the compound «جاردينيا سيتي» goes to Tagamoa, whichever branch the website put it on
  // (it was kept on the incoming branch before). Talabat's Gardenia orders are not touched: they never come through here.
  if (isGardeniaCity(address, area)) return 'tagamoa-cloud';
  const t = normArabic(String(address || '').replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660)).replace(/[\p{P}\p{S}]/gu, ' ')).replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const hits = [TAGAMOA.test(t) && 'tagamoa-cloud', NASR.test(t) && 'nasr-city', MADINATY.test(t) && 'madinaty-craft-zone'].filter(Boolean);
  return hits.length === 1 ? hits[0] : null;
}

// What Karim confirmed (11-16) for the areas and dishes that kept orders waiting for a person: the platform's words →
// the Apex area or item, used by the transfer page and the automatic transfer before anything is learned.
// «لو مكتوب مدينه نصر ومصر الجديده او عنوان عام ناخد المنطقه من تفاصيل العنوان».
// «المستقبل اربطها بالشروق بس لازم يكون مكتوب المستقبل في العنوان الي هيتسجل».

import { riceItemNo } from './items.js';

export const norm = s => String(s || '').replace(/[‎‏‪-‮]/g, '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/ڤ/g, 'ف').replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').trim().toLowerCase();

// [source ('talabat' | 'site' | null for both), pattern on the normalized area, Apex area number, extra]
// The more specific first («الزيتون - كوبري القبة» is كوبري القبة, not الزيتون).
const AREAS = [
  // 11-20 (Talabat #5972: «الشروق - الحي السابع» went to مدينة نصر's «الحي السابع», 49): a city written first decides — these come before every district.
  ['talabat', /^مدينتي(?=\s|$)/, 370],
  ['talabat', /^الشروق(?=\s|$)/, 371],
  ['talabat', /^التجمع الاول(?=\s|$)/, 355],
  ['talabat', /^التجمع (الثالث|3)(?=\s|$)/, 356],
  ['talabat', /كوبري القبه/, 46], ['talabat', /حلميه الزيتون/, 14], ['talabat', /منشيه التحرير/, 52],
  ['talabat', /^الزيتون(?=\s|$)|الاميريه/, 151],
  ['talabat', /مكرم عبيد/, 19], ['talabat', /احمد فخري/, 145], ['talabat', /مصطفي النحاس/, 23], ['talabat', /الحي السابع|ذاكر حسين/, 49],
  ['talabat', /الحي العاشر/, 51], ['talabat', /استاد القاهره/, 360], ['talabat', /يوسف عباس/, 210], ['talabat', /جنينه مول/, 358], ['talabat', /الماسه/, 241],
  ['talabat', /الكوربه|البارون/, 159], ['talabat', /الخليفه المامون/, 136], ['talabat', /ميدان تريومف/, 141], ['talabat', /ميدان المحكمه/, 142],
  ['talabat', /روكسي/, 140], ['talabat', /مصر الجديده - الحريه/, 359], ['talabat', /السبع عمارات/, 12], ['talabat', /ميريلاند/, 42], ['talabat', /^الماظه$/, 7],
  ['talabat', /مساكن شيراتون|نادي الجلاء/, 33],
  ['talabat', /^(عباسيه \d+|العباسيه)$/, 26],
  ['talabat', /^(\d+ )?التجمع الخامس(?=\s|$)|قطاميه هايتس|بالم هيلز قطاميه|لافونتاين|فيلات القرنفل|فاونتن بارك|^النرجس الجديده$/, 354],
  ['site', /^التجمع الاول$/, 332], ['site', /^الرحاب/, 331], ['site', /التسعين/, 218], ['site', /^الشروق$/, 371], ['site', /^المطريه$/, 149],
  ['site', /حدائق القبه|مصر والسودان/, 148], ['site', /العباسيه/, 26], ['site', /شيراتون/, 33], ['site', /^الظاهر$/, 312], ['site', /^المقطم$/, 234],
  ['site', /عين شمس والزيتون/, 151], ['site', /^المستقبل$/, 371, { addAddress: 'المستقبل' }],
];
// An area that says only the district: the area comes from the address.
const GENERAL = /^(مدينه نصر|مصر الجديده|القاهره|cairo)$/;

// Rules Karim adds from the admin page (11-17, no publish needed): checked before the built-in ones, by the whole
// normalized words or as a part of them. { areas: [{ words, source, no, addAddress }], items: [{ name, no }] }.
let extra = { areas: [], items: [] };
export function setExtraRules(x) {
  const clean = (list, f) => (Array.isArray(list) ? list : []).map(f).filter(Boolean);
  extra = {
    areas: clean(x?.areas, r => { const w = norm(r?.words), no = Number(r?.no); return w && Number.isInteger(no) && no > 0 ? { words: w, source: r.source === 'talabat' || r.source === 'site' ? r.source : null, no, addAddress: String(r.addAddress || '').trim().slice(0, 60) || null } : null; }),
    items: clean(x?.items, r => { const n = norm(r?.name), no = String(r?.no || '').trim(); return n && /^[0-9A-Za-z]{1,20}$/.test(no) ? { name: n, no } : null; }),
  };
  return extra;
}
const has = (t, w) => t === w || (' ' + t + ' ').includes(' ' + w + ' ');

const COMPOUNDS = [
  ['جاردينيا سيتي', /^(?:جاردينيا|جردينيا|جاردنيا|جاريدينا|gardenia)(?:\s+(?:سيتي|city))?$/],
  ['تاج سلطان', /^(?:تاج|taj|tag)\s*(?:سلطان|sultan)$/],
];
// 12-03: «حي جاردينيا المجاورة ٢» is a neighbourhood of El Shorouk, not the compound «جاردينيا سيتي» (order #7730 was sent to Tagamoa by it).
const NEIGHBOURHOOD = /(?:^| )(?:ال)?حي (?:جاردينيا|جردينيا|جاردنيا|جاريدينا|gardenia)(?! (?:سيتي|city)(?: |$))/g;
const compoundWords = text => norm(text).replace(/[\p{P}\p{S}]/gu, ' ').replace(/\s+/g, ' ').trim().replace(NEIGHBOURHOOD, ' ').replace(/\s+/g, ' ').trim();
const compoundPatterns = COMPOUNDS.map(([name, exact]) => ({ name, exact, anywhere: new RegExp('(?:^| )' + exact.source.slice(1, -1) + '(?: |$)') }));

const foundCompound = (address, area) => [area, address].map(text => compoundPatterns.find(p => p.anywhere.test(compoundWords(text)))).find(Boolean);
export const isGardeniaCity = (address, area) => foundCompound(address, area)?.name === 'جاردينيا سيتي';

export function compoundArea(address, area, source, branch, locations = []) {
  const found = foundCompound(address, area);
  if (!found) return null;
  const { name: addAddress, exact } = found;
  const branchNo = Number(branch);
  // Business routing, not a search for a similarly named compound in Apex:
  // same receiving branch, its approved delivery zone, and the compound in the address.
  // 223 is «زهراء مدينة نصر»; 22 is a different catalog entry with a different fee.
  if (addAddress === 'جاردينيا سيتي' && (branchNo === 1 || branchNo === 2)) {
    const no = branchNo === 2 ? 223 : source === 'talabat' ? 355 : 332;
    const rows = locations.filter(l => Number(l.no) === no && Number(l.branch) === branchNo);
    const fees = new Set(rows.map(l => l.service == null ? null : Number(l.service)));
    return { no: rows.length && fees.size === 1 ? no : null, addAddress };
  }
  if (branchNo === 1) return { no: source === 'talabat' ? 355 : 332, addAddress };
  const title = l => {
    let s = compoundWords(l.name);
    // A branch may append its own name and the platform to its Gardenia entry.
    // The Apex row still has to explicitly belong to the incoming branch.
    if (addAddress === 'جاردينيا سيتي') {
      const own = { 2: 'مدينه نصر|nasr city', 3: 'مدينتي|madinaty' }[branchNo];
      if (own) s = s.replace(new RegExp('^(?:' + own + ') | (?:' + own + ')$', 'g'), '');
    }
    return s;
  };
  const platform = l => /(?:^| )(?:طلبات|talabat)(?: |$)/i.test(title(l));
  const matches = locations.filter(l => branchNo && Number(l.branch) === branchNo && Number(l.no) > 0 &&
    exact.test(title(l).replace(/^(?:كمبوند|كومبوند|كمباوند|كومباوند|compound) /, '').replace(/ (?:طلبات|talabat|الموقع)$/, '')));
  const preferred = matches.filter(l => platform(l) === (source === 'talabat'));
  const candidates = [...new Set((preferred.length ? preferred : matches).map(l => Number(l.no)))];
  return { no: candidates.length === 1 ? candidates[0] : null, addAddress };
}

// Karim 12-03 (site orders whose area says only «مدينة نصر» / «مصر الجديدة» waited, 14 of 219 in a day): the rules he writes on the
// admin page also apply to the words of the address («أبو داوود الظاهري» → مكرم عبيد). Only his own rules: nothing built in guesses a street.
export function addressRule(address, source) {
  // Without punctuation on both sides: «مساكن صقر قريش، عمارة 115» was not read as «مساكن صقر قريش» (#35832).
  const plain = v => norm(norm(v).replace(/[\p{P}\p{S}]/gu, ' ')), t = plain(address); if (!t) return null;
  for (const r of extra.areas) if (r.no && (!r.source || r.source === source) && has(t, plain(r.words))) return { no: r.no, ...(r.addAddress ? { addAddress: r.addAddress } : {}) };
  // Karim 2027-01-01: customers of «تاج سيتي» (the ring road) pick the zone «مدينة نصر»; all of them were served by Tagamoa (#32430, #35211, #35314).
  if (source === 'site' && /(?:^| )(?:تاج سيتي|taj city)(?: |$)/.test(t)) return { no: 332 };
  return null;
}

// The place a rule Karim wrote names in a website order's address, when that Apex area belongs to exactly one branch.
export function ruledPlace(address, locations, source = 'site') {
  const said = addressRule(address, source); if (!said) return null;
  const owners = [...new Set((locations || []).filter(l => Number(l?.no) === said.no && l.branch != null).map(l => Number(l.branch)))];
  return owners.length === 1 ? { ...said, branch: owners[0] } : null;
}

export function areaRule(words, source) {
  const t = norm(words); if (!t) return null;
  for (const r of extra.areas) if ((!r.source || r.source === source) && has(t, r.words)) return { no: r.no, ...(r.addAddress ? { addAddress: r.addAddress } : {}) };
  if (GENERAL.test(t)) return { general: true };
  for (const [src, re, no, extra] of AREAS) if ((!src || src === source) && re.test(t)) return { no, ...(extra || {}) };
  return null;
}

// Dishes: the order's name (Talabat's or the website's) → the Apex item; a sandwich by its bread («ملفوف» or not).
const wrapped = item => { const t = norm([item.name, item.nameShown, item.sizeOption, item.note, ...(item.freeOptions || []), ...(item.modifiers || [])].filter(Boolean).join(' ')); return /ملفوف|رول|roll|wrap/.test(t) && !/بلدي|baladi/.test(t); };
const ITEMS = [
  [/^بطاطس محمره$/, '0103005'], [/^محشي مشكل$/, '0103004'], [/^(?:سلطه )?[تث]وميه$/, '0101006'], [/^(?:سلطه )?طماطم متبله$/, '0101003'],
  [/^(?:مي[اه]+ معدنيه|mineral water)$/, '0202005'],   // Talabat's one water, 25 = the small one (19 of 19 in December)
  [/^بيبسي( علب)?$/, '0202001'], [/^سفن ?اب( علب)?$/, '0202002'], [/^ميرندا( برتقال| تفاح)?( علب)?$/, '0202003'],
  [/^ارز بسمتي (مع |ب)ال?كبده$/, '0103013'], [/^ارز بالخلطه$/, '0103011'], [/^سلطه (شرقي|خضرا|خضراء)$/, '0101002'],
  [/^kofta roll sandwich$/, '0104002'], [/^kebab sandwich$/, i => wrapped(i) ? '0104011' : '0104010'],
  [/^ساندوتش كبده اسكندراني/, i => wrapped(i) ? '0104020' : '0104019'],
  [/^طبق كباب وكفته ضاني$/, '0109011'],
];
// Talabat sells the meal, the quarter-kilo offer, and the molokhia offer as distinct products.
const byWeight = (i, codes) => codes[['كيلو', 'نص كيلو', 'تلت كيلو', 'ربع كيلو'].indexOf(i.size)] || null;
const TALABAT_ITEMS = [
  [/^(?:veal ribs|ريش بتلو)$/, i => byWeight(i, ['0108029', '0108030', '0108031', '0108032'])],
  [/^(?:kofta|grilled kofta|كفته(?: مشويه)?)$/, i => byWeight(i, ['0108001', '0108002', '0108003', '0108004'])],
  [/^(?:kofta meal|وجب[هة] كفته)$/, '0109004'],
  [/^(?:shish tawook meal|وجبه شيش طاوو?[قك])$/, '0109009'],
  [/^(?:shish tawook meal offer|عرض وجبه شيش(?: طاوو?[قك])?(?: طلبات)?)$/, '0116004'],
  [/^(?:large mixed grill platter offer|عرض طبق ميكس جريل كبير)$/, '0116010'],
  [/^(?:large mixed grill platter|طبق ميكس جريل كبير)$/, '0109020'],
  [/^(?:tara?b (?:sandwich combo|combo sandwich)|ساندو[يت]+ش طرب كومبو)$/, '0104024'],
  [/^(?:tara?b sandwich|ساندو[يت]+ش طرب(?: ملفوف)?)$/, i => wrapped(i) ? '0104023' : '0104022'],
  [/^(?:hawawshi offer|عرض الحواوشي)$/, '111'],
  [/^(?:عرض وجبه كفته(?: طلبات)?|kofta meal offer)$/, '0116001'],
  [/^(?:عرض ربع(?: كيلو)? كفته(?: مشويه| طلبات)?|1\/4 grilled kofta offer)$/, '218'],
  [/^(?:عرض (?:وجبه|(?:تلت|ثلث)(?: كيلو)?) كفته و\s*ملوخيه(?: طلبات)?|kofta and molokhia meal offer)$/, '315'],
];

export function itemRule(item, source) {
  const t = norm(item?.name); if (!t) return null;
  const rice = riceItemNo(t) || riceItemNo(item.nameShown);
  if (rice) return rice;
  for (const r of extra.items) if (t === r.name) return r.no;
  if (source === 'talabat') for (const [re, no] of TALABAT_ITEMS) if (re.test(t)) return typeof no === 'function' ? no(item) : no;
  for (const [re, no] of ITEMS) if (re.test(t)) return typeof no === 'function' ? no(item) : no;
  return null;
}

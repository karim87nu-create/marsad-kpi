import { LEGACY_WORDS } from './tune-legacy.js';
// Karim 11-19 «التعديلات تبقي في اعدادات الاداره بدل كل شويه تحديث نشر وتبقي سهله ومفهومه»: the numbers and word lists
// that were fixed in the code, changed from «الإدارة ← إعدادات التشغيل» with no publish. Each one says in plain words what
// it changes; «رجّع الأصلي» puts the original back. Read by every server copy within a minute.
export const TUNE_DEFS = [
  // group, key, label, help, default, min, max
  { group: 'التحويل الآلي', key: 'autoSiteBranchFix', label: 'أوردر الموقع على فرع غير فرع العنوان: 0 يسيبه للموظف، 1 تجربة (بيتحسب كام كان هيتحوّل من غير ما يتحوّل)، 2 يتحوّل آلي على فرع العنوان', help: 'القاعدة (قرارك 12-12): الأوردر بيتحوّل على الفرع اللي العنوان تابع له على Apex (مش اختيار العميل على الموقع). لو عايز تراجع قبل التفعيل حطه 1 وشوف في تقرير التحويل الآلي كام أوردر «كان هيتحوّل آلي». الفرع بيتاخد من عنوان العميل. لو المنطقة مش متاحة للفرع ده على Apex بيفضل للموظف.', def: 2, min: 0, max: 2 },
  { group: 'التحويل الآلي', key: 'autoGeneralArea', label: 'أوردر الموقع في مدينة نصر أو مصر الجديدة وشارعه مش معروف: 0 يسيبه للموظف، 1 يتسجل آلي بمنطقة عامة', help: 'بيتسجل على فرع مدينة نصر بمنطقة «شارع الطاقة» أو «الخليفة المأمون»، والعنوان كامل على الريسيت (قرارك 1-1). الكومباوندات والعناوين اللي مفيهاش شارع أو علامة بتفضل للموظف.', def: 1, min: 0, max: 1 },
  { group: 'التحويل الآلي', key: 'autoMaxAgeMin', label: 'أقصى عمر للأوردر عشان يتحوّل آلي (دقيقة)', help: 'أوردر أقدم من كده بيتساب للموظف (غالباً اتسجل بإيد). كبّره لو أوردرات كتير بتتساب وهي ما اتسجلتش.', def: 20, min: 5, max: 60 },
  { group: 'التحويل الآلي', key: 'scheduledLeadMin', label: 'أوردر الموقع اللي بميعاد يتحوّل قبل ميعاده بـ (دقيقة)', help: 'الفرع بيستلمه على Apex قبل الميعاد بالمدة دي. الميعاد بيتكتب جنب الاسم.', def: 60, min: 15, max: 240 },
  { group: 'التحويل الآلي', key: 'writerStuckMin', label: 'مدة الانتظار قبل توضيح إن الأوردرات في طابور الكاشير (دقيقة)', help: 'الأوردرات الجديدة تفضل في طابور التحويل الآلي لحد ما جهاز الكاشير يرجع.', def: 4, min: 2, max: 30 },
  { group: 'التحويل الآلي', key: 'itemsGapPct', label: 'نبّه لو قيمة أصناف Apex أقل من طلبات بأكتر من (٪)', help: 'التنبيه بيتسجل مع التحويل الآلي. القيمة صفر بتلغي التنبيه.', def: 0, min: 0, max: 60 },
  { group: 'مكالمات أرابيكس', key: 'conversionAllCalls', label: 'نسبة «بقت أوردر»: 1 على كل المكالمات المردود عليها، 0 على مكالمات طلب الأوردر بس', help: 'قرارك 12-13. لما تبقى 1 النسبة بتنزل لأن مكالمات الاستفسار والشكاوى داخلة في المقام، فراجع الهدف (٪ تحويل) في إعدادات المؤشرات.', def: 1, min: 0, max: 1 },
  { group: 'مكالمات أرابيكس', key: 'extensionAutoUpdate', label: 'تحديث إضافة المرصد تلقائي: 1 يوصل أحدث إصدار موقّع من Mozilla من غير موافقة، 0 بالموافقة اليدوية بس', help: 'قرارك 12-12. الإصدارات الموقّعة من Mozilla والمحطوطة في المستودع بس هي اللي بتتوزع. زر «إيقاف» في صفحة تحديث الإضافة لسه بيوقف التوزيع.', def: 1, min: 0, max: 1 },
  { group: 'مكالمات أرابيكس', key: 'ivrMinSec', label: 'مكالمة قفلت والرسالة الصوتية شغالة تدخل قايمة المتابعة لو دامت أكتر من (ثانية)', help: 'المكالمات اللي بتقفل قبل المدة دي (اتصال بالغلط أو قفل سريع) بتتعدّ بس ومش بتتحط في قايمة المتابعة. اللي سمع الرسالة كلها وماختارش، واللي ضغط اختيار غلط، بيدخلوا القايمة دايماً.', def: 15, min: 3, max: 120 },
  { group: 'مكالمات أرابيكس', key: 'missQuickSec', label: 'العميل اللي قفل قبل (ثانية) يتعدّ «زهق بسرعة» في أسباب الفوات', help: 'في «ليه فاتت المكالمة»: المكالمة اللي العميل قفلها بسرعة بتتصنّف لوحدها لأنها مش بالضرورة تقصير.', def: 10, min: 2, max: 60 },
  { group: 'مكالمات أرابيكس', key: 'hangSec', label: 'الموظف قفل المكالمة بعد الرد: تتسجّل عليه لو قفل خلال (ثانية)', help: 'المكالمة اللي أرابيكس كاتب إن الموظف هو اللي قفلها، والكلام فيها كان المدة دي أو أقل. القيمة صفر بتلغي المتابعة دي.', def: 10, min: 0, max: 120 },
  { group: 'مكالمات أرابيكس', key: 'orderLateMin', label: 'أوردر الموقع/طلبات يتعدّ «متأخر» لو عدّى عليه (دقيقة) ولسه ماوصلش', help: 'في ربط المكالمات بالأوردرات: المكالمات اللي بتيجي من عميل أوردره متأخر بتتحسب على التأخير.', def: 60, min: 20, max: 240 },
  { group: 'مكالمات أرابيكس', key: 'forecastSlaPct', label: 'التوقع والاحتياج: نسبة المكالمات اللي لازم تتردّ في الوقت المطلوب (٪)', help: 'بيتحسب عليها عدد الموظفين المطلوبين كل نص ساعة (معادلة Erlang C).', def: 90, min: 50, max: 99 },
  { group: 'مكالمات أرابيكس', key: 'forecastSlaSec', label: 'التوقع والاحتياج: الرد المطلوب خلال (ثانية)', help: 'مع النسبة اللي فوقها: هدف الرد في حساب الموظفين المطلوبين.', def: 10, min: 5, max: 120 },
  { group: 'مكالمات أرابيكس', key: 'shiftEndAuto', label: 'نهاية الشيفت: تتحدد تلقائي من جدول المواعيد', help: '1 = لو الجلسة خلصت في أو بعد ميعاد نهاية شيفت الموظف في الجدول، الشيفت يتحسب خلص فعلًا؛ ولو خلصت قبله بأكتر من السماح يتحسب عليه. 0 = المشرف بس هو اللي يقرر. قرار المشرف دايمًا أقوى.', def: 1, min: 0, max: 1 },
  { group: 'طلبات البريك', key: 'breakMinReady', label: 'علّم على طلب البريك لو المتاحين بعد الموافقة هيبقوا أقل من', help: 'علامة للمشرف بس، مش بتمنع الموافقة. صفر بيلغيها.', def: 2, min: 0, max: 30 },
  { group: 'طلبات البريك', key: 'breakMinGapMin', label: 'علّم على طلب البريك لو شغل الموظف من آخر بريك أقل من (دقيقة)', help: 'علامة للمشرف بس، مش بتمنع الموافقة. صفر بيلغيها.', def: 60, min: 0, max: 480 },
  { group: 'طلبات البريك', key: 'breakShiftEndMin', label: 'علّم على طلب البريك لو فاضل على نهاية الشيفت أقل من (دقيقة)', help: 'من جدول المواعيد. علامة للمشرف بس، مش بتمنع الموافقة. صفر بيلغيها.', def: 30, min: 0, max: 240 },
  { group: 'طلبات', key: 'talabatScreenByMin', label: 'نبّه في اللايف لو شاشة طلبات بتاعة فرع مش شغالة بعد الفتح بـ (دقيقة)', help: 'كل فرع لوحده، حتى لو شاشات الفروع التانية شغالة. صفر بيلغي التنبيه.', def: 30, min: 0, max: 240 },
  { group: 'طلبات', key: 'talabatMissTries', label: 'زرار «في الطريق»: عدد مرات الفشل (مش ظاهر على اللايف) قبل ما الأوردر يتوقف', help: 'بعد العدد ده الأوردر مش بيتطلب تاني للمدة اللي تحتها.', def: 3, min: 1, max: 20 },
  { group: 'طلبات', key: 'talabatMissPauseMin', label: 'زرار «في الطريق»: مدة التوقف بعد الفشل المتكرر (دقيقة)', help: 'بعدها بيجرّب تاني. بيتسجّل أول فشل بس في السجل.', def: 30, min: 1, max: 360 },
  { group: 'مكالمات أرابيكس', key: 'rosterShiftHours', label: 'استيراد جدول المواعيد: مدة الشيفت (ساعة) لما الملف فيه ميعاد البداية بس', help: 'بتظهر جاهزة في صفحة الاستيراد وتقدر تغيّرها هناك للملف ده بس.', def: 8, min: 1, max: 16 },
  { group: 'مكالمات أرابيكس', key: 'shiftEndGraceMin', label: 'نهاية الشيفت: السماح قبل الميعاد (دقيقة)', help: 'الخروج قبل نهاية الشيفت بالمدة دي أو أقل يتحسب إن الشيفت خلص.', def: 15, min: 0, max: 120 },
  { group: 'مكالمات أرابيكس', key: 'forecastWrapSec', label: 'التوقع والاحتياج: وقت الموظف بعد المكالمة (ثانية)', help: 'بيتضاف لمدة المكالمة عند حساب الموظفين المطلوبين.', def: 15, min: 0, max: 120 },
  { group: 'مكالمات أرابيكس', key: 'linkRepeatCalls', label: 'نبّه على العميل لو اتصل في اليوم الواحد عدد مرات يساوي أو يزيد عن', help: 'في ربط المكالمات بالعميل: العميل اللي كرّر الاتصال بالعدد ده بيظهر في التنبيهات.', def: 3, min: 2, max: 20 },
  { group: 'مكالمات أرابيكس', key: 'followFastSec', label: 'رجوع العميل بنفسه يتعدّ «سريع» لو حصل خلال (ثانية)', help: 'في لوحة متابعة الفايت: نسبة العملاء اللي رجعوا اتصلوا واتردّ عليهم في المدة دي من ساعة ما المكالمة فاتت.', def: 300, min: 30, max: 3600 },
  { group: 'مكالمات أرابيكس', key: 'agentBreakFlagMin', label: 'نبّه على البريك الواحد لو دام أكتر من (دقيقة)', help: 'بيظهر في شاشة «البريك والحضور» مع بيانات أرابيكس: موظف خد بريك واحد أطول من المدة دي.', def: 90, min: 10, max: 600 },
  { group: 'مكالمات أرابيكس', key: 'traceRawKeepDays', label: 'نحتفظ بتتبع المكالمة الكامل (كل الخطوات) لمدة (يوم)', help: 'كل مكالمة بنخزّن تتبعها كامل زي ما جه من أرابيكس (حوالي 2 كيلوبايت). اللي أقدم من المدة دي بيتمسح لوحده.', def: 60, min: 7, max: 365 },
  { group: 'مكالمات أرابيكس', key: 'reconTolerance', label: 'مطابقة اليوم مع أرابيكس: فرق مسموح في عدد المكالمات', help: 'بنقارن عدد مكالمات اليوم عند أرابيكس بعدد المكالمات اللي مرصد سجلها. لو الفرق أكبر من الرقم ده بيظهر تنبيه على الشاشة إن فيه مكالمات ناقصة.', def: 3, min: 0, max: 100 },
  { group: 'مكالمات أرابيكس', key: 'agentOpenBreakMin', label: 'بريك لسه مفتوح بقاله أكتر من (دقيقة) يتعتبر نسيان', help: 'بريك على أرابيكس ماتقفلش ولسه بيعدّ: غالباً الموظف نسي يرجع، فبيظهر تنبيه بدل ما يتحسب وقت بريك طويل.', def: 180, min: 30, max: 720 },
  { group: 'رسايل التليجرام', key: 'transferStuckMin', label: '«جهاز الكاشير مارد» بعد (دقيقة)', help: 'رسالة للأونلاين لما أوردر اتبعت لجهاز الكاشير ومارد عليه.', def: 3, min: 2, max: 30 },
  { group: 'رسايل التليجرام', key: 'talabatNotEnteredMin', label: '«أوردر طلبات اتقبل ولسه ماتضربش على Apex» بعد (دقيقة)', help: 'من وقت القبول على طلبات.', def: 10, min: 3, max: 60 },
  { group: 'رسايل التليجرام', key: 'siteTransferMin', label: '«أوردر الموقع ولسه ماتحوّلش لفرع» بعد (دقيقة)', help: 'من وقت وصوله على الموقع.', def: 5, min: 2, max: 60 },
  { group: 'رسايل التليجرام', key: 'sitePrepMin', label: '«أوردر الموقع عدّى وقت التحضير ولسه ماخرجش» بعد (دقيقة)', help: 'من وقت تحويله للفرع. للفرع.', def: 30, min: 10, max: 120 },
];
// Word lists for the cashier PC's «the customer asked for something we don't have» check (sent to it every 10 minutes).
export const TUNE_LISTS = [
  { key: 'foodWords', def: [], label: 'أكلات مش عندنا (الأوردر يقف ويتصل بالعميل)', help: 'دي القايمة اللي بتوقف أوردر عشان ملاحظة: لو العميل طلب كلمة من دول بدل حاجة («فريك بدل الرز») والكلمة مش في أصناف Apex، الأوردر بيرجع لصفحة التحويل أول مرة. لو القايمة فاضية مفيش أوردر بيقف. اكتب الكلمة زي ما العميل بيكتبها.' },
  { key: 'okWords', def: [], label: 'كلام عادي مايوقفش الأوردر أبداً', help: 'كلام عمره ما يوقف أوردر (زي «يكون»، «زياده»، المشروبات). لو أوردر وقف على كلمة مش أكلة (زي «كبيره»)، ضيفها هنا.' },
];
export const TUNE = Object.fromEntries(TUNE_DEFS.map(d => [d.key, d.def]));
// Karim 12-10: an order for a set time is late when it has not left half an hour before its time (as the cashier-PC monitor
// counts it), so the prep clock of such an order starts at the later of «sent to the branch» and «its time minus 2 × the prep
// limit», not at the transfer, which can come hours early. Plain orders are unchanged.
export const prepStart = (transferAt, scheduledAt) => {
  const t = Number(transferAt) || 0, s = Number(scheduledAt) || 0;
  return s ? Math.max(t, s - 2 * TUNE.sitePrepMin * 60000) : t;
};
export const TUNE_WORDS = { foodWords: [], okWords: [] };
// Replacements in the dishes' choices on Apex («سلطة طحينة» → «طحينة»), set from the admin page only (Karim 11-19).
export const TUNE_PAIR_LISTS = [
  { key: 'choiceWords', def: [{"from": "سلطة بابا غنوج", "to": "بابا"}, {"from": "بابا غنوج سلطة", "to": "بابا"}, {"from": "بابا غنوج", "to": "بابا"}, {"from": "سلطة طحينة", "to": "طحينة"}, {"from": "طحينة سلطة", "to": "طحينة"}, {"from": "سلطة طماطم متبلة", "to": "طماطم"}, {"from": "طماطم متبلة", "to": "طماطم"}, {"from": "سلطة خيار مخلل", "to": "مخلل"}, {"from": "خيار مخلل", "to": "مخلل"}, {"from": "مخلل خيار", "to": "مخلل"}, {"from": "أرز بسمتي", "to": "بسمتي"}, {"from": "رز بسمتي", "to": "بسمتي"}, {"from": "بطاطس محمرة", "to": "بطاطس"}], label: 'كلام الأصناف على Apex (استبدال)', help: 'بيتطبق على اختيارات الأصناف في الكومنت (زي «الصنف 1: سلطة طحينة») لطلبات والموقع، ومش بيغيّر كلام العميل نفسه. مثال: «سلطة طحينة» ← «طحينة». سيب الخانة التانية فاضية عشان الكلمة تتشال.' },
];
export const TUNE_PAIRS = { choiceWords: [] };
const word = w => String(w || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ً-ٟـ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
export function applyTune(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  for (const d of TUNE_DEFS) { const v = Number(s.values?.[d.key]); TUNE[d.key] = Number.isInteger(v) && v >= d.min && v <= d.max ? v : d.def; }
  // Karim 12-05: the two word lists ship empty - every word in them comes from the admin page only (choiceWords below still ships its first set).
  // A list saved before 12-05 still holds the words Claude shipped: they are taken out once; the first save from the admin page keeps it so.
  const legacy = k => s.legacyCleared === true ? null : new Set((LEGACY_WORDS[k] || []).map(word));
  for (const l of TUNE_LISTS) { const lg = legacy(l.key); TUNE_WORDS[l.key] = [...new Set((Array.isArray(s.words?.[l.key]) ? s.words[l.key] : (l.def || [])).map(word).filter(w => w.length >= 2 && !lg?.has(w)))].slice(0, 500); }
  for (const l of TUNE_PAIR_LISTS) { const seen = new Set(); TUNE_PAIRS[l.key] = (Array.isArray(s.pairs?.[l.key]) ? s.pairs[l.key] : (l.def || []))
    .map(x => ({ from: String(x?.from || '').replace(/\s+/g, ' ').trim().slice(0, 60), to: String(x?.to || '').replace(/\s+/g, ' ').trim().slice(0, 60) }))
    .filter(x => x.from.length >= 2 && !seen.has(word(x.from)) && seen.add(word(x.from))).slice(0, 300); }
  return { values: { ...TUNE }, words: { foodWords: [...TUNE_WORDS.foodWords], okWords: [...TUNE_WORDS.okWords] }, pairs: { choiceWords: TUNE_PAIRS.choiceWords.map(x => ({ ...x })) } };
}
export { word as tuneWord };

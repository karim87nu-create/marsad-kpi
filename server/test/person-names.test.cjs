'use strict';
// Karim 12-22 «أسماء العملاء فيها مشاكل كتير جدا»: the customer's name as Apex prints it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('a customer name comes out as the name it is', async () => {
  const { personName } = await import('../src/person-names.js');
  const cases = {
    'Abd Elrahman Ali': 'عبدالرحمن علي', 'Mohamed Abd El Rahman': 'محمد عبدالرحمن', 'Abdalla': 'عبدالله', 'Abd Allah': 'عبدالله', 'Moustafa Abdelatif': 'مصطفى عبداللطيف',
    'Nour Eldin': 'نور الدين', 'Alaa El Din': 'علاء الدين', 'Mohamed Hosam Eldin': 'محمد حسام الدين',
    'Samia': 'سامية', 'Samy': 'سامي', 'Alyaa': 'علياء', 'Aly': 'علي', 'Nehal': 'نهال', 'Nahla': 'نهلة', 'Malika': 'مليكة', 'Malek': 'مالك', 'Maria': 'ماريا', 'Hanady': 'هنادي', 'Hany': 'هاني',
    'Mohamed Maysarah': 'محمد ميسرة', 'Mohamed Mokhtar': 'محمد مختار', 'Alwy Yehia': 'علوي يحيى', 'Ahmed Fikry Shaban': 'أحمد فكري شعبان', 'Sandra //': 'ساندرا', 'El Hag Mohamed': 'الحاج محمد',
    'Sara Mesbah': 'سارة مصباح', 'Samar Gazy Unknown': 'سمر جازي', 'Unknown': 'عميل',
    'Abo Zaid': 'أبو زيد', 'Aboelfotouh': 'أبو الفتوح', 'Menat Allah': 'منة الله', 'Shorouk': 'شروق', 'Mohmad Srah': 'محمد سارة',
    '3omar 5aled': 'عمر خالد', 'Mar3y': 'مرعي', 'Tare2': 'طارق', 'ahmedmohamed': 'أحمد محمد', 'AhmedAli': 'أحمد علي', 'Mohamed_Ali': 'محمد علي', 'Dr/ Ahmed M.': 'دكتور أحمد',
    'ahmed hassan 01012345678': 'أحمد حسن', 'Talabat Customer': 'عميل', 'User': 'عميل', 'محمد ali': 'محمد علي', 'أم أحمد': 'أم أحمد',
  };
  for (const [en, ar] of Object.entries(cases)) assert.equal(personName(en), ar, en);
});

test('a name never turns into a rude word, and no English is left in an ordinary name', async () => {
  const { personName } = await import('../src/person-names.js');
  for (const n of ['Zena', 'Zenah', 'Zina', 'Nick', 'Nik', 'Kos', 'Khoul', 'Khol', 'Kalb', 'Hemar', 'Zeb'])
    for (const w of personName(n).split(' ')) assert.doesNotMatch(w, /^(?:زنا|زناه|زينا|نيك|كس|كوس|خول|كلب|حمار|زب)$/, n);
  for (const n of ['Bxyz Trqwe', 'Qwerty Olmsted']) assert.doesNotMatch(personName(n), /[a-z]/i);
});

test('a correction is learned only when it is the same name; another person\'s name stays with that order', async () => {
  const t = await start({ at: Date.UTC(2026, 11, 22, 10) });
  try {
    const ar = async n => (await t.app.toArabic([n], { kind: 'name' })).get(n);
    await t.app.learnArabic('Hamdan Qasoumy', 'حمدان قسومي');
    assert.equal(await ar('Ali Qasoumy'), 'علي قسومي');
    await t.app.learnArabic('Sara Ahmed', 'كريم فوزي');
    await t.app.learnArabic('Mona', 'منى عبدالرحمن');
    assert.equal(await ar('Sara Ahmed'), 'سارة أحمد'); assert.equal(await ar('Sara Ali'), 'سارة علي'); assert.equal(await ar('Mona'), 'منى');
    // Learned before the check existed: read, and not used.
    for (const src of ['name:v2:Dina', 'w:dina']) await t.app.db.prepare("INSERT INTO translations (src, ar, how, at) VALUES (?,?,'staff',1)").run(src, 'محمود');
    assert.equal(await ar('Dina'), 'دينا'); assert.equal(await ar('Dina Ali'), 'دينا علي');
  } finally { await t.close(); }
});

// Karim 12-24 «شوف أسماء العملاء آخر 4 أيام»: real names of 19–22 December that came out wrong.
test('12-24: the names of the last days come out as they are said', async () => {
  const { personName } = await import('../src/person-names.js');
  const cases = {
    'Ahmed Fathe': 'أحمد فتحي', 'Abdulmajeed Mofleh': 'عبدالمجيد مفلح', 'Ahmed Elsayd': 'أحمد السيد', 'Habeba unknown': 'حبيبة', 'Asmaa Khater': 'أسماء خاطر', 'Mohamed Mosleh': 'محمد مصلح',
    'Ahmed Elshaer': 'أحمد الشاعر', 'Tarek Elawady': 'طارق العوضي', 'Mohamed Oraby': 'محمد عرابي', 'Mohamed Kenawy': 'محمد قناوي', 'Mohamed Elbadrawy': 'محمد البدراوي', 'Amira ElHamalawy': 'أميرة الحملاوي', 'Islam Salakawy': 'إسلام سلكاوي',
    'Mohamed  Nour Eldine': 'محمد نور الدين', 'Yehia Ezelden': 'يحيى عز الدين', 'Noor Abdellmoeiz': 'نور عبدالمعز', 'Doaa Abdellwahab': 'دعاء عبدالوهاب', 'Gogo abdellatef': 'جوجو عبداللطيف', 'Mohamed Abdelmawgod': 'محمد عبدالموجود',
    'Ebrahim23 Emad': 'إبراهيم عماد', 'mostafa nabil64': 'مصطفى نبيل', 'Duaa 19': 'دعاء', 'DR IbRaHiM ElNaGaR': 'دكتور إبراهيم النجار', 'AsEm Mostafa': 'عاصم مصطفى', 'DrHeba Mustafa': 'دكتور هبة مصطفى', 'AhmedAli': 'أحمد علي',
    'YaSmin MuhaMed': 'ياسمين محمد', 'Lamiaa El-SheRbini': 'لمياء الشربيني', 'Dawlat SaadEldinHassan': 'دولت سعد الدين حسن', 'Vera Adel': 'فيرا عادل', 'khalid abdulreb': 'خالد عبدالرب', 'Abdullah Al-Sahaf': 'عبدالله الصحاف',
    'Talabat Order': 'عميل', 'meriam_assem@yahoo.com unknown': 'مريم عاصم', 'أحمد Aboueleish': 'أحمد أبو العيش', 'Samer Ali': 'سامر علي', 'Samar Ali': 'سمر علي', 'Karam Elhamy': 'كرم إلهامي',
  };
  for (const [en, ar] of Object.entries(cases)) assert.equal(personName(en), ar, en);
});

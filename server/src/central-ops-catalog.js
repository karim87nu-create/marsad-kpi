// حصر وظائف أبيكس الخاصة بتشغيل الفروع والكول سنتر (Karim 01-02), from Apex's own 460 functions (Programs on the central server).
// Stores, factory and purchasing are out. apex: Apex's function numbers. at: where the data lives — 'centre' (the central server holds the
// three branches' delivery orders), 'branch' (only the branch's own server has it: dine-in, takeaway, tables, its tills and closings).
// stage: 'on' works for real today · 'part' some of it works · 'next' waits for its test on the copy. Nothing is 'on' without proof.
const o = (key, group, label, apex, at, stage, note = '') => ({ key, group, label, apex, at, stage, note });
export const OPS = [
  o('order.enter', 'الأوردرات', 'تسجيل أوردرات طلبات والموقع', [41], 'centre', 'on', 'تلقائي من المرصد'),
  o('order.cancel', 'الأوردرات', 'إلغاء أوردر', [31], 'centre', 'part', 'شغال تلقائي لإلغاءات طلبات والموقع في اليوم المفتوح؛ الإلغاء اليدوي والجماعي لسه'),
  o('order.edit', 'الأوردرات', 'تعديل كميات وأصناف الأوردر', [92, 295, 297], 'centre', 'next'),
  o('order.move', 'الأوردرات', 'تحويل أوردر لفرع تاني', [183], 'centre', 'next'),
  o('order.pilot', 'الأوردرات', 'تحميل أو تغيير الطيار', [42, 43], 'centre', 'next'),
  o('order.reorder', 'الأوردرات', 'إعادة الطلب', [157, 281], 'centre', 'next'),
  o('order.customer', 'الأوردرات', 'تعديل بيانات العميل والعنوان', [11, 226], 'centre', 'part', 'المرصد بيكمل الخانات الفاضية بس'),
  o('order.takeaway', 'التيك أواي والصالة', 'التيك أواي', [90, 130, 206, 207], 'branch', 'next'),
  o('table.open', 'التيك أواي والصالة', 'فتح الترابيزات والحجز', [3, 5, 30, 120, 121, 161, 162, 228], 'branch', 'next'),
  o('table.move', 'التيك أواي والصالة', 'نقل وتقسيم الترابيزات', [32, 34, 179], 'branch', 'next'),
  o('table.close', 'التيك أواي والصالة', 'إنهاء الترابيزة والتشيك', [64, 69, 128, 129], 'branch', 'next'),
  o('table.waiter', 'التيك أواي والصالة', 'الويتر وعدد الأفراد والحد الأدنى', [61, 62, 63, 89], 'branch', 'next'),
  o('table.void', 'التيك أواي والصالة', 'حذف صنف من ترابيزة', [38, 44, 124, 201, 202, 213], 'branch', 'next'),
  o('pay.change', 'الفلوس والشيكات', 'تغيير طريقة الدفع', [79], 'centre', 'next', 'الصالة والتيك أواي من سيرفر الفرع'),
  o('pay.officer', 'الفلوس والشيكات', 'أوفيسر', [85], 'centre', 'next'),
  o('pay.hospitality', 'الفلوس والشيكات', 'ضيافة', [86, 227], 'centre', 'next'),
  o('pay.discount', 'الفلوس والشيكات', 'الخصم على الأوردر', [27, 151, 205], 'centre', 'next'),
  o('pay.tax', 'الفلوس والشيكات', 'الخدمة والضريبة والإضافة', [77, 78, 155, 222], 'branch', 'next'),
  o('check.reprint', 'الفلوس والشيكات', 'إعادة طباعة الشيك', [39, 123, 152, 187, 208], 'branch', 'next'),
  o('check.correct', 'الفلوس والشيكات', 'تصحيح شيك بعد قفل الوردية', [197], 'branch', 'next', 'بتصحيح موثق، مش بمسح الأصل'),
  o('menu.price', 'المنيو والأسعار', 'تغيير الأسعار', [235], 'branch', 'next', 'كل سيرفر ليه أسعاره'),
  o('menu.items', 'المنيو والأسعار', 'الأصناف والمجموعات والمنيو', [4, 6, 7, 14, 16, 18, 20, 25, 185], 'branch', 'next'),
  o('menu.combo', 'المنيو والأسعار', 'الكومبو والعروض', [17, 24, 28, 104, 169, 170, 276, 277, 278], 'branch', 'next'),
  o('menu.discounts', 'المنيو والأسعار', 'كروت الخصم والهابي أور وفترات الخصم', [158, 176, 177], 'branch', 'next'),
  o('item.stop', 'المنيو والأسعار', 'إيقاف وتشغيل الأصناف', [239, 274, 286, 357], 'centre', 'part', 'بيتطبق من مقارنة الإتاحة؛ الصالة محتاجة ربط الفرع'),
  o('branch.stop', 'المنيو والأسعار', 'إيقاف الفرع عن الاستقبال', [285], 'centre', 'next'),
  o('area.edit', 'المنيو والأسعار', 'المناطق وفرع كل منطقة', [26, 289, 290, 291, 298], 'centre', 'part', 'قواعد المرصد للعناوين'),
  o('shift.close', 'الورديات والتقفيل', 'قفل الوردية', [70], 'branch', 'next'),
  o('day.close', 'الورديات والتقفيل', 'قفل اليوم', [112], 'branch', 'next'),
  o('day.reopen', 'الورديات والتقفيل', 'فتح يوم مقفول', [141], 'branch', 'next'),
  o('till.balance', 'الورديات والتقفيل', 'عهدة الكاشير والويتر والطيار', [91, 114, 153, 181, 199, 214], 'branch', 'next'),
  o('till.open', 'الورديات والتقفيل', 'فتح الدرج', [118], 'branch', 'next'),
  o('till.expense', 'الورديات والتقفيل', 'المصروفات', [36, 37, 108, 110, 140], 'branch', 'next'),
  o('user.access', 'المستخدمين', 'مستخدمين أبيكس وصلاحياتهم', [1, 22, 23, 29], 'branch', 'next'),
];
export const opOf = key => OPS.find(x => x.key === key) || null;

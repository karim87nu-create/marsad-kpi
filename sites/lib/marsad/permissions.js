// Karim 12-15 («اليوزرات عايزين تحديد صلاحيات لكل يوزر، مش موظفين لوحدهم ومشرفين لوحدهم»): one person, and what he may do is a list of
// permissions. A permission is either a page-group with a view key (`reports`) and an edit key (`reports.edit`, which also lets him see),
// or a single key (`live`, `settings`, `users`). Accounts saved without a permission list keep the old role rules untouched.

export const CATALOG = [
  { key: 'live', group: 'المتابعة', label: 'شاشة الآن واللحظي', single: true },
  { key: 'reports', group: 'التقارير', label: 'تقارير المكالمات والأداء واليوم والاتجاه', edit: 'حفظ التقارير واستيراد أسباب المكالمات' },
  { key: 'roster', group: 'الموظفين', label: 'جدول المواعيد', edit: 'تعديل الجدول واستيراده' },
  { key: 'attendance', group: 'الموظفين', label: 'الحضور والبصمة ونهاية الشيفت', edit: 'قرارات نهاية الشيفت وتحديد مسؤولية المكالمات واستيراد البصمة' },
  { key: 'breaks', group: 'الموظفين', label: 'طلبات البريك', edit: 'الموافقة على طلبات البريك أو رفضها' },
  { key: 'qa', group: 'الموظفين', label: 'تقييم الجودة والمتابعات', edit: 'تسجيل التقييم والمتابعات' },
  { key: 'messages', group: 'الموظفين', label: 'الرسائل للموظفين', edit: 'إرسال رسائل' },
  { key: 'cs', group: 'العمليات', label: 'خدمة العملاء', edit: 'تسجيل الشكاوى والتقييمات' },
  { key: 'ops', group: 'العمليات', label: 'الأوردرات والتحويل والفروع وطلبات والموقع', edit: 'تنفيذ التحويل والإلغاء والتعديل على الفروع' },
  { key: 'settings', group: 'النظام', label: 'الإعدادات والنسخ الاحتياطي والنقل والتيليجرام', single: true },
  { key: 'users', group: 'النظام', label: 'إدارة المستخدمين والصلاحيات', single: true },
];

const ALL = CATALOG.flatMap(c => c.single ? [c.key] : [c.key, c.key + '.edit']);
const VIEWS = CATALOG.filter(c => !c.single).map(c => c.key).concat('live');

export const PRESETS = [
  { id: 'admin', label: 'مدير (كل حاجة)', perms: ALL },
  { id: 'supervisor', label: 'مشرف', perms: ALL.filter(k => k !== 'settings' && k !== 'users') },
  { id: 'viewer', label: 'مشاهدة فقط', perms: VIEWS },
  { id: 'cs', label: 'خدمة العملاء', perms: ['cs', 'cs.edit'] },
  { id: 'agent', label: 'موظف مكالمات (من غير دخول للإدارة)', perms: [] },
];

export const validPerms = list => [...new Set((Array.isArray(list) ? list : []).map(String).filter(k => ALL.includes(k)))];
export const presetPerms = id => PRESETS.find(p => p.id === id)?.perms || null;
export const labelOf = key => { const c = CATALOG.find(x => x.key === String(key).replace(/\.edit$/, '')); return c ? c.label : key; };

// The permission a request needs, by what it touches (first match wins). null = not tied to one page group.
const MAP = [
  [/^\/api\/(live|pulse|missed|now-layout)(\/|$)/, 'live'],
  [/^\/api\/(call-reasons\/(import|setting)|ops-settings|backup|migrate|import-old|system|telegram|data-quality)(\/|$)/, 'settings'],
  [/^\/api\/admin-access(\/|$)/, 'users'],
  [/^\/api\/employees(\/|$)/, 'users'],
  [/^\/api\/(day|daily|trend|kpi|history|agent-day|forecast|insights-day|ivr-drops|link-day|recon-day|customer-story|follow-day|queue-state|unanswered-day|log-gaps|trace-day|trace-raw|arabicss-page|saved-reports|reports|learned|call-reasons|me\/kpi)(\/|$)/, 'reports'],
  [/^\/api\/roster(\/|$)/, 'roster'],
  [/^\/api\/(shifts|call-assignments|attendance|punches)(\/|$)/, 'attendance'],
  [/^\/api\/break-requests(\/|$)/, 'breaks'],
  [/^\/api\/(qa|reviews|exception-reviews)(\/|$)/, 'qa'],
  [/^\/api\/messages(\/|$)/, 'messages'],
  [/^\/api\/cs(\/|$)/, 'cs'],
  [/^\/api\/(orders|transfer|auto-transfer|apex-[a-z]+|couriers|site|talabat|stock|whatsapp|bot|cancels)(\/|$)/, 'ops'],
];
export const permFor = path => { for (const [re, key] of MAP) if (re.test(path)) return key; return null; };

const has = (perms, k) => perms.includes(k);
export function allowed(perms, method, path, level = 'read') {
  if (level === 'self') return true;
  // The employee names list is read by every page (pickers, tables); changing employees is «users».
  if (method === 'GET' && /^\/api\/employees(\/|$)/.test(path)) return true;
  const base = permFor(path);
  if (base) {
    if (CATALOG.find(c => c.key === base)?.single) return has(perms, base);
    return method === 'GET' ? has(perms, base) || has(perms, base + '.edit') : has(perms, base + '.edit');
  }
  if (level === 'write') return perms.some(k => k.endsWith('.edit'));
  if (level === 'admin') return has(perms, 'settings');
  if (level === 'cs' || level === 'csRead') return has(perms, 'cs') || has(perms, 'cs.edit');
  return true;
}

// The role the old page code (canWrite / isAdmin / csOnly) understands.
export function effectiveRole(perms) {
  if (has(perms, 'users') && has(perms, 'settings')) return 'admin';
  const editing = perms.filter(k => k.endsWith('.edit'));
  if (!perms.length || perms.every(k => k === 'cs' || k === 'cs.edit')) return perms.length ? 'cs' : 'viewer';
  return editing.length ? 'supervisor' : 'viewer';
}

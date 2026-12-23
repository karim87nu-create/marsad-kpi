// Karim 12-23 «بدل كلمة انقطاع رصد نتعامل بالسبب الحقيقي»: why an employee's state was not known, said only from what a source
// recorded — the connection state his own page sends with every signal, and Arabicss's own login and break records for his
// extension while his device sent nothing. No source says it → that is what is shown.
export const WHY_AR = {
  link: 'أرابيكس فصل عنده', page: 'شاشة أرابيكس مش مفتوحة عنده', hold: 'مكالمة على الانتظار أو بتتوصّل', stuck: 'شاشة أرابيكس عنده واقفة',
  arBreak: 'بريك على أرابيكس، وجهازه مابعتش إشارة', arOut: 'خارج من أرابيكس', arIn: 'داخل على أرابيكس، وجهازه مابعتش إشارة للمرصد', silent: 'جهازه مابعتش إشارة للمرصد',
};
// One signal that arrived while the state was unknown.
export function whyOfEvent(e) {
  let p = {}; try { p = JSON.parse(e.payload || '{}') || {}; } catch {}
  if (p.sourceConnection === 'disconnected' || p.sourceConnection === 'connecting') return 'link';
  if (p.sourceConnection === 'connected') return p.waitingOrHeld ? 'hold' : 'stuck';
  return 'page';
}
// A silence [from, to] on an extension, against Arabicss's records (read until «readAt»): the one that covers most of it.
export function whyOfSilence(ext, from, to, agents, readAt) {
  const end = Math.min(to, Number(readAt) || 0);
  if (!agents || !(end > from)) return 'silent';
  const cover = list => (list || []).filter(x => String(x.ext) === String(ext)).reduce((n, x) => n + Math.max(0, Math.min(x.to ?? end, end) - Math.max(x.from, from)), 0);
  if (!(agents.sessions || []).some(x => String(x.ext) === String(ext))) return 'silent';
  const span = end - from, brk = Math.min(span, cover(agents.breaks)), inn = Math.min(span, cover(agents.sessions));
  return brk * 2 > span ? 'arBreak' : inn * 2 > span ? 'arIn' : 'arOut';
}

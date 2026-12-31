// Ring evidence is observed, not inferred from whoever holds a shared extension now.
const FRESH_MS = 12000, CLOCK_SKEW_MS = 5000; // same accepted future tolerance as history ingestion
function freshSnapshot(at, now) {
  return Number.isFinite(at) && at <= now + CLOCK_SKEW_MS && now - at < FRESH_MS;
}
function replayRings(samples, states, people, from, step, count) {
  const spans = new Map(), ring = Array(count).fill(null), evidence = Array.from({length: count}, () => new Map());
  for (const s of states) {
    if (!['ready','on_call','break'].includes(s.state) || !s.extension) continue;
    const x = {id:s.employeeId, start:Date.parse(s.startedAt), end:Date.parse(s.endedAt)};
    if (x.start < x.end) (spans.get(String(s.extension)) || spans.set(String(s.extension), []).get(String(s.extension))).push(x);
  }
  for (const r of samples) {
    const i = Math.floor((r.observed_at - from) / step);
    if (i < 0 || i >= count) continue;
    let rows; try { rows = JSON.parse(r.rows); } catch { continue; }
    if (!Array.isArray(rows)) continue;
    for (const x of rows) {
      if (String(x?.[10]).trim() !== 'Ringing' || !/^\d{1,8}$/.test(String(x[1]))) continue;
      const ext = String(x[1]), phone = String(x[9] || '').slice(0,40);
      if (!(ring[i] ||= []).includes(ext)) ring[i].push(ext);
      const ids = [...new Set((spans.get(ext) || []).filter(s => s.start <= r.observed_at && r.observed_at < s.end).map(s => s.id))];
      const employeeId = ids.length === 1 ? ids[0] : null;
      const key = JSON.stringify([ext, phone, employeeId]), list = evidence[i];
      // One entry per observed caller/owner per minute, not simultaneous. Keep response bounded.
      if (list.size < 80 && !list.has(key)) list.set(key, {ext, phone, employeeId, name: employeeId == null ? '' : people.get(employeeId)?.name || '', at: r.observed_at});
    }
  }
  return {ring, ringEvidence:evidence.map(m => m.size ? [...m.values()] : null)};
}
export {freshSnapshot, replayRings};

// Arabicss does not provide a reliable per-call ID in the live report.
// Only continuing, unambiguous rows can inherit an entry time. Raw rows remain untouched.
import { businessDay } from './time.js';
import { parseDuration } from './arabicss.js';

const TOLERANCE = 4000, FROZEN = 20000, GAP = 30000;
const statusOf = row => String(row[10] || '').trim().toLowerCase();
const waitRow = row => /^(on wait|waiting)$/.test(statusOf(row));
const phoneKey = v => String(v || '').replace(/\D/g, '').replace(/^(?:0020|20)(?=1\d{9}$)/, '0');
const keyOf = r => JSON.stringify([String(r[0] || '').trim(), phoneKey(r[9]) || String(r[9] || '').trim()]);
const counts = rows => {
  const m = new Map();
  for (const r of rows) { const k = keyOf(r); m.set(k, (m.get(k) || 0) + 1); }
  return m;
};
const waitOf = row => {
  const seconds = parseDuration(row[8]);
  return Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 7 * 86400 ? seconds : null;
};

function advanceWaitState(previous, previousAt, raw, at) {
  const waiting = raw.filter(waitRow);
  const n = counts(waiting), connected = counts(raw.filter(x => statusOf(x) === 'live call'));
  const past = new Map();
  for (const t of previous) past.set(t.key, past.has(t.key) ? null : t);
  return waiting.map(r => {
    const key = keyOf(r), seconds = waitOf(r), inferred = seconds == null ? null : at - seconds * 1000;
    const earlier = n.get(key) === 1 ? past.get(key) : null;
    const ambiguous = n.get(key) !== 1 || connected.has(key);
    if (!earlier || !Number.isFinite(previousAt) || at < previousAt) {
      return { key, queue: r[0], phone: r[9], enteredAt: inferred, seconds, advancedAt: at,
        uncertain: ambiguous || inferred == null, candidate: null };
    }
    let enteredAt = earlier.enteredAt ?? inferred, advancedAt = earlier.advancedAt, candidate = earlier.candidate;
    let uncertain = earlier.uncertain;
    const fresh = at - previousAt <= GAP;
    const moved = seconds != null && earlier.seconds != null && seconds > earlier.seconds;
    const aligned = inferred != null && enteredAt != null && Math.abs(inferred - enteredAt) <= TOLERANCE;
    if (ambiguous || inferred == null) {
      uncertain = true;
      candidate = null;
    } else if (aligned) {
      if (moved || earlier.seconds == null) { advancedAt = at; uncertain = false; }
      else if (!fresh || at - advancedAt >= FROZEN) uncertain = true;
      candidate = null;
    } else if (fresh && moved && candidate != null && Math.abs(inferred - candidate) <= TOLERANCE) {
      // A reset alone is not a second call. Confirm a new timer only when a second
      // fresh observation advances from the same new start, including genuine redials.
      enteredAt = candidate; advancedAt = at; uncertain = false; candidate = null;
    } else {
      if (!fresh || at - advancedAt >= FROZEN || (seconds != null && earlier.seconds != null && seconds < earlier.seconds)) uncertain = true;
      candidate = inferred >= previousAt - TOLERANCE ? inferred : null;
    }
    return { key, queue: r[0], phone: r[9], enteredAt, seconds, advancedAt, uncertain, candidate };
  });
}

function unpackWaitState(snapshot) {
  if (!snapshot) return [];
  if (snapshot.wait_state) {
    try { const value = JSON.parse(snapshot.wait_state); if (Array.isArray(value)) return value; } catch {}
  }
  // A pre-upgrade screenshot might already contain a stuck row. Do not call it
  // confirmed until the source advances from the same start in a fresh sample.
  return advanceWaitState([], null, JSON.parse(snapshot.rows), snapshot.observed_at)
    .map(x => ({ ...x, uncertain: true }));
}

function waitsForDay(track, at) {
  const day = businessDay(at);
  const present = track.filter(x => x.enteredAt == null || businessDay(x.enteredAt) === day);
  return {
    waiting: present.filter(x => !x.uncertain && x.enteredAt != null),
    uncertain: present.filter(x => x.uncertain || x.enteredAt == null),
  };
}

export { advanceWaitState, unpackWaitState, waitsForDay };

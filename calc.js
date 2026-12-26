// Sanka Golf (phone) – every calculation the app shows.
// No DOM, no network, no hidden clock: "now" always comes in as an argument,
// so the same input gives the same output and the module runs in Node tests.

export const CLUB_ORDER = ['DR', 'W3', 'H4', 'J5', 'J6', 'J7', 'J8', 'J9', 'PW', 'SW', 'PT'];

export const CLUB_NAMES = {
  DR: 'Driver', W3: 'Trä 3', H4: 'Hybrid 4',
  J5: 'Järn 5', J6: 'Järn 6', J7: 'Järn 7', J8: 'Järn 8', J9: 'Järn 9',
  PW: 'Pitching wedge', SW: 'Sandwedge', PT: 'Putter',
};

// "Honest lengths" (CONTRACT.md): range = 15th to 85th percentile (nearest rank),
// typical = median, grey below 15 shots, no range below 3.
export const RANGE_LOW_PCT = 15;
export const RANGE_HIGH_PCT = 85;
export const MIN_SHOTS_FOR_RANGE = 3;
export const MIN_SHOTS_FOR_SOLID = 15;

export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

const MINUS = '\u2212';
const DASH = '\u2013';
const NBSP = '\u00a0';

// ---------- numbers ----------

function isNum(x) {
  return typeof x === 'number' && Number.isFinite(x);
}

function toCount(x) {
  return isNum(x) && x > 0 ? Math.floor(x) : 0;
}

/** Finite numbers of a list, sorted ascending. The input is not changed. */
export function sortedNumbers(values) {
  if (!Array.isArray(values)) return [];
  return values.filter(isNum).sort((a, b) => a - b);
}

/** Median; the mean of the two middle values when the count is even. Null for no values. */
export function median(values) {
  const s = sortedNumbers(values);
  const n = s.length;
  if (n === 0) return null;
  return (s[Math.floor((n - 1) / 2)] + s[Math.floor(n / 2)]) / 2;
}

/** Round half up, the way the watch does it: (a + b + 1) / 2 in whole numbers. */
export function roundHalfUp(x) {
  return isNum(x) ? Math.floor(x + 0.5) : null;
}

/** Percentile by nearest rank: the value at rank ceil(p/100 * n), 1-based. Null for no values. */
export function percentile(values, p) {
  const s = sortedNumbers(values);
  const n = s.length;
  if (n === 0 || !isNum(p)) return null;
  const rank = Math.min(n, Math.max(1, Math.ceil((p / 100) * n)));
  return s[rank - 1];
}

// ---------- clubs: honest lengths ----------

/**
 * One club's lengths as the contract defines them.
 * n        number of measured shots (finite, not negative)
 * hasRange false below 3 shots: then low, high and typical are null
 * solid    true from 15 shots; below that the club is shown grey with "för få slag"
 */
export function honestLength(lens) {
  const s = sortedNumbers(lens).filter((x) => x >= 0);
  const n = s.length;
  if (n < MIN_SHOTS_FOR_RANGE) {
    return { n, hasRange: false, solid: false, low: null, high: null, typical: null };
  }
  return {
    n,
    hasRange: true,
    solid: n >= MIN_SHOTS_FOR_SOLID,
    low: percentile(s, RANGE_LOW_PCT),
    high: percentile(s, RANGE_HIGH_PCT),
    typical: roundHalfUp(median(s)),
  };
}

/** Rows of club_lengths → one entry per club, in bag order (unknown clubs last, by name). */
export function clubTable(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && typeof r.club === 'string')
    .map((r) => ({ club: r.club, name: CLUB_NAMES[r.club] || '', ...honestLength(r.lens) }))
    .filter((c) => c.n > 0);
  return list.sort((a, b) => clubRank(a.club) - clubRank(b.club) || a.club.localeCompare(b.club));
}

export function clubRank(club) {
  const i = CLUB_ORDER.indexOf(club);
  return i < 0 ? CLUB_ORDER.length : i;
}

/** "126–140 m" */
export function formatRange(low, high) {
  if (!isNum(low) || !isNum(high)) return '';
  return `${Math.round(low)}${DASH}${Math.round(high)}${NBSP}m`;
}

/** The contract's sentence: "7 av 10 slag 126–140 m, 23 slag". */
export function clubSentence(c) {
  if (!c) return '';
  const count = `${c.n} slag`;
  if (!c.hasRange) return `${c.club}: för få slag, ${count}`;
  const range = `7 av 10 slag ${formatRange(c.low, c.high)}, ${count}`;
  return c.solid ? `${c.club}: ${range}` : `${c.club}: ${range}, för få slag`;
}

/** Upper end of a shared length axis: the next multiple of `step` at or above the largest value. */
export function axisMax(values, step = 50, floor = 100) {
  const s = sortedNumbers(values);
  const top = s.length ? s[s.length - 1] : 0;
  return Math.max(floor, Math.ceil(top / step) * step);
}

export function axisTicks(max, step = 50) {
  const out = [];
  for (let v = 0; v <= max; v += step) out.push(v);
  return out;
}

/**
 * A shared length axis for the club list: from a round number at or below the
 * shortest range to a round number at or above the longest, with a tick every `step`.
 * (Positions on the axis are compared, not bar lengths, so it need not start at zero.)
 */
export function lengthAxis(lows, highs, step = 50) {
  const lo = sortedNumbers(lows);
  const hi = sortedNumbers(highs);
  if (!lo.length || !hi.length) return { min: 0, max: 2 * step, ticks: axisTicks(2 * step, step) };
  const min = Math.max(0, Math.floor(lo[0] / step) * step);
  let max = Math.ceil(hi[hi.length - 1] / step) * step;
  if (max - min < 2 * step) max = min + 2 * step;
  const ticks = [];
  for (let v = min; v <= max; v += step) ticks.push(v);
  return { min, max, ticks };
}

/** Position on an axis from 0 to max, in percent, kept inside 0–100. */
export function axisPos(value, max) {
  if (!isNum(value) || !isNum(max) || max <= 0) return 0;
  return Math.min(100, Math.max(0, (value / max) * 100));
}

// ---------- rounds ----------

/** 'eagle' (two under or better), 'birdie', 'par', 'bogey', 'double' (two over or worse), 'none'. */
export function holeMark(diff) {
  if (!isNum(diff)) return 'none';
  if (diff <= -2) return 'eagle';
  if (diff === -1) return 'birdie';
  if (diff === 0) return 'par';
  if (diff === 1) return 'bogey';
  return 'double';
}

/**
 * One round, counted on the holes that have been played (shots > 0).
 * toPar is strokes minus par on the played holes only, so a round that stopped
 * after 12 holes is "+9 efter 12 hål", never compared with the par of 18.
 */
export function roundStats(r) {
  const pars = Array.isArray(r && r.pars) ? r.pars : [];
  const shots = Array.isArray(r && r.shots) ? r.shots : [];
  const putts = Array.isArray(r && r.putts) ? r.putts : [];
  let holes = toCount(r && r.holes) || pars.length || 18;
  holes = Math.min(18, Math.max(1, holes));

  const list = [];
  let played = 0, strokes = 0, parPlayed = 0, puttSum = 0, coursePar = 0, parKnown = true;
  for (let i = 0; i < holes; i += 1) {
    const par = toCount(pars[i]) || null;
    const s = toCount(shots[i]);
    const isPlayed = s > 0;
    const p = isPlayed ? toCount(putts[i]) : 0;
    if (par === null) parKnown = false; else coursePar += par;
    const diff = isPlayed && par !== null ? s - par : null;
    if (isPlayed) {
      played += 1;
      strokes += s;
      puttSum += p;
      if (par !== null) parPlayed += par;
    }
    list.push({ n: i + 1, par, shots: isPlayed ? s : null, putts: isPlayed ? p : null, diff, mark: holeMark(diff) });
  }
  const playedParKnown = list.every((x) => x.shots === null || x.par !== null);
  return {
    holes,
    played,
    complete: played === holes,
    strokes,
    putts: puttSum,
    parPlayed,
    coursePar: parKnown ? coursePar : null,
    toPar: played > 0 && playedParKnown ? strokes - parPlayed : null,
    puttsPerHole: played > 0 ? puttSum / played : null,
    list,
  };
}

/** Sums of a run of holes (0-based from, to exclusive) for the "Ut" and "In" columns. */
export function sumHoles(list, from, to) {
  let par = 0, strokes = 0, putts = 0, played = 0, count = 0;
  for (const hole of (Array.isArray(list) ? list : []).slice(from, to)) {
    count += 1;
    if (hole.par !== null) par += hole.par;
    if (hole.shots !== null) {
      played += 1;
      strokes += hole.shots;
      putts += hole.putts || 0;
    }
  }
  return { count, par, strokes, putts, played };
}

/** "+7", "−2", "±0"; "–" when there is nothing to compare. */
export function formatToPar(n) {
  if (!isNum(n)) return DASH;
  if (n > 0) return `+${n}`;
  if (n < 0) return `${MINUS}${Math.abs(n)}`;
  return '±0';
}

/** For screen readers and sentences: "7 över par", "2 under par", "på par". */
export function toParWords(n) {
  if (!isNum(n)) return '';
  if (n > 0) return `${n} över par`;
  if (n < 0) return `${Math.abs(n)} under par`;
  return 'på par';
}

/** Rounds with at least one played hole, newest first (id = unix seconds when the round started). */
export function playedRounds(rounds) {
  return (Array.isArray(rounds) ? rounds : [])
    .filter((r) => r && isNum(Number(r.id)))
    .map((r) => ({ round: r, id: Number(r.id), stats: roundStats(r) }))
    .filter((x) => x.stats.played > 0)
    .sort((a, b) => b.id - a.id);
}

/** The newest round of a list (largest id), with or without strokes. Null for an empty list. */
export function newestRound(rounds) {
  let best = null;
  for (const r of Array.isArray(rounds) ? rounds : []) {
    if (!r || !isNum(Number(r.id))) continue;
    if (best === null || Number(r.id) > Number(best.id)) best = r;
  }
  return best;
}

export const ROUND_ON_MS = 6 * HOUR_MS;

/**
 * Rule 4.3 (contract D5): a round is ON when the newest round has `done` false, at least one
 * of its holes without strokes, and STARTED less than six hours ago. The start is the round's
 * `id` (unix seconds). Exactly six hours is not on. `updated_at` plays no part: it moves at
 * every sync, so an old unfinished round would look "on" for hours after any sync.
 */
export function roundIsOn(rounds, nowMs) {
  const r = newestRound(rounds);
  if (!r || !isNum(nowMs)) return false;
  if (r.done === true || r.done === 1) return false;
  const startedMs = Number(r.id) * 1000;
  if (nowMs - startedMs >= ROUND_ON_MS) return false;
  const stats = roundStats(r);
  return stats.played < stats.holes;
}

// ---------- training ----------

/** One row of table coach → counts that add up. "noSide" are misses marked without a side. */
export function coachStats(c) {
  const good = toCount(c && c.good);
  const miss = toCount(c && c.miss);
  const left = toCount(c && c.left_n);
  const right = toCount(c && c.right_n);
  const total = good + miss;
  return {
    club: c && typeof c.club === 'string' ? c.club : '',
    good, miss, left, right,
    noSide: Math.max(0, miss - left - right),
    total,
    goodShare: total > 0 ? good / total : null,
  };
}

export function coachTable(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map(coachStats)
    .filter((c) => c.club && c.total > 0)
    .sort((a, b) => clubRank(a.club) - clubRank(b.club) || a.club.localeCompare(b.club));
}

/** Tempo ratio: backswing time divided by downswing time. Null unless both are positive. */
export function tempoRatio(backMs, downMs) {
  if (!isNum(backMs) || !isNum(downMs) || backMs <= 0 || downMs <= 0) return null;
  return backMs / downMs;
}

/** Hand speed in km/h from the stored value (tenths of km/h). -1, null or anything else = none. */
export function handSpeedKmh(raw) {
  return isNum(raw) && raw >= 0 ? raw / 10 : null;
}

/**
 * Rows of table swings ([club, back ms, down ms, peak deg/s, hand speed 0.1 km/h or -1, 3D code]),
 * oldest first as stored. Rows without a usable tempo are left out.
 * speed is km/h, or null when the watch had none (-1, or null in older rows).
 */
export function swingList(rows) {
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(row)) continue;
    const ratio = tempoRatio(row[1], row[2]);
    if (ratio === null) continue;
    out.push({ club: typeof row[0] === 'string' ? row[0] : '', back: row[1], down: row[2], ratio, speed: handSpeedKmh(row[4]) });
  }
  return out;
}

/** Typical tempo over a list from swingList: medians, and the span of the ratios. Null when empty. */
export function tempoSummary(list) {
  const rows = Array.isArray(list) ? list : [];
  if (rows.length === 0) return null;
  const ratios = rows.map((x) => x.ratio);
  const sorted = sortedNumbers(ratios);
  return {
    n: rows.length,
    ratio: median(ratios),
    back: median(rows.map((x) => x.back)),
    down: median(rows.map((x) => x.down)),
    minRatio: sorted[0],
    maxRatio: sorted[sorted.length - 1],
  };
}

// ---------- the pairing code ----------

// 12 characters from 23456789ABCDEFGHJKMNPQRSTVWXYZ (no 0, 1, I, L, O, U), shown as XXXX-XXXX-XXXX.
export const CODE_PATTERN = /^[2-9A-HJKMNP-TV-Z]{12}$/;
const CODE_SEPARATORS = /[\s\u2010-\u2015\u2212-]/g;   // spaces and every kind of dash
const CODE_FIELD_MAX = 16;   // one group more than a code, so a too long code stays visible and is refused

/**
 * The 12 characters of a pairing code, or null when the text is not one.
 * Normalising as in the contract: upper case, spaces and "-" removed (other dashes too,
 * which only matters for pasted text).
 */
export function normalizeCode(text) {
  if (typeof text !== 'string') return null;
  const code = text.toUpperCase().replace(CODE_SEPARATORS, '');
  return CODE_PATTERN.test(code) ? code : null;
}

/** "ABCDEFGHJKMN" → "ABCD-EFGH-JKMN" */
export function formatCode(code) {
  const chars = String(code ?? '');
  const groups = [];
  for (let i = 0; i < chars.length; i += 4) groups.push(chars.slice(i, i + 4));
  return groups.join('-');
}

/**
 * What the code field should hold after the user typed or pasted `raw` with the caret at
 * `caret`: capitals, letters and digits only, in groups of four with hyphens between them.
 * No hyphen is added after the last character, so that deleting backwards never gets stuck.
 * Returns the text and where the caret belongs in it.
 */
export function formatCodeInput(raw, caret) {
  const text = String(raw ?? '');
  const at = isNum(caret) ? caret : text.length;
  let kept = '';
  let before = 0;
  for (let i = 0; i < text.length && kept.length < CODE_FIELD_MAX; i += 1) {
    const ch = text[i].toUpperCase();
    if (ch.length !== 1 || !/[A-Z0-9]/.test(ch)) continue;
    kept += ch;
    if (i < at) before += 1;
  }
  return { text: formatCode(kept), caret: before === 0 ? 0 : before + Math.floor((before - 1) / 4) };
}

// ---------- formatting (Swedish) ----------

/** 3.04 → "3,0" */
export function formatDecimal(x, digits = 1) {
  if (!isNum(x)) return DASH;
  return x.toFixed(digits).replace('.', ',').replace('-', MINUS);
}

/** 720 ms → "0,72 s" */
export function formatSeconds(ms) {
  if (!isNum(ms)) return DASH;
  return `${formatDecimal(ms / 1000, 2)}${NBSP}s`;
}

/** 243000 → "243 kB" */
export function formatBytes(n) {
  if (!isNum(n) || n < 0) return DASH;
  if (n < 1000) return `${Math.round(n)}${NBSP}byte`;
  if (n < 1000 * 1000) return `${Math.round(n / 1000)}${NBSP}kB`;
  return `${formatDecimal(n / 1e6, 1)}${NBSP}MB`;
}

export function plural(n, one, many) {
  return `${n}${NBSP}${n === 1 ? one : many}`;
}

// ---------- time ----------

/** Milliseconds from an ISO string, a Date, or unix seconds/milliseconds. Null when unreadable. */
export function toMs(t) {
  if (t === null || t === undefined || t === '') return null;
  if (t instanceof Date) return Number.isFinite(t.getTime()) ? t.getTime() : null;
  if (isNum(t)) return t < 1e11 ? t * 1000 : t; // below year 5138 in seconds
  if (typeof t === 'string') {
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/** How old something is. Stale = more than a day. A clock that is a little off never gives a negative age. */
export function ageInfo(thenMs, nowMs) {
  if (!isNum(thenMs) || !isNum(nowMs)) return null;
  const ms = Math.max(0, nowMs - thenMs);
  return { ms, stale: ms > DAY_MS };
}

/** "nyss", "för 5 minuter sedan", "för 2 timmar sedan", "för 3 dagar sedan" … */
export function formatAgo(ms) {
  if (!isNum(ms)) return '';
  if (ms < MINUTE_MS) return 'nyss';
  if (ms < HOUR_MS) return `för ${plural(Math.floor(ms / MINUTE_MS), 'minut', 'minuter')} sedan`;
  if (ms < 2 * DAY_MS) return `för ${plural(Math.floor(ms / HOUR_MS), 'timme', 'timmar')} sedan`;
  const days = Math.floor(ms / DAY_MS);
  if (days < 60) return `för ${plural(days, 'dag', 'dagar')} sedan`;
  if (days < 730) return `för ${plural(Math.floor(days / 30), 'månad', 'månader')} sedan`;
  return `för ${plural(Math.floor(days / 365), 'år', 'år')} sedan`;
}

function dateParts(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(new Date(ms));
  const get = (type) => (parts.find((p) => p.type === type) || {}).value || '';
  return {
    year: Number(get('year')), month: Number(get('month')), day: Number(get('day')),
    hour: get('hour'), minute: get('minute'), weekday: get('weekday').replace('.', ''),
  };
}

const MONTHS = ['jan', 'feb', 'mars', 'april', 'maj', 'juni', 'juli', 'aug', 'sep', 'okt', 'nov', 'dec'];

function dayNumber(p) {
  return Math.round(Date.UTC(p.year, p.month - 1, p.day) / DAY_MS);
}

/** "i dag", "i går", "tis 22 dec", or "22 dec 2025" for another year. */
export function formatDay(thenMs, nowMs, timeZone) {
  if (!isNum(thenMs) || !isNum(nowMs)) return '';
  const a = dateParts(thenMs, timeZone);
  const b = dateParts(nowMs, timeZone);
  const diff = dayNumber(b) - dayNumber(a);
  if (diff === 0) return 'i dag';
  if (diff === 1) return 'i går';
  const date = `${a.day} ${MONTHS[a.month - 1]}`;
  return a.year === b.year ? `${a.weekday} ${date}` : `${date} ${a.year}`;
}

/** "14:32" */
export function formatClock(ms, timeZone) {
  if (!isNum(ms)) return '';
  const p = dateParts(ms, timeZone);
  return `${p.hour}:${p.minute}`;
}

/** "i dag 14:32", "i går 18:05", "tis 22 dec 18:05" */
export function formatWhen(thenMs, nowMs, timeZone) {
  if (!isNum(thenMs) || !isNum(nowMs)) return '';
  return `${formatDay(thenMs, nowMs, timeZone)} ${formatClock(thenMs, timeZone)}`;
}

// ---------- the read model ----------

export const TABLES = ['devices', 'rounds', 'club_lengths', 'coach', 'swings', 'status', 'ingest_log'];

/** A read model with every table present as an array, whatever came in. */
export function normalizeModel(model) {
  const out = {};
  for (const t of TABLES) out[t] = model && Array.isArray(model[t]) ? model[t] : [];
  return out;
}

function newest(rows, column) {
  let best = null;
  for (const r of rows) {
    const ms = toMs(r && r[column]);
    if (ms !== null && (best === null || ms > best)) best = ms;
  }
  return best;
}

/**
 * The device to show: the asked-for one if it exists, else the one seen last,
 * else the first device id found in any table. Null when there is none.
 */
export function pickDevice(model, preferred) {
  const m = normalizeModel(model);
  const known = new Set();
  for (const t of TABLES) for (const r of m[t]) if (r && typeof r.dev === 'string') known.add(r.dev);
  if (preferred && known.has(preferred)) return preferred;
  const seen = m.devices
    .filter((d) => d && typeof d.dev === 'string')
    .map((d) => ({ dev: d.dev, ms: toMs(d.last_seen) ?? -1 }))
    .sort((a, b) => b.ms - a.ms);
  if (seen.length) return seen[0].dev;
  return known.size ? [...known].sort()[0] : null;
}

/**
 * Everything the pages need for one device.
 * lastSync = the newest moment the server stored something from the watch:
 * ingest_log.received_at and updated_at of the data tables; devices.last_seen
 * only when none of those exist.
 */
export function deviceView(model, dev) {
  const m = normalizeModel(model);
  const mine = (t) => m[t].filter((r) => r && r.dev === dev);
  const device = mine('devices')[0] || null;
  const status = mine('status')[0] || null;
  const swings = mine('swings')[0] || null;
  const rounds = mine('rounds');
  const clubs = mine('club_lengths');
  const coach = mine('coach');
  const log = mine('ingest_log').slice().sort((a, b) => (toMs(b.received_at) ?? 0) - (toMs(a.received_at) ?? 0));

  const stamps = [
    newest(log, 'received_at'),
    newest(rounds, 'updated_at'),
    newest(clubs, 'updated_at'),
    newest(coach, 'updated_at'),
    status ? toMs(status.updated_at) : null,
    swings ? toMs(swings.updated_at) : null,
  ].filter((x) => x !== null);
  let lastSync = stamps.length ? Math.max(...stamps) : null;
  if (lastSync === null && device) lastSync = toMs(device.last_seen);

  return { dev, device, status, swings, rounds, clubs, coach, log, lastSync };
}

/** True when a view holds nothing the watch has sent. */
export function isEmptyView(v) {
  return !v || (v.lastSync === null && !v.status && !v.swings
    && v.rounds.length === 0 && v.clubs.length === 0 && v.coach.length === 0);
}

const KIND_WORDS = {
  round: 'Rond', clubs: 'Klubblängder', coach: 'Markerade slag', swings: 'Svingar', status: 'Batteri och minne',
};
const KIND_ORDER = ['round', 'clubs', 'coach', 'swings', 'status'];

/** From the log: when each kind of message last arrived, in a fixed order. */
export function latestByKind(log) {
  const best = new Map();
  for (const entry of Array.isArray(log) ? log : []) {
    const ms = toMs(entry && entry.received_at);
    if (ms === null || typeof entry.kind !== 'string') continue;
    if (!best.has(entry.kind) || ms > best.get(entry.kind)) best.set(entry.kind, ms);
  }
  const rank = (kind) => (KIND_ORDER.indexOf(kind) < 0 ? KIND_ORDER.length : KIND_ORDER.indexOf(kind));
  return [...best].map(([kind, ms]) => ({ kind, ms })).sort((a, b) => rank(a.kind) - rank(b.kind) || a.kind.localeCompare(b.kind));
}

export function kindWord(kind) {
  return KIND_WORDS[kind] || String(kind || '');
}

// Sanka Golf (phone) – built-in sample data for demo mode.
// Exactly the shape of the read model in CONTRACT.md: one array of rows per table,
// with the tables' own column names. Invented numbers, made the same way every time
// (a seeded generator, no Math.random), with times counted back from "now".

const DEV = '5a17c0de';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

// Course list of the watch app (route index, name, pars) – the ones the samples use.
const ROUTES = {
  0: ['RÖD + VIT', [4, 5, 4, 3, 4, 5, 3, 4, 4, 5, 4, 4, 4, 3, 5, 3, 4, 4]],
  1: ['VIT + RÖD', [5, 4, 4, 4, 3, 5, 3, 4, 4, 4, 5, 4, 3, 4, 5, 3, 4, 4]],
  2: ['RÖD + GUL', [4, 5, 4, 3, 4, 5, 3, 4, 4, 4, 5, 3, 4, 4, 3, 4, 5, 4]],
  6: ['RÖD', [4, 5, 4, 3, 4, 5, 3, 4, 4]],
  9: ['Finspång Gul Blå', [4, 4, 4, 5, 3, 4, 5, 3, 4, 4, 5, 3, 4, 5, 4, 3, 4, 4]],
  11: ['Las Colinas', [4, 4, 5, 4, 3, 4, 3, 4, 4, 3, 5, 4, 4, 3, 5, 4, 3, 5]],
};

function generator(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Roughly bell-shaped around 0, between -1 and 1.
const bell = (rnd) => (rnd() + rnd() + rnd()) / 1.5 - 1;

function pad18(list) {
  return list.concat(Array(18 - list.length).fill(0));
}

function madeRound(rnd, route, playedHoles) {
  const pars = ROUTES[route][1];
  const shots = [];
  const putts = [];
  for (let i = 0; i < playedHoles; i += 1) {
    const x = rnd();
    const over = x < 0.07 ? -1 : x < 0.38 ? 0 : x < 0.78 ? 1 : x < 0.95 ? 2 : 3;
    const s = pars[i] + over;
    const y = rnd();
    const p = Math.min(s - 1, y < 0.24 ? 1 : y < 0.86 ? 2 : 3);
    shots.push(s);
    putts.push(p);
  }
  return { shots: pad18(shots), putts: pad18(putts) };
}

function rounds(now, base, roundOn) {
  const rnd = generator(72);
  const iso = new Date(base).toISOString();
  // [route, days before now, hours offset, holes played or null for all, hand-made scores or null]
  const going = [[1, 0, 1.8, 7, {
    shots: pad18([6, 4, 5, 4, 3, 6, 3]),
    putts: pad18([2, 2, 2, 1, 1, 3, 2]),
  }]];
  const plan = (roundOn ? going : []).concat([
    [0, 1, 4, null, {
      shots: [5, 6, 4, 3, 5, 5, 4, 3, 5, 6, 4, 5, 4, 4, 6, 3, 5, 4],
      putts: [2, 2, 1, 2, 2, 1, 3, 1, 2, 2, 1, 2, 2, 2, 2, 1, 2, 1],
    }],
    [1, 5, 2, null, null],
    [6, 9, 6, null, null],
    [9, 16, 3, null, null],
    [2, 23, 5, 12, null],
    [0, 30, 1, null, null],
    [11, 58, 4, null, null],
    [1, 65, 2, null, null],
    [0, 72, 3, null, null],
  ]);
  return plan.map(([route, days, hours, played, fixed], i) => {
    const [name, pars] = ROUTES[route];
    const start = now - days * DAY - hours * HOUR;
    const id = Math.floor(start / 1000);
    const made = fixed
      ? { shots: fixed.shots.slice(), putts: fixed.putts.slice() }
      : madeRound(rnd, route, played || pars.length);
    const playedHoles = made.shots.filter((s) => s > 0).length;
    return {
      dev: DEV, id, route, name, holes: pars.length, pars: pars.slice(),
      shots: made.shots, putts: made.putts,
      at: Math.min(pars.length - 1, Math.max(0, playedHoles - 1)),
      done: i > 0,
      watch_t: Math.floor(base / 1000) - 40,
      updated_at: iso,
    };
  });
}

function clubLengths(base) {
  const rnd = generator(2026);
  const iso = new Date(base).toISOString();
  // [club, centre in metres, spread, number of shots]
  const bag = [
    ['DR', 204, 16, 23], ['W3', 186, 14, 9], ['H4', 171, 12, 16], ['J5', 159, 10, 2],
    ['J6', 148, 10, 18], ['J7', 134, 9, 23], ['J8', 124, 9, 21], ['J9', 113, 8, 17],
    ['PW', 98, 8, 30], ['SW', 72, 10, 12],
  ];
  return bag.map(([club, centre, spread, n]) => {
    const lens = [];
    for (let i = 0; i < n; i += 1) {
      const thin = rnd() < 0.09 ? 0.74 : 1; // now and then a poor strike
      lens.push(Math.round((centre + bell(rnd) * spread) * thin));
    }
    return { dev: DEV, club, lens, updated_at: iso };
  });
}

function coach(base) {
  const rnd = generator(43);
  const iso = new Date(base).toISOString();
  // [club, good, miss, left, right]
  const marks = [['DR', 9, 8, 2, 5], ['J7', 12, 5, 2, 3], ['J9', 7, 2, 1, 0], ['PW', 14, 3, 1, 1]];
  return marks.map(([club, good, miss, left, right]) => {
    const tags = [];
    for (let i = 0; i < good; i += 1) tags.push(1);
    for (let i = 0; i < left; i += 1) tags.push(3);
    for (let i = 0; i < right; i += 1) tags.push(4);
    for (let i = 0; i < miss - left - right; i += 1) tags.push(2);
    // Mix the order the same way every time, then keep the newest 20.
    for (let i = tags.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rnd() * (i + 1));
      [tags[i], tags[j]] = [tags[j], tags[i]];
    }
    const rows = tags.slice(-20).map((tag) => [
      tag,
      Math.round(740 + bell(rnd) * 90),
      Math.round(250 + bell(rnd) * 30),
      Math.round(900 + bell(rnd) * 120),
      Math.round(100 + bell(rnd) * 20),
      Math.round(42 + bell(rnd) * 10),
      Math.round(45 + bell(rnd) * 10),
      Math.round(50 + bell(rnd) * 10),
    ]);
    return { dev: DEV, club, good, miss, left_n: left, right_n: right, rows, updated_at: iso };
  });
}

function swings(base) {
  const rnd = generator(7);
  const clubs = [].concat(Array(10).fill('PW'), Array(8).fill('DR'), Array(12).fill('J7'));
  const rows = clubs.map((club) => {
    const slow = club === 'DR' ? 60 : club === 'PW' ? -40 : 0;
    const back = Math.round(745 + slow + bell(rnd) * 85);
    const down = Math.round(248 + slow / 6 + bell(rnd) * 26);
    const peak = Math.round(700 + slow * 2 + bell(rnd) * 90);
    const speed = rnd() < 0.8 ? Math.round(880 + slow * 2 + bell(rnd) * 90) : -1;
    return [club, back, down, peak, speed, 0];
  });
  return [{ dev: DEV, rows, updated_at: new Date(base).toISOString() }];
}

function ingestLog(base) {
  const kinds = ['status', 'round', 'clubs', 'coach', 'coach', 'coach', 'coach', 'swings'];
  const sizes = [74, 412, 1180, 655, 701, 388, 690, 1420];
  return kinds.map((kind, i) => ({
    id: 300 + i,
    dev: DEV,
    kind,
    seq: 141 + i,
    watch_t: Math.floor(base / 1000) - 40 + i,
    bytes: sizes[i],
    received_at: new Date(base - (kinds.length - 1 - i) * 2000).toISOString(),
  })).reverse();   // newest first, as sanka-read answers
}

/**
 * The sample read model.
 * variant 'normal'  synced two hours ago
 *         'gammal'  synced four days ago (the amber state)
 *         'tom'     a watch is registered but has never synced (the empty states)
 *         'rond'    a round is on: started 1 h 48 min ago, seven holes played, synced twelve minutes ago
 */
export function demoModel(now = Date.now(), variant = 'normal') {
  const created = new Date(now - 80 * DAY).toISOString();
  if (variant === 'tom') {
    return {
      devices: [{ dev: DEV, name: 'Approach S72', created_at: created, last_seen: null }],
      rounds: [], club_lengths: [], coach: [], swings: [], status: [], ingest_log: [],
    };
  }
  const stale = variant === 'gammal';
  const roundOn = variant === 'rond';
  const base = now - (stale ? 4 * DAY + 3 * HOUR : roundOn ? 12 * 60 * 1000 : 2 * HOUR + 7 * 60 * 1000);
  return {
    devices: [{ dev: DEV, name: 'Approach S72', created_at: created, last_seen: new Date(base).toISOString() }],
    rounds: rounds(stale ? now - 4 * DAY : now, base, roundOn),
    club_lengths: clubLengths(base),
    coach: coach(base),
    swings: swings(base),
    status: [{
      dev: DEV, battery: stale ? 34 : 87, app: '2026-12-26', free_bytes: 243000, rec: 2,
      watch_t: Math.floor(base / 1000) - 41, updated_at: new Date(base - 14000).toISOString(),
    }],
    ingest_log: ingestLog(base),
  };
}

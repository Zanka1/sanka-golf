// Sanka Golf (phone) – pages and navigation. Calculations live in calc.js, the one
// request to the backend in data.js, what is kept on the phone in store.js, sample data
// in demo.js.
//
// Rule 4.3 of golf: this app describes what the watch has recorded. It never gives advice
// (no club suggestion, no "you tend to …"), and while a round is on it holds back lengths
// and training numbers unless the player asks for them. Keep it that way.

import * as config from './config.js';
import * as calc from './calc.js';
import { demoModel } from './demo.js';
import * as backend from './data.js';
import * as store from './store.js';

const APP_VERSION = '1.1';
const REFRESH_AFTER_MS = 60 * 1000;
const SWINGS_SHORT = 8;

const TEXT = {
  pairHelp: 'På klockan: Mer \u2192 Hjälp \u2192 Telefon. Skriv koden som står där.',
  malformed: 'Koden har tolv tecken. Bokstäverna I, L, O och U och siffrorna 0 och 1 finns inte i den.',
  noBackend: 'Appen är inte kopplad till någon server än. Titta på exemplet så länge.',
  preview: 'Det här är ett exempel på sidan. Här kopplas ingenting.',
  roundOn: 'Längder och träning visas efter ronden (Regel\u00a04.3).',
  showAnyway: 'Visa ändå \u2013 sällskapsrond',
  rule: 'Appen är gjord för efter ronden. Under en rond som räknas får du enligt Regel\u00a04.3 inte använda '
    + 'statistik eller råd som bygger på den pågående ronden. Fråga tävlingsledningen om du är osäker.',
};

const PAGES = {
  oversikt: { title: 'Sanka Golf', render: pageOverview },
  ronder: { title: 'Ronder', render: pageRounds },
  klubbor: { title: 'Klubbor', render: pageClubs },
  traning: { title: 'Träning', render: pageTraining },
  mer: { title: 'Mer', render: pageMore },
};

const state = {
  mode: 'start',          // 'start' | 'demo' | 'koppla' | 'app'
  demo: null,             // which sample data: 'normal' | 'gammal' | 'tom' | 'qa' | 'rond'
  configured: backend.isConfigured(config),
  code: null,             // the pairing code (12 characters) while this phone is paired
  model: null,
  view: null,
  fetchedAt: null,        // when the data on screen was fetched from the server (ms)
  lastTry: null,          // when the app last asked the server (ms)
  loading: false,
  trouble: null,          // { kind: 'offline' | 'unexpected', text, detail } – the last fetch failed
  pairing: { value: '', busy: false, message: null, preview: false },
  confirmUnpair: false,
  showDuringRound: false, // "Visa ändå – sällskapsrond": kept in memory only, gone when the app is closed
  offlineReady: false,    // this page is controlled by the service worker
  swError: null,          // why the service worker could not be installed, if it could not
  allSwings: false,
  lastRoute: '',
};

const $ = (id) => document.getElementById(id);
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// ---------- small DOM helpers (text is always set as text, never as HTML) ----------

function add(el, kids) {
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function make(el, props, kids) {
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.setAttribute('class', value);
    else if (key === 'vars') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  return add(el, kids);
}

const h = (tag, props, ...kids) => make(document.createElement(tag), props, kids);
const s = (tag, props, ...kids) => make(document.createElementNS('http://www.w3.org/2000/svg', tag), props, kids);

function icon(name) {
  const paths = {
    warn: ['M12 4.5L21 19.5H3z', 'M12 10.5v4', 'M12 17.2v.2'],
    back: ['M14.5 5.5L8 12l6.5 6.5'],
    open: ['M9.5 5.5L16 12l-6.5 6.5'],
  }[name];
  return s('svg', { viewBox: '0 0 24 24', class: `ico ico-${name}`, 'aria-hidden': 'true' },
    paths.map((d) => s('path', { d })));
}

// ---------- routing ----------

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const page = PAGES[parts[0]] ? parts[0] : 'oversikt';
  return { page, id: parts[1] || null, key: `${page}/${parts[1] || ''}` };
}

function demoParam() {
  const p = new URLSearchParams(location.search).get('demo');
  if (p === null) return null;
  return ['gammal', 'tom', 'qa', 'rond', 'koppla'].includes(p) ? p : 'normal';
}

function setDemoParam(value) {
  const url = new URL(location.href);
  if (value) url.searchParams.set('demo', value === 'normal' ? '1' : value);
  else url.searchParams.delete('demo');
  history.replaceState(null, '', url);
}

// ---------- start, pairing, data ----------

async function start() {
  registerServiceWorker();
  window.addEventListener('hashchange', () => render());
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', () => { if (state.mode === 'app') load(); });
  $('refresh').addEventListener('click', () => load());
  // Keep "för 2 timmar sedan" true while the app stays open (not while something in the page has focus).
  setInterval(() => {
    const busy = $('main').contains(document.activeElement);
    if ((state.mode === 'demo' || state.mode === 'app') && !busy) render({ keepScroll: true });
  }, 60 * 1000);

  const demo = demoParam();
  if (demo === 'koppla') {           // the pairing page, to look at without a backend
    state.mode = 'koppla';
    state.pairing.preview = true;
    render();
    return;
  }
  if (demo || !state.configured) {
    await enterDemo(demo || 'normal');
    return;
  }

  const code = calc.normalizeCode(String(store.read('code') ?? ''));
  if (!code) {
    state.mode = 'koppla';
    render();
    return;
  }
  // Paired: show what was fetched last time at once, then ask for fresh data.
  state.code = code;
  state.mode = 'app';
  const saved = store.read('model');
  if (saved && typeof saved === 'object' && isNum(saved.at) && saved.model) setModel(saved.model, saved.at);
  render();
  await load();
}

function onVisible() {
  if (document.visibilityState !== 'visible' || state.mode !== 'app' || state.loading) return;
  if (!state.lastTry || Date.now() - state.lastTry > REFRESH_AFTER_MS) load();
}

function setModel(model, fetchedAt) {
  state.model = calc.normalizeModel(model);
  const dev = calc.pickDevice(state.model, state.view && state.view.dev);
  state.view = dev ? calc.deviceView(state.model, dev) : null;
  state.fetchedAt = fetchedAt;
}

async function enterDemo(variant) {
  state.mode = 'demo';
  state.demo = variant;
  state.trouble = null;
  let model = null;
  if (variant === 'qa') {
    try {
      const res = await fetch('./demo-qa.json', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      model = await res.json();
    } catch (err) {
      state.demo = 'normal';
    }
  }
  setModel(model || demoModel(Date.now(), state.demo), Date.now());
  render();
}

function leaveDemo() {
  setDemoParam(null);
  location.reload();
}

/** Asks the server for fresh data. On failure the data already on screen stays, with a line that says so. */
async function load() {
  if (state.mode === 'demo') { render({ keepScroll: true }); return; }
  if (state.mode !== 'app' || state.loading || !state.code) return;
  state.loading = true;
  render({ keepScroll: true });
  try {
    const { model } = await backend.fetchModel(config.READ_URL, state.code);
    const at = Date.now();
    setModel(model, at);
    store.write('model', { at, model: state.model });
    state.trouble = null;
  } catch (err) {
    const e = backend.describeError(err);
    if (e.kind === 'bad-code') {
      // The server no longer accepts this phone's code: stop showing data, ask for the code again.
      state.loading = false;
      unpair(e.text);
      return;
    }
    state.trouble = e;
  }
  state.lastTry = Date.now();
  state.loading = false;
  render({ keepScroll: true });
}

function onCodeInput(event) {
  const field = event.target;
  const f = calc.formatCodeInput(field.value, field.selectionStart ?? field.value.length);
  if (f.text !== field.value) {
    field.value = f.text;
    try { field.setSelectionRange(f.caret, f.caret); } catch (err) { /* the caret stays at the end */ }
  }
  state.pairing.value = f.text;
}

async function onPair(event) {
  event.preventDefault();
  const P = state.pairing;
  const field = $('code');
  P.value = calc.formatCodeInput(field ? field.value : P.value).text;
  const code = calc.normalizeCode(P.value);
  if (!code) {
    P.message = TEXT.malformed;
    render();
    return;
  }
  if (P.preview || !state.configured) {
    P.message = P.preview ? TEXT.preview : TEXT.noBackend;
    render();
    return;
  }
  P.busy = true;
  P.message = null;
  render();
  try {
    const { model } = await backend.fetchModel(config.READ_URL, code);
    const at = Date.now();
    state.code = code;
    store.write('code', code);
    setModel(model, at);
    store.write('model', { at, model: state.model });
    state.trouble = null;
    state.lastTry = at;
    state.mode = 'app';
    state.pairing = { value: '', busy: false, message: null, preview: false };
    if (location.hash !== '#/oversikt') history.replaceState(null, '', '#/oversikt');
    render();
    return;
  } catch (err) {
    P.message = backend.describeError(err).text;
  }
  P.busy = false;
  render();
}

/** Forgets the code and everything else the app has stored on this phone, and shows the pairing page. */
function unpair(message = null) {
  store.clearAll();
  state.code = null;
  state.model = null;
  state.view = null;
  state.fetchedAt = null;
  state.lastTry = null;
  state.trouble = null;
  state.confirmUnpair = false;
  state.showDuringRound = false;
  state.allSwings = false;
  state.mode = 'koppla';
  state.pairing = { value: '', busy: false, message, preview: false };
  if (location.hash && location.hash !== '#/oversikt') history.replaceState(null, '', '#/oversikt');
  render();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (location.protocol !== 'https:' && !local) return;
  // Mer → Om states whether this page is controlled by the service worker ("Öppnas utan nät").
  const note = (changed = false) => {
    const ready = !!navigator.serviceWorker.controller;
    if (ready === state.offlineReady && !changed) return;
    state.offlineReady = ready;
    if (parseRoute().page === 'mer' && (state.mode === 'demo' || state.mode === 'app')) render({ keepScroll: true });
  };
  state.offlineReady = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => note());
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(() => note(), (err) => {
      // The app works without it, only not offline. Mer → Om shows the reason.
      state.swError = String((err && err.message) || err).slice(0, 400);
      note(true);
    });
  });
}

// ---------- render ----------

function render(opts = {}) {
  const route = parseRoute();
  const main = $('main');
  const routeChanged = route.key !== state.lastRoute;
  state.lastRoute = route.key;
  const scroll = opts.keepScroll && !routeChanged ? window.scrollY : 0;

  const inApp = state.mode === 'demo' || state.mode === 'app';
  document.body.dataset.mode = state.mode;
  main.dataset.page = inApp ? route.page : 'start';
  renderNotice();

  $('tabs').hidden = !inApp;
  $('refresh').hidden = state.mode !== 'app';
  $('refresh').classList.toggle('busy', state.loading);
  $('refresh').disabled = state.loading;

  if (!inApp) {
    document.body.dataset.section = 'start';
    $('title').textContent = 'Sanka Golf';
    document.title = 'Sanka Golf';
    if (state.mode !== 'koppla') {
      main.replaceChildren(h('p', { class: 'quiet center' }, 'Startar …'));
      return;
    }
    const hadFocus = document.activeElement && document.activeElement.id === 'code';
    main.replaceChildren(...pagePair());
    const field = $('code');
    if (field && !state.pairing.busy && (hadFocus || state.pairing.message)) {
      field.focus();
      try { field.setSelectionRange(field.value.length, field.value.length); } catch (err) { /* fine */ }
    }
    return;
  }

  const page = PAGES[route.page];
  document.body.dataset.section = route.page;
  $('title').textContent = page.title;
  document.title = route.page === 'oversikt' ? 'Sanka Golf' : `${page.title} – Sanka Golf`;
  for (const a of $('tabs').querySelectorAll('a')) {
    if (a.dataset.tab === route.page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }

  const now = Date.now();
  const content = [];
  if (state.view) {
    content.push(page.render(state.view, now, route));
  } else if (state.trouble) {
    // Nothing to show and the server did not give anything: say why, never an empty page.
    content.push(troubleBox());
    if (route.page === 'mer') content.push(pageMore(null, now));
  } else if (state.loading) {
    content.push(h('p', { class: 'quiet center' }, 'Hämtar …'));
  } else {
    content.push(route.page === 'mer'
      ? pageMore(null, now)
      : emptyState('Ingen synk än.', 'Öppna Sanka Golf på klockan och tryck Synka.'));
  }
  main.replaceChildren(...content.flat(Infinity).filter((x) => x instanceof Node));

  if (routeChanged) {
    window.scrollTo(0, 0);
    if (document.activeElement && document.activeElement !== document.body) main.focus({ preventScroll: true });
  } else {
    window.scrollTo(0, scroll);
  }
}

/** The line at the very top: "this is an example", or "no contact, showing what was fetched at …". */
function renderNotice() {
  const box = $('notice');
  box.classList.remove('is-trouble');
  if (state.mode === 'demo') {
    box.hidden = false;
    box.replaceChildren(h('p', null, state.demo === 'qa' ? 'Testdata, inte dina egna slag.' : 'Exempel, inte dina egna slag.'));
    if (state.configured) box.append(h('button', { type: 'button', class: 'text-btn', onclick: leaveDemo }, 'Stäng exemplet'));
    return;
  }
  if (state.mode === 'app' && state.trouble && state.view && isNum(state.fetchedAt)) {
    const when = calc.formatWhen(state.fetchedAt, Date.now());
    const lead = state.trouble.kind === 'offline' ? 'Ingen kontakt.' : state.trouble.text;
    box.hidden = false;
    box.classList.add('is-trouble');
    box.replaceChildren(h('p', { role: 'status' }, icon('warn'), `${lead} Visar det som hämtades ${when}.`));
    return;
  }
  box.hidden = true;
  box.replaceChildren();
}

function troubleBox() {
  const e = state.trouble;
  return h('section', { class: 'alert', role: 'alert' },
    h('p', { class: 'alert-text' }, icon('warn'), e.text),
    state.loading ? null : h('button', { type: 'button', class: 'text-btn', onclick: () => load() }, 'Försök igen'),
    e.detail ? h('p', { class: 'detail' }, `Teknisk orsak: ${e.detail}`) : null);
}

function emptyState(title, text) {
  return h('section', { class: 'empty' },
    h('p', { class: 'empty-title' }, title),
    h('p', { class: 'quiet' }, text));
}

/** The line that keeps every page honest about how fresh it is. */
function syncLine(v, now) {
  if (!v || v.lastSync === null) return null;
  const age = calc.ageInfo(v.lastSync, now);
  return h('p', { class: `sync-line${age.stale ? ' stale' : ''}` },
    age.stale ? icon('warn') : null,
    `Synkad ${calc.formatWhen(v.lastSync, now)}, ${calc.formatAgo(age.ms)}`);
}

/** Rule 4.3 (contract D5): while a round is on, Klubbor and Träning show this instead of numbers. */
function heldBack(v, now) {
  return calc.roundIsOn(v.rounds, now) && !state.showDuringRound;
}

function roundOnNotice() {
  return h('section', { class: 'hold' },
    h('p', { class: 'hold-title' }, 'Rond pågår.'),
    h('p', { class: 'hold-text' }, TEXT.roundOn),
    h('button', { type: 'button', class: 'btn', onclick: () => { state.showDuringRound = true; render(); } }, TEXT.showAnyway));
}

// ---------- Översikt ----------

function pageOverview(v, now) {
  if (calc.isEmptyView(v)) {
    return [emptyState('Ingen synk än.', 'Öppna Sanka Golf på klockan och tryck Synka.')];
  }
  const rounds = calc.playedRounds(v.rounds);
  return [
    statusBlock(v, now),
    rounds.length
      ? [dial(rounds[0], now), roundFigures(rounds, calc.roundIsOn(v.rounds, now))]
      : emptyState('Inga ronder än.', 'Spela en rond med klockan och tryck Synka efteråt.'),
    clubShort(v),
  ];
}

function statusBlock(v, now) {
  const age = calc.ageInfo(v.lastSync, now);
  const battery = v.status && isNum(v.status.battery) ? Math.min(100, Math.max(0, Math.round(v.status.battery))) : null;
  return h('section', { class: `pair status${age && age.stale ? ' is-stale' : ''}`, 'aria-label': 'Synk och batteri' },
    h('div', { class: 'cell' },
      h('p', { class: 'label' }, 'Senast synkad'),
      h('p', { class: 'value' }, v.lastSync !== null ? cap(calc.formatWhen(v.lastSync, now)) : 'Aldrig'),
      age ? h('p', { class: `ago${age.stale ? ' stale' : ''}` }, age.stale ? icon('warn') : null, cap(calc.formatAgo(age.ms))) : null),
    h('div', { class: 'cell' },
      h('p', { class: 'label' }, 'Batteri vid synk'),
      h('p', { class: 'value' }, battery !== null ? `${battery}\u00a0%` : '\u2013'),
      battery !== null
        ? h('div', { class: 'meter', 'aria-hidden': 'true', vars: { '--fill': `${battery}%` } }, h('span'))
        : null),
    age && age.stale
      ? h('p', { class: 'hint' }, 'Mer än ett dygn sedan. Öppna Sanka Golf på klockan och tryck Synka.')
      : null);
}

function ring(stats) {
  const n = stats.holes;
  const size = 320, c = size / 2, r = 150;
  const step = 360 / n;
  const gap = n > 12 ? 5 : 6;
  const point = (deg) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return `${(c + r * Math.cos(rad)).toFixed(2)} ${(c + r * Math.sin(rad)).toFixed(2)}`;
  };
  const arcs = stats.list.map((hole, i) => {
    const a = i * step + gap / 2;
    const b = (i + 1) * step - gap / 2;
    return s('path', { d: `M${point(a)} A${r} ${r} 0 0 1 ${point(b)}`, class: hole.shots !== null ? 'on' : 'off' });
  });
  return s('svg', { viewBox: `0 0 ${size} ${size}`, class: 'ring', 'aria-hidden': 'true' }, arcs);
}

function holesText(stats) {
  return stats.complete ? `${stats.holes} hål` : `${stats.played} av ${stats.holes} hål`;
}

function dial(entry, now) {
  const { round, stats, id } = entry;
  const label = `Senaste ronden: ${round.name || 'Rond'}, ${calc.toParWords(stats.toPar)}, `
    + `${stats.strokes} slag på ${holesText(stats)}. Visa scorekortet.`;
  return h('a', { class: 'dial', href: `#/ronder/${id}`, 'aria-label': label },
    ring(stats),
    h('span', { class: 'dial-in' },
      h('span', { class: 'dial-kicker' }, 'Senaste ronden'),
      h('span', { class: 'dial-name' }, round.name || 'Rond'),
      h('span', { class: 'dial-score' }, calc.formatToPar(stats.toPar)),
      h('span', { class: 'dial-sub' }, `${stats.strokes} slag på ${holesText(stats)}`),
      h('span', { class: 'dial-date' }, cap(calc.formatDay(id * 1000, now)))));
}

function roundFigures(rounds, roundOn) {
  const st = rounds[0].stats;
  return h('section', { class: 'pair figures', 'aria-label': 'Puttar och antal ronder' },
    h('div', { class: 'cell' },
      h('p', { class: 'label' }, 'Puttar'),
      h('p', { class: 'figure' }, st.putts),
      // An average is something worked out from the round: not while that round is on.
      roundOn ? null : h('p', { class: 'quiet' }, `${calc.formatDecimal(st.puttsPerHole, 1)} per hål`)),
    h('a', { class: 'cell', href: '#/ronder' },
      h('p', { class: 'label' }, 'Ronder'),
      h('p', { class: 'figure' }, rounds.length),
      h('p', { class: 'go' }, 'Visa alla', icon('open'))));
}

function clubShort(v) {
  const clubs = calc.clubTable(v.clubs);
  const head = h('div', { class: 'block-head' },
    h('h2', null, 'Klubbor'),
    clubs.length ? h('a', { class: 'go', href: '#/klubbor' }, 'Visa alla', icon('open')) : null);
  if (!clubs.length) {
    return h('section', { class: 'block', 'data-accent': 'amber' }, head,
      h('p', { class: 'quiet' }, 'Inga mätta slag än. Mät slag med Längd på klockan och tryck Synka.'));
  }
  return h('section', { class: 'block', 'data-accent': 'amber' }, head,
    h('p', { class: 'quiet' }, '7 av 10 slag landar inom spannet.'),
    h('ul', { class: 'short' }, clubs.map((c) => h('li', { class: c.solid ? '' : 'few', 'aria-label': calc.clubSentence(c) },
      h('span', { class: 'code' }, c.club),
      h('span', { class: 'range' }, c.hasRange ? calc.formatRange(c.low, c.high) : 'för få slag'),
      h('span', { class: 'count' }, `${c.n} slag`)))));
}

// ---------- Ronder ----------

function pageRounds(v, now, route) {
  const rounds = calc.playedRounds(v.rounds);
  if (route.id) {
    // "#/ronder/senaste" always opens the newest round.
    const entry = route.id === 'senaste' ? rounds[0] : rounds.find((x) => String(x.id) === route.id);
    return entry ? roundDetail(entry, v, now) : [backLink(), emptyState('Ronden finns inte kvar.', 'Gå tillbaka till listan och välj en annan.')];
  }
  if (!rounds.length) {
    return [syncLine(v, now), emptyState('Inga ronder än.', 'Spela en rond med klockan och tryck Synka efteråt.')];
  }
  return [
    syncLine(v, now),
    h('p', { class: 'lead' }, `${calc.plural(rounds.length, 'rond', 'ronder')}, den senaste först.`),
    h('ul', { class: 'rounds' }, rounds.map(({ round, stats, id }) => h('li', null,
      h('a', { href: `#/ronder/${id}`, 'aria-label': `${round.name || 'Rond'}, ${calc.formatDay(id * 1000, now)}, ${calc.toParWords(stats.toPar)}, ${stats.strokes} slag på ${holesText(stats)}` },
        h('span', { class: 'score' }, calc.formatToPar(stats.toPar)),
        h('span', { class: 'what' },
          h('span', { class: 'name' }, round.name || 'Rond'),
          h('span', { class: 'meta' }, `${cap(calc.formatDay(id * 1000, now))}, ${holesText(stats)}, ${stats.strokes} slag`)),
        icon('open'))))),
  ];
}

function backLink() {
  return h('a', { class: 'back-link', href: '#/ronder' }, icon('back'), 'Alla ronder');
}

function roundDetail(entry, v, now) {
  const { round, stats, id } = entry;
  const out = [
    backLink(),
    h('h2', { class: 'round-name' }, round.name || 'Rond'),
    h('p', { class: 'quiet' }, `Startad ${calc.formatWhen(id * 1000, now)}`),
    h('section', { class: 'trio', 'aria-label': 'Resultat' },
      h('div', { class: 'cell' }, h('p', { class: 'figure' }, calc.formatToPar(stats.toPar)), h('p', { class: 'label' }, 'Mot par')),
      h('div', { class: 'cell' }, h('p', { class: 'figure' }, stats.strokes), h('p', { class: 'label' }, 'Slag')),
      h('div', { class: 'cell' }, h('p', { class: 'figure' }, stats.putts), h('p', { class: 'label' }, 'Puttar'))),
  ];
  if (!stats.complete) {
    out.push(h('p', { class: 'quiet' }, `${stats.played} av ${stats.holes} hål har slag. Resultatet mot par gäller de hålen.`));
  }
  out.push(scoreTable(stats, 0, Math.min(9, stats.holes), 'Ut'));
  if (stats.holes > 9) out.push(scoreTable(stats, 9, stats.holes, 'In'));
  out.push(
    h('p', { class: 'legend' },
      h('span', null, h('i', { class: 'mark mark-birdie', 'aria-hidden': 'true' }), 'under par'),
      h('span', null, h('i', { class: 'mark mark-bogey', 'aria-hidden': 'true' }), 'över par'),
      h('span', null, h('i', { class: 'mark mark-double', 'aria-hidden': 'true' }), 'dubbel ram: två eller fler')),
    stats.coursePar !== null ? h('p', { class: 'quiet' }, `Banans par är ${stats.coursePar}.`) : null,
    syncLine(v, now));
  return out;
}

const MARK_WORDS = { eagle: 'två eller fler under par', birdie: 'ett under par', par: 'par', bogey: 'ett över par', double: 'två eller fler över par' };

function scoreTable(stats, from, to, sumLabel) {
  const holes = stats.list.slice(from, to);
  const sum = calc.sumHoles(stats.list, from, to);
  const dash = '\u2013';
  const row = (label, cells, total, cls) => h('tr', { role: 'row', class: cls },
    h('th', { role: 'rowheader', scope: 'row' }, label), cells, total);
  return h('table', { class: 'card', role: 'table', 'aria-label': `${sumLabel}: hål ${from + 1} till ${to}`, vars: { '--n': String(holes.length) } },
    h('tbody', { role: 'rowgroup' },
      h('tr', { role: 'row', class: 'r-hole' },
        h('th', { role: 'columnheader', scope: 'col' }, 'Hål'),
        holes.map((x) => h('th', { role: 'columnheader', scope: 'col' }, x.n)),
        h('th', { role: 'columnheader', scope: 'col', class: 'sum' }, sumLabel)),
      row('Par', holes.map((x) => h('td', { role: 'cell' }, x.par ?? dash)), h('td', { role: 'cell', class: 'sum' }, sum.par || dash), 'r-par'),
      row('Slag', holes.map((x) => h('td', { role: 'cell' },
        x.shots === null
          ? dash
          : h('span', { class: `mark mark-${x.mark}`, title: MARK_WORDS[x.mark] || null }, x.shots,
            MARK_WORDS[x.mark] && x.mark !== 'par' ? h('span', { class: 'sr' }, `, ${MARK_WORDS[x.mark]}`) : null))),
      h('td', { role: 'cell', class: 'sum' }, sum.played ? sum.strokes : dash), 'r-shots'),
      row('Puttar', holes.map((x) => h('td', { role: 'cell' }, x.putts ?? dash)), h('td', { role: 'cell', class: 'sum' }, sum.played ? sum.putts : dash), 'r-putts')));
}

// ---------- Klubbor ----------

function pageClubs(v, now) {
  if (heldBack(v, now)) return [roundOnNotice()];
  const clubs = calc.clubTable(v.clubs);
  if (!clubs.length) {
    return [syncLine(v, now), emptyState('Inga mätta slag än.', 'Mät slag med Längd på klockan och tryck Synka.')];
  }
  const ranged = clubs.filter((c) => c.hasRange);
  const axis = calc.lengthAxis(ranged.map((c) => c.low), ranged.map((c) => c.high));
  const at = (metres) => `${calc.axisPos(metres - axis.min, axis.max - axis.min)}%`;
  const grid = () => axis.ticks.map((t) => h('i', { class: 'tick', vars: { '--x': at(t) } }));
  const anyFew = clubs.some((c) => !c.solid);
  return [
    syncLine(v, now),
    h('p', { class: 'lead' }, '7 av 10 slag landar inom spannet. Det vita strecket är det typiska slaget. Skalan är i meter.'),
    ranged.length
      ? h('div', { class: 'scale', 'aria-hidden': 'true' },
        axis.ticks.map((t) => h('span', { vars: { '--x': at(t) } }, t)))
      : null,
    h('ul', { class: 'clubs' }, clubs.map((c) => h('li', { class: `club${c.solid ? '' : ' few'}${c.hasRange ? '' : ' none'}`, 'aria-label': `${calc.clubSentence(c)}${c.hasRange ? `, typiskt ${c.typical} m` : ''}` },
      h('div', { class: 'club-head' },
        h('span', { class: 'code' }, c.club),
        h('span', { class: 'name' }, c.name),
        h('span', { class: 'count' }, `${c.n} slag`)),
      h('div', { class: 'club-line' },
        h('span', { class: 'range' }, c.hasRange ? calc.formatRange(c.low, c.high) : 'För få slag'),
        c.hasRange ? h('span', { class: 'typ' }, c.solid ? `typiskt ${c.typical}\u00a0m` : 'för få slag') : null),
      c.hasRange
        ? h('div', { class: 'axis', 'aria-hidden': 'true' },
          h('i', { class: 'track' }), grid(),
          h('i', { class: 'span', vars: { '--a': at(c.low), '--b': at(c.high) } }),
          h('i', { class: 'mid', vars: { '--m': at(c.typical) } }))
        : null))),
    anyFew ? h('p', { class: 'quiet foot' }, 'Grå klubbor har färre än 15 mätta slag. Med färre än 3 visas inget spann.') : null,
  ];
}

// ---------- Träning ----------

function pageTraining(v, now) {
  if (heldBack(v, now)) return [roundOnNotice()];
  const coach = calc.coachTable(v.coach);
  const swings = calc.swingList(v.swings && v.swings.rows).reverse(); // newest first
  if (!coach.length && !swings.length) {
    return [syncLine(v, now), emptyState('Ingen träning än.', 'Mät svingar och markera slag med Träna på klockan och tryck Synka.')];
  }
  const out = [syncLine(v, now)];

  if (coach.length) {
    out.push(h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h2', null, 'Markerade slag')),
      h('p', { class: 'key' },
        h('span', null, h('i', { class: 'sw good', 'aria-hidden': 'true' }), 'bra'),
        h('span', null, h('i', { class: 'sw miss', 'aria-hidden': 'true' }), 'miss')),
      h('ul', { class: 'coach' }, coach.map((c) => {
        const sides = [];
        if (c.left) sides.push(`${c.left} vänster`);
        if (c.right) sides.push(`${c.right} höger`);
        if (c.noSide) sides.push(`${c.noSide} utan sida`);
        return h('li', null,
          h('div', { class: 'club-head' },
            h('span', { class: 'code' }, c.club),
            h('span', { class: 'name' }, calc.CLUB_NAMES[c.club] || ''),
            h('span', { class: 'count' }, `${c.total} slag`)),
          h('div', { class: 'split', 'aria-hidden': 'true', vars: { '--good': String(c.good), '--miss': String(c.miss) } },
            c.good ? h('i', { class: 'good' }) : null, c.miss ? h('i', { class: 'miss' }) : null),
          h('p', { class: 'tally' }, h('b', null, c.good), ' bra', h('b', null, c.miss), ' miss'),
          c.miss ? h('p', { class: 'quiet' }, `Missar: ${sides.join(', ')}`) : null);
      }))));
  }

  if (swings.length) {
    const sum = calc.tempoSummary(swings);
    const shown = state.allSwings ? swings : swings.slice(0, SWINGS_SHORT);
    const longest = Math.max(...swings.map((x) => x.back + x.down));
    const max = Math.ceil(longest / 250) * 250;
    const ratio = calc.formatDecimal(sum.ratio, 1);
    out.push(h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h2', null, 'Tempo')),
      h('p', { class: 'tempo' }, h('span', { class: 'figure' }, ratio), h('span', { class: 'tempo-unit' }, 'till 1')),
      h('p', { class: 'quiet' }, `Baksvingen tar ${ratio} gånger så lång tid som nedsvingen. Typiskt för de ${calc.plural(sum.n, 'senaste svingen', 'senaste svingarna')}.`),
      h('p', { class: 'key' },
        h('span', null, h('i', { class: 'sw sw-backswing', 'aria-hidden': 'true' }), 'baksving'),
        h('span', null, h('i', { class: 'sw sw-downswing', 'aria-hidden': 'true' }), 'nedsving')),
      h('ul', { class: 'swings' }, shown.map((x) => h('li', { 'aria-label': `${x.club}: baksving ${calc.formatSeconds(x.back)}, nedsving ${calc.formatSeconds(x.down)}, tempo ${calc.formatDecimal(x.ratio, 1)} till 1` },
        h('span', { class: 'code' }, x.club),
        h('span', { class: 'times' }, `${calc.formatSeconds(x.back)} + ${calc.formatSeconds(x.down)}`),
        h('span', { class: 'ratio' }, calc.formatDecimal(x.ratio, 1)),
        h('span', { class: 'bars', 'aria-hidden': 'true' },
          h('i', { class: 'backswing', vars: { '--w': `${(x.back / max) * 100}%` } }),
          h('i', { class: 'downswing', vars: { '--w': `${(x.down / max) * 100}%` } }))))),
      swings.length > SWINGS_SHORT
        ? h('button', { type: 'button', class: 'text-btn', 'aria-expanded': String(state.allSwings), onclick: () => { state.allSwings = !state.allSwings; render({ keepScroll: true }); } },
          state.allSwings ? 'Visa färre' : `Visa alla ${swings.length}`)
        : null));
  }
  return out;
}

// ---------- Mer ----------

function row(label, value) {
  return h('div', { class: 'row' }, h('dt', null, label), h('dd', null, value));
}

function pageMore(v, now) {
  const out = [];
  const paired = state.mode === 'app';

  // The watch: in place of an account, the app is paired with one watch.
  const watch = [];
  if (!paired) {
    watch.push(h('p', null, state.demo === 'qa' ? 'Du ser testdata.' : 'Du ser ett exempel med påhittade slag.'));
    watch.push(state.configured
      ? h('button', { type: 'button', class: 'btn', onclick: leaveDemo }, 'Stäng exemplet')
      : h('p', { class: 'quiet' }, 'Appen är inte kopplad till någon server än.'));
  }
  if (v) {
    const d = v.device || {};
    const st = v.status || {};
    const seen = calc.toMs(d.last_seen);
    const name = d.name ? `${d.name} ` : '';
    watch.push(h('p', { class: paired ? 'paired' : 'quiet' }, `${paired ? 'Kopplad till klockan' : 'Exemplets klocka:'} ${name}(${v.dev})`));
    const rows = [
      row('Sågs senast', seen !== null ? `${cap(calc.formatWhen(seen, now))}, ${calc.formatAgo(Math.max(0, now - seen))}` : 'Aldrig'),
    ];
    if (v.status) {
      if (isNum(st.battery)) rows.push(row('Batteri vid synk', `${Math.round(st.battery)}\u00a0%`));
      if (st.app) rows.push(row('Klockans app byggd', String(st.app)));
      if (isNum(st.free_bytes)) rows.push(row('Ledigt minne på klockan', calc.formatBytes(st.free_bytes)));
      if (isNum(st.rec)) rows.push(row('Inspelningar sedan appen startade', String(st.rec)));
    }
    if (paired && isNum(state.fetchedAt)) rows.push(row('Hämtat till telefonen', cap(calc.formatWhen(state.fetchedAt, now))));
    watch.push(h('dl', { class: 'rows' }, rows));
  } else if (paired) {
    watch.push(h('p', { class: 'paired' }, 'Kopplad till en klocka. Inget har hämtats än.'));
  }
  if (paired) {
    watch.push(state.confirmUnpair
      ? h('div', { class: 'confirm', role: 'group', 'aria-label': 'Koppla från' },
        h('p', null, 'Koden och allt som appen har sparat på telefonen tas bort. För att koppla igen behövs koden från klockan.'),
        h('button', { type: 'button', class: 'btn', id: 'unpair-yes', onclick: () => unpair() }, 'Koppla från'),
        h('button', { type: 'button', class: 'text-btn', onclick: () => { state.confirmUnpair = false; render({ keepScroll: true }); } }, 'Avbryt'))
      : h('button', { type: 'button', class: 'btn', id: 'unpair', onclick: () => { state.confirmUnpair = true; render({ keepScroll: true }); } }, 'Koppla från'));
  }
  out.push(h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', null, 'Klockan')), watch));

  if (v && v.log.length) {
    out.push(h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h2', null, 'Senast mottaget')),
      h('dl', { class: 'rows' }, calc.latestByKind(v.log).map((entry) => row(
        calc.kindWord(entry.kind), cap(calc.formatWhen(entry.ms, now)))))));
  }

  // About
  const offline = !('serviceWorker' in navigator)
    ? 'nej (webbläsaren kan inte det)'
    : state.offlineReady ? 'ja' : 'inte än (öppna appen en gång till)';
  out.push(h('section', { class: 'block' },
    h('div', { class: 'block-head' }, h('h2', null, 'Om appen')),
    h('p', null, 'Sanka Golf på telefonen visar det klockan har synkat: ronder, klubblängder och träning. Den ändrar ingenting på klockan.'),
    h('p', { class: 'quiet' }, 'Appen beskriver det som har hänt. Den ger inga råd om spelet.'),
    h('p', { class: 'rule' }, TEXT.rule),
    h('p', { id: 'offline-line' }, `Öppnas utan nät: ${offline}`),
    state.swError && !state.offlineReady ? h('p', { class: 'detail' }, `Teknisk orsak: ${state.swError}`) : null,
    h('dl', { class: 'rows' }, row('Version', APP_VERSION))));
  return out;
}

// ---------- Koppla klockan ----------

function pagePair() {
  const P = state.pairing;
  const flag = s('svg', { viewBox: '0 0 28 28', class: 'setup-mark', 'aria-hidden': 'true' },
    s('path', { d: 'M10 22.5V4' }), s('path', { class: 'fill', d: 'M10 4l11.5 4.2L10 12.4z' }),
    s('ellipse', { cx: '10', cy: '22.5', rx: '7', ry: '2.4' }));
  const message = P.message ? h('p', { class: 'form-msg', id: 'pair-msg', role: 'alert' }, P.message) : null;
  const field = h('input', {
    id: 'code', name: 'code', class: 'code-input', type: 'text',
    inputmode: 'text', autocapitalize: 'characters', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false',
    enterkeyhint: 'go', placeholder: 'XXXX-XXXX-XXXX', value: P.value || null,
    'aria-describedby': message ? 'pair-help pair-msg' : 'pair-help', oninput: onCodeInput,
  });
  field.value = P.value || '';
  return [h('section', { class: 'setup' }, flag,
    h('h2', null, 'Koppla klockan'),
    h('p', { class: 'quiet', id: 'pair-help' }, TEXT.pairHelp),
    h('form', { onsubmit: onPair, novalidate: true },
      h('label', { for: 'code' }, 'Kod från klockan'),
      field,
      message,
      h('button', { type: 'submit', class: 'btn primary', disabled: P.busy }, P.busy ? 'Kopplar …' : 'Koppla')),
    h('button', { type: 'button', class: 'text-btn', onclick: () => { setDemoParam('normal'); enterDemo('normal'); } }, 'Visa exempel'))];
}

start();

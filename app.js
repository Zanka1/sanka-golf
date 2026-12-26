// Sanka Golf (phone) – pages and navigation. Calculations live in calc.js,
// backend access in data.js, sample data in demo.js.
//
// Rule 4.3 of golf: this app describes what the watch has recorded. It never
// gives advice (no club suggestion, no "you tend to …"). Keep it that way.

import * as config from './config.js';
import * as calc from './calc.js';
import { demoModel } from './demo.js';
import * as backend from './data.js';

const APP_VERSION = '1.0';
const REFRESH_AFTER_MS = 60 * 1000;
const SWINGS_SHORT = 8;
const SLOW_START_MS = 4000;

const PAGES = {
  oversikt: { title: 'Sanka Golf', render: pageOverview },
  ronder: { title: 'Ronder', render: pageRounds },
  klubbor: { title: 'Klubbor', render: pageClubs },
  traning: { title: 'Träning', render: pageTraining },
  mer: { title: 'Mer', render: pageMore },
};

const state = {
  mode: 'start',          // 'start' | 'demo' | 'login' | 'app'
  demo: null,             // which sample data: 'normal' | 'gammal' | 'tom' | 'qa'
  configured: backend.isConfigured(config),
  client: null,
  session: null,
  model: null,
  view: null,
  loading: false,
  error: null,            // { text, detail, kind }
  loadedAt: null,
  login: { step: 'email', email: '', busy: false, message: null },
  allSwings: false,
  resuming: false,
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
  return ['gammal', 'tom', 'qa', 'login'].includes(p) ? p : 'normal';
}

function setDemoParam(value) {
  const url = new URL(location.href);
  if (value) url.searchParams.set('demo', value === 'normal' ? '1' : value);
  else url.searchParams.delete('demo');
  history.replaceState(null, '', url);
}

// ---------- start, data, login ----------

async function start() {
  registerServiceWorker();
  window.addEventListener('hashchange', () => render());
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', () => { if (state.mode === 'app') retry(); });
  $('refresh').addEventListener('click', () => retry());
  // Keep "för 2 timmar sedan" true while the app stays open (not while something in the page has focus).
  setInterval(() => {
    const busy = $('main').contains(document.activeElement);
    if ((state.mode === 'demo' || state.mode === 'app') && !busy) render({ keepScroll: true });
  }, 60 * 1000);

  const demo = demoParam();
  if (demo === 'login') {            // lets the login page be looked at without a backend
    state.mode = 'login';
    render();
    return;
  }
  if (demo || !state.configured) {
    await enterDemo(demo || 'normal');
    return;
  }
  await resume();
}

/** Finds the saved login (if any) and loads the data; otherwise shows the login page. */
async function resume() {
  if (state.resuming) return;
  state.resuming = true;
  state.error = null;
  // A saved login that has run out is renewed over the network, and without network
  // that can take half a minute to give up. Say what is going on instead of "Startar …".
  const slow = setTimeout(() => {
    state.mode = 'app';
    state.error = { kind: 'offline', text: 'Ingen kontakt med servern än. Appen försöker fortfarande.', detail: '' };
    render();
  }, SLOW_START_MS);
  try {
    if (!state.client) {
      state.client = await backend.connect(config);
      state.client.auth.onAuthStateChange((event, session) => {
        // Never call the client from inside this callback; just note the change.
        setTimeout(() => onAuthChange(event, session), 0);
      });
    }
    state.session = await backend.currentSession(state.client);
    state.error = null;
  } catch (err) {
    const e = backend.describeError(err);
    if (e.kind === 'offline') {
      // No network is not the same as logged out: say so, and let the user try again.
      clearTimeout(slow);
      state.resuming = false;
      state.mode = 'app';
      state.error = e;
      render();
      return;
    }
    state.error = null;
    state.login.message = e.text;
  }
  clearTimeout(slow);
  state.resuming = false;
  if (state.session) {
    state.mode = 'app';
    render();
    await load();
  } else {
    state.mode = 'login';
    render();
  }
}

function retry() {
  return state.session ? load() : resume();
}

function onAuthChange(event, session) {
  if (event === 'SIGNED_OUT' && state.mode === 'app') {
    state.session = null;
    state.model = null;
    state.view = null;
    state.mode = 'login';
    state.login = { step: 'email', email: '', busy: false, message: null };
    render();
  } else if (session) {
    state.session = session;
  }
}

function onVisible() {
  if (document.visibilityState !== 'visible' || state.mode !== 'app' || state.loading) return;
  if (!state.loadedAt || Date.now() - state.loadedAt > REFRESH_AFTER_MS) retry();
}

function setModel(model) {
  state.model = calc.normalizeModel(model);
  const dev = calc.pickDevice(state.model, state.view && state.view.dev);
  state.view = dev ? calc.deviceView(state.model, dev) : null;
  state.loadedAt = Date.now();
}

async function enterDemo(variant) {
  state.mode = 'demo';
  state.demo = variant;
  state.error = null;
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
  setModel(model || demoModel(Date.now(), state.demo));
  render();
}

function leaveDemo() {
  setDemoParam(null);
  location.reload();
}

async function load() {
  if (state.mode === 'demo') { render({ keepScroll: true }); return; }
  if (state.mode !== 'app' || state.loading) return;
  if (!state.client || !state.session) { await resume(); return; }
  state.loading = true;
  render({ keepScroll: true });
  try {
    setModel(await backend.fetchModel(state.client));
    state.error = null;
  } catch (err) {
    state.error = backend.describeError(err);
    if (state.error.kind === 'session') {
      state.loading = false;
      try { await backend.signOut(state.client); } catch (e) { /* already out */ }
      state.mode = 'login';
      state.login.message = state.error.text;
      state.error = null;
      render();
      return;
    }
  }
  state.loading = false;
  render({ keepScroll: true });
}

async function onSendCode(event) {
  event.preventDefault();
  const email = String(new FormData(event.target).get('email') || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    state.login.message = 'Skriv din e-postadress, till exempel namn@exempel.se.';
    state.login.email = email;
    render();
    return;
  }
  state.login.email = email;
  await sendCode();
}

async function sendCode() {
  if (!state.client) {
    state.login.message = state.configured
      ? 'Ingen kontakt med servern. Kontrollera nätet och försök igen.'
      : 'Appen är inte kopplad till någon server än, så det går inte att logga in. Titta på exemplet så länge.';
    render();
    if (state.configured) tryConnect();
    return;
  }
  state.login.busy = true;
  state.login.message = null;
  render();
  try {
    await backend.sendCode(state.client, state.login.email, config.ALLOW_SIGNUP);
    state.login.step = 'code';
  } catch (err) {
    state.login.message = backend.describeError(err).text;
  }
  state.login.busy = false;
  render();
}

async function tryConnect() {
  try { state.client = await backend.connect(config); } catch (err) { /* stays null; the message is already shown */ }
}

async function onVerify(event) {
  event.preventDefault();
  const token = String(new FormData(event.target).get('code') || '').replace(/\D/g, '');
  if (token.length < 6) {
    state.login.message = 'Koden har minst sex siffror.';
    render();
    return;
  }
  if (!state.client) {
    state.login.message = 'Ingen kontakt med servern. Kontrollera nätet och försök igen.';
    render();
    return;
  }
  state.login.busy = true;
  state.login.message = null;
  render();
  try {
    const session = await backend.verifyCode(state.client, state.login.email, token);
    if (!session) throw new Error('otp_expired');
    state.session = session;
    state.mode = 'app';
    state.login = { step: 'email', email: '', busy: false, message: null };
    location.hash = '#/oversikt';
    render();
    await load();
    return;
  } catch (err) {
    state.login.message = backend.describeError(err).text;
  }
  state.login.busy = false;
  render();
}

async function onSignOut() {
  try { await backend.signOut(state.client); } catch (err) { /* the session is dropped below anyway */ }
  state.session = null;
  state.model = null;
  state.view = null;
  state.error = null;
  state.mode = 'login';
  state.login = { step: 'email', email: '', busy: false, message: null };
  render();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (location.protocol !== 'https:' && !local) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* the app works without it, only not offline */ });
  });
}

// ---------- render ----------

function render(opts = {}) {
  const route = parseRoute();
  const main = $('main');
  const routeChanged = route.key !== state.lastRoute;
  state.lastRoute = route.key;
  const scroll = opts.keepScroll && !routeChanged ? window.scrollY : 0;

  document.body.dataset.mode = state.mode;
  main.dataset.page = state.mode === 'demo' || state.mode === 'app' ? route.page : 'start';
  renderNotice();

  const inApp = state.mode === 'demo' || state.mode === 'app';
  $('tabs').hidden = !inApp;
  $('refresh').hidden = state.mode !== 'app';
  $('refresh').classList.toggle('busy', state.loading);
  $('refresh').disabled = state.loading;
  $('top-left').replaceChildren();

  if (!inApp) {
    document.body.dataset.section = 'start';
    $('title').textContent = 'Sanka Golf';
    document.title = 'Sanka Golf';
    main.replaceChildren(...(state.mode === 'login' ? pageLogin() : [h('p', { class: 'quiet center' }, 'Startar …')]));
    if (state.mode === 'login' && state.login.step === 'code' && !state.login.busy) {
      const code = $('code');
      if (code && document.activeElement !== code) code.focus();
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
  if (state.error) content.push(errorBox());
  if (state.view) {
    content.push(...page.render(state.view, now, route));
  } else if (state.loading && !state.model) {
    content.push(h('p', { class: 'quiet center' }, 'Hämtar …'));
  } else if (!state.error) {
    content.push(route.page === 'mer'
      ? pageMore(null, now)
      : emptyState('Ingen klocka är kopplad än.', 'När klockan har kopplats till kontot och synkat första gången visas allt här.'));
  } else if (route.page === 'mer') {
    content.push(pageMore(null, now));
  }
  main.replaceChildren(...content.flat(Infinity).filter((x) => x instanceof Node));

  if (routeChanged) {
    window.scrollTo(0, 0);
    if (opts.focus !== false && document.activeElement && document.activeElement !== document.body) {
      main.focus({ preventScroll: true });
    }
  } else {
    window.scrollTo(0, scroll);
  }
}

function renderNotice() {
  const box = $('notice');
  if (state.mode !== 'demo') { box.hidden = true; box.replaceChildren(); return; }
  box.hidden = false;
  const text = state.demo === 'qa' ? 'Testdata, inte dina egna slag.' : 'Exempel, inte dina egna slag.';
  box.replaceChildren(h('p', null, text));
  if (state.configured) box.append(h('button', { type: 'button', class: 'text-btn', onclick: leaveDemo }, 'Logga in'));
}

function errorBox() {
  const e = state.error;
  const had = state.view && state.loadedAt;
  return h('section', { class: 'alert', role: 'alert' },
    h('p', { class: 'alert-text' }, icon('warn'), e.text),
    had ? h('p', { class: 'quiet' }, `Det du ser hämtades ${calc.formatWhen(state.loadedAt, Date.now())}.`) : null,
    state.resuming ? null : h('button', { type: 'button', class: 'text-btn', onclick: () => retry() }, 'Försök igen'),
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

// ---------- Översikt ----------

function pageOverview(v, now) {
  if (calc.isEmptyView(v)) {
    return [emptyState('Ingen synk än.', 'Öppna Sanka Golf på klockan och tryck Synka.')];
  }
  const rounds = calc.playedRounds(v.rounds);
  return [
    statusBlock(v, now),
    rounds.length
      ? [dial(rounds[0], now), roundFigures(rounds)]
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

function roundFigures(rounds) {
  const st = rounds[0].stats;
  return h('section', { class: 'pair figures', 'aria-label': 'Puttar och antal ronder' },
    h('div', { class: 'cell' },
      h('p', { class: 'label' }, 'Puttar'),
      h('p', { class: 'figure' }, st.putts),
      h('p', { class: 'quiet' }, `${calc.formatDecimal(st.puttsPerHole, 1)} per hål`)),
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

  // Account
  const account = [];
  if (state.mode === 'demo') {
    account.push(h('p', null, state.demo === 'qa' ? 'Du ser testdata.' : 'Du ser ett exempel med påhittade slag.'));
    account.push(state.configured
      ? h('button', { type: 'button', class: 'btn', onclick: leaveDemo }, 'Logga in')
      : h('p', { class: 'quiet' }, 'Appen är inte kopplad till någon server än, så det går inte att logga in.'));
  } else {
    const email = state.session && state.session.user && state.session.user.email;
    account.push(h('dl', { class: 'rows' }, row('Inloggad som', email || 'okänd')));
    account.push(h('button', { type: 'button', class: 'btn', onclick: onSignOut }, 'Logga ut'));
  }
  out.push(h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', null, 'Konto')), account));

  // The watch
  if (v) {
    const d = v.device || {};
    const st = v.status || {};
    const seen = calc.toMs(d.last_seen);
    const rows = [
      row('Namn', d.name || 'Klocka'),
      row('Klockans id', v.dev),
      row('Sågs senast', seen !== null ? `${cap(calc.formatWhen(seen, now))}, ${calc.formatAgo(Math.max(0, now - seen))}` : 'Aldrig'),
    ];
    if (v.status) {
      if (isNum(st.battery)) rows.push(row('Batteri vid synk', `${Math.round(st.battery)}\u00a0%`));
      if (st.app) rows.push(row('Appens version på klockan', String(st.app)));
      if (isNum(st.free_bytes)) rows.push(row('Ledigt minne på klockan', calc.formatBytes(st.free_bytes)));
      if (isNum(st.rec)) rows.push(row('Inspelningar på klockan', String(st.rec)));
    }
    out.push(h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', null, 'Klockan')), h('dl', { class: 'rows' }, rows)));

    if (v.log.length) {
      out.push(h('section', { class: 'block' },
        h('div', { class: 'block-head' }, h('h2', null, 'Senast mottaget')),
        h('dl', { class: 'rows' }, calc.latestByKind(v.log).map((entry) => row(
          calc.kindWord(entry.kind), `${cap(calc.formatWhen(entry.ms, now))}`)))));
    }
  } else if (state.mode === 'app' && !state.loading) {
    out.push(h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', null, 'Klockan')),
      h('p', { class: 'quiet' }, 'Ingen klocka är kopplad till det här kontot än.')));
  }

  // About
  out.push(h('section', { class: 'block' },
    h('div', { class: 'block-head' }, h('h2', null, 'Om appen')),
    h('p', null, 'Sanka Golf på telefonen visar det klockan har synkat: ronder, klubblängder och träning. Den ändrar ingenting på klockan.'),
    h('p', { class: 'quiet' }, 'Appen beskriver det som har hänt. Den ger inga råd om spelet.'),
    h('dl', { class: 'rows' }, row('Version', APP_VERSION))));
  return out;
}

// ---------- Logga in ----------

function pageLogin() {
  const L = state.login;
  const flag = s('svg', { viewBox: '0 0 28 28', class: 'login-mark', 'aria-hidden': 'true' },
    s('path', { d: 'M10 22.5V4' }), s('path', { class: 'fill', d: 'M10 4l11.5 4.2L10 12.4z' }),
    s('ellipse', { cx: '10', cy: '22.5', rx: '7', ry: '2.4' }));
  const message = L.message ? h('p', { class: 'form-msg', role: 'alert' }, L.message) : null;
  const example = h('button', { type: 'button', class: 'text-btn', onclick: () => { setDemoParam('normal'); enterDemo('normal'); } }, 'Visa exempel');

  if (L.step === 'code') {
    return [h('section', { class: 'login' }, flag,
      h('h2', null, 'Skriv in koden'),
      h('p', { class: 'quiet' }, `Vi har skickat en kod till ${L.email}. Det kan ta någon minut.`),
      h('form', { onsubmit: onVerify, novalidate: true },
        h('label', { for: 'code' }, 'Kod från e-posten'),
        h('input', { id: 'code', name: 'code', class: 'code-input', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9 ]*', maxlength: '12', required: true, autofocus: true, 'aria-describedby': message ? 'login-msg' : null }),
        message ? make(message, { id: 'login-msg' }, []) : null,
        h('button', { type: 'submit', class: 'btn primary', disabled: L.busy }, L.busy ? 'Loggar in …' : 'Logga in')),
      h('button', { type: 'button', class: 'text-btn', disabled: L.busy, onclick: () => sendCode() }, 'Skicka en ny kod'),
      h('button', { type: 'button', class: 'text-btn', onclick: () => { state.login = { step: 'email', email: L.email, busy: false, message: null }; render(); } }, 'Byt e-postadress'))];
  }

  return [h('section', { class: 'login' }, flag,
    h('h2', null, 'Logga in'),
    h('p', { class: 'quiet' }, 'Skriv din ', h('span', { class: 'nb' }, 'e-postadress'), '. Du får en kod med ', h('span', { class: 'nb' }, 'e-post'), ' och skriver in den här.'),
    h('form', { onsubmit: onSendCode, novalidate: true },
      h('label', { for: 'email' }, 'E-postadress'),
      h('input', { id: 'email', name: 'email', type: 'email', inputmode: 'email', autocomplete: 'email', autocapitalize: 'none', spellcheck: 'false', required: true, value: L.email || null, 'aria-describedby': message ? 'login-msg' : null }),
      message ? make(message, { id: 'login-msg' }, []) : null,
      h('button', { type: 'submit', class: 'btn primary', disabled: L.busy }, L.busy ? 'Skickar …' : 'Skicka kod')),
    example)];
}

start();

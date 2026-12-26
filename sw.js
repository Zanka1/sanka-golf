// Sanka Golf (phone) – service worker: the app's own files work offline.
//
// It only ever answers requests for the files listed in SHELL, on this origin.
// Everything else – in particular every request for data (sanka-read) – goes
// straight to the network and is never stored here.
//
// Every path is relative to this file, so the site works at a domain root and in a
// subfolder (GitHub Pages: https://<user>.github.io/sanka-golf/) alike.
//
// Online, the files are fetched fresh (so a new deploy shows up without any
// version number to bump); the stored copy is used when the network fails or is slow.

const CACHE = 'sanka-golf-shell-2';
const WAIT_MS = 3500;

const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './calc.js',
  './data.js',
  './store.js',
  './demo.js',
  './config.js',
  './manifest.webmanifest',
  './fonts/archivo-latin-wdth-normal.woff2',
  './fonts/archivo-extra-wdth-normal.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
];

const SHELL_URLS = new Set(SHELL.map((path) => new URL(path, self.registration.scope).href));

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map((path) =>
        fetch(new Request(path, { cache: 'reload' }))
          .then((res) => (res.ok ? cache.put(path, res) : null))
          .catch(() => null))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sanka-golf-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function shellKey(request) {
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;   // the data address and anything else: not ours
  url.search = '';
  url.hash = '';
  if (SHELL_URLS.has(url.href)) return url.href;
  // Opening the app (also with ?demo=1) is the same page.
  if (request.mode === 'navigate' && url.href.startsWith(self.registration.scope)) {
    return new URL('./index.html', self.registration.scope).href;
  }
  return null;
}

self.addEventListener('fetch', (event) => {
  const key = shellKey(event.request);
  if (!key) return;   // not handled: the browser does its normal thing, nothing is stored

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const stored = await cache.match(key);
    const fresh = fetch(key, { cache: 'no-cache' }).then((res) => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    });
    if (!stored) return fresh;
    fresh.catch(() => null);   // a failure is handled below; no unhandled rejection
    const slow = new Promise((resolve) => { setTimeout(() => resolve(null), WAIT_MS); });
    const res = await Promise.race([fresh.catch(() => null), slow]);
    return res && res.ok ? res : stored;
  })());
});

// Sanka Golf (phone) – the only file that talks to the backend (contract v1.1, section C).
//
// One request: POST READ_URL with the header x-sanka-view (the pairing code the watch
// shows). The answer holds the whole read model of the one watch the code belongs to.
// The app never writes, never logs in, and never talks to any other address.

import { TABLES } from './calc.js';

const PLACEHOLDER = /YOUR-|[<>]|^\s*$/i;
const TIMEOUT_MS = 15000;
const PROBE_TIMEOUT_MS = 5000;

/** True when config.js holds a real address (not the placeholder). */
export function isConfigured(cfg) {
  const url = String((cfg && cfg.READ_URL) || '');
  return /^https:\/\/[^\s/]+\/\S*$/.test(url) && !PLACEHOLDER.test(url);
}

/** kind: 'bad-code' | 'unexpected' | 'offline' */
export class ReadError extends Error {
  constructor(kind, detail = '') {
    super(`sanka-read: ${kind}${detail ? ` (${detail})` : ''}`);
    this.name = 'ReadError';
    this.kind = kind;
    this.detail = detail;
  }
}

export const TEXTS = {
  'bad-code': 'Koden stämmer inte. Jämför med klockan.',
  unexpected: 'Servern svarar inte som väntat. Försök igen om en stund.',
  offline: 'Ingen kontakt med servern. Kontrollera nätet och försök igen.',
};

/** What to tell the user, in Swedish, when the read failed. */
export function describeError(err) {
  const kind = err instanceof ReadError ? err.kind : 'unexpected';
  return { kind, text: TEXTS[kind], detail: String((err && (err.detail || err.message)) || '').slice(0, 200) };
}

function isModel(model) {
  return !!model && typeof model === 'object' && !Array.isArray(model)
    && TABLES.every((table) => Array.isArray(model[table]));
}

function withTimeout(ms) {
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), ms);
  return { signal: control.signal, done: () => clearTimeout(timer) };
}

async function ask(fetchFn, readUrl, code, timeoutMs) {
  const t = withTimeout(timeoutMs);
  try {
    const res = await fetchFn(readUrl, {
      method: 'POST',
      headers: { 'x-sanka-view': code },
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: t.signal,
    });
    let body = null;
    try {
      body = JSON.parse(await res.text());
    } catch (err) {
      body = null;   // not JSON at all, for example an HTML page
    }
    return { status: res.status, body };
  } finally {
    t.done();
  }
}

/**
 * Does anything answer at the address? Asked without the code and in "no-cors" mode, where
 * the browser lets the request through but shows us nothing of the answer. It resolves when
 * some server answered, whatever it said, and fails when nothing did.
 */
async function somethingAnswers(fetchFn, readUrl) {
  const t = withTimeout(PROBE_TIMEOUT_MS);
  try {
    await fetchFn(readUrl, {
      method: 'POST', mode: 'no-cors', cache: 'no-store', credentials: 'omit',
      referrerPolicy: 'no-referrer', signal: t.signal,
    });
    return true;
  } catch (err) {
    return false;
  } finally {
    t.done();
  }
}

function judge(answer) {
  const { status, body } = answer;
  if (status === 200 && body && body.ok === true && isModel(body.model)) {
    return { model: body.model, serverTime: typeof body.t === 'number' ? body.t : null };
  }
  if (status === 401 && body && body.ok === false && body.err === 'bad-code') {
    throw new ReadError('bad-code', '401 bad-code');
  }
  // 405, 500, a paused project's page, a proxy's error page, JSON of another shape …
  const word = body && typeof body.err === 'string' ? body.err : 'not the expected JSON';
  throw new ReadError('unexpected', `${status} ${word}`.slice(0, 80));
}

/**
 * Fetches the read model: { model: { devices: [...], rounds: [...], … }, serverTime }.
 * Throws a ReadError:
 *   'bad-code'    the server does not know the code (401 bad-code)
 *   'unexpected'  a server answers, but not as sanka-read does (405, 500, a paused project,
 *                 an answer the browser hides because it lacks the access-control headers)
 *   'offline'     nothing answers: no network, or the request took too long
 *
 * opts.fetch, opts.online and opts.timeoutMs exist for the tests.
 */
export async function fetchModel(readUrl, code, opts = {}) {
  const fetchFn = opts.fetch || globalThis.fetch.bind(globalThis);
  const online = opts.online ?? (typeof navigator === 'undefined' || navigator.onLine !== false);
  const timeoutMs = opts.timeoutMs || TIMEOUT_MS;
  if (!online) throw new ReadError('offline', 'the phone says it is offline');

  let answer;
  try {
    answer = await ask(fetchFn, readUrl, code, timeoutMs);
  } catch (first) {
    // The request did not come through. No network at all, or a server whose answer the
    // browser will not show us? Ask once more in a way that tells the two apart.
    if (!(await somethingAnswers(fetchFn, readUrl))) {
      throw new ReadError('offline', String((first && first.message) || first).slice(0, 120));
    }
    try {
      answer = await ask(fetchFn, readUrl, code, timeoutMs);   // it may have been a short gap
    } catch (second) {
      throw new ReadError('unexpected', 'the server answers, but not to this request');
    }
  }
  return judge(answer);
}

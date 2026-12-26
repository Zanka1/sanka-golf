// Sanka Golf (phone) – the only file that talks to the backend.
// Reads the read model of CONTRACT.md with the logged-in user's session (row level
// security decides what comes back). Never writes. Login is an e-mail one-time code.

import { TABLES } from './calc.js';

const PLACEHOLDER = /YOUR-|^\s*$/i;

/** True when config.js holds real values (not the placeholders). */
export function isConfigured(cfg) {
  const url = String((cfg && cfg.SUPABASE_URL) || '');
  const key = String((cfg && cfg.SUPABASE_PUBLISHABLE_KEY) || '');
  return /^https:\/\/[^\s/]+$/.test(url) && !PLACEHOLDER.test(url) && key.length >= 20 && !PLACEHOLDER.test(key);
}

let loading = null;

function loadVendor() {
  if (globalThis.supabase && globalThis.supabase.createClient) return Promise.resolve();
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = './vendor/supabase.js';
      s.onload = () => (globalThis.supabase && globalThis.supabase.createClient
        ? resolve()
        : reject(new Error('vendor/supabase.js did not define supabase.createClient')));
      s.onerror = () => { loading = null; reject(new Error('vendor/supabase.js could not be loaded')); };
      document.head.append(s);
    });
  }
  return loading;
}

/** A Supabase client. The library is a local file and is only loaded when a backend is used. */
export async function connect(cfg) {
  await loadVendor();
  return globalThis.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false, // login is a typed code, never a link
      storageKey: 'sanka-golf-auth',
    },
  });
}

// Columns are listed one by one: devices.key_hash must never be asked for,
// and "select *" would fail if the column is closed to the app.
const SELECT = {
  devices: 'dev,name,created_at,last_seen',
  rounds: 'dev,id,route,name,holes,pars,shots,putts,at,done,watch_t,updated_at',
  club_lengths: 'dev,club,lens,updated_at',
  coach: 'dev,club,good,miss,left_n,right_n,rows,updated_at',
  swings: 'dev,rows,updated_at',
  status: 'dev,battery,app,free_bytes,rec,watch_t,updated_at',
  ingest_log: 'id,dev,kind,seq,watch_t,bytes,received_at',
};

const MAX_ROUNDS = 300;
const MAX_LOG = 20;

/** The whole read model: { devices: [...], rounds: [...], … }. Throws on the first table that fails. */
export async function fetchModel(client) {
  const query = (table) => {
    let q = client.from(table).select(SELECT[table]);
    if (table === 'rounds') q = q.order('id', { ascending: false }).limit(MAX_ROUNDS);
    if (table === 'ingest_log') q = q.order('received_at', { ascending: false }).limit(MAX_LOG);
    return q;
  };
  const results = await Promise.all(TABLES.map((t) => query(t)));
  const model = {};
  results.forEach((res, i) => {
    if (res.error) {
      const err = new Error(`${TABLES[i]}: ${res.error.message || res.error.code || 'fel'}`);
      err.cause = res.error;
      err.status = res.status;
      throw err;
    }
    model[TABLES[i]] = Array.isArray(res.data) ? res.data : [];
  });
  return model;
}

export async function currentSession(client) {
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session || null;
}

/** Sends the one-time code by e-mail. */
export async function sendCode(client, email, allowSignup) {
  const { error } = await client.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: allowSignup === true },
  });
  if (error) throw error;
}

/** Trades the typed code for a session. */
export async function verifyCode(client, email, token) {
  const { data, error } = await client.auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw error;
  return data.session || null;
}

export async function signOut(client) {
  // "local": end the session on this phone only.
  const { error } = await client.auth.signOut({ scope: 'local' });
  if (error) throw error;
}

/**
 * What to tell the user, in Swedish, when something from the backend failed.
 * kind: 'offline' | 'wait' | 'code' | 'email' | 'session' | 'other'
 */
export function describeError(err) {
  const msg = String((err && err.message) || err || '');
  const code = String((err && (err.code || (err.cause && err.cause.code))) || '');
  const status = Number((err && (err.status || (err.cause && err.cause.status))) || 0);
  const detail = [code, msg].filter(Boolean).join(' – ').slice(0, 200);
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { kind: 'offline', text: 'Telefonen har ingen anslutning till nätet just nu.', detail };
  }
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg) || (err && err.name === 'AuthRetryableFetchError')) {
    return { kind: 'offline', text: 'Ingen kontakt med servern. Kontrollera nätet och försök igen.', detail };
  }
  if (status === 429 || /rate.?limit|security purposes|only request this after/i.test(`${code} ${msg}`)) {
    return { kind: 'wait', text: 'Vänta en minut innan du ber om en ny kod.', detail };
  }
  if (/otp_expired|expired|invalid.*(token|otp)|token.*invalid/i.test(`${code} ${msg}`)) {
    return { kind: 'code', text: 'Koden stämmer inte eller har gått ut. Be om en ny kod.', detail };
  }
  if (/signup|not allowed|otp_disabled|user_not_found|email.*invalid|invalid.*email|validation_failed/i.test(`${code} ${msg}`)) {
    return { kind: 'email', text: 'Det gick inte att skicka någon kod till den adressen. Kontrollera stavningen.', detail };
  }
  if (status === 401 || /jwt|PGRST301|session/i.test(`${code} ${msg}`)) {
    return { kind: 'session', text: 'Inloggningen gäller inte längre. Logga in igen.', detail };
  }
  return { kind: 'other', text: 'Det gick inte att hämta data.', detail };
}

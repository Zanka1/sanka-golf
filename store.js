// Sanka Golf (phone) – the little the app keeps on the phone: the pairing code and the
// last fetched data with its fetch time (contract D2 and D4).
//
// Everything goes through localStorage inside try/catch. If the phone refuses storage
// (private mode, full, switched off) the values live in memory instead, so the app still
// works for as long as it is open.

const PREFIX = 'sanka-golf.';
const memory = new Map();

function box() {
  try {
    return globalThis.localStorage || null;
  } catch (err) {
    return null;   // some browsers throw on the mere access
  }
}

/** The stored value for `key`, or null. Never throws. */
export function read(key) {
  try {
    const store = box();
    const text = store ? store.getItem(PREFIX + key) : null;
    if (text !== null && text !== undefined) return JSON.parse(text);
  } catch (err) {
    // unreadable or not JSON: fall through to what this session has in memory
  }
  return memory.has(key) ? memory.get(key) : null;
}

/** Stores `value`. Returns true when it reached localStorage, false when it only lives in memory. */
export function write(key, value) {
  memory.set(key, value);
  try {
    const store = box();
    if (!store) return false;
    store.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch (err) {
    return false;
  }
}

/** Removes everything this app has stored (also keys from an earlier version of it). Never throws. */
export function clearAll() {
  memory.clear();
  try {
    const store = box();
    if (!store) return;
    const mine = [];
    for (let i = 0; i < store.length; i += 1) {
      const name = store.key(i);
      if (typeof name === 'string' && name.startsWith('sanka-golf')) mine.push(name);
    }
    for (const name of mine) store.removeItem(name);
  } catch (err) {
    // nothing more can be done; memory is already empty
  }
}

/** The names of everything this app has in localStorage (for "what is stored" checks). */
export function storedKeys() {
  const out = [];
  try {
    const store = box();
    if (!store) return out;
    for (let i = 0; i < store.length; i += 1) {
      const name = store.key(i);
      if (typeof name === 'string' && name.startsWith('sanka-golf')) out.push(name);
    }
  } catch (err) {
    // none readable
  }
  return out;
}

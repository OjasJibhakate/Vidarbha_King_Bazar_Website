const DEFAULT_TTL = 60 * 1000;
const MAX_ENTRIES = 200;

const store = new Map();

function get(key) {
  const hit = store.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    store.delete(key);
    return null;
  }
  return hit.value;
}

function set(key, value, ttl) {
  if (store.size >= MAX_ENTRIES) {
    const oldest = store.keys().next();
    if (!oldest.done) store.delete(oldest.value);
  }
  store.set(key, { value, expires: Date.now() + (ttl || DEFAULT_TTL) });
}

function clear() {
  store.clear();
}

module.exports = { get, set, clear, DEFAULT_TTL };

// Tiny IndexedDB wrapper. Everything stays on this device.
const NAME = 'vektor', VERSION = 1;
let dbp;
function open() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('rides', { keyPath: 'id' });
      db.createObjectStore('vehicles', { keyPath: 'id' });
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const run = (store, mode, fn) => open().then(db => new Promise((res, rej) => {
  const tx = db.transaction(store, mode), out = fn(tx.objectStore(store));
  tx.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
  tx.onerror = () => rej(tx.error);
}));
export const all = s => run(s, 'readonly', st => st.getAll());
export const get = (s, k) => run(s, 'readonly', st => st.get(k));
export const put = (s, v) => run(s, 'readwrite', st => st.put(v));
export const del = (s, k) => run(s, 'readwrite', st => st.delete(k));
export const clear = s => run(s, 'readwrite', st => st.clear());
export const getMeta = async (key, fallback) => (await get('meta', key))?.value ?? fallback;
export const setMeta = (key, value) => put('meta', { key, value });
export async function persist() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}

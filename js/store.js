// 휴대폰 안 저장소(IndexedDB). 여기에는 잠긴 데이터와 잠긴 열쇠만 들어간다.
const DB = 'gagyebu';
const ST = 'kv';
let dbp = null;

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const db = () => dbp || (dbp = open());

function run(mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const tx = d.transaction(ST, mode);
    const req = fn(tx.objectStore(ST));
    tx.oncomplete = () => res(req && req.result);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  }));
}

export const get = k => run('readonly', s => s.get(k));
export const set = (k, v) => run('readwrite', s => s.put(v, k));
export const del = k => run('readwrite', s => s.delete(k));
export const clearAll = () => run('readwrite', s => s.clear());

export async function persist() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (e) { /* 무시 */ }
  return false;
}

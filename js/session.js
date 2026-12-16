// 잠금·잠금해제·저장·백업. 데이터 열쇠는 잠금이 풀린 동안 메모리에만 있다.
import * as kv from './store.js';
import * as C from './crypto.js';

export const S = { dek: null, meta: null, state: null };
const PIN_DAYS = 7;
const PIN_MAX_FAILS = 5;

export const readMeta = () => kv.get('meta');
export async function hasVault() { return !!(await kv.get('meta')); }

export async function createVault(password, seed) {
  const dek = await C.newDek();
  const code = C.newRecoveryCode();
  const meta = {
    v: 1,
    pw: await C.wrapWith(dek, password, C.PW_ITER),
    rc: await C.wrapWith(dek, C.normCode(code), C.RC_ITER),
    createdAt: Date.now(),
  };
  await kv.set('meta', meta);
  S.dek = dek; S.meta = meta; S.state = seed;
  await save();
  kv.persist();
  return code;
}

async function loadWith(dek, meta) {
  const box = await kv.get('data');
  S.state = box ? await C.decryptJSON(dek, box) : null;
  S.dek = dek; S.meta = meta;
}

export async function unlockPassword(pw) {
  const meta = await kv.get('meta');
  const dek = await C.unwrapWith(meta.pw, pw);
  if (meta.pin) { meta.pin.setAt = Date.now(); meta.pin.fails = 0; await kv.set('meta', meta); }
  await loadWith(dek, meta);
}

export const pinUsable = meta => !!(meta && meta.pin && Date.now() - meta.pin.setAt < PIN_DAYS * 864e5);

export async function unlockPin(pin) {
  const meta = await kv.get('meta');
  if (!pinUsable(meta)) throw new Error('PIN_EXPIRED');
  try {
    const dek = await C.unwrapWith(meta.pin, pin);
    meta.pin.fails = 0;
    await kv.set('meta', meta);
    await loadWith(dek, meta);
  } catch (e) {
    meta.pin.fails = (meta.pin.fails || 0) + 1;
    const left = PIN_MAX_FAILS - meta.pin.fails;
    if (left <= 0) delete meta.pin;
    await kv.set('meta', meta);
    const err = new Error('PIN_WRONG');
    err.left = Math.max(0, left);
    throw err;
  }
}

// 비밀번호를 잊었을 때: 복구 코드로 데이터 열쇠를 꺼내 새 비밀번호로 다시 잠근다. 복구 코드는 그대로.
export async function resetWithRecovery(code, newPw) {
  const meta = await kv.get('meta');
  const dek = await C.unwrapWith(meta.rc, C.normCode(code));
  meta.pw = await C.wrapWith(dek, newPw, C.PW_ITER);
  delete meta.pin;
  await kv.set('meta', meta);
  await loadWith(dek, meta);
}

export async function verifyPassword(pw) {
  try { await C.unwrapWith(S.meta.pw, pw); return true; } catch (e) { return false; }
}
export async function changePassword(newPw) {
  S.meta.pw = await C.wrapWith(S.dek, newPw, C.PW_ITER);
  delete S.meta.pin;
  await kv.set('meta', S.meta);
}
export async function setPin(pin) {
  S.meta.pin = { ...(await C.wrapWith(S.dek, pin, C.PW_ITER)), setAt: Date.now(), fails: 0 };
  await kv.set('meta', S.meta);
}
export async function clearPin() {
  delete S.meta.pin;
  await kv.set('meta', S.meta);
}

let chain = Promise.resolve();
export function save() {
  const dek = S.dek, state = S.state;
  if (!dek || !state) return chain;
  state.savedAt = Date.now();
  chain = chain.then(async () => kv.set('data', await C.encryptJSON(dek, state))).catch(e => { console.error(e); });
  return chain;
}

export function lock() { S.dek = null; S.state = null; }

// 백업 파일: 잠긴 데이터 + 잠긴 열쇠(비밀번호용·복구 코드용). PIN은 넣지 않는다.
export async function exportBackup() {
  await chain;
  return {
    app: 'gagyebu-backup', v: 1, exportedAt: new Date().toISOString(),
    pw: S.meta.pw, rc: S.meta.rc, box: await C.encryptJSON(S.dek, S.state),
  };
}

export function isBackup(obj) {
  return obj && obj.app === 'gagyebu-backup' && obj.pw && obj.rc && obj.box;
}

// secret: 백업 당시 비밀번호 또는 복구 코드
export async function restoreBackup(obj, secret, useRecovery) {
  const dek = useRecovery ? await C.unwrapWith(obj.rc, C.normCode(secret)) : await C.unwrapWith(obj.pw, secret);
  const state = await C.decryptJSON(dek, obj.box);
  const meta = { v: 1, pw: obj.pw, rc: obj.rc, createdAt: Date.now(), restoredAt: Date.now() };
  await kv.set('meta', meta);
  S.dek = dek; S.meta = meta; S.state = state;
  await save();
  kv.persist();
}

export async function wipeAll() {
  await kv.clearAll();
  lock();
}

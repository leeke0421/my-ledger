// 암호화: 데이터 열쇠(DEK)를 비밀번호·복구 코드·PIN으로 각각 잠가 둔다(봉투 방식).
// 비밀번호를 바꿔도 데이터 열쇠와 복구 코드는 그대로 유지된다.
const enc = new TextEncoder();
const dec = new TextDecoder();

export const PW_ITER = 310000;   // 비밀번호·PIN
export const RC_ITER = 100000;   // 복구 코드(120비트 무작위라 이 정도면 충분)

export function b64(buf) {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(s) {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

async function kek(secret, salt, iter) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' },
    base, { name: 'AES-KW', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

export const newDek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);

export async function wrapWith(dek, secret, iter = PW_ITER) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await kek(secret, salt, iter);
  const w = await crypto.subtle.wrapKey('raw', dek, k, 'AES-KW');
  return { salt: b64(salt), wrapped: b64(w), iter };
}

// 틀린 비밀번호면 AES-KW 무결성 검사에서 예외가 난다.
export async function unwrapWith(slot, secret) {
  const k = await kek(secret, unb64(slot.salt), slot.iter);
  return crypto.subtle.unwrapKey('raw', unb64(slot.wrapped), k, 'AES-KW',
    { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function encryptJSON(dek, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dek, enc.encode(JSON.stringify(obj)));
  return { iv: b64(iv), ct: b64(ct) };
}
export async function decryptJSON(dek, box) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, dek, unb64(box.ct));
  return JSON.parse(dec.decode(pt));
}

// 복구 코드: 헷갈리는 글자(I, O, 0, 1)를 뺀 32글자 × 24자리 = 120비트
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newRecoveryCode() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  const s = Array.from(b, x => ALPHA[x & 31]).join('');
  return s.match(/.{4}/g).join('-');
}
export const normCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function passwordProblem(pw) {
  if (!pw || pw.length < 10) return '비밀번호는 10자 이상이어야 해요.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return '영문과 숫자를 함께 넣어 주세요.';
  return '';
}

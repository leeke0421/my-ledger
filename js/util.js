// 공통 도구: 날짜, 금액, 이스케이프
export const pad = n => String(n).padStart(2, '0');

export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const ymOf = s => s.slice(0, 7);
export const yearOf = s => Number(s.slice(0, 4));
export const dayOf = s => Number(s.slice(8, 10));

export function addMonths(ym, n) {
  let [y, m] = ym.split('-').map(Number);
  m += n;
  y += Math.floor((m - 1) / 12);
  m = (((m - 1) % 12) + 12) % 12 + 1;
  return `${y}-${pad(m)}`;
}
export function dim(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
export const dateIn = (ym, day) => `${ym}-${pad(Math.min(Math.max(1, day), dim(ym)))}`;
export function daysBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 864e5);
}
export function addDays(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
export const ymLabel = ym => `${ym.slice(0, 4)}년 ${Number(ym.slice(5))}월`;
export const mLabel = ym => `${Number(ym.slice(5))}월`;
export const mdLabel = s => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
const WD = ['일', '월', '화', '수', '목', '금', '토'];
export function wdLabel(s) {
  const [y, m, d] = s.split('-').map(Number);
  return WD[new Date(y, m - 1, d).getDay()];
}

export function uid() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return Date.now().toString(36) + Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const won = n => `${Math.round(Number(n) || 0).toLocaleString('ko-KR')}원`;
export function man(n) {
  n = Math.round(Number(n) || 0);
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  if (a >= 1e8) {
    const eok = Math.floor(a / 1e8), rest = Math.round((a % 1e8) / 1e4);
    return `${s}${eok}억${rest ? ' ' + rest.toLocaleString('ko-KR') + '만' : ''}원`;
  }
  if (a >= 1e4) return `${s}${Math.round(a / 1e4).toLocaleString('ko-KR')}만원`;
  return `${s}${a.toLocaleString('ko-KR')}원`;
}
export const parseMoney = v => {
  const neg = /^\s*-/.test(String(v ?? ''));
  const n = Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;
  return neg ? -n : n;
};
export const fmtInput = n => (n ? Math.round(n).toLocaleString('ko-KR') : '');
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

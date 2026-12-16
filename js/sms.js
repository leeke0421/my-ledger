// 카드 승인 문자 읽기. 외부로 보내지 않고 휴대폰 안의 규칙으로만 처리한다.
import { pad, todayStr } from './util.js';

export function parseSms(text, accounts, merchantMap = {}) {
  const raw = String(text || '').replace(/\r/g, '');
  const lines = raw.split('\n').map(s => s.trim()).filter(Boolean);
  const r = { raw };
  if (/취소/.test(raw)) r.cancel = true;

  for (const ln of lines) {
    if (/누적|잔액|한도|포인트|적립/.test(ln)) continue;
    const m = ln.match(/([\d,]{1,15})\s*원/);
    if (m) { r.amount = Number(m[1].replace(/,/g, '')); break; }
  }

  if (/체크/.test(raw)) r.payMode = 'check';
  else if (/신용|일시불|할부/.test(raw)) r.payMode = 'credit';

  const dm = raw.match(/(\d{1,2})[\/.](\d{1,2})\s+(\d{1,2}):(\d{2})/);
  if (dm) {
    const today = todayStr();
    let y = Number(today.slice(0, 4));
    let d = `${y}-${pad(dm[1])}-${pad(dm[2])}`;
    if (d > today) d = `${y - 1}-${pad(dm[1])}-${pad(dm[2])}`;
    r.date = d;
  }

  let merchant = '';
  for (const ln of lines) {
    const m = ln.match(/\d{1,2}[\/.]\d{1,2}\s+\d{1,2}:\d{2}\s*(.+)$/);
    if (m && m[1] && !/[\d,]+\s*원/.test(m[1])) { merchant = m[1]; break; }
  }
  if (!merchant) {
    for (const ln of lines) {
      const m = ln.match(/^(.+?)\s*(?:에서\s*)?사용/);
      if (m && !/원|승인|님/.test(m[1])) { merchant = m[1]; break; }
    }
  }
  if (!merchant) {
    const cands = lines.filter(ln => !/원|승인|님|누적|잔액|\[|\d{1,2}[\/.]\d{1,2}|^\d+$|체크|신용|일시불|할부|취소/.test(ln));
    merchant = cands[cands.length - 1] || '';
  }
  r.merchant = merchant.replace(/\s+/g, ' ').trim().slice(0, 40);
  if (r.merchant && merchantMap[r.merchant]) r.categoryId = merchantMap[r.merchant];

  const cards = accounts.filter(a => !a.archived && (a.type === 'credit' || a.type === 'hybrid'));
  const hit = cards.find(a => a.smsKey && raw.includes(a.smsKey)) || cards.find(a => a.name && raw.includes(a.name));
  if (hit) r.accountId = hit.id;
  return r;
}

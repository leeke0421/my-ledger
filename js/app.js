// 우리집 가계부 — 화면과 동작
import {
  S, hasVault, readMeta, createVault, unlockPassword, unlockPin, pinUsable, resetWithRecovery,
  verifyPassword, changePassword, setPin, clearPin, save, lock, exportBackup, isBackup, restoreBackup, wipeAll,
} from './session.js';
import { passwordProblem, normCode } from './crypto.js';
import * as U from './util.js';
import * as M from './model.js';
import { seedState, migrate, PALETTE } from './seed.js';
import { parseSms } from './sms.js';

const APP_VERSION = '1.5.0';
const { esc, won, man } = U;
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

const TYPE_LABEL = { bank: '통장', cash: '현금', vault: '금고', hybrid: '겸용카드', credit: '신용카드', savings: '저축', loan: '대출' };
const TYPE_ORDER = ['bank', 'cash', 'vault', 'hybrid', 'credit', 'savings', 'loan'];
const GROUP_LABEL = { income: '수입', fixed: '고정비', living: '공동 생활비', personal: '개인' };
const GOAL_LABEL = { house: '🏠 주택', edu: '🎓 교육', retire: '🌅 노후', emergency: '🛟 비상금', travel: '✈️ 여행', etc: '기타' };
const ALLOW_LABEL = { include: '용돈 총액에 포함', separate: '별도 합계로 공개', hidden: '완전 비공개' };
const TAX_LABEL = { '': '없음', insurance: '보험', medical: '의료비', donation: '기부금', education: '교육비', rent: '월세' };
const REC_TYPE = { income: '수입', expense: '지출', transfer: '이체' };

const ROUTES = {
  home: { t: '홈', icon: '🏠' },
  tx: { t: '내역', icon: '📒' },
  fixed: { t: '고정비', icon: '📌' },
  cards: { t: '카드 상세', icon: '💳', parent: 'more' },
  plan: { t: '구매 계획', icon: '🗓️', parent: 'more' },
  more: { t: '더보기', icon: '☰' },
  savings: { t: '저축 목표', icon: '🎯', parent: 'more' },
  vault: { t: '금고', icon: '🔐', parent: 'more' },
  report: { t: '월간 리포트', icon: '📊', parent: 'more' },
  accounts: { t: '계정 관리', icon: '🏦', parent: 'more' },
  categories: { t: '분류 관리', icon: '🏷️', parent: 'more' },
  recurring: { t: '반복 거래', icon: '🔁', parent: 'more' },
  settings: { t: '설정·보안', icon: '⚙️', parent: 'more' },
};
const NAV = ['home', 'tx', 'fixed', 'more'];
const SIDE = ['home', 'tx', 'fixed', 'cards', 'plan', 'savings', 'vault', 'report', 'accounts', 'categories', 'settings'];

let route = 'home';
const vs = { txMonth: null, txAcc: '', txCat: '', repMonth: null, planM: null, year: null };
let pendingShare = null;
let swReg = null;
let updateReady = false;
let hiddenAt = 0;
let restoreFile = null;

const st = () => S.state;
const today = () => U.todayStr();
const people = () => st().settings.people;
const who = w => (w === 'spouse' ? people().spouse : people().me);

// ── 공통 도구 ─────────────────────────────────────
function toast(msg) {
  $toast.textContent = msg;
  $toast.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { $toast.hidden = true; }, 2600);
}
function openSheet(html) {
  $sheet.innerHTML = `<div class="sheet-backdrop" data-act="closeSheet"></div><div class="sheet-panel" role="dialog" aria-modal="true">${html}</div>`;
  $sheet.hidden = false;
  document.body.classList.add('noscroll');
  const first = $sheet.querySelector('[autofocus]');
  if (first) setTimeout(() => first.focus(), 50);
}
function closeSheet() {
  $sheet.hidden = true;
  $sheet.innerHTML = '';
  document.body.classList.remove('noscroll');
}
async function commit(msg) {
  await save();
  render();
  if (msg) toast(msg);
}
const accs = (types, opts = {}) => st().accounts
  .filter(a => (!types || types.includes(a.type)) && (opts.archived || !a.archived))
  .sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || M.byOrder(a, b));
const cats = groups => st().categories.filter(c => groups.includes(c.group) && !c.archived).sort(M.byOrder);
const accName = id => (M.accMap(st())[id] || {}).name || '(삭제된 계정)';
const catName = id => (M.catMap(st())[id] || {}).name || '(분류 없음)';
const bar = (pct, cls = '') => `<div class="bar ${cls}"><i style="width:${U.clamp(pct, 0, 100).toFixed(1)}%"></i></div>`;
const pctCls = p => (p >= 100 ? 'bad' : p >= 80 ? 'warn' : 'good');
const dot = c => `<span class="dot" style="background:${esc(c || '#999')}"></span>`;
const money = (name, v, extra = '') => `<input name="${name}" class="money" inputmode="numeric" autocomplete="off" data-money value="${U.fmtInput(v)}" ${extra}>`;
const opt = (v, label, sel) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(label)}</option>`;
const accOptions = (list, sel, empty) => (empty ? opt('', empty, sel) : '') + list.map(a => opt(a.id, `${a.name} · ${TYPE_LABEL[a.type]}`, sel)).join('');
const curBook = () => M.bookYm(today(), M.monthStart(st()));
const rangeLabel = ym => { const sd = M.monthStart(st()); if (sd <= 1) return ''; const [a, b] = M.bookRange(ym, sd); return ` <small class="muted">${U.mdLabel(a)}~${U.mdLabel(b)}</small>`; };
const monthNav = (key, ym) => `<div class="monthnav"><button class="btn ghost" data-act="mnav" data-k="${key}" data-d="-1" aria-label="이전 달">◀</button><b>${U.ymLabel(ym)}${rangeLabel(ym)}</b><button class="btn ghost" data-act="mnav" data-k="${key}" data-d="1" aria-label="다음 달">▶</button></div>`;
const signCls = n => (n < 0 ? 'neg' : 'pos');

// ── 시작 ─────────────────────────────────────────
async function boot() {
  registerSW();
  const q = new URLSearchParams(location.search);
  if (q.get('text') || q.get('title')) {
    pendingShare = [q.get('title'), q.get('text')].filter(Boolean).join('\n');
    history.replaceState(null, '', location.pathname + location.hash);
  }
  if (!(await hasVault())) renderSetup();
  else renderLock();
}

function afterUnlock() {
  migrate(S.state);
  const n = M.runRecurring(S.state, today());
  if (n) save();
  const h = location.hash.replace('#', '');
  route = ROUTES[h] ? h : 'home';
  render();
  if (n) toast(`반복 거래 ${n}건을 자동으로 기록했어요`);
  if (pendingShare) {
    const text = pendingShare;
    pendingShare = null;
    openEntry({ type: 'expense', smsText: text });
  }
}

// ── 처음 설정 ──────────────────────────────────────
function renderSetup() {
  $app.innerHTML = `
  <div class="gate">
    <div class="gate-card">
      <div class="logo">🏡</div>
      <h1>우리집 가계부</h1>
      <p class="muted">이 가계부의 모든 데이터는 <b>이 기기 안에만</b> 잠긴 상태로 저장돼요. 서버도, 회원가입도 없어요.</p>
      <form data-form="setup" class="stack">
        <label>앱 비밀번호 <small class="muted">(영문+숫자, 10자 이상)</small>
          <input type="password" name="pw" autocomplete="new-password" required autofocus></label>
        <label>비밀번호 확인
          <input type="password" name="pw2" autocomplete="new-password" required></label>
        <p class="err" data-err></p>
        <button class="btn primary big" type="submit">가계부 만들기</button>
      </form>
      <div class="divider">또는</div>
      <label class="btn ghost file">백업 파일로 시작하기<input type="file" accept=".json,application/json" data-file="restoreGate" hidden></label>
    </div>
  </div>`;
}

function renderRecoveryCode(code) {
  $app.innerHTML = `
  <div class="gate">
    <div class="gate-card">
      <div class="logo">🗝️</div>
      <h1>복구 코드</h1>
      <p>비밀번호를 잊었을 때 이 코드로 <b>새 비밀번호를 만들 수 있어요.</b> 이 화면은 <b>지금 한 번만</b> 보여요.</p>
      <div class="code">${esc(code)}</div>
      <ul class="tips">
        <li>종이에 적어서 <b>금고에 보관</b>하세요.</li>
        <li>사진·메모 앱·카톡에 저장하지 마세요.</li>
        <li>복구 코드는 바뀌지 않아요. 비밀번호를 바꿔도 같은 코드를 계속 써요.</li>
      </ul>
      <form data-form="codeCheck" class="stack" data-code="${esc(normCode(code).slice(-4))}">
        <label>적어 둔 코드의 <b>마지막 4자리</b>를 입력해 확인
          <input name="last4" autocomplete="off" maxlength="4" required></label>
        <label class="check"><input type="checkbox" name="ok" required> 종이에 적어 안전한 곳에 보관했어요</label>
        <p class="err" data-err></p>
        <button class="btn primary big" type="submit">확인하고 시작</button>
      </form>
    </div>
  </div>`;
}

async function renderLock(msg = '') {
  const meta = await readMeta();
  const usePin = pinUsable(meta);
  $app.innerHTML = `
  <div class="gate">
    <div class="gate-card">
      <div class="logo">🔒</div>
      <h1>우리집 가계부</h1>
      ${usePin ? `
      <form data-form="unlockPin" class="stack">
        <label>PIN 6자리<input type="password" name="pin" inputmode="numeric" maxlength="6" autocomplete="off" required autofocus class="pin"></label>
        <p class="err" data-err>${esc(msg)}</p>
        <button class="btn primary big" type="submit">열기</button>
      </form>
      <button class="btn link" data-act="lockMode" data-m="pw">비밀번호로 열기</button>` : `
      <form data-form="unlockPw" class="stack">
        <label>비밀번호<input type="password" name="pw" autocomplete="current-password" required autofocus></label>
        <p class="err" data-err>${esc(msg)}</p>
        <button class="btn primary big" type="submit">열기</button>
      </form>`}
      <button class="btn link" data-act="forgot">비밀번호를 잊었어요</button>
    </div>
  </div>`;
}

function renderLockPw() {
  $app.innerHTML = `
  <div class="gate"><div class="gate-card">
    <div class="logo">🔒</div><h1>비밀번호로 열기</h1>
    <form data-form="unlockPw" class="stack">
      <label>비밀번호<input type="password" name="pw" autocomplete="current-password" required autofocus></label>
      <p class="err" data-err></p>
      <button class="btn primary big" type="submit">열기</button>
    </form>
    <button class="btn link" data-act="forgot">비밀번호를 잊었어요</button>
  </div></div>`;
  $app.querySelector('[autofocus]')?.focus();
}

function renderForgot() {
  $app.innerHTML = `
  <div class="gate"><div class="gate-card">
    <div class="logo">🗝️</div><h1>복구 코드로 다시 설정</h1>
    <p class="muted">금고에 보관한 복구 코드를 입력하면 <b>새 비밀번호</b>를 만들 수 있어요. 데이터는 그대로예요.</p>
    <form data-form="recover" class="stack">
      <label>복구 코드<input name="code" autocomplete="off" placeholder="ABCD-EFGH-…" required autofocus></label>
      <label>새 비밀번호 <small class="muted">(영문+숫자, 10자 이상)</small><input type="password" name="pw" autocomplete="new-password" required></label>
      <label>새 비밀번호 확인<input type="password" name="pw2" autocomplete="new-password" required></label>
      <p class="err" data-err></p>
      <button class="btn primary big" type="submit">새 비밀번호로 열기</button>
    </form>
    <button class="btn link" data-act="backToLock">돌아가기</button>
  </div></div>`;
}

// ── 화면 틀 ────────────────────────────────────────
function render() {
  if (!S.state) return;
  const r = ROUTES[route] || ROUTES.home;
  const body = VIEWS[route] ? VIEWS[route]() : VIEWS.home();
  const navOn = k => (k === route || ROUTES[route]?.parent === k ? ' on' : '');
  $app.innerHTML = `
  <div class="layout">
    <aside class="side">
      <div class="brand">🏡 우리집 가계부</div>
      ${SIDE.map(k => `<a href="#${k}" class="side-item${k === route ? ' on' : ''}">${ROUTES[k].icon} ${ROUTES[k].t}</a>`).join('')}
      <button class="btn ghost side-lock" data-act="lockNow">🔒 잠그기</button>
    </aside>
    <main class="main">
      <header class="top">
        ${r.parent ? `<a href="#${r.parent}" class="back" aria-label="뒤로">‹</a>` : ''}
        <h1>${esc(r.t)}</h1>
        <div class="top-act">
          ${updateReady ? '<button class="btn small accent" data-act="applyUpdate">업데이트</button>' : ''}
          <button class="btn ghost small" data-act="lockNow" aria-label="잠그기">🔒</button>
        </div>
      </header>
      <div class="content">${body}</div>
    </main>
    <nav class="bottom">${NAV.map(k => `<a href="#${k}" class="nav-item${navOn(k)}"><span>${ROUTES[k].icon}</span>${ROUTES[k].t}</a>`).join('')}</nav>
    <button class="fab" data-act="newTx" aria-label="새로 입력">＋</button>
  </div>`;
}

// ── 홈: 한눈에 보는 한 달 ─────────────────────────────
const FLOW = {
  income: { t: '수입', c: '#2f6f62' }, borrow: { t: '빌린 돈·꺼낸 돈', c: '#7fb3a5' },
  fixed: { t: '고정비', c: '#3b6fb6' }, fund: { t: '모으는 돈', c: '#e07aa0' }, card: { t: '카드값', c: '#d1782e' }, living: { t: '생활비', c: '#c2465b' },
  saving: { t: '저축', c: '#8a5cc2' }, repay: { t: '대출 상환·이자', c: '#5c6b7a' },
};
const IN_KEYS = ['income', 'borrow'], OUT_KEYS = ['fixed', 'fund', 'card', 'living', 'saving', 'repay'];
// 모으는 돈 카드: 모은 돈 · 이번 달 쓴 돈
function fundCards(compact) {
  const s = st(), t = today(), C = M.catMap(s);
  const funds = s.recurring.filter(r => r.type === 'fund' && r.active);
  if (!funds.length) return '';
  return funds.map(r => {
    const f = M.fundStatus(s, r, t);
    const pct = r.amount ? f.monthSpent / r.amount * 100 : 0;
    return `<section class="card fund"><div class="row"><b>💄 ${esc(r.name)}</b><button class="btn link small" data-act="editFix" data-id="${r.id}">매달 ${man(r.amount)}</button></div>
      ${f.months ? `<div class="fund-num"><span class="small muted">지금 쓸 수 있는 모은 돈</span><b class="${signCls(f.balance)}">${won(f.balance)}</b></div>
      <div class="row small"><span>이번 달 쓴 돈 ${won(f.monthSpent)}</span><span class="muted">${f.months}달 모음 ${man(f.saved)} − 쓴 돈 ${man(f.spent)}</span></div>
      ${bar(pct, pct > 100 ? 'over' : '')}
      ${f.balance < 0 ? '<p class="small neg">모은 돈보다 더 썼어요. 다음 달들에 나눠 채워져요.</p>' : ''}` : `<p class="small muted">${U.mLabel(r.since)}부터 모으기 시작해요.</p>`}
      ${compact ? '' : `<p class="small muted">분류: ${(r.categoryIds || []).map(id => esc(C[id]?.name || '')).join(', ')}</p>`}
    </section>`;
  }).join('');
}
const mainAcc = () => { const s = st(); return s.accounts.find(a => a.id === s.settings.mainAccountId && !a.archived) || accs(['bank'])[0]; };

// 막대 하나: 항목별 색 조각(예정분은 빗금)
function sbar(f, keys, scale) {
  const seg = (k, v, plan) => (v > 0 ? `<i class="${plan ? 'plan' : ''}" style="--c:${FLOW[k].c};width:${(v / scale * 100).toFixed(2)}%" title="${FLOW[k].t}"></i>` : '');
  return `<div class="sbar">${keys.map(k => seg(k, f.done[k], false) + seg(k, f.plan[k], true)).join('')}</div>`;
}
function flowCard(f, ym) {
  const t = today();
  const inAll = f.inDone + f.inPlan, outAll = f.outDone + f.outPlan;
  const scale = Math.max(inAll, outAll, 1);
  const future = f.from > t, past = f.to < t;
  const legend = keys => keys.filter(k => f.done[k] || f.plan[k]).map(k => `
    <div class="lg"><span class="dotc" style="background:${FLOW[k].c}"></span><span>${FLOW[k].t}</span>
      <b>${won(f.done[k] + f.plan[k])}</b>${f.plan[k] ? `<small class="muted">${f.done[k] ? `예정 ${man(f.plan[k])} 포함` : '예정'}</small>` : '<small></small>'}</div>`).join('');
  const leftLabel = future ? '생활비로 쓸 수 있는 돈 (예상)' : past ? '이 달 남은 돈' : '이 달 끝에 남을 돈 (예상)';
  return `<section class="card flowcard">
    <div class="flow-row"><span class="fl">들어온 돈</span>${sbar(f, IN_KEYS, scale)}<b class="pos">${man(inAll)}</b></div>
    <div class="flow-row"><span class="fl">나간 돈</span>${sbar(f, OUT_KEYS, scale)}<b class="neg">${man(outAll)}</b></div>
    <div class="legend">${legend(IN_KEYS)}${legend(OUT_KEYS)}</div>
    <div class="left-box"><span class="small">${leftLabel}</span><b class="${signCls(f.left)}">${won(f.left)}</b></div>
    <p class="small muted">빗금은 아직 안 온 '예정' 금액이에요. 고정비 탭에 등록한 항목으로 계산해요.</p>
  </section>`;
}
function catBars(f) {
  const s = st(), C = M.catMap(s);
  const rows = Object.entries(f.byCat).filter(([id]) => C[id] && C[id].group !== 'fixed' && C[id].sys !== 'cardBill').sort((a, b) => b[1] - a[1]);
  if (!rows.length) return '';
  const top = rows.slice(0, 7), rest = rows.slice(7).reduce((x, r) => x + r[1], 0);
  if (rest) top.push(['_etc', rest]);
  const max = top[0][1] || 1;
  return `<section class="card"><b>생활비 어디에 썼나</b>
    <div class="hbars">${top.map(([id, v], i) => `<div class="hb"><span>${id === '_etc' ? '그 밖' : esc(C[id].name)}</span><div class="hbt"><i style="width:${(v / max * 100).toFixed(1)}%;background:${PALETTE[i % PALETTE.length]}"></i></div><b>${man(v)}</b></div>`).join('')}</div>
  </section>`;
}
function vHome() {
  const s = st(), t = today();
  vs.homeM = vs.homeM || curBook();
  const { bal, pending } = M.balances(s);
  const main = mainAcc();
  const alerts = [];
  if (pending.length) alerts.push(`<div class="alert">🔐 금고에 아직 안 넣은 현금 <b>${pending.length}건</b> <a class="btn small" href="#vault">금고로</a></div>`);
  const lb = s.settings.lastBackup;
  if (!lb || Date.now() - lb > 7 * 864e5) alerts.push(`<div class="alert">💾 ${lb ? '마지막 백업 후 7일이 지났어요.' : '아직 백업이 없어요.'} <button class="btn small" data-act="backup">지금 백업</button></div>`);
  // 다가오는 2주: 메인 통장에 들어오고 나갈 예정
  const A = M.accMap(s);
  const up = M.pendingRecurring(s, U.addDays(t, 1), U.addDays(t, 14), t).filter(p => !p.r.manual && (p.r.accountId === main?.id || p.r.toAccountId === main?.id));
  const toGet = M.pendingRecurring(s, U.addDays(t, -45), U.addDays(t, 14), t).filter(p => p.r.manual);
  let upIn = 0, upOut = 0;
  for (const p of up) { if (p.r.type === 'income' || p.r.toAccountId === main?.id) upIn += p.r.amount; else upOut += p.r.amount; }
  const mb = main ? bal[main.id] || 0 : 0;
  const f = M.monthFlow(s, vs.homeM, t);
  return `
  ${alerts.join('')}
  ${main ? `<section class="hero">
    <div class="muted">${esc(main.name)} 지금 잔액</div>
    <div class="hero-num">${won(mb)}</div>
    ${up.length ? `<div class="small">2주 안에 들어올 돈 +${man(upIn)} · 나갈 돈 −${man(upOut)}<br>→ 그 뒤 예상 잔액 <b>${won(mb + upIn - upOut)}</b></div>` : ''}
  </section>` : ''}
  ${toGet.length ? `<section class="card"><b>💵 받을 돈</b><div class="uplist">${toGet.map(p => `
    <div class="get"><span class="small ${p.late ? 'neg' : 'muted'}">${U.mdLabel(p.date)}${p.late ? ' 지남' : ''}</span><span>${esc(p.r.name)}<small class="muted block">${won(p.r.amount)}</small></span>
      <button class="btn primary small" data-act="receive" data-id="${p.r.id}" data-m="${p.m}">받았어요</button></div>`).join('')}</div>
    <p class="small muted">받은 날 눌러서 날짜와 금고·통장 나눈 금액을 적어 주세요. 받기 전까지는 '예정'으로 계산돼요.</p></section>` : ''}
  ${fundCards(true)}
  ${monthNav('homeM', vs.homeM)}
  ${flowCard(f, vs.homeM)}
  ${catBars(f)}
  ${up.length ? `<section class="card"><b>📅 다가오는 일정 (2주)</b><div class="uplist">${upByDate(up, main).join('')}</div></section>` : ''}`;
}
function upByDate(up, main) {
  const days = {};
  for (const p of up) (days[p.date] = days[p.date] || []).push(p);
  return Object.keys(days).sort().map(d => {
    let i = 0, o = 0;
    const rows = days[d].map(p => {
      const inc = p.r.type === 'income' || p.r.toAccountId === main?.id;
      if (inc) i += p.r.amount; else o += p.r.amount;
      return `<button class="fx" data-act="editFix" data-id="${p.r.id}"><span class="d"></span><span class="n">${esc(p.r.name)}</span><b class="${inc ? 'pos' : 'neg'}">${inc ? '+' : '−'}${won(p.r.amount)}</b></button>`;
    }).join('');
    return `<details class="upday"><summary><span>${U.mdLabel(d)} (${U.wdLabel(d)})</span><span class="small muted">${days[d].length}건</span><span>${i ? `<b class="pos">+${man(i)}</b> ` : ''}${o ? `<b class="neg">−${man(o)}</b>` : ''}</span></summary>${rows}</details>`;
  });
}

// ── 고정비: 매달 반복되는 수입·지출 ───────────────────
function vFixed() {
  const s = st(), A = M.accMap(s), C = M.catMap(s);
  const groups = { income: [], fixed: [], fund: [], card: [], saving: [], repay: [], other: [] };
  for (const r of s.recurring) {
    const k = M.recurringKey(s, r, A, C);
    (groups[k === 'borrow' || k === 'living' || !k ? 'other' : k] || groups.other).push(r);
  }
  const tot = k => groups[k].filter(r => r.active).reduce((x, r) => x + (Number(r.amount) || 0), 0);
  const inc = tot('income'), fx = tot('fixed'), fd = tot('fund'), cd = tot('card'), sv = tot('saving'), rp = tot('repay');
  const free = inc - fx - fd - cd - sv - rp;
  const scale = Math.max(inc, fx + fd + cd + sv + rp, 1);
  const seg = (v, c) => (v > 0 ? `<i style="--c:${c};width:${(v / scale * 100).toFixed(2)}%"></i>` : '');
  const sec = (k, title, hint = '') => {
    const list = groups[k].sort((a, b) => (b.active - a.active) || a.day - b.day);
    if (!list.length && k === 'other') return '';
    return `<section class="card">
      <div class="row"><b><span class="dotc" style="background:${(FLOW[k] || FLOW.repay).c}"></span> ${title}</b><b>${won(tot(k))}</b></div>
      ${hint ? `<p class="small muted">${hint}</p>` : ''}
      <div class="fixlist">${list.map(r => `<button class="fx${r.active ? '' : ' off'}" data-act="editFix" data-id="${r.id}"><span class="d">${r.day}일</span><span class="n">${esc(r.name)}${r.active ? '' : ' <em class="tag">꺼짐</em>'}${r.manual ? ' <em class="tag">직접 기록</em>' : ''}</span><b>${won(r.amount)}</b></button>`).join('') || '<p class="empty small">없어요</p>'}</div>
      <button class="btn ghost small block" data-act="newFix" data-k="${k}">＋ 추가</button>
    </section>`;
  };
  return `
  <section class="card flowcard">
    <b>매달 고정으로 들어오고 나가는 돈</b>
    <div class="flow-row"><span class="fl">수입</span><div class="sbar">${seg(inc, FLOW.income.c)}</div><b class="pos">${man(inc)}</b></div>
    <div class="flow-row"><span class="fl">고정 지출</span><div class="sbar">${seg(fx, FLOW.fixed.c)}${seg(fd, FLOW.fund.c)}${seg(sv, FLOW.saving.c)}${seg(rp, FLOW.repay.c)}${seg(cd, FLOW.card.c)}</div><b class="neg">${man(fx + fd + cd + sv + rp)}</b></div>
    <div class="legend"><div class="lg"><span class="dotc" style="background:${FLOW.fixed.c}"></span><span>고정비</span><b>${won(fx)}</b><small></small></div>
      <div class="lg"><span class="dotc" style="background:${FLOW.saving.c}"></span><span>저축</span><b>${won(sv)}</b><small></small></div>
      ${fd ? `<div class="lg"><span class="dotc" style="background:${FLOW.fund.c}"></span><span>모으는 돈 (뷰티 등)</span><b>${won(fd)}</b><small></small></div>` : ''}
      <div class="lg"><span class="dotc"></span><span><b>고정비 + 저축${fd ? ' + 모으는 돈' : ''}</b></span><b>${won(fx + sv + fd)}</b><small></small></div>
      ${rp ? `<div class="lg"><span class="dotc" style="background:${FLOW.repay.c}"></span><span>대출 상환·이자 (따로)</span><b>${won(rp)}</b><small></small></div>` : ''}
      <div class="lg"><span class="dotc" style="background:${FLOW.card.c}"></span><span>카드값</span><b>${won(cd)}</b><small></small></div></div>
    <div class="left-box"><span class="small">생활비로 쓸 수 있는 돈 (한 달)</span><b class="${signCls(free)}">${won(free)}</b></div>
  </section>
  ${(() => {
    const by = {};
    for (const r of groups.fixed) if (r.active) by[r.categoryId] = (by[r.categoryId] || 0) + (Number(r.amount) || 0);
    const rows = Object.entries(by).sort((x, y) => y[1] - x[1]);
    if (!rows.length) return '';
    const max = rows[0][1] || 1;
    return `<section class="card"><b>고정비 ${won(fx)}은 이렇게 나뉘어요</b>
      <div class="hbars">${rows.map(([id, v], i) => `<div class="hb"><span>${esc(C[id] ? C[id].name : '분류 없음')}</span><div class="hbt"><i style="width:${(v / max * 100).toFixed(1)}%;background:${PALETTE[(i + 1) % PALETTE.length]}"></i></div><b>${man(v)}</b></div>`).join('')}</div>
    </section>`;
  })()}
  ${sec('income', '수입')}
  ${sec('fixed', '고정비')}
  ${sec('fund', '모으는 돈', '매달 정한 만큼 고정비로 떼어 두고, 그 분류로 쓴 돈은 모은 돈에서 빠져요. 안 쓴 달은 쌓여요.')}
  ${fundCards(false)}
  ${sec('saving', '저축')}
  ${groups.repay.length ? sec('repay', '대출 상환·이자 (고정비와 따로)') : ''}
  ${sec('card', '카드값', '카드값은 달마다 달라요. 카드사 앱에서 결제 예정 금액이 나오면 눌러서 바꿔 주세요.')}
  ${sec('other', '기타')}
  <p class="small muted">'직접 기록' 항목은 홈의 '받을 돈'에서 받은 날 직접 기록해요. 나머지 항목은 그날이 되면 앱을 열 때 자동으로 기록돼요. 금액이 다르게 나갔으면 내역에서 그 기록을 눌러 고치면 돼요.</p>`;
}

function fixSheet(r, kind) {
  const s = st(), A = M.accMap(s), C = M.catMap(s);
  const isNew = !r;
  const k0 = r ? M.recurringKey(s, r, A, C) : kind;
  const k = k0 === 'repay' ? (r && r.type === 'expense' ? 'fixed' : 'saving') : ['income', 'fixed', 'fund', 'card', 'saving'].includes(k0) ? k0 : 'fixed';
  r = r || { day: 25, amount: 0, active: true };
  const kinds = { income: '수입', fixed: '고정비', fund: '모으는 돈', card: '카드값', saving: '저축·상환' };
  const fundCats = cats(['personal', 'living']);
  const incCats = cats(['income']), fxCats = cats(['fixed']).filter(c => c.sys !== 'cardBill');
  const svAccs = accs(['savings', 'loan']);
  const incAccs = [mainAcc(), ...accs(['bank', 'cash', 'vault']).filter(a => a.id !== mainAcc()?.id)].filter(Boolean);
  openSheet(`
  <form data-form="fix" class="stack" data-id="${esc(r.id || '')}">
    <div class="sheet-head"><b>${isNew ? '고정 항목 추가' : esc(r.name)}</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <div class="chips">${Object.keys(kinds).map(x => `<label class="chip"><input type="radio" name="kind" value="${x}"${x === k ? ' checked' : ''}><span>${kinds[x]}</span></label>`).join('')}</div>
    <label>이름<input name="name" value="${esc(r.name || '')}" maxlength="24" required ${isNew ? 'autofocus' : ''}></label>
    <div class="amount-row">${money('amount', r.amount, `placeholder="0" class="money big"${isNew ? '' : ' autofocus'}`)}<span>원</span></div>
    <label>매월 며칠<input name="day" inputmode="numeric" value="${esc(r.day)}" required></label>
    <label data-k="income">분류<select name="catIncome">${incCats.map(c => opt(c.id, c.name, r.categoryId)).join('')}</select></label>
    <label data-k="income">들어오는 곳<select name="incAcc">${incAccs.map(a => opt(a.id, a.name, r.accountId)).join('')}</select></label>
    <label data-k="fixed">분류<select name="catFixed">${fxCats.map(c => opt(c.id, c.name, r.categoryId)).join('')}</select></label>
    <label data-k="fund">어느 분류로 쓸 때 여기서 빠질까<select name="catFund">${fundCats.map(c => opt(c.id, c.name, (r.categoryIds || [])[0])).join('')}</select></label>
    <label data-k="saving">어디로<select name="toId">${accOptions(svAccs, r.toAccountId)}</select></label>
    <label class="check"><input type="checkbox" name="active"${r.active ? ' checked' : ''}> 사용 (계획에 넣기)</label>
    <label class="check"><input type="checkbox" name="manual"${r.manual ? ' checked' : ''}> 자동 기록 안 함 — 받은(낸) 날 내가 직접 기록</label>
    ${!isNew && r.manual ? `<button type="button" class="btn block" data-act="receive" data-id="${r.id}">이번 달 받았어요 / 냈어요</button>` : ''}
    <div class="sheet-foot">${!isNew ? '<button type="button" class="btn danger" data-act="deleteRec">삭제</button>' : ''}<button class="btn primary big" type="submit">저장</button></div>
  </form>`);
  syncFixSheet();
}
function syncFixSheet() {
  const f = $sheet.querySelector('form[data-form="fix"]');
  if (!f) return;
  const k = f.querySelector('input[name="kind"]:checked')?.value;
  f.querySelectorAll('[data-k]').forEach(el => { el.hidden = el.dataset.k !== k; });
}
function saveFix(f, fd) {
  const s = st();
  const name = String(fd.get('name') || '').trim();
  const amount = U.parseMoney(fd.get('amount'));
  if (!name) return toast('이름을 입력해 주세요');
  if (!amount) return toast('금액을 입력해 주세요');
  const kind = fd.get('kind');
  const main = mainAcc();
  const old = s.recurring.find(x => x.id === f.dataset.id);
  const r = old || { id: U.uid(), lastGen: null };
  const day = U.clamp(Number(fd.get('day')) || 1, 1, 31);
  Object.assign(r, { name, amount, day, active: !!fd.get('active') });
  const manual = !!fd.get('manual');
  if (manual && !r.manual) { const cur = U.ymOf(today()); r.since = U.dateIn(cur, day) >= U.addDays(today(), -7) ? cur : U.addMonths(cur, 1); }
  r.manual = manual;
  r.accountId = (old && old.accountId) || main?.id;
  delete r.toAccountId; delete r.categoryId; if (kind !== 'fund') delete r.categoryIds;
  if (kind === 'income') { r.type = 'income'; r.categoryId = fd.get('catIncome'); r.accountId = fd.get('incAcc') || r.accountId; }
  else if (kind === 'fixed') { r.type = 'expense'; r.categoryId = fd.get('catFixed'); }
  else if (kind === 'fund') { r.type = 'fund'; r.categoryIds = [fd.get('catFund')]; if (!r.since) r.since = curBook(); }
  else if (kind === 'card') { r.type = 'expense'; r.categoryId = (s.categories.find(c => c.sys === 'cardBill') || {}).id; }
  else { r.type = 'transfer'; r.toAccountId = fd.get('toId'); if (!r.toAccountId) return toast('저축 통장을 골라 주세요'); }
  if (!old || !old.lastGen) r.lastGen = M.initLastGen(r, today());
  if (!old) s.recurring.push(r);
  closeSheet(); commit('저장했어요');
}

// ── 받았어요: 직접 기록하는 고정 항목 (현금 등) ───────────
function receiveSheet(r, m) {
  if (!r) return;
  const s = st(), t = today();
  if (!m) { const p = M.pendingRecurring(s, U.addDays(t, -45), U.addDays(t, 45), t).find(x => x.r.id === r.id); m = p ? p.m : U.ymOf(t); }
  const inc = r.type === 'income';
  const vault = accs(['vault'])[0];
  const banks = [mainAcc(), ...accs(['bank', 'cash']).filter(a => a.id !== mainAcc()?.id)].filter(Boolean);
  openSheet(`
  <form data-form="receive" class="stack" data-id="${r.id}" data-m="${m}">
    <div class="sheet-head"><b>${esc(r.name)} ${inc ? '받았어요' : '냈어요'}</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <p class="small muted">${U.ymLabel(m)} ${r.day}일 예정 · ${won(r.amount)}</p>
    <label>${inc ? '받은 날' : '낸 날'}<input type="date" name="date" value="${t}" required></label>
    ${inc && vault ? `<label>🔐 ${esc(vault.name)}에 넣은 돈 ${money('toVault', r.amount)}</label>` : ''}
    <label>🏦 통장에 넣은 돈 ${money('toBank', inc && vault ? 0 : r.amount)}</label>
    <label>어느 통장<select name="bankId">${banks.map(a => opt(a.id, a.name, r.accountId && banks.some(b => b.id === r.accountId) ? r.accountId : mainAcc()?.id)).join('')}</select></label>
    <p class="small muted" data-sum></p>
    <div class="sheet-foot"><button class="btn primary big" type="submit">저장</button></div>
  </form>`);
}
function saveReceive(f, fd) {
  const s = st();
  const r = s.recurring.find(x => x.id === f.dataset.id);
  if (!r) return;
  const date = fd.get('date');
  const toVault = U.parseMoney(fd.get('toVault')), toBank = U.parseMoney(fd.get('toBank'));
  if (!date) return toast('날짜를 골라 주세요');
  if (!toVault && !toBank) return toast('금액을 입력해 주세요');
  const vault = accs(['vault'])[0];
  const base = { createdAt: Date.now(), updatedAt: Date.now(), type: r.type, date, recurringId: r.id, recurMonth: f.dataset.m, memo: r.name };
  if (r.type === 'transfer') base.toAccountId = r.toAccountId; else base.categoryId = r.categoryId;
  if (toVault && vault) s.tx.push({ ...base, id: U.uid(), amount: toVault, accountId: vault.id, vaultStatus: 'in', vaultInAt: Date.now(), vaultInBy: 'me', receivedBy: 'me' });
  if (toBank) s.tx.push({ ...base, id: U.uid(), createdAt: Date.now() + 1, amount: toBank, accountId: fd.get('bankId') });
  closeSheet(); commit(`${r.name} 기록했어요 (${won(toVault + toBank)})`);
}

// ── 간단 입력: 금액 · 분류 · 메모 ─────────────────────
function quickHtml(d, editing) {
  const type = d.type === 'income' ? 'income' : 'expense';
  const main = mainAcc();
  const chip = (v, label, sel) => `<label class="chip"><input type="radio" name="categoryId" value="${esc(v)}"${String(v) === String(sel) ? ' checked' : ''}><span>${label}</span></label>`;
  // 자주 쓴 분류 8개만 먼저 보여주고 나머지는 접어 둔다
  const pool = type === 'expense' ? [...cats(['living', 'personal']), ...cats(['fixed']).filter(c => c.sys !== 'cardBill')] : cats(['income']);
  const since = U.addDays(today(), -90), cnt = {};
  for (const t of M.live(st())) if (t.date >= since && t.type === type) cnt[t.categoryId] = (cnt[t.categoryId] || 0) + 1;
  const pinned = new Set(st().recurring.filter(r => r.type === 'fund' && r.active).flatMap(r => r.categoryIds || []));   // 모으는 돈 분류는 늘 앞에
  const ranked = [...pool].sort((a, b) => pinned.has(b.id) - pinned.has(a.id) || (a.group === 'fixed') - (b.group === 'fixed') || (cnt[b.id] || 0) - (cnt[a.id] || 0) || a.order - b.order);
  const main1 = ranked.slice(0, 8), more = ranked.slice(8);
  if (d.categoryId && more.some(c => c.id === d.categoryId)) { main1.push(more.find(c => c.id === d.categoryId)); more.splice(more.findIndex(c => c.id === d.categoryId), 1); }
  const moreSel = false;
  const payList = [...(main ? [main] : []), ...accs(['bank', 'cash', 'vault']).filter(a => a.id !== main?.id)];
  const accId = d.accountId || main?.id;
  return `
  <form data-form="entry" class="entry quick" data-id="${esc(d.id || '')}">
    <input type="hidden" name="type" value="${type}">
    <div class="sheet-head"><b>${editing ? '기록 고치기' : '새로 입력'}</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <div class="tabs">${['expense', 'income'].map(tp => `<button type="button" class="tab${tp === type ? ' on' : ''}" data-act="quickType" data-t="${tp}">${tp === 'expense' ? '쓴 돈' : '들어온 돈'}</button>`).join('')}</div>
    <div class="amount-row">${money('amount', d.amount, 'autofocus placeholder="0" class="money big"')}<span>원</span></div>
    <div class="quick">${[1000, 10000, 50000, 100000].map(v => `<button type="button" class="btn small" data-act="addAmt" data-v="${v}">+${v >= 10000 ? v / 10000 + '만' : v / 1000 + '천'}</button>`).join('')}<button type="button" class="btn small ghost" data-act="addAmt" data-v="0">지움</button></div>
    <div class="chips big">${main1.map(c => chip(c.id, esc(c.name), d.categoryId)).join('')}</div>
    ${more.length ? `<details${moreSel ? ' open' : ''}><summary class="small muted">다른 분류 ${more.length}개</summary><div class="chips">${more.map(c => chip(c.id, esc(c.name), d.categoryId)).join('')}</div></details>` : ''}
    <input name="${type === 'expense' ? 'merchant' : 'memo'}" value="${esc(d.merchant || d.memo || '')}" maxlength="40" placeholder="${type === 'expense' ? '어디서 · 무엇 (예: 쿠팡 기저귀)' : '메모'}">
    <div class="grid2 tight">
      <label>날짜<input type="date" name="date" value="${esc(d.date || today())}" required></label>
      <label>${type === 'expense' ? '나간 곳' : '들어온 곳'}<select name="accountId">${payList.map(a => opt(a.id, a.name, accId)).join('')}</select></label>
    </div>
    ${editing ? '' : '<button type="button" class="btn link small" data-act="fullEntry">카드 결제·이체는 자세히 입력 ›</button>'}
    <div class="sheet-foot">
      ${editing ? '<button type="button" class="btn danger" data-act="deleteTx">삭제</button>' : ''}
      <button class="btn primary big" type="submit">저장</button>
    </div>
  </form>`;
}
function openQuick(d = {}, editing = false) {
  openSheet(quickHtml({ type: 'expense', date: today(), ...d }, editing));
}
const isQuickTx = t => {
  const a = M.accMap(st())[t.accountId];
  return (t.type === 'expense' || t.type === 'income') && a && ['bank', 'cash'].includes(a.type) && !t.shared && !t.special && !t.attribYear;
};

function txRow(x, showDate) {
  const s = st(), A = M.accMap(s), C = M.catMap(s);
  const a = A[x.accountId];
  let title, sub, amt, cls;
  if (x.type === 'transfer') {
    title = `${accName(x.accountId)} → ${accName(x.toAccountId)}`;
    sub = x.memo || '이체';
    amt = won(x.amount); cls = 'mid';
  } else if (x.type === 'adjust') {
    title = '잔액 조정'; sub = `${accName(x.accountId)} · ${x.memo || ''}`;
    amt = (x.amount > 0 ? '+' : '') + won(x.amount); cls = 'mid';
  } else {
    const c = C[x.categoryId];
    title = x.merchant || x.memo || (c ? c.name : '');
    sub = [c ? c.name : '', a ? a.name : ''].filter(Boolean).join(' · ');
    amt = (x.type === 'expense' ? '−' : '+') + won(x.amount);
    cls = x.type === 'expense' ? 'neg' : 'pos';
  }
  const badges = [];
  if (x.type === 'expense' && a && a.type === 'hybrid') badges.push(x.payMode === 'credit' ? '신용' : '체크');
  if (x.vaultStatus === 'pending') badges.push('미입고');
  if (x.shared === true) badges.push('공동');
  if (x.special === 'moving') badges.push('이사');
  if (x.recurringId) badges.push('반복');
  if (x.fromBonus) badges.push('상여');
  return `<button class="tx" data-act="editTx" data-id="${x.id}">
    <span class="tx-main"><b>${esc(title)}</b><small>${showDate ? U.mdLabel(x.date) + ' · ' : ''}${esc(sub)}${badges.map(b => ` <em class="tag">${b}</em>`).join('')}</small></span>
    <span class="tx-amt ${cls}">${amt}</span></button>`;
}
const txList = (list, showDate) => `<div class="txlist">${list.map(x => txRow(x, showDate)).join('')}</div>`;

// ── 카드 ───────────────────────────────────────────
function vCards() {
  const s = st(), t = today(), ym = U.ymOf(t);
  const { bal } = M.balances(s);
  const cards = accs(['hybrid', 'credit']);
  if (!cards.length) return `<p class="empty">등록된 카드가 없어요. <a href="#accounts">계정 관리</a>에서 추가하세요.</p>`;
  const payNeed = {};
  let total = 0, monthTotal = 0;
  const blocks = cards.map(c => {
    const use = M.cardMonthUse(s, c, ym);
    monthTotal += use.total;
    const bills = M.cardBills(s, c, t).filter(b => b.status !== 'paid');
    for (const b of bills) {
      total += b.remaining;
      if (b.payDate <= U.addDays(t, 45)) payNeed[c.payAccountId] = (payNeed[c.payAccountId] || 0) + b.remaining;
    }
    const budget = Number(c.budget) || 0;
    const pct = budget ? use.total / budget * 100 : 0;
    const buyNowM = M.billMonth(c, t);
    const nextStart = M.periodOf(c, U.addMonths(buyNowM, 1)).start;
    const statusTxt = { overdue: '결제 확인 필요', upcoming: '결제 예정', open: '사용 중' };
    return `<section class="card cardbox" style="--c:${esc(c.color)}">
      <div class="row"><b>${dot(c.color)} ${esc(c.name)}</b><span class="muted small">${TYPE_LABEL[c.type]} · 결제일 ${M.cycle(c).pay}일</span></div>
      <div class="row"><span>이번 달 사용 <b>${won(use.total)}</b></span>${budget ? `<span class="small muted">예산 ${man(budget)} · ${Math.round(pct)}%</span>` : '<button class="btn link small" data-act="editAcc" data-id="' + c.id + '">예산 정하기</button>'}</div>
      ${budget ? bar(pct, pctCls(pct)) : ''}
      ${c.type === 'hybrid' ? `<div class="split small"><span>✅ 체크로 바로 나감 <b>${won(use.check)}</b> <span class="muted">(${esc(accName(c.linkedAccountId))})</span></span><span>🕒 신용 결제 예정 <b>${won(use.credit)}</b></span></div>` : ''}
      <div class="bills">${bills.length ? bills.map(b => `<div class="bill ${b.status}">
          <span>${U.mLabel(b.M)} ${U.mdLabel(b.payDate)} 결제 <small class="muted">(이용 ${U.mdLabel(b.start)}~${U.mdLabel(b.end)})</small></span>
          <span><b>${won(b.remaining)}</b> <em class="tag">${statusTxt[b.status]}</em>
          ${b.status !== 'open' ? `<button class="btn small" data-act="payBill" data-id="${c.id}" data-m="${b.M}">결제 확인</button>` : ''}</span></div>`).join('') : '<div class="muted small">갚을 카드값이 없어요</div>'}
      </div>
      <div class="tip small">💡 오늘 쓰면 <b>${U.mLabel(buyNowM)} ${U.mdLabel(M.payDateOf(c, buyNowM))}</b> 결제 · ${U.mdLabel(nextStart)}부터 쓰면 한 달 늦게 결제</div>
    </section>`;
  });
  const needRows = Object.entries(payNeed).map(([id, need]) => {
    const have = bal[id] || 0;
    const ok = have >= need;
    return `<div class="row small"><span>🏦 ${esc(accName(id))}: 잔액 ${won(have)} / 나갈 카드값 ${won(need)}</span><span class="${ok ? 'pos' : 'neg'}">${ok ? '✅ 충분' : '⚠️ ' + won(need - have) + ' 부족'}</span></div>`;
  }).join('');
  return `
  <section class="card summary">
    <div class="row"><span>이번 달 카드 사용 합계</span><b>${won(monthTotal)}</b></div>
    <div class="row"><span>갚아야 할 카드값 합계</span><b class="neg">${won(total)}</b></div>
    ${needRows}
  </section>
  <div class="cols">${blocks.join('')}</div>`;
}

// ── 내역 ──────────────────────────────────────────
function vTx() {
  const s = st();
  vs.txMonth = vs.txMonth || curBook();
  const sd = M.monthStart(s);
  const list = M.live(s).filter(x => M.bookYm(x.date, sd) === vs.txMonth
    && (!vs.txAcc || x.accountId === vs.txAcc || x.toAccountId === vs.txAcc)
    && (!vs.txCat || x.categoryId === vs.txCat))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
  let inc = 0, exp = 0;
  for (const x of list) { if (x.type === 'income') inc += x.amount; if (x.type === 'expense') exp += x.amount; }
  const byDay = {};
  for (const x of list) (byDay[x.date] = byDay[x.date] || []).push(x);
  return `
  ${monthNav('txMonth', vs.txMonth)}
  <div class="filters">
    <select data-filter="txAcc">${accOptions(accs(null, { archived: true }), vs.txAcc, '모든 계정')}</select>
    <select data-filter="txCat">${opt('', '모든 분류', vs.txCat)}${st().categories.sort(M.byOrder).map(c => opt(c.id, `${GROUP_LABEL[c.group]} · ${c.name}`, vs.txCat)).join('')}</select>
  </div>
  <div class="row card"><span>수입 <b class="pos">${won(inc)}</b></span><span>지출 <b class="neg">${won(exp)}</b></span></div>
  ${list.length ? Object.keys(byDay).map(d => `<div class="day"><div class="day-h">${U.mdLabel(d)} (${U.wdLabel(d)})</div>${txList(byDay[d], false)}</div>`).join('') : '<p class="empty">이 달에 기록이 없어요.</p>'}`;
}

// ── 계획: 다음 달 유동 가능액 ─────────────────────────
function vPlan() {
  const s = st(), t = today(), ym = U.ymOf(t);
  vs.planM = vs.planM || U.addMonths(ym, 1);
  const months = [0, 1, 2, 3].map(i => U.addMonths(ym, i));
  const f = M.forecast(s, vs.planM, t);
  const hasRec = s.recurring.some(r => r.active);
  const line = (label, total, items, sign, key) => `
    <details class="fline"><summary><span>${label}</span><b class="${total ? (sign < 0 ? 'neg' : 'pos') : 'muted'}">${total ? (sign < 0 ? '−' : '+') : ''}${won(total)}</b></summary>
    ${items.length ? items.map(i => `<div class="row small"><span>${U.mdLabel(i.date)} ${esc(i.name)}</span><span>${won(i.amount)}</span></div>`).join('') : `<div class="small muted">반복 거래에 ${key}을(를) 등록하면 자동으로 들어가요.</div>`}
    </details>`;
  const methodTxt = { pace: '지금 쓰는 속도로 추정', budget: '카드 예산으로 추정', history: '지난 결제액으로 추정', none: '' };
  const cardLines = f.cards.map(c => `<div class="row small"><span>${dot(c.card.color)} ${esc(c.card.name)} <span class="muted">${U.mdLabel(c.payDate)} 결제</span></span><span>${won(c.total)}</span></div>
      <div class="small muted indent">확정 ${won(c.confirmedLeft)}${c.recurring ? ` + 반복 ${won(c.recurring)}` : ''}${c.estimate ? ` + 예상 ${won(c.estimate)} (${methodTxt[c.method]})` : ''}</div>`).join('');
  const plansIn = f.plans;
  const later = s.plans.filter(p => p.status === 'planned' && !p.month);
  const leftCls = f.left < 0 ? 'bad' : f.left < f.free * 0.1 ? 'warn' : 'good';
  return `
  <div class="tabs">${months.map(m => `<button class="tab${m === vs.planM ? ' on' : ''}" data-act="planM" data-m="${m}">${m === ym ? '이번 달' : U.mLabel(m)}</button>`).join('')}</div>
  ${!hasRec ? `<div class="alert">🔁 <b>반복 거래</b>에 월급·고정비·저축을 등록하면 이 계산이 정확해져요. <a class="btn small" href="#recurring">등록하러 가기</a></div>` : ''}
  <section class="card forecast">
    <h2>${U.ymLabel(vs.planM)} 돈 흐름 <small class="muted">(통장에서 실제로 나가는 날 기준)</small></h2>
    ${line('들어올 돈', f.tIncome, f.income, 1, '월급·수당')}
    ${line('고정비 (통장·현금)', f.tFixed, f.fixed, -1, '월세·관리비 등')}
    ${line('저축·대출 상환', f.tSaving, f.saving, -1, '적금 이체')}
    <details class="fline" open><summary><span>카드값 (이 달 결제분)</span><b class="${f.tCards ? 'neg' : 'muted'}">${f.tCards ? '−' : ''}${won(f.tCards)}</b></summary>${cardLines || '<div class="small muted">이 달에 결제될 카드값이 없어요.</div>'}</details>
    <div class="fline total"><span>유동 가능액</span><b class="${signCls(f.free)}">${won(f.free)}</b></div>
    <div class="fline"><span>구매 계획</span><b class="${f.tPlans ? 'neg' : 'muted'}">${f.tPlans ? '−' : ''}${won(f.tPlans)}</b></div>
    <div class="fline total ${leftCls}"><span>남는 여유</span><b>${won(f.left)}</b></div>
    ${f.left < 0 ? `<p class="small neg">⚠️ ${won(-f.left)} 부족해요. 아래 계획 중 미룰 수 있는 것을 다음 달로 옮겨 보세요.</p>` : ''}
  </section>
  <section class="card">
    <div class="row"><b>${U.mLabel(vs.planM)}에 돈이 나가는 구매 계획</b><button class="btn small primary" data-act="newPlan" data-m="${vs.planM}">＋ 계획 추가</button></div>
    ${plansIn.length ? plansIn.map(planRow).join('') : '<p class="empty small">이 달에 잡힌 계획이 없어요.</p>'}
  </section>
  <section class="card">
    <div class="row"><b>언젠가 살 것 (시기 미정)</b><button class="btn small" data-act="newPlan" data-m="">＋ 추가</button></div>
    ${later.length ? later.map(planRow).join('') : '<p class="empty small">시기를 정하지 않은 계획이 여기에 모여요.</p>'}
  </section>
  <p class="small muted">💡 카드로 사는 계획은 <b>결제되는 달</b>에 잡혀요. 예: 12월 20일 신용카드 구매 → 1월 결제.</p>`;
}
function planRow(p) {
  const s = st(), t = today();
  const pm = M.planPayMonth(s, p, t);
  const a = M.accMap(s)[p.accountId];
  return `<div class="plan">
    <div><b>${esc(p.name)}</b> <span class="small">${won(p.amount)}</span>
      <div class="small muted">${p.month ? `${U.mLabel(p.month)} 구매` : '시기 미정'}${a ? ` · ${esc(a.name)}` : ''}${pm && pm !== p.month ? ` → <b>${U.mLabel(pm)} 결제</b>` : ''}${p.memo ? ' · ' + esc(p.memo) : ''}</div></div>
    <div class="plan-act">
      ${p.month ? `<button class="btn small" data-act="planShift" data-id="${p.id}">다음 달로 ▶</button>` : ''}
      <button class="btn small primary" data-act="planBuy" data-id="${p.id}">샀어요</button>
      <button class="btn small ghost" data-act="editPlan" data-id="${p.id}">수정</button>
    </div></div>`;
}

// ── 더보기 ─────────────────────────────────────────
function vMore() {
  const items = ['savings', 'report', 'cards', 'plan', 'vault', 'accounts', 'categories', 'settings'];
  const desc = {
    cards: '카드별 사용액 · 결제일 · 청구 예정', plan: '사고 싶은 것을 다음 달로 미루기',
    savings: '1.2억 진행률 · 상여 · 목표별 현황', vault: '현금 입고 확인 · 꺼내 쓴 기록 · 실사',
    report: '분류별 지출 · 예산 · 용돈 총액 · 연말정산', accounts: '통장 · 카드 · 저축 · 대출 이름과 설정',
    categories: '분류 이름 · 공동/개인 · 공개 방식', recurring: '월급 · 고정비 · 적금 자동 기록', settings: '비밀번호 · PIN · 백업 · 업데이트',
  };
  return `<div class="menu">${items.map(k => `<a class="menu-item" href="#${k}"><span class="mi">${ROUTES[k].icon}</span><span><b>${ROUTES[k].t}</b><small>${desc[k]}</small></span><span class="chev">›</span></a>`).join('')}</div>
  <p class="small muted center">우리집 가계부 v${APP_VERSION} · 데이터는 이 기기 안에만 저장돼요</p>`;
}

// ── 저축 목표 ───────────────────────────────────────
function vSavings() {
  const s = st(), t = today();
  vs.year = vs.year || U.yearOf(t);
  const p = M.savingsProgress(s, vs.year, t);
  const { bal } = M.balances(s);
  const gt = s.settings.goalTargets;
  const statusTxt = { good: '🟢 순항', warn: '🟡 주의', bad: '🔴 조정 필요' };
  const goals = ['house', 'edu', 'retire'].map(g => {
    const v = p.goal[g] || 0, tg = Number(gt[g]) || 0;
    return `<div class="goal"><div class="row"><span>${GOAL_LABEL[g]}</span><span class="small">${man(v)} / ${man(tg)}</span></div>${bar(tg ? v / tg * 100 : 0)}</div>`;
  }).join('');
  const svAccs = accs(['savings']);
  const inT = svAccs.filter(a => a.includeInTarget), outT = svAccs.filter(a => !a.includeInTarget);
  const accRow = a => `<button class="acc-row" data-act="editAcc" data-id="${a.id}"><span>${dot(a.color)} ${esc(a.name)} <small class="muted">${GOAL_LABEL[a.goal || 'etc']}${a.wallet === 'me' ? ' · 🔒나만' : ''}</small></span><b>${won(bal[a.id])}</b></button>`;
  const ex = s.settings.excess;
  return `
  <div class="monthnav"><button class="btn ghost" data-act="ynav" data-d="-1">◀</button><b>${vs.year}년 (귀속 기준)</b><button class="btn ghost" data-act="ynav" data-d="1">▶</button></div>
  <section class="card">
    <div class="row"><b>1.2억 목표 진행</b><span>${statusTxt[p.status]}</span></div>
    <div class="big-num">${man(p.net)} <small class="muted">/ ${man(p.target)}</small></div>
    ${bar(p.target ? p.net / p.target * 100 : 0)}
    <div class="kv"><span>이번 달까지 모았어야 할 금액</span><b>${man(p.pace)}</b></div>
    <div class="kv"><span>지금 상태</span><b class="${p.net >= p.pace ? 'pos' : 'neg'}">${p.net >= p.pace ? '앞섬 ' : '뒤처짐 '}${man(Math.abs(p.net - p.pace))}</b></div>
    <div class="kv"><span>연말 예상 도달액</span><b>${man(p.projection)}</b></div>
    <div class="small muted">= 지금까지 ${man(p.net)} + 남은 정기저축 + 아직 안 받은 최소 상여 ${man(p.bonusLeft)}</div>
  </section>
  <section class="card"><b>목표별</b>${goals}</section>
  <section class="card">
    <b>누가 얼마나</b>
    <div class="kv"><span>${esc(people().me)}</span><b>${man(p.person.me)}</b></div>
    <div class="kv"><span>${esc(people().spouse)}</span><b>${man(p.person.spouse)}</b></div>
    <div class="kv"><span>그중 상여에서</span><b>${man(p.bonus)}</b></div>
  </section>
  <section class="card">
    <b>목표 설정</b>
    <form data-form="target" class="stack">
      <label>연간 목표 ${money('target', s.settings.target)}</label>
      <label>최소 상여 저축 (부부 합계, 세후) ${money('minBonus', s.settings.minBonus)}</label>
      <div class="kv"><span>→ 월 정기저축 목표</span><b>${won(p.monthly)}</b></div>
      <div class="grid3 tight">
        <label>🏠 주택 ${money('house', gt.house)}</label>
        <label>🎓 교육 ${money('edu', gt.edu)}</label>
        <label>🌅 노후 ${money('retire', gt.retire)}</label>
      </div>
      <div class="grid2 tight">
        <label>상여 초과분 → 주택 % <input name="exHouse" inputmode="numeric" value="${ex.house}"></label>
        <label>→ 비상금·조기상환 % <input name="exReserve" inputmode="numeric" value="${ex.reserve}"></label>
      </div>
      <button class="btn primary" type="submit">저장</button>
    </form>
  </section>
  <section class="card">
    <b>💰 상여 배분 계산기</b>
    <form data-form="bonusCalc" class="stack">
      <label>받은 상여 (세후) ${money('amount', 0)}</label>
      <button class="btn" type="submit">배분 보기</button>
      <div data-out></div>
    </form>
  </section>
  <section class="card"><b>1.2억에 포함되는 저축</b>${inT.map(accRow).join('') || '<p class="empty small">없음</p>'}
    <b class="mt">포함 안 되는 저축</b>${outT.map(accRow).join('') || '<p class="empty small">없음</p>'}
    <p class="small muted">통장을 눌러 목표·포함 여부·공유 여부를 바꿀 수 있어요. 저축은 ＋ → <b>이체</b>로 기록하세요.</p></section>`;
}

// ── 금고 ──────────────────────────────────────────
function vVault() {
  const s = st();
  const vaults = accs(['vault']);
  if (!vaults.length) return '<p class="empty">금고 계정이 없어요. 계정 관리에서 "금고" 종류로 추가하세요.</p>';
  const v = vaults[0];
  const { bal, pending } = M.balances(s);
  const b = bal[v.id] || 0;
  const cap = Number(s.settings.vaultCap) || 0;
  const hist = M.live(s).filter(x => x.accountId === v.id || x.toAccountId === v.id).sort((a, c) => c.date.localeCompare(a.date) || (c.createdAt || 0) - (a.createdAt || 0)).slice(0, 30);
  const lc = s.settings.lastVaultCount;
  return `
  <section class="hero">
    <div class="muted">${esc(v.name)} 잔액</div>
    <div class="hero-num">${won(b)}</div>
    ${cap && b > cap ? `<div class="alert warn small">보유 상한선 ${won(cap)}을 넘었어요. 통장 입금을 권해요 (자금 출처 증빙에 도움).</div>` : ''}
    <div class="muted small">${lc ? `마지막 실사 ${U.mdLabel(lc.date)} · ${esc(who(lc.by))}` : '아직 실사 기록이 없어요'}</div>
  </section>
  <div class="btnrow">
    <button class="btn primary" data-act="vaultIncome">＋ 현금 수입</button>
    <button class="btn" data-act="vaultOut">➖ 꺼내기</button>
    <button class="btn" data-act="vaultCount">🔍 실사</button>
  </div>
  <section class="card">
    <b>⏳ 금고에 아직 안 넣은 현금</b>
    ${pending.length ? pending.map(x => `<div class="plan"><div><b>${esc(catName(x.categoryId))}</b> ${won(x.amount)}<div class="small muted">${U.mdLabel(x.date)} · 받은 사람 ${esc(who(x.receivedBy))}</div></div>
      <div class="plan-act"><button class="btn small primary" data-act="vaultIn" data-id="${x.id}" data-w="me">${esc(people().me)}가 넣음</button><button class="btn small" data-act="vaultIn" data-id="${x.id}" data-w="spouse">${esc(people().spouse)}가 넣음</button></div></div>`).join('') : '<p class="empty small">모두 금고에 들어갔어요 ✅</p>'}
  </section>
  <section class="card"><b>최근 금고 기록</b>${hist.length ? txList(hist, true) : '<p class="empty small">기록이 없어요</p>'}</section>
  <p class="small muted">👫 금고는 공동 관리예요. 나중에 공유를 켜면 누가 언제 얼마를 넣고 뺐는지 두 사람 모두 봐요.</p>`;
}

// ── 월간 리포트 ─────────────────────────────────────
function vReport() {
  const s = st();
  vs.repMonth = vs.repMonth || curBook();
  const ms = M.monthSummary(s, vs.repMonth);
  const groups = ['fixed', 'living', 'personal'];
  const C = M.catMap(s);
  const sections = groups.map(g => {
    const list = cats([g]);
    const rows = list.map(c => {
      const used = ms.byCat[c.id] || 0, bud = Number(s.budgets[c.id]) || 0;
      if (!used && !bud) return '';
      const pct = bud ? used / bud * 100 : 0;
      return `<button class="catrow" data-act="setBudget" data-id="${c.id}"><div class="row"><span>${esc(c.name)}</span><span><b>${won(used)}</b>${bud ? ` <small class="muted">/ ${man(bud)}</small>` : ''}</span></div>${bud ? bar(pct, pctCls(pct)) : ''}</button>`;
    }).join('');
    return `<section class="card"><div class="row"><b>${GROUP_LABEL[g]}</b><b>${won(ms.group[g])}</b></div>${rows || '<p class="empty small">기록 없음</p>'}
      <button class="btn link small" data-act="budgetList" data-g="${g}">예산 정하기</button></section>`;
  }).join('');
  const sep = Object.entries(ms.allowance.separate);
  const Y = Number(vs.repMonth.slice(0, 4));
  const tax = M.yearTax(s, Y);
  return `
  ${monthNav('repMonth', vs.repMonth)}
  <section class="grid3">
    <div class="tile"><span>수입</span><b class="pos">${man(ms.income)}</b></div>
    <div class="tile"><span>지출</span><b class="neg">${man(ms.expense)}</b>${ms.moving ? `<small>이사 특별 ${man(ms.moving)} 포함</small>` : ''}</div>
    <div class="tile"><span>저축·상환</span><b>${man(ms.saving)}</b></div>
  </section>
  ${sections}
  <section class="card">
    <b>👫 남편에게 보일 내 개인 지출</b>
    <div class="kv"><span>용돈 총액</span><b>${won(ms.allowance.include)}</b></div>
    ${sep.map(([id, v]) => `<div class="kv"><span>${esc((C[id] || {}).name || '')} (별도 합계)</span><b>${won(v)}</b></div>`).join('')}
    <p class="small muted">어디서 무엇을 샀는지는 보이지 않아요. 완전 비공개 항목은 여기에 나오지 않아요. (부부 공유는 다음 업데이트에서 켜져요)</p>
  </section>
  <section class="card">
    <b>🧾 ${Y}년 연말정산 참고 합계</b>
    ${Object.keys(tax).length ? Object.entries(tax).map(([k, v]) => `<div class="kv"><span>${TAX_LABEL[k] || k}</span><b>${won(v)}</b></div>`).join('') : '<p class="empty small">표시된 항목이 없어요</p>'}
    <p class="small muted">실제 공제 여부와 요건은 그해 기준으로 확인하세요.</p>
  </section>`;
}

// ── 계정 관리 ───────────────────────────────────────
function vAccounts() {
  const s = st();
  const { bal } = M.balances(s);
  const groups = TYPE_ORDER.map(tp => {
    const list = s.accounts.filter(a => a.type === tp).sort(M.byOrder);
    if (!list.length) return '';
    const isDebt = tp === 'credit' || tp === 'hybrid' || tp === 'loan';
    return `<section class="card"><b>${TYPE_LABEL[tp]}</b>${list.map((a, i) => `
      <div class="acc-line${a.archived ? ' archived' : ''}">
        <button class="acc-row" data-act="editAcc" data-id="${a.id}"><span>${dot(a.color)} ${esc(a.name)} ${a.wallet === 'shared' ? '<em class="tag">공동</em>' : '<em class="tag">개인</em>'}${a.archived ? ' <em class="tag">보관</em>' : ''}</span>
        <b class="${isDebt && bal[a.id] > 0 ? 'neg' : ''}">${isDebt ? (bal[a.id] > 0 ? '갚을 돈 ' : '') : ''}${won(bal[a.id])}</b></button>
        <span class="updown"><button class="btn ghost small" data-act="moveAcc" data-id="${a.id}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="위로">▲</button><button class="btn ghost small" data-act="moveAcc" data-id="${a.id}" data-d="1" ${i === list.length - 1 ? 'disabled' : ''} aria-label="아래로">▼</button></span>
      </div>`).join('')}</section>`;
  }).join('');
  return `<button class="btn primary block" data-act="newAcc">＋ 계정 추가</button>${groups}
  <p class="small muted">이름을 눌러 바꾸면 지난 기록도 모두 새 이름으로 보여요. 안 쓰는 계정은 지우지 말고 '보관'하세요.</p>`;
}

// ── 분류 관리 ───────────────────────────────────────
function vCategories() {
  const s = st();
  return `<button class="btn primary block" data-act="newCat">＋ 분류 추가</button>` + ['income', 'fixed', 'living', 'personal'].map(g => {
    const list = s.categories.filter(c => c.group === g).sort(M.byOrder);
    return `<section class="card"><b>${GROUP_LABEL[g]}</b>${list.map((c, i) => `
      <div class="acc-line${c.archived ? ' archived' : ''}">
        <button class="acc-row" data-act="editCat" data-id="${c.id}"><span>${esc(c.name)}
          ${g !== 'income' ? (c.wallet === 'shared' ? '<em class="tag">공동</em>' : `<em class="tag">개인 · ${ALLOW_LABEL[c.allowanceMode || 'include']}</em>`) : ''}
          ${c.taxTag ? '<em class="tag">🧾</em>' : ''}${c.cashIncome ? '<em class="tag">금고</em>' : ''}${c.bonus ? '<em class="tag">상여</em>' : ''}${c.archived ? '<em class="tag">보관</em>' : ''}</span><span class="chev">›</span></button>
        <span class="updown"><button class="btn ghost small" data-act="moveCat" data-id="${c.id}" data-d="-1" ${i === 0 ? 'disabled' : ''}>▲</button><button class="btn ghost small" data-act="moveCat" data-id="${c.id}" data-d="1" ${i === list.length - 1 ? 'disabled' : ''}>▼</button></span>
      </div>`).join('')}</section>`;
  }).join('');
}

// ── 반복 거래 ───────────────────────────────────────
function vRecurring() {
  const s = st();
  const list = [...s.recurring].sort((a, b) => a.day - b.day);
  return `<button class="btn primary block" data-act="newRec">＋ 반복 거래 추가</button>
  <section class="card">${list.length ? list.map(r => `
    <div class="acc-line${r.active ? '' : ' archived'}">
      <button class="acc-row" data-act="editRec" data-id="${r.id}"><span><b>매월 ${r.day}일</b> ${esc(r.name)} <em class="tag">${REC_TYPE[r.type]}</em>
        <small class="muted block">${esc(accName(r.accountId))}${r.type === 'transfer' ? ' → ' + esc(accName(r.toAccountId)) : ' · ' + esc(catName(r.categoryId))}</small></span>
        <b class="${r.type === 'income' ? 'pos' : r.type === 'expense' ? 'neg' : ''}">${won(r.amount)}</b></button>
      <label class="switch"><input type="checkbox" data-toggle-rec="${r.id}" ${r.active ? 'checked' : ''}><span>${r.active ? '사용' : '꺼짐'}</span></label>
    </div>`).join('') : '<p class="empty">아직 없어요.</p>'}</section>
  <p class="small muted">켜 둔 반복 거래는 그날이 되면 앱을 열 때 자동으로 기록돼요. 새로 켠 항목은 이미 지난 이번 달 날짜는 건너뛰고 다음부터 기록해요. 계획 화면의 '다음 달 유동 가능액'도 이 목록으로 계산해요.</p>`;
}

// ── 설정·보안 ───────────────────────────────────────
function vSettings() {
  const s = st();
  const set = s.settings;
  const pinOn = !!(S.meta && S.meta.pin);
  return `
  <section class="card"><b>🔐 잠금</b>
    <div class="kv"><span>빠른 잠금해제 PIN</span><b>${pinOn ? '사용 중' : '꺼짐'}</b></div>
    <p class="small muted">PIN은 편의 기능이에요. 7일마다 한 번은 비밀번호로 열어야 하고, 5번 틀리면 PIN이 꺼져요. 휴대폰 화면 잠금과 함께 쓰세요.</p>
    <div class="btnrow">${pinOn ? '<button class="btn" data-act="pinOff">PIN 끄기</button>' : ''}<button class="btn" data-act="pinSet">${pinOn ? 'PIN 바꾸기' : 'PIN 설정'}</button></div>
    <label>가계부 한 달 시작일 <select data-setting="monthStart">${[1, 5, 10, 15, 20, 21, 25].map(d => opt(d, d === 1 ? '매달 1일 (달력 그대로)' : `매달 ${d}일 (월급날 기준)`, set.monthStart || 1)).join('')}</select></label>
    <label>자동 잠금 <select data-setting="autoLockMin">${[1, 3, 5, 10, 30].map(m => opt(m, `앱을 벗어나고 ${m}분 뒤`, set.autoLockMin)).join('')}</select></label>
    <button class="btn" data-act="pwChange">비밀번호 바꾸기</button>
    <p class="small muted">비밀번호를 잊으면 잠금 화면의 '비밀번호를 잊었어요'에서 <b>복구 코드</b>로 새 비밀번호를 만들 수 있어요. 복구 코드는 바뀌지 않아요.</p>
  </section>
  <section class="card"><b>💾 백업</b>
    <div class="kv"><span>마지막 백업</span><b>${set.lastBackup ? new Date(set.lastBackup).toLocaleString('ko-KR') : '없음'}</b></div>
    <p class="small muted">백업 파일은 잠긴 상태로 만들어져요. 여는 데 지금 비밀번호나 복구 코드가 필요해요. PC나 내 구글 드라이브에 보관하세요.</p>
    <div class="btnrow"><button class="btn primary" data-act="backup">백업 파일 만들기</button>
    <label class="btn file">백업에서 복원<input type="file" accept=".json,application/json" data-file="restoreIn" hidden></label></div>
  </section>
  <section class="card"><b>👤 이름과 금고</b>
    <form data-form="people" class="stack">
      <div class="grid2 tight"><label>나 <input name="me" value="${esc(set.people.me)}" maxlength="10"></label><label>배우자 <input name="spouse" value="${esc(set.people.spouse)}" maxlength="10"></label></div>
      <label>금고 보유 상한선 <small class="muted">(넘으면 통장 입금 알림, 0이면 끔)</small> ${money('vaultCap', set.vaultCap)}</label>
      <button class="btn primary" type="submit">저장</button>
    </form>
  </section>
  <section class="card"><b>🔄 업데이트</b>
    <div class="kv"><span>지금 버전</span><b>v${APP_VERSION}</b></div>
    <p class="small muted">새 버전이 있어도 저절로 바뀌지 않아요. 직접 '업데이트'를 눌러야 적용돼요.</p>
    <div class="btnrow">${updateReady ? '<button class="btn primary" data-act="applyUpdate">새 버전 적용</button>' : ''}<button class="btn" data-act="checkUpdate">업데이트 확인</button></div>
  </section>
  <section class="card"><b>📥 엑셀 정리분 가져오기</b>
    <p class="small muted">토리가 만들어 준 가져오기 파일(.json)을 넣으면 거래·계정·분류가 한 번에 들어가요. 같은 파일은 두 번 들어가지 않아요. 다 넣은 뒤에는 휴대폰에서 그 파일을 지워 주세요.</p>
    ${(s.imports || []).map(i => `<div class="kv small"><span>${esc(i.title)}</span><b>${i.count}건 · ${new Date(i.at).toLocaleDateString('ko-KR')}</b></div>`).join('')}
    <label class="btn file">가져오기 파일 고르기<input type="file" accept=".json,application/json" data-file="importData" hidden></label>
  </section>
  <section class="card"><b>☁️ 기기 동기화 · 부부 공유</b>
    <p class="small muted">구글 드라이브 '잠긴 상자' 동기화와 남편 공유는 다음 업데이트에서 추가돼요. 그 전까지는 백업 파일로 기기를 옮길 수 있어요.</p>
  </section>
  <section class="card danger"><b>⚠️ 모든 데이터 지우기</b>
    <p class="small muted">이 기기의 가계부를 완전히 지워요. 백업이 없으면 되돌릴 수 없어요.</p>
    <button class="btn danger" data-act="wipe">이 기기에서 지우기</button>
  </section>`;
}

// ── 엑셀 정리분 가져오기 ──────────────────────────────
// 파일은 이름으로 계정·분류를 가리킨다. 없으면 만들고, 있으면 그대로 쓴다.
let importFile = null;
function importPreview(obj) {
  const s = st();
  if ((s.imports || []).some(i => i.key === obj.importKey)) return toast('이미 가져온 파일이에요');
  importFile = obj;
  const replaced = (s.imports || []).filter(i => (obj.replaces || []).includes(i.key));
  let inc = 0, exp = 0, trf = 0;
  for (const t of obj.tx) { if (t.type === 'income') inc += t.amount; else if (t.type === 'expense') exp += t.amount; else trf += t.amount; }
  const renamedTo = new Set((obj.renameAccounts || []).filter(r => s.accounts.some(x => x.name === r.from)).map(r => r.to));
  const newAcc = (obj.accounts || []).filter(a => !s.accounts.some(x => x.name === a.name) && !renamedTo.has(a.name));
  const renames = (obj.renameAccounts || []).filter(r => s.accounts.some(x => x.name === r.from) && !s.accounts.some(x => x.name === r.to));
  const newCat = (obj.categories || []).filter(c => !s.categories.some(x => x.name === c.name));
  const touched = replaced.length ? '' : (obj.expect || []).map(e => {
    const a = s.accounts.find(x => x.name === e.account) || s.accounts.find(x => (obj.renameAccounts || []).some(r => r.to === e.account && r.from === x.name));
    const used = a && (Number(a.initial) || M.live(s).some(t => t.accountId === a.id || t.toAccountId === a.id));
    return used ? `<p class="small neg">⚠️ '${esc(e.account)}'에 이미 기록이 있어요. 가져온 뒤 잔액은 기존 기록까지 더해져요.</p>` : '';
  }).join('');
  openSheet(`<div class="stack">
    <div class="sheet-head"><b>가져오기 확인</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <b>${esc(obj.title || '')}</b>
    ${replaced.map(i => `<p class="small">♻️ 먼저 넣었던 '${esc(i.title)}' ${i.count}건은 지우고 새로 넣어요.</p>`).join('')}
    <div class="kv"><span>거래</span><b>${obj.tx.length}건</b></div>
    <div class="kv"><span>수입</span><b class="pos">${won(inc)}</b></div>
    <div class="kv"><span>지출</span><b class="neg">${won(exp)}</b></div>
    <div class="kv"><span>이체 (저축·카드값 등)</span><b>${won(trf)}</b></div>
    ${renames.length ? `<div class="small muted">이름 바꿀 계정: ${renames.map(r => `${esc(r.from)} → ${esc(r.to)}`).join(', ')}</div>` : ''}
    ${newAcc.length ? `<div class="small muted">새로 만들 계정: ${newAcc.map(a => esc(a.name)).join(', ')}</div>` : ''}
    ${newCat.length ? `<div class="small muted">새로 만들 분류: ${newCat.map(c => esc(c.name)).join(', ')}</div>` : ''}
    ${(obj.expect || []).map(e => `<div class="kv"><span>가져온 뒤 ${esc(e.account)} 잔액 (${esc(e.label || '')})</span><b>${won(e.balance)}</b></div>`).join('')}
    ${touched}
    <button class="btn primary big" data-act="doImport">가져오기</button>
  </div>`);
}

function applyImport(obj) {
  const s = st();
  const findAcc = n => s.accounts.find(a => a.name === n);
  const findCat = n => s.categories.find(c => c.name === n);
  for (const key of obj.replaces || []) {
    if (!s.imports.some(i => i.key === key)) continue;
    s.tx = s.tx.filter(t => !(t.importKey && t.importKey.startsWith(key + ':')));
    s.imports = s.imports.filter(i => i.key !== key);
  }
  for (const r of obj.renameAccounts || []) {
    if (!findAcc(r.to)) { const a = findAcc(r.from); if (a) a.name = r.to; }
  }
  for (const r of obj.renameCategories || []) {
    if (!findCat(r.to)) { const c = findCat(r.from); if (c) c.name = r.to; }
  }
  for (const c of obj.categories || []) {
    if (!findCat(c.name)) s.categories.push({ id: U.uid(), wallet: 'shared', allowanceMode: 'include', taxTag: '', archived: false, order: s.categories.length, ...c });
  }
  for (const spec of obj.accounts || []) {
    const { payAccount, linkedAccount, update, ...a } = spec;
    let x = findAcc(a.name);
    if (x && update) {
      const { initial, ...props } = a;
      Object.assign(x, props, { archived: false });
      if (initial) x.initial = Number(initial);
    } else if (!x) {
      x = { id: U.uid(), wallet: 'me', initial: 0, archived: false, color: PALETTE[s.accounts.length % PALETTE.length], order: s.accounts.length, ...a };
      if (M.isCard(x)) Object.assign(x, { cycleStart: 1, cycleOffset: 1, payDay: 14, budget: 0, smsKey: '', ...a });
      s.accounts.push(x);
    } else if (a.initial) {
      x.initial = (Number(x.initial) || 0) + Number(a.initial);
    }
    if (payAccount && findAcc(payAccount)) x.payAccountId = findAcc(payAccount).id;
    if (linkedAccount && findAcc(linkedAccount)) x.linkedAccountId = findAcc(linkedAccount).id;
  }
  let n = 0;
  const skipped = [];
  for (const it of obj.tx) {
    const a = findAcc(it.account);
    const to = it.to ? findAcc(it.to) : null;
    const c = it.category ? findCat(it.category) : null;
    if (!a || (it.type === 'transfer' && !to) || (it.type !== 'transfer' && !c)) { skipped.push(it.memo || it.merchant || it.key); continue; }
    const t = { id: U.uid(), createdAt: Date.now() + n, updatedAt: Date.now(), importKey: `${obj.importKey}:${it.key}`, type: it.type, amount: Number(it.amount), date: it.date, accountId: a.id };
    if (it.type === 'transfer') {
      t.toAccountId = to.id;
      if (to.type === 'savings') { t.attribYear = U.yearOf(it.date); t.person = it.person || 'me'; }
    } else t.categoryId = c.id;
    if (it.memo) t.memo = it.memo;
    if (it.merchant) t.merchant = it.merchant;
    if (it.shared) t.shared = true;
    if (it.type === 'expense' && a.type === 'hybrid') t.payMode = it.payMode || 'check';
    if (it.type === 'income' && a.type === 'vault') t.vaultStatus = 'in';
    s.tx.push(t);
    n++;
  }
  if (obj.removeRecurring) s.recurring = s.recurring.filter(r => !obj.removeRecurring.includes(r.name));
  for (const r of obj.recurring || []) {
    const a = findAcc(r.account), to = r.to ? findAcc(r.to) : null, c = r.category ? findCat(r.category) : null;
    if (!a || (r.type === 'transfer' ? !to : !c)) { skipped.push('반복: ' + r.name); continue; }
    if (s.recurring.some(x => x.name === r.name)) continue;
    const rec = { id: U.uid(), name: r.name, type: r.type, amount: Number(r.amount), day: Number(r.day), accountId: a.id, active: true, lastGen: null };
    if (to) rec.toAccountId = to.id;
    if (c) rec.categoryId = c.id;
    if (r.memo) rec.memo = r.memo;
    if (r.manual) { rec.manual = true; rec.since = r.since || U.ymOf(today()); }
    if (r.type === 'fund') { rec.categoryIds = [c.id]; delete rec.categoryId; rec.since = r.since || curBook(); }
    rec.lastGen = M.initLastGen(rec, today());
    s.recurring.push(rec);
  }
  if (obj.settings) {
    if (obj.settings.monthStart) s.settings.monthStart = Number(obj.settings.monthStart);
    if (obj.settings.mainAccount && findAcc(obj.settings.mainAccount)) s.settings.mainAccountId = findAcc(obj.settings.mainAccount).id;
  }
  const usedCat = new Set(M.live(s).map(t => t.categoryId));
  for (const name of obj.archiveCategoriesIfUnused || []) {
    const c = findCat(name);
    if (c && !usedCat.has(c.id) && !s.recurring.some(r => r.categoryId === c.id)) c.archived = true;
  }
  for (const name of obj.archiveIfUnused || []) {
    const a = findAcc(name);
    if (a && !Number(a.initial) && !M.live(s).some(t => t.accountId === a.id || t.toAccountId === a.id)
      && !s.accounts.some(x => !x.archived && (x.payAccountId === a.id || x.linkedAccountId === a.id))) a.archived = true;
  }
  s.imports.push({ key: obj.importKey, title: obj.title || '가져오기', at: Date.now(), count: n });
  return { n, skipped };
}

const VIEWS = { fixed: vFixed, home: vHome, cards: vCards, tx: vTx, plan: vPlan, more: vMore, savings: vSavings, vault: vVault, report: vReport, accounts: vAccounts, categories: vCategories, recurring: vRecurring, settings: vSettings };

// ── 입력 시트 ───────────────────────────────────────
function openEntry(o = {}) {
  const s = st(), t = today();
  const base = o.tx ? { ...o.tx } : {
    type: o.type || 'expense', amount: o.amount || 0, date: t, accountId: o.accountId || '', toAccountId: o.toAccountId || '',
    categoryId: o.categoryId || '', memo: o.memo || '', merchant: '', payMode: 'check', planId: o.planId,
  };
  if (o.smsText) {
    const p = parseSms(o.smsText, s.accounts, s.merchantMap);
    Object.assign(base, {
      amount: p.amount || base.amount, date: p.date || base.date, merchant: p.merchant || '',
      accountId: p.accountId || base.accountId, categoryId: p.categoryId || base.categoryId, payMode: p.payMode || base.payMode,
    });
    base._parsed = p;
  }
  openSheet(entryHtml(base, !!o.tx));
  syncEntry();
}

function entryHtml(d, editing) {
  const s = st();
  const A = M.accMap(s);
  const type = d.type;
  const tabs = ['expense', 'income', 'transfer'].map(tp => `<button type="button" class="tab${tp === type ? ' on' : ''}" data-act="entryType" data-t="${tp}">${REC_TYPE[tp]}</button>`).join('');
  const chip = (name, v, label, sel, extra = '') => `<label class="chip"${extra}><input type="radio" name="${name}" value="${esc(v)}"${String(v) === String(sel) ? ' checked' : ''}><span>${label}</span></label>`;
  let body = '';
  if (type === 'transfer') {
    const from = accs(['bank', 'cash', 'vault', 'savings', 'loan']);
    const to = accs(['bank', 'cash', 'vault', 'savings', 'loan', 'credit', 'hybrid']);
    const y = U.yearOf(d.date || today());
    body = `
      <div class="grid2 tight"><label>보내는 곳<select name="fromId" data-sync>${accOptions(from, d.accountId, '선택')}</select></label>
      <label>받는 곳<select name="toId" data-sync>${accOptions(to, d.toAccountId, '선택')}</select></label></div>
      <div class="sv-opts" data-show="savings">
        <div class="grid2 tight">
          <label>귀속연도 <select name="attribYear">${[y - 1, y, y + 1].map(v => opt(v, `${v}년`, d.attribYear || y)).join('')}</select></label>
          <label>누가 <select name="person">${opt('me', people().me, d.person)}${opt('spouse', people().spouse, d.person)}</select></label>
        </div>
        <label class="check"><input type="checkbox" name="fromBonus"${d.fromBonus ? ' checked' : ''}> 상여에서 저축</label>
        <p class="small muted">1~2월에 받은 상여를 지난해 목표로 넣으려면 귀속연도를 지난해로 고르세요.</p>
      </div>`;
  } else {
    const accList = type === 'expense'
      ? [...accs(['hybrid', 'credit']), ...accs(['bank', 'cash', 'vault'])]   // 자주 쓰는 카드를 앞에
      : accs(['bank', 'cash', 'vault', 'savings']);
    const groups = type === 'expense' ? ['fixed', 'living', 'personal'] : ['income'];
    body = `
      <div class="field"><div class="lbl">${type === 'expense' ? '결제수단' : '받은 곳'}</div>
        <div class="chips">${accList.map(a => chip('accountId', a.id, `${dot(a.color)}${esc(a.name)}`, d.accountId, ` data-type="${a.type}"`)).join('')}</div></div>
      <div class="field" data-show="hybrid"><div class="lbl">겸용카드 결제 방식</div>
        <div class="chips">${chip('payMode', 'check', '✅ 체크 (통장에서 바로)', d.payMode || 'check')}${chip('payMode', 'credit', '🕒 신용 (나중에 청구)', d.payMode)}</div></div>
      ${groups.map(g => {
        const list = cats([g]);
        return list.length ? `<div class="field"><div class="lbl">${GROUP_LABEL[g]}</div><div class="chips">${list.map(c => chip('categoryId', c.id, esc(c.name), d.categoryId, ` data-cash="${c.cashIncome ? 1 : ''}" data-bonus="${c.bonus ? 1 : ''}"`)).join('')}</div></div>` : '';
      }).join('')}
      ${type === 'income' ? `
      <div class="field" data-show="vault"><label class="check"><input type="checkbox" name="pending"${d.vaultStatus === 'in' ? '' : ' checked'}> 아직 금고에 안 넣었어요 (미입고)</label>
        <label>받은 사람 <select name="receivedBy">${opt('me', people().me, d.receivedBy)}${opt('spouse', people().spouse, d.receivedBy)}</select></label></div>
      <div class="field" data-show="bonus"><div class="grid2 tight">
        <label>귀속연도 <select name="attribYear">${(() => { const y = U.yearOf(d.date || today()); const def = d.attribYear || (Number((d.date || today()).slice(5, 7)) <= 2 ? y - 1 : y); return [y - 1, y].map(v => opt(v, `${v}년`, def)).join(''); })()}</select></label>
        <label>받은 사람 <select name="person">${opt('me', people().me, d.person)}${opt('spouse', people().spouse, d.person)}</select></label></div>
        <p class="small muted">저장 후 저축 목표 화면의 '상여 배분 계산기'로 나눌 금액을 확인하세요.</p></div>` : ''}
      ${type === 'expense' ? `
      <label>가맹점 · 메모<input name="merchant" value="${esc(d.merchant || d.memo || '')}" maxlength="40" placeholder="예: 동네마트"></label>
      <div class="chips opts">
        <label class="chip"><input type="checkbox" name="shared"${d.shared === true ? ' checked' : ''}><span>👫 공동으로 처리</span></label>
        <label class="chip"><input type="checkbox" name="special"${d.special === 'moving' ? ' checked' : ''}><span>🚚 이사 특별지출</span></label>
      </div>` : ''}`;
  }
  const memoField = type === 'expense' ? '' : `<label>메모<input name="memo" value="${esc(d.memo || '')}" maxlength="40"></label>`;
  const parsed = d._parsed ? `<div class="alert small">📩 문자에서 읽었어요: ${d._parsed.amount ? won(d._parsed.amount) : '금액 못 찾음'}${d._parsed.merchant ? ' · ' + esc(d._parsed.merchant) : ''}${d._parsed.cancel ? ' · <b>취소 문자예요</b>' : ''}${d._parsed.accountId ? '' : ' · 카드를 골라 주세요'}</div>` : '';
  return `
  <form data-form="entry" class="entry" data-id="${esc(d.id || '')}" data-plan="${esc(d.planId || '')}">
    <input type="hidden" name="type" value="${type}">
    <div class="sheet-head"><b>${editing ? '기록 수정' : '새로 입력'}</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <div class="tabs">${tabs}</div>
    ${parsed}
    <div class="amount-row">${money('amount', d.amount, 'autofocus placeholder="0" class="money big"')}<span>원</span></div>
    <div class="quick">${[1000, 10000, 50000, 100000].map(v => `<button type="button" class="btn small" data-act="addAmt" data-v="${v}">+${v >= 10000 ? v / 10000 + '만' : v / 1000 + '천'}</button>`).join('')}<button type="button" class="btn small ghost" data-act="addAmt" data-v="0">지움</button></div>
    <label>날짜<input type="date" name="date" value="${esc(d.date || today())}" required></label>
    ${body}
    ${memoField}
    ${!editing && type === 'expense' ? '<details class="sms"><summary>📩 카드 문자 붙여넣기</summary><textarea name="sms" rows="4" placeholder="카드 승인 문자를 복사해서 붙여넣으세요"></textarea><button type="button" class="btn small" data-act="parseSms">문자 읽기</button></details>' : ''}
    <div class="sheet-foot">
      ${editing ? '<button type="button" class="btn danger" data-act="deleteTx">삭제</button>' : ''}
      <button class="btn primary big" type="submit">저장</button>
    </div>
  </form>`;
}

// 선택에 따라 보이는 칸을 바꾼다
function syncEntry() {
  const f = $sheet.querySelector('form[data-form="entry"]');
  if (!f) return;
  const A = M.accMap(st());
  const accId = f.querySelector('input[name="accountId"]:checked')?.value;
  const acc = A[accId];
  const catEl = f.querySelector('input[name="categoryId"]:checked');
  const toAcc = A[f.querySelector('select[name="toId"]')?.value];
  const show = (k, on) => f.querySelectorAll(`[data-show="${k}"]`).forEach(el => { el.hidden = !on; });
  show('hybrid', !!acc && acc.type === 'hybrid');
  show('vault', !!acc && acc.type === 'vault');
  show('bonus', !!catEl && catEl.closest('.chip').dataset.bonus === '1');
  show('savings', !!toAcc && toAcc.type === 'savings');
}

function readEntry(f) {
  const fd = new FormData(f);
  return {
    type: fd.get('type'), amount: U.parseMoney(fd.get('amount')), date: fd.get('date'),
    accountId: fd.get('accountId') || fd.get('fromId') || '', toAccountId: fd.get('toId') || '',
    categoryId: fd.get('categoryId') || '', payMode: fd.get('payMode') || 'check', memo: fd.get('memo') || '',
    merchant: fd.get('merchant') || '', shared: fd.get('shared') ? true : undefined, special: fd.get('special') ? 'moving' : undefined,
    attribYear: fd.get('attribYear') ? Number(fd.get('attribYear')) : undefined, person: fd.get('person') || undefined,
    fromBonus: !!fd.get('fromBonus'), receivedBy: fd.get('receivedBy') || undefined,
    vaultStatus: fd.get('pending') ? 'pending' : 'in', id: f.dataset.id || undefined, planId: f.dataset.plan || undefined,
  };
}

function saveEntry(f) {
  const s = st();
  const A = M.accMap(s), C = M.catMap(s);
  const d = readEntry(f);
  const err = m => { toast(m); return false; };
  if (!d.amount || d.amount <= 0) return err('금액을 입력해 주세요');
  if (!d.date) return err('날짜를 골라 주세요');
  const old = d.id ? s.tx.find(x => x.id === d.id) : null;
  const t = old ? { ...old } : { id: U.uid(), createdAt: Date.now() };
  for (const k of ['toAccountId', 'categoryId', 'payMode', 'shared', 'special', 'attribYear', 'person', 'fromBonus', 'receivedBy', 'vaultStatus', 'merchant', 'memo']) delete t[k];
  Object.assign(t, { type: d.type, amount: d.amount, date: d.date, accountId: d.accountId, updatedAt: Date.now() });
  if (d.type === 'transfer') {
    if (!d.accountId || !d.toAccountId) return err('보내는 곳과 받는 곳을 골라 주세요');
    if (d.accountId === d.toAccountId) return err('같은 계정끼리는 이체할 수 없어요');
    t.toAccountId = d.toAccountId;
    t.memo = d.memo.trim();
    const to = A[d.toAccountId];
    if (to && to.type === 'savings') { t.attribYear = d.attribYear || U.yearOf(d.date); t.person = d.person || 'me'; if (d.fromBonus) t.fromBonus = true; }
  } else {
    if (!d.accountId) return err(d.type === 'expense' ? '결제수단을 골라 주세요' : '받은 곳을 골라 주세요');
    if (!d.categoryId) return err('분류를 골라 주세요');
    t.categoryId = d.categoryId;
    const a = A[d.accountId];
    if (d.type === 'expense') {
      if (a.type === 'hybrid') t.payMode = d.payMode;
      const mer = d.merchant.trim();
      if (mer) { t.merchant = mer; s.merchantMap[mer] = d.categoryId; }
      if (d.shared) t.shared = true;
      if (d.special) t.special = d.special;
    } else {
      t.memo = d.memo.trim();
      if (a.type === 'vault') {
        t.vaultStatus = d.vaultStatus;
        t.receivedBy = d.receivedBy || 'me';
        if (old && old.vaultStatus === 'in' && d.vaultStatus === 'in') { t.vaultInAt = old.vaultInAt; t.vaultInBy = old.vaultInBy; }
      }
      const c = C[d.categoryId];
      if (c && c.bonus) { t.attribYear = d.attribYear; t.person = d.person || 'me'; }
    }
  }
  if (old) Object.assign(old, t); else s.tx.push(t);
  if (d.planId) {
    const p = s.plans.find(x => x.id === d.planId);
    if (p) { p.status = 'bought'; p.txId = t.id; }
  }
  closeSheet();
  commit(old ? '수정했어요' : '저장했어요');
  return true;
}

// ── 편집 시트들 ──────────────────────────────────────
function accSheet(a) {
  const s = st();
  const isNew = !a;
  a = a || { type: 'bank', wallet: 'me', color: PALETTE[s.accounts.length % PALETTE.length], initial: 0, cycleStart: 1, cycleOffset: 1, payDay: 14, goal: 'house', includeInTarget: true };
  const banks = accs(['bank']);
  const hasTx = !isNew && M.live(s).some(x => x.accountId === a.id || x.toAccountId === a.id);
  const tp = a.type;
  const initLabel = { credit: '지금 안 낸 카드값', hybrid: '지금 안 낸 카드값 (신용분)', loan: '지금 남은 대출 원금' }[tp] || '지금 잔액';
  const nowBal = isNew ? (a.initial || 0) : (M.balances(s).bal[a.id] || 0);
  openSheet(`
  <form data-form="acc" class="stack" data-id="${esc(a.id || '')}">
    <div class="sheet-head"><b>${isNew ? '계정 추가' : '계정 수정'}</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <label>이름<input name="name" value="${esc(a.name || '')}" maxlength="20" required autofocus></label>
    <label>종류<select name="type" data-acctype>${TYPE_ORDER.map(k => opt(k, TYPE_LABEL[k], tp)).join('')}</select></label>
    <label>누구 것 <select name="wallet">${opt('me', '개인 (나)', a.wallet)}${opt('shared', '공동 (부부)', a.wallet)}</select></label>
    <div class="field"><div class="lbl">색상</div><div class="chips">${PALETTE.map(c => `<label class="chip color"><input type="radio" name="color" value="${c}"${c === a.color ? ' checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div></div>
    <label>${initLabel} <small class="muted">(은행·카드 앱에 지금 보이는 금액. 고치면 앱 잔액이 이 금액으로 맞춰져요)</small>${money('nowBal', nowBal)}</label>
    <div data-for="bank"><label class="check"><input type="checkbox" name="isMain"${s.settings.mainAccountId && s.settings.mainAccountId === a.id ? ' checked' : ''}> 메인 통장 (홈에 이 통장 잔액을 크게 보여줘요)</label></div>
    <div data-for="hybrid"><label>체크 결제 시 빠져나가는 통장<select name="linkedAccountId">${accOptions(banks, a.linkedAccountId, '선택')}</select></label></div>
    <div data-for="card">
      <label>카드값 출금 통장<select name="payAccountId">${accOptions(banks, a.payAccountId, '선택')}</select></label>
      <div class="grid2 tight">
        <label>결제일<input name="payDay" inputmode="numeric" value="${esc(a.payDay ?? 14)}"></label>
        <label>월 예산 ${money('budget', a.budget)}</label>
      </div>
      <div class="grid2 tight">
        <label>이용기간 시작<select name="cycleOffset">${opt(1, '전월', a.cycleOffset)}${opt(2, '전전월', a.cycleOffset)}</select></label>
        <label>시작일<input name="cycleStart" inputmode="numeric" value="${esc(a.cycleStart ?? 1)}"></label>
      </div>
      <p class="small muted">예) 결제일 14일, 이용기간 '전월 1일~말일' → 전월 · 1일. 결제일 25일, 이용기간 '전월 12일~당월 11일' → 전월 · 12일. 카드사 앱의 '이용기간'을 보고 맞춰 주세요.</p>
      <label>문자 인식 단어 <small class="muted">(승인 문자에 나오는 카드 이름, 예: ○○1234)</small><input name="smsKey" value="${esc(a.smsKey || '')}" maxlength="20"></label>
    </div>
    <div data-for="savings">
      <label>목표<select name="goal">${Object.keys(GOAL_LABEL).map(k => opt(k, GOAL_LABEL[k], a.goal)).join('')}</select></label>
      <label class="check"><input type="checkbox" name="includeInTarget"${a.includeInTarget ? ' checked' : ''}> 1.2억 저축 목표에 포함</label>
    </div>
    <div data-for="loan">
      <div class="grid2 tight"><label>금리(%)<input name="rate" inputmode="decimal" value="${esc(a.rate ?? '')}"></label>
      <label>상환 방식<select name="method">${opt('bullet', '만기일시', a.method)}${opt('annuity', '원리금균등', a.method)}${opt('equal', '원금균등', a.method)}</select></label></div>
      <p class="small muted">대출 원금을 갚을 때는 통장 → 대출로 '이체', 이자는 '대출이자' 지출로 기록하세요.</p>
    </div>
    <label class="check"><input type="checkbox" name="archived"${a.archived ? ' checked' : ''}> 보관 (목록에서 숨기기, 기록은 유지)</label>
    <div class="sheet-foot">
      ${!isNew && !hasTx ? '<button type="button" class="btn danger" data-act="deleteAcc">삭제</button>' : ''}
      <button class="btn primary big" type="submit">저장</button>
    </div>
  </form>`);
  syncAccSheet();
}
function syncAccSheet() {
  const f = $sheet.querySelector('form[data-form="acc"]');
  if (!f) return;
  const tp = f.querySelector('[name="type"]').value;
  f.querySelector('[data-for="hybrid"]').hidden = tp !== 'hybrid';
  f.querySelector('[data-for="card"]').hidden = !(tp === 'credit' || tp === 'hybrid');
  f.querySelector('[data-for="savings"]').hidden = tp !== 'savings';
  f.querySelector('[data-for="bank"]').hidden = tp !== 'bank';
  f.querySelector('[data-for="loan"]').hidden = tp !== 'loan';
}

function catSheet(c) {
  const isNew = !c;
  c = c || { group: 'living', wallet: 'shared', allowanceMode: 'include', taxTag: '' };
  const hasTx = !isNew && M.live(st()).some(x => x.categoryId === c.id);
  openSheet(`
  <form data-form="cat" class="stack" data-id="${esc(c.id || '')}">
    <div class="sheet-head"><b>${isNew ? '분류 추가' : '분류 수정'}</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <label>이름<input name="name" value="${esc(c.name || '')}" maxlength="20" required autofocus></label>
    <label>묶음<select name="group">${Object.keys(GROUP_LABEL).map(k => opt(k, GROUP_LABEL[k], c.group)).join('')}</select></label>
    <label>공동 / 개인<select name="wallet">${opt('shared', '👫 공동 (남편도 상세를 봄)', c.wallet)}${opt('me', '🔒 개인', c.wallet)}</select></label>
    <label>개인일 때 남편에게 보이는 방식<select name="allowanceMode">${Object.keys(ALLOW_LABEL).map(k => opt(k, ALLOW_LABEL[k], c.allowanceMode)).join('')}</select></label>
    <label>연말정산 표시<select name="taxTag">${Object.keys(TAX_LABEL).map(k => opt(k, TAX_LABEL[k], c.taxTag || '')).join('')}</select></label>
    <label class="check"><input type="checkbox" name="cashIncome"${c.cashIncome ? ' checked' : ''}> 현금 수입 (금고 미입고로 기록)</label>
    <label class="check"><input type="checkbox" name="bonus"${c.bonus ? ' checked' : ''}> 상여 (귀속연도 입력)</label>
    <label class="check"><input type="checkbox" name="archived"${c.archived ? ' checked' : ''}> 보관 (입력 화면에서 숨기기)</label>
    <div class="sheet-foot">${!isNew && !hasTx && !c.sys ? '<button type="button" class="btn danger" data-act="deleteCat">삭제</button>' : ''}<button class="btn primary big" type="submit">저장</button></div>
  </form>`);
}

function recSheet(r) {
  const isNew = !r;
  r = r || { type: 'expense', day: 1, active: true, amount: 0, payMode: 'check' };
  const all = accs(['bank', 'cash', 'vault', 'hybrid', 'credit', 'savings', 'loan']);
  openSheet(`
  <form data-form="rec" class="stack" data-id="${esc(r.id || '')}">
    <div class="sheet-head"><b>${isNew ? '반복 거래 추가' : '반복 거래 수정'}</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <label>이름<input name="name" value="${esc(r.name || '')}" maxlength="20" required autofocus></label>
    <div class="grid2 tight">
      <label>종류<select name="type" data-rectype>${Object.keys(REC_TYPE).map(k => opt(k, REC_TYPE[k], r.type)).join('')}</select></label>
      <label>매월 며칠<input name="day" inputmode="numeric" value="${esc(r.day)}" required></label>
    </div>
    <label>금액 ${money('amount', r.amount)}</label>
    <label><span data-rlabel>계정</span><select name="accountId" data-sync>${accOptions(all, r.accountId, '선택')}</select></label>
    <div data-rfor="transfer"><label>받는 곳<select name="toAccountId">${accOptions(all, r.toAccountId, '선택')}</select></label>
      <label>저축일 때 누가<select name="person">${opt('me', people().me, r.person)}${opt('spouse', people().spouse, r.person)}</select></label></div>
    <div data-rfor="cat"><label>분류<select name="categoryId">${opt('', '선택', r.categoryId)}${st().categories.filter(c => !c.archived).sort(M.byOrder).map(c => opt(c.id, `${GROUP_LABEL[c.group]} · ${c.name}`, r.categoryId)).join('')}</select></label></div>
    <div data-rfor="hybrid"><label>겸용카드 결제 방식<select name="payMode">${opt('check', '체크', r.payMode)}${opt('credit', '신용', r.payMode)}</select></label></div>
    <label class="check"><input type="checkbox" name="active"${r.active ? ' checked' : ''}> 사용 (그날 자동 기록)</label>
    <div class="sheet-foot">${!isNew ? '<button type="button" class="btn danger" data-act="deleteRec">삭제</button>' : ''}<button class="btn primary big" type="submit">저장</button></div>
  </form>`);
  syncRecSheet();
}
function syncRecSheet() {
  const f = $sheet.querySelector('form[data-form="rec"]');
  if (!f) return;
  const tp = f.querySelector('[name="type"]').value;
  const a = M.accMap(st())[f.querySelector('[name="accountId"]').value];
  f.querySelector('[data-rfor="transfer"]').hidden = tp !== 'transfer';
  f.querySelector('[data-rfor="cat"]').hidden = tp === 'transfer';
  f.querySelector('[data-rfor="hybrid"]').hidden = !(tp === 'expense' && a && a.type === 'hybrid');
  f.querySelector('[data-rlabel]').textContent = tp === 'transfer' ? '보내는 곳' : tp === 'income' ? '받는 곳' : '결제수단';
}

function planSheet(p, month) {
  const isNew = !p;
  const ym = U.ymOf(today());
  p = p || { month: month ?? U.addMonths(ym, 1), amount: 0, payMode: 'credit' };
  const months = [opt('', '시기 미정', p.month || '')].concat(Array.from({ length: 12 }, (_, i) => U.addMonths(ym, i)).map(m => opt(m, U.ymLabel(m), p.month))).join('');
  openSheet(`
  <form data-form="plan" class="stack" data-id="${esc(p.id || '')}">
    <div class="sheet-head"><b>${isNew ? '구매 계획 추가' : '구매 계획 수정'}</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <label>무엇을<input name="name" value="${esc(p.name || '')}" maxlength="30" placeholder="예: 피부과 시술, 겨울 코트" required autofocus></label>
    <label>예상 금액 ${money('amount', p.amount)}</label>
    <label>언제 살까<select name="month">${months}</select></label>
    <label>결제수단<select name="accountId" data-sync>${accOptions(accs(['hybrid', 'credit', 'bank', 'cash', 'vault']), p.accountId, '아직 모름')}</select></label>
    <div data-pfor="hybrid"><label>겸용카드 결제 방식<select name="payMode">${opt('check', '체크', p.payMode)}${opt('credit', '신용', p.payMode)}</select></label></div>
    <label>분류<select name="categoryId">${opt('', '선택 안 함', p.categoryId)}${cats(['fixed', 'living', 'personal']).map(c => opt(c.id, `${GROUP_LABEL[c.group]} · ${c.name}`, p.categoryId)).join('')}</select></label>
    <label>메모<input name="memo" value="${esc(p.memo || '')}" maxlength="40"></label>
    <div class="sheet-foot">${!isNew ? '<button type="button" class="btn danger" data-act="dropPlan">계획 취소</button>' : ''}<button class="btn primary big" type="submit">저장</button></div>
  </form>`);
  syncPlanSheet();
}
function syncPlanSheet() {
  const f = $sheet.querySelector('form[data-form="plan"]');
  if (!f) return;
  const a = M.accMap(st())[f.querySelector('[name="accountId"]').value];
  f.querySelector('[data-pfor="hybrid"]').hidden = !(a && a.type === 'hybrid');
}

function payBillSheet(cardId, Mm) {
  const s = st(), t = today();
  const c = M.accMap(s)[cardId];
  const b = M.cardBills(s, c, t).find(x => x.M === Mm);
  if (!b) return;
  openSheet(`
  <form data-form="payBill" class="stack" data-card="${c.id}" data-m="${Mm}">
    <div class="sheet-head"><b>${esc(c.name)} ${U.mLabel(Mm)} 결제 확인</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <p class="small muted">카드값이 통장에서 빠져나갔으면 기록하세요. 지출은 카드를 쓴 날 이미 잡혔으니, 이건 '빚 갚기'로만 처리돼요.</p>
    <label>나간 금액 ${money('amount', b.remaining, 'autofocus')}</label>
    <label>출금 통장<select name="from">${accOptions(accs(['bank']), c.payAccountId, '선택')}</select></label>
    <label>날짜<input type="date" name="date" value="${b.payDate <= t ? b.payDate : t}"></label>
    <button class="btn primary big" type="submit">결제 완료로 기록</button>
  </form>`);
}

function vaultOutSheet() {
  const s = st();
  const shCats = cats(['fixed', 'living']).filter(c => c.wallet === 'shared' && !c.sys);
  openSheet(`
  <form data-form="vaultOut" class="stack">
    <div class="sheet-head"><b>금고에서 꺼내기</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <label>꺼낸 사람<select name="who">${opt('me', people().me, 'me')}${opt('spouse', people().spouse, '')}</select></label>
    <label>금액 ${money('amount', 0, 'autofocus')}</label>
    <div class="field"><div class="lbl">어디에 쓰나요</div><div class="chips">
      <label class="chip"><input type="radio" name="purpose" value="shared" checked><span>👫 공동 지출</span></label>
      <label class="chip"><input type="radio" name="purpose" value="mine"><span>🔒 ${esc(people().me)} 용돈</span></label>
      <label class="chip"><input type="radio" name="purpose" value="spouse"><span>${esc(people().spouse)} 용돈</span></label>
      <label class="chip"><input type="radio" name="purpose" value="bank"><span>🏦 통장에 입금</span></label>
    </div></div>
    <label data-vo="shared">분류<select name="categoryId">${opt('', '분류 선택', '')}${shCats.map(c => opt(c.id, c.name, '')).join('')}</select></label>
    <label data-vo="bank" hidden>입금 통장<select name="bankId">${accOptions(accs(['bank', 'savings']), '', '선택')}</select></label>
    <label>메모<input name="memo" maxlength="40"></label>
    <label>날짜<input type="date" name="date" value="${today()}"></label>
    <button class="btn primary big" type="submit">기록</button>
  </form>`);
}

function vaultCountSheet() {
  const s = st();
  const v = accs(['vault'])[0];
  const { bal } = M.balances(s);
  openSheet(`
  <form data-form="vaultCount" class="stack">
    <div class="sheet-head"><b>금고 실사</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <div class="kv"><span>앱에 기록된 잔액</span><b>${won(bal[v.id])}</b></div>
    <label>실제로 센 금액 ${money('counted', 0, 'autofocus')}</label>
    <label>센 사람<select name="who">${opt('me', people().me, 'me')}${opt('spouse', people().spouse, '')}</select></label>
    <label>차이가 나면 이유 메모<input name="memo" maxlength="40" placeholder="예: 소액 현금 지출"></label>
    <button class="btn primary big" type="submit">실사 기록</button>
  </form>`);
}

// ── 클릭 동작 ───────────────────────────────────────
const ACTS = {
  closeSheet: () => closeSheet(),
  newTx: () => openQuick(),
  editTx: el => { const t = st().tx.find(x => x.id === el.dataset.id); if (!t) return; if (isQuickTx(t)) openQuick(t, true); else openEntry({ tx: t }); },
  quickType: el => { const f = el.closest('form'); const d = readEntry(f); d.type = el.dataset.t; d.categoryId = ''; $sheet.querySelector('.sheet-panel').innerHTML = quickHtml(d, !!d.id); },
  fullEntry: el => { const d = readEntry(el.closest('form')); openEntry({ type: d.type, amount: d.amount }); },
  newFix: el => fixSheet(null, el.dataset.k),
  receive: el => receiveSheet(st().recurring.find(r => r.id === el.dataset.id), el.dataset.m),
  editFix: el => fixSheet(st().recurring.find(r => r.id === el.dataset.id)),
  entryType: el => {
    const f = el.closest('form');
    const d = readEntry(f);
    d.type = el.dataset.t;
    if (d.type === 'transfer') { d.toAccountId = ''; } else if (f.querySelector('select[name="fromId"]')) d.accountId = '';
    d.categoryId = '';
    $sheet.querySelector('.sheet-panel').innerHTML = entryHtml(d, !!d.id);
    syncEntry();
  },
  addAmt: el => {
    const inp = el.closest('form').querySelector('input[name="amount"]');
    const v = Number(el.dataset.v);
    inp.value = U.fmtInput(v ? U.parseMoney(inp.value) + v : 0);
  },
  parseSms: el => {
    const f = el.closest('form');
    const text = f.querySelector('textarea[name="sms"]').value;
    if (!text.trim()) return toast('문자를 붙여넣어 주세요');
    closeSheet();
    openEntry({ type: 'expense', smsText: text });
  },
  deleteTx: el => {
    const id = el.closest('form').dataset.id;
    const t = st().tx.find(x => x.id === id);
    if (!t || !confirm('이 기록을 삭제할까요?')) return;
    t.deleted = true; t.updatedAt = Date.now();
    closeSheet(); commit('삭제했어요');
  },
  mnav: el => { const k = el.dataset.k; vs[k] = U.addMonths(vs[k], Number(el.dataset.d)); render(); },
  ynav: el => { vs.year += Number(el.dataset.d); render(); },
  planM: el => { vs.planM = el.dataset.m; render(); },
  newPlan: el => planSheet(null, el.dataset.m),
  editPlan: el => planSheet(st().plans.find(p => p.id === el.dataset.id)),
  planShift: el => { const p = st().plans.find(x => x.id === el.dataset.id); if (!p) return; p.month = U.addMonths(p.month, 1); commit(`${p.name} → ${U.mLabel(p.month)}로 미뤘어요`); },
  planBuy: el => {
    const p = st().plans.find(x => x.id === el.dataset.id);
    if (!p) return;
    openEntry({ type: 'expense', amount: p.amount, accountId: p.accountId, categoryId: p.categoryId, memo: p.name, planId: p.id });
  },
  dropPlan: el => {
    const p = st().plans.find(x => x.id === el.closest('form').dataset.id);
    if (!p || !confirm('이 계획을 취소할까요?')) return;
    p.status = 'dropped'; closeSheet(); commit('계획을 취소했어요');
  },
  payBill: el => payBillSheet(el.dataset.id, el.dataset.m),
  editAcc: el => accSheet(st().accounts.find(a => a.id === el.dataset.id)),
  newAcc: () => accSheet(null),
  deleteAcc: el => {
    const id = el.closest('form').dataset.id;
    if (!confirm('이 계정을 삭제할까요?')) return;
    st().accounts = st().accounts.filter(a => a.id !== id);
    st().recurring = st().recurring.filter(r => r.accountId !== id && r.toAccountId !== id);
    closeSheet(); commit('삭제했어요');
  },
  moveAcc: el => moveItem(st().accounts, el.dataset.id, Number(el.dataset.d), (a, b) => a.type === b.type),
  editCat: el => catSheet(st().categories.find(c => c.id === el.dataset.id)),
  newCat: () => catSheet(null),
  deleteCat: el => {
    const id = el.closest('form').dataset.id;
    if (!confirm('이 분류를 삭제할까요?')) return;
    st().categories = st().categories.filter(c => c.id !== id);
    closeSheet(); commit('삭제했어요');
  },
  moveCat: el => moveItem(st().categories, el.dataset.id, Number(el.dataset.d), (a, b) => a.group === b.group),
  newRec: () => recSheet(null),
  editRec: el => recSheet(st().recurring.find(r => r.id === el.dataset.id)),
  deleteRec: el => {
    const id = el.closest('form').dataset.id;
    if (!confirm('이 반복 거래를 삭제할까요? (이미 기록된 내역은 남아요)')) return;
    st().recurring = st().recurring.filter(r => r.id !== id);
    closeSheet(); commit('삭제했어요');
  },
  vaultIncome: () => {
    const v = accs(['vault'])[0];
    const c = cats(['income']).find(x => x.cashIncome);
    openEntry({ type: 'income', accountId: v && v.id, categoryId: c && c.id });
  },
  vaultIn: el => {
    const t = st().tx.find(x => x.id === el.dataset.id);
    if (!t) return;
    t.vaultStatus = 'in'; t.vaultInBy = el.dataset.w; t.vaultInAt = today(); t.updatedAt = Date.now();
    commit('금고 입고를 확인했어요');
  },
  vaultOut: () => vaultOutSheet(),
  vaultCount: () => vaultCountSheet(),
  setBudget: el => budgetSheet([el.dataset.id]),
  budgetList: el => budgetSheet(cats([el.dataset.g]).map(c => c.id)),
  backup: () => doBackup(),
  pinSet: () => openSheet(`<form data-form="pin" class="stack"><div class="sheet-head"><b>PIN 설정</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <label>새 PIN 6자리<input type="password" name="pin" inputmode="numeric" maxlength="6" class="pin" autofocus required></label>
    <label>한 번 더<input type="password" name="pin2" inputmode="numeric" maxlength="6" class="pin" required></label>
    <button class="btn primary big" type="submit">저장</button></form>`),
  pinOff: async () => { await clearPin(); render(); toast('PIN을 껐어요'); },
  pwChange: () => openSheet(`<form data-form="pw" class="stack"><div class="sheet-head"><b>비밀번호 바꾸기</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <label>지금 비밀번호<input type="password" name="cur" autocomplete="current-password" required autofocus></label>
    <label>새 비밀번호 <small class="muted">(영문+숫자, 10자 이상)</small><input type="password" name="pw" autocomplete="new-password" required></label>
    <label>새 비밀번호 확인<input type="password" name="pw2" autocomplete="new-password" required></label>
    <p class="small muted">복구 코드는 그대로 유지돼요. PIN은 다시 설정해야 해요.</p>
    <p class="err" data-err></p><button class="btn primary big" type="submit">바꾸기</button></form>`),
  checkUpdate: async () => {
    if (!swReg) return toast('이 환경에서는 업데이트 확인을 할 수 없어요');
    try { await swReg.update(); } catch (e) { /* 오프라인 */ }
    setTimeout(() => { if (!updateReady) toast('최신 버전이에요'); }, 1500);
  },
  applyUpdate: () => { if (swReg && swReg.waiting) swReg.waiting.postMessage('SKIP_WAITING'); },
  lockNow: () => { closeSheet(); lock(); renderLock(); },
  lockMode: () => renderLockPw(),
  forgot: () => renderForgot(),
  backToLock: () => renderLock(),
  doImport: async () => {
    if (!importFile) return;
    const obj = importFile;
    importFile = null;
    const { n, skipped } = applyImport(obj);
    await save();
    const { bal } = M.balances(st());
    const checks = (obj.expect || []).map(e => {
      const a = st().accounts.find(x => x.name === e.account);
      const v = a ? bal[a.id] || 0 : 0;
      return `<div class="kv"><span>${esc(e.account)} 잔액</span><b>${won(v)}</b></div>
        <p class="small ${v === e.balance ? 'pos' : 'neg'}">${v === e.balance ? `✅ ${esc(e.label || '')} ${won(e.balance)}과 같아요` : `⚠️ ${esc(e.label || '')} ${won(e.balance)}과 ${won(v - e.balance)} 차이 (기존 기록 때문일 수 있어요)`}</p>`;
    }).join('');
    render();
    openSheet(`<div class="stack"><div class="sheet-head"><b>가져오기 완료</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
      <div class="kv"><span>들어간 거래</span><b>${n}건</b></div>
      ${skipped.length ? `<p class="small neg">못 넣은 항목 ${skipped.length}건: ${skipped.map(esc).join(', ')}</p>` : ''}
      ${checks}
      <p class="small muted">이제 휴대폰에 받은 가져오기 파일은 지워 주세요. 앱 안의 데이터는 잠긴 상태로 저장됐어요.</p>
      <button class="btn primary big" data-act="closeSheet">확인</button></div>`);
  },
  wipe: async () => {
    const ans = prompt('이 기기의 가계부를 모두 지우려면 "삭제"라고 입력하세요.');
    if (ans !== '삭제') return;
    await wipeAll();
    location.reload();
  },
};

function moveItem(list, id, d, same) {
  const item = list.find(x => x.id === id);
  const peers = list.filter(x => same(x, item)).sort(M.byOrder);
  peers.forEach((x, i) => { x.order = i; });
  const i = peers.indexOf(item), j = i + d;
  if (j < 0 || j >= peers.length) return;
  [peers[i].order, peers[j].order] = [peers[j].order, peers[i].order];
  commit();
}

function budgetSheet(ids) {
  const s = st();
  const C = M.catMap(s);
  openSheet(`<form data-form="budget" class="stack"><div class="sheet-head"><b>월 예산</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    ${ids.map(id => `<label>${esc(C[id].name)} ${money('b_' + id, s.budgets[id])}</label>`).join('')}
    <p class="small muted">0이나 빈칸이면 예산 없음. 매달 같은 예산이 적용돼요.</p>
    <button class="btn primary big" type="submit">저장</button></form>`);
}

async function doBackup() {
  const obj = await exportBackup();
  const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `가계부백업_${today()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  st().settings.lastBackup = Date.now();
  await save();
  render();
  toast('백업 파일을 만들었어요 (다운로드 폴더)');
}

function restoreSheet(fromGate) {
  const html = `<form data-form="restore" class="stack" data-gate="${fromGate ? 1 : ''}">
    <div class="sheet-head"><b>백업에서 복원</b><button type="button" class="btn ghost small" data-act="closeSheet">닫기</button></div>
    <p class="small muted">백업을 만들 때의 <b>비밀번호</b> 또는 <b>복구 코드</b>를 입력하세요.${fromGate ? '' : ' <b class="neg">지금 이 기기의 데이터는 백업 내용으로 바뀌어요.</b>'}</p>
    <label>비밀번호 또는 복구 코드<input type="password" name="secret" autocomplete="off" required autofocus></label>
    <label class="check"><input type="checkbox" name="isCode"> 복구 코드로 열기</label>
    <p class="err" data-err></p>
    <button class="btn primary big" type="submit">복원</button></form>`;
  openSheet(html);
}

// ── 폼 제출 ────────────────────────────────────────
const errOf = f => f.querySelector('[data-err]');
function showErr(f, m) { const e = errOf(f); if (e) e.textContent = m; else toast(m); }
async function busy(f, fn) {
  const btn = f.querySelector('button[type="submit"]');
  const txt = btn && btn.textContent;
  if (btn) { btn.disabled = true; btn.textContent = '잠시만요…'; }
  try { await fn(); } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = txt; } }
}

const FORMS = {
  setup: async (f, fd) => {
    const pw = fd.get('pw'), pw2 = fd.get('pw2');
    const p = passwordProblem(pw);
    if (p) return showErr(f, p);
    if (pw !== pw2) return showErr(f, '두 비밀번호가 달라요.');
    await busy(f, async () => {
      const code = await createVault(pw, seedState());
      renderRecoveryCode(code);
    });
  },
  codeCheck: (f, fd) => {
    if (normCode(fd.get('last4')) !== f.dataset.code) return showErr(f, '마지막 4자리가 달라요. 적어 둔 코드를 다시 확인해 주세요.');
    afterUnlock();
    toast('준비 완료! 먼저 계정 관리에서 내 통장·카드 이름을 바꿔 보세요');
  },
  unlockPw: async (f, fd) => {
    await busy(f, async () => {
      try { await unlockPassword(fd.get('pw')); afterUnlock(); } catch (e) { showErr(f, '비밀번호가 맞지 않아요.'); }
    });
  },
  unlockPin: async (f, fd) => {
    await busy(f, async () => {
      try { await unlockPin(fd.get('pin')); afterUnlock(); } catch (e) {
        if (e.message === 'PIN_WRONG' && e.left > 0) showErr(f, `PIN이 맞지 않아요. ${e.left}번 남았어요.`);
        else renderLock('PIN이 꺼졌어요. 비밀번호로 열어 주세요.');
      }
    });
  },
  recover: async (f, fd) => {
    const p = passwordProblem(fd.get('pw'));
    if (p) return showErr(f, p);
    if (fd.get('pw') !== fd.get('pw2')) return showErr(f, '두 비밀번호가 달라요.');
    await busy(f, async () => {
      try { await resetWithRecovery(fd.get('code'), fd.get('pw')); afterUnlock(); toast('새 비밀번호로 바꿨어요'); } catch (e) { showErr(f, '복구 코드가 맞지 않아요.'); }
    });
  },
  entry: f => saveEntry(f),
  fix: (f, fd) => saveFix(f, fd),
  receive: (f, fd) => saveReceive(f, fd),
  acc: (f, fd) => {
    const s = st();
    const id = f.dataset.id;
    const name = String(fd.get('name') || '').trim();
    if (!name) return toast('이름을 입력해 주세요');
    const a = id ? s.accounts.find(x => x.id === id) : { id: U.uid(), order: s.accounts.length, initial: 0 };
    const type = fd.get('type');
    const flow = id ? (M.balances(s).bal[a.id] || 0) - (Number(a.initial) || 0) : 0;
    Object.assign(a, {
      name, type, wallet: fd.get('wallet'), color: fd.get('color') || a.color || PALETTE[0], initial: U.parseMoney(fd.get('nowBal')) - flow,
      archived: !!fd.get('archived'),
    });
    if (type === 'bank' && fd.get('isMain')) s.settings.mainAccountId = a.id;
    else if (s.settings.mainAccountId === a.id) s.settings.mainAccountId = null;
    if (type === 'hybrid') a.linkedAccountId = fd.get('linkedAccountId');
    if (type === 'credit' || type === 'hybrid') {
      Object.assign(a, {
        payAccountId: fd.get('payAccountId'), payDay: U.clamp(Number(fd.get('payDay')) || 14, 1, 31), budget: U.parseMoney(fd.get('budget')),
        cycleOffset: Number(fd.get('cycleOffset')) || 1, cycleStart: U.clamp(Number(fd.get('cycleStart')) || 1, 1, 28), smsKey: String(fd.get('smsKey') || '').trim(),
      });
    }
    if (type === 'savings') { a.goal = fd.get('goal'); a.includeInTarget = !!fd.get('includeInTarget'); }
    if (type === 'loan') { a.rate = fd.get('rate'); a.method = fd.get('method'); }
    if (!id) s.accounts.push(a);
    closeSheet(); commit('저장했어요');
  },
  cat: (f, fd) => {
    const s = st();
    const id = f.dataset.id;
    const name = String(fd.get('name') || '').trim();
    if (!name) return toast('이름을 입력해 주세요');
    const c = id ? s.categories.find(x => x.id === id) : { id: U.uid(), order: s.categories.length };
    Object.assign(c, {
      name, group: fd.get('group'), wallet: fd.get('wallet'), allowanceMode: fd.get('allowanceMode'), taxTag: fd.get('taxTag'),
      cashIncome: !!fd.get('cashIncome'), bonus: !!fd.get('bonus'), archived: !!fd.get('archived'),
    });
    if (!id) s.categories.push(c);
    closeSheet(); commit('저장했어요');
  },
  rec: (f, fd) => {
    const s = st();
    const id = f.dataset.id;
    const type = fd.get('type');
    const r = id ? s.recurring.find(x => x.id === id) : { id: U.uid(), lastGen: null };
    const day = U.clamp(Number(fd.get('day')) || 1, 1, 31);
    const amount = U.parseMoney(fd.get('amount'));
    if (!amount) return toast('금액을 입력해 주세요');
    if (!fd.get('accountId')) return toast('계정을 골라 주세요');
    if (type === 'transfer' && !fd.get('toAccountId')) return toast('받는 곳을 골라 주세요');
    if (type !== 'transfer' && !fd.get('categoryId')) return toast('분류를 골라 주세요');
    const wasActive = r.active;
    Object.assign(r, {
      name: String(fd.get('name')).trim(), type, day, amount, accountId: fd.get('accountId'),
      toAccountId: type === 'transfer' ? fd.get('toAccountId') : undefined, categoryId: type !== 'transfer' ? fd.get('categoryId') : undefined,
      payMode: fd.get('payMode') || 'check', person: fd.get('person') || 'me', active: !!fd.get('active'),
    });
    if (r.active && (!wasActive || !r.lastGen)) r.lastGen = M.initLastGen(r, today());
    if (!id) s.recurring.push(r);
    closeSheet(); commit('저장했어요');
  },
  plan: (f, fd) => {
    const s = st();
    const id = f.dataset.id;
    const p = id ? s.plans.find(x => x.id === id) : { id: U.uid(), status: 'planned', createdAt: Date.now() };
    const amount = U.parseMoney(fd.get('amount'));
    if (!amount) return toast('예상 금액을 입력해 주세요');
    Object.assign(p, {
      name: String(fd.get('name')).trim(), amount, month: fd.get('month') || null, accountId: fd.get('accountId') || '',
      payMode: fd.get('payMode') || 'credit', categoryId: fd.get('categoryId') || '', memo: String(fd.get('memo') || '').trim(),
    });
    if (!id) s.plans.push(p);
    closeSheet(); commit('계획을 저장했어요');
  },
  payBill: (f, fd) => {
    const amount = U.parseMoney(fd.get('amount'));
    if (!amount || !fd.get('from')) return toast('금액과 출금 통장을 확인해 주세요');
    st().tx.push({ id: U.uid(), createdAt: Date.now(), updatedAt: Date.now(), type: 'transfer', amount, date: fd.get('date') || today(), accountId: fd.get('from'), toAccountId: f.dataset.card, memo: `카드대금 ${U.mLabel(f.dataset.m)}` });
    closeSheet(); commit('카드값 결제를 기록했어요');
  },
  vaultOut: (f, fd) => {
    const s = st();
    const v = accs(['vault'])[0];
    const amount = U.parseMoney(fd.get('amount'));
    if (!amount) return toast('금액을 입력해 주세요');
    const base = { id: U.uid(), createdAt: Date.now(), updatedAt: Date.now(), amount, date: fd.get('date') || today(), accountId: v.id, who: fd.get('who'), memo: String(fd.get('memo') || '').trim() };
    const purpose = fd.get('purpose');
    if (purpose === 'shared') {
      if (!fd.get('categoryId')) return toast('분류를 골라 주세요');
      s.tx.push({ ...base, type: 'expense', categoryId: fd.get('categoryId') });
    } else if (purpose === 'mine') {
      const myCash = accs(['cash']).find(a => a.wallet === 'me') || accs(['cash'])[0];
      if (!myCash) return toast('현금 계정을 먼저 만들어 주세요');
      s.tx.push({ ...base, type: 'transfer', toAccountId: myCash.id, memo: base.memo || `${people().me} 용돈` });
    } else if (purpose === 'spouse') {
      let c = s.categories.find(x => x.sys === 'spouseAllowance');
      if (!c) { c = { id: U.uid(), name: `${people().spouse} 용돈(금고)`, group: 'living', wallet: 'shared', allowanceMode: 'include', taxTag: '', sys: 'spouseAllowance', order: 99 }; s.categories.push(c); }
      s.tx.push({ ...base, type: 'expense', categoryId: c.id, who: 'spouse' });
    } else if (purpose === 'bank') {
      if (!fd.get('bankId')) return toast('입금 통장을 골라 주세요');
      s.tx.push({ ...base, type: 'transfer', toAccountId: fd.get('bankId'), memo: base.memo || '금고 → 통장 입금' });
    }
    closeSheet(); commit('금고 출금을 기록했어요');
  },
  vaultCount: (f, fd) => {
    const s = st();
    const v = accs(['vault'])[0];
    const { bal } = M.balances(s);
    const counted = U.parseMoney(fd.get('counted'));
    const diff = counted - (bal[v.id] || 0);
    if (diff !== 0) s.tx.push({ id: U.uid(), createdAt: Date.now(), updatedAt: Date.now(), type: 'adjust', amount: diff, date: today(), accountId: v.id, memo: String(fd.get('memo') || '').trim() || '금고 실사 조정', who: fd.get('who') });
    s.settings.lastVaultCount = { date: today(), by: fd.get('who'), amount: counted };
    closeSheet(); commit(diff ? `차이 ${won(diff)}을 조정했어요` : '앱 잔액과 똑같아요 ✅');
  },
  budget: (f, fd) => {
    const s = st();
    for (const [k, v] of fd.entries()) {
      if (!k.startsWith('b_')) continue;
      const n = U.parseMoney(v);
      if (n) s.budgets[k.slice(2)] = n; else delete s.budgets[k.slice(2)];
    }
    closeSheet(); commit('예산을 저장했어요');
  },
  target: (f, fd) => {
    const set = st().settings;
    set.target = U.parseMoney(fd.get('target'));
    set.minBonus = U.parseMoney(fd.get('minBonus'));
    set.goalTargets = { house: U.parseMoney(fd.get('house')), edu: U.parseMoney(fd.get('edu')), retire: U.parseMoney(fd.get('retire')) };
    const h = U.clamp(Number(fd.get('exHouse')) || 0, 0, 100);
    set.excess = { house: h, reserve: 100 - h };
    commit('목표를 저장했어요');
  },
  bonusCalc: (f, fd) => {
    const s = st();
    const amt = U.parseMoney(fd.get('amount'));
    const out = f.querySelector('[data-out]');
    if (!amt) { out.innerHTML = ''; return; }
    const set = s.settings, gt = set.goalTargets;
    const p = M.savingsProgress(s, vs.year || U.yearOf(today()), today());
    const sumG = (gt.house + gt.edu + gt.retire) || 1;
    const base = Math.min(amt, p.bonusLeft || 0);
    const extra = amt - base;
    const split = g => Math.round(base * gt[g] / sumG / 10000) * 10000;
    const h = split('house'), e = split('edu');
    const r = base - h - e;
    out.innerHTML = `<div class="calc">
      <div class="kv"><span>최소 상여 몫 (목표 비율로)</span><b>${won(base)}</b></div>
      <div class="kv indent"><span>🏠 주택</span><b>${won(h)}</b></div>
      <div class="kv indent"><span>🎓 교육</span><b>${won(e)}</b></div>
      <div class="kv indent"><span>🌅 노후</span><b>${won(r)}</b></div>
      ${extra > 0 ? `<div class="kv"><span>최소보다 더 받은 몫</span><b>${won(extra)}</b></div>
      <div class="kv indent"><span>🏠 주택 ${set.excess.house}%</span><b>${won(Math.round(extra * set.excess.house / 100))}</b></div>
      <div class="kv indent"><span>🛟 비상금·조기상환 ${set.excess.reserve}%</span><b>${won(extra - Math.round(extra * set.excess.house / 100))}</b></div>` : ''}
      <p class="small muted">이체할 때 '상여에서 저축'에 체크하면 진행률에 상여분으로 잡혀요.</p></div>`;
  },
  pin: async (f, fd) => {
    const p = String(fd.get('pin') || '');
    if (!/^\d{6}$/.test(p)) return toast('숫자 6자리를 입력해 주세요');
    if (p !== fd.get('pin2')) return toast('두 PIN이 달라요');
    await busy(f, async () => { await setPin(p); });
    closeSheet(); render(); toast('PIN을 설정했어요');
  },
  pw: async (f, fd) => {
    const p = passwordProblem(fd.get('pw'));
    if (p) return showErr(f, p);
    if (fd.get('pw') !== fd.get('pw2')) return showErr(f, '두 비밀번호가 달라요.');
    await busy(f, async () => {
      if (!(await verifyPassword(fd.get('cur')))) return showErr(f, '지금 비밀번호가 맞지 않아요.');
      await changePassword(fd.get('pw'));
      closeSheet(); render(); toast('비밀번호를 바꿨어요');
    });
  },
  people: (f, fd) => {
    const set = st().settings;
    set.people = { me: String(fd.get('me') || '나').trim() || '나', spouse: String(fd.get('spouse') || '남편').trim() || '남편' };
    set.vaultCap = U.parseMoney(fd.get('vaultCap'));
    commit('저장했어요');
  },
  restore: async (f, fd) => {
    if (!restoreFile) return;
    await busy(f, async () => {
      try {
        await restoreBackup(restoreFile, fd.get('secret'), !!fd.get('isCode'));
        restoreFile = null;
        closeSheet();
        afterUnlock();
        toast('백업에서 복원했어요');
      } catch (e) { showErr(f, '비밀번호(또는 복구 코드)가 맞지 않거나 파일이 손상됐어요.'); }
    });
  },
};

// ── 이벤트 연결 ──────────────────────────────────────
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACTS[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el, e); }
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const fn = FORMS[f.dataset.form];
  if (fn) fn(f, new FormData(f));
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.matches('[data-money]')) {
    const neg = /^\s*-/.test(el.value);
    const n = U.parseMoney(el.value);
    el.value = (neg && n ? '-' : '') + U.fmtInput(Math.abs(n));
  }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.closest('form[data-form="entry"]')) {
    if (el.name === 'categoryId') {
      const chip = el.closest('.chip');
      const f = el.closest('form');
      if (chip && chip.dataset.cash === '1') {
        const v = accs(['vault'])[0];
        const r = v && f.querySelector(`input[name="accountId"][value="${v.id}"]`);
        if (r) r.checked = true;
      }
    }
    syncEntry();
  }
  if (el.matches('[data-acctype]')) syncAccSheet();
  if (el.closest('form[data-form="rec"]')) syncRecSheet();
  if (el.closest('form[data-form="fix"]')) syncFixSheet();
  if (el.closest('form[data-form="plan"]')) syncPlanSheet();
  if (el.closest('form[data-form="vaultOut"]') && el.name === 'purpose') {
    const f = el.closest('form');
    f.querySelector('[data-vo="shared"]').hidden = el.value !== 'shared';
    f.querySelector('[data-vo="bank"]').hidden = el.value !== 'bank';
  }
  if (el.dataset.filter) { vs[el.dataset.filter] = el.value; render(); }
  if (el.dataset.setting) { st().settings[el.dataset.setting] = Number(el.value); commit('저장했어요'); }
  if (el.dataset.toggleRec) {
    const r = st().recurring.find(x => x.id === el.dataset.toggleRec);
    if (r) { r.active = el.checked; if (r.active) r.lastGen = M.initLastGen(r, today()); commit(r.active ? '켰어요' : '껐어요'); }
  }
  if (el.dataset.file) {
    const file = el.files && el.files[0];
    el.value = '';
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      if (el.dataset.file === 'importData') {
        if (!obj || obj.app !== 'gagyebu-import' || !Array.isArray(obj.tx)) return toast('가져오기 파일이 아니에요');
        return importPreview(obj);
      }
      if (!isBackup(obj)) return toast('가계부 백업 파일이 아니에요');
      restoreFile = obj;
      restoreSheet(el.dataset.file === 'restoreGate');
    } catch (err) { console.error(err); toast('파일을 읽을 수 없어요'); }
  }
});
window.addEventListener('hashchange', () => {
  if (!S.state) return;
  const h = location.hash.replace('#', '');
  if (ROUTES[h]) { route = h; closeSheet(); render(); window.scrollTo(0, 0); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!S.state || !hiddenAt) return;
  const min = Number(S.state.settings.autoLockMin) || 5;
  if (Date.now() - hiddenAt > min * 60000) { closeSheet(); lock(); renderLock(); }
});

// ── 업데이트(수동 적용) ─────────────────────────────────
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then(reg => {
    swReg = reg;
    const mark = () => { updateReady = true; if (S.state) render(); };
    if (reg.waiting && navigator.serviceWorker.controller) mark();
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) mark(); });
    });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloaded) return; reloaded = true; location.reload(); });
}

boot();

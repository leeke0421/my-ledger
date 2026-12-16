// 계산: 잔액, 카드 결제월, 결제 예정액, 월간 요약, 저축 진행률, 다음 달 유동 가능액
import { addMonths, ymOf, dim, dayOf, dateIn, daysBetween, pad, yearOf, uid } from './util.js';

export const isCard = a => !!a && (a.type === 'credit' || a.type === 'hybrid');
export const accMap = st => Object.fromEntries(st.accounts.map(a => [a.id, a]));
export const catMap = st => Object.fromEntries(st.categories.map(c => [c.id, c]));
export const live = st => st.tx.filter(t => !t.deleted);
export const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);

// 신용으로 결제되어 나중에 청구되는 지출인가
export function isCreditCharge(t, a) {
  if (t.type !== 'expense' || !a) return false;
  if (a.type === 'credit') return true;
  if (a.type === 'hybrid') return t.payMode === 'credit';
  return false;
}

// 잔액: 통장·현금·금고·저축은 가진 돈, 카드·대출은 갚을 돈(양수)
export function balances(st) {
  const A = accMap(st);
  const bal = {};
  const pending = [];
  for (const a of st.accounts) bal[a.id] = Number(a.initial) || 0;
  for (const t of live(st)) {
    const a = A[t.accountId];
    const amt = Number(t.amount) || 0;
    if (!a) continue;
    if (t.type === 'expense') {
      if (a.type === 'hybrid' && t.payMode !== 'credit') {
        if (A[a.linkedAccountId]) bal[a.linkedAccountId] -= amt;
      } else if (isCard(a) || a.type === 'loan') bal[a.id] += amt;
      else bal[a.id] -= amt;
    } else if (t.type === 'income') {
      if (t.vaultStatus === 'pending') { pending.push(t); continue; }
      if (isCard(a) || a.type === 'loan') bal[a.id] -= amt;
      else bal[a.id] += amt;
    } else if (t.type === 'transfer') {
      const b = A[t.toAccountId];
      if (isCard(a) || a.type === 'loan') bal[a.id] += amt; else bal[a.id] -= amt;
      if (b) { if (isCard(b) || b.type === 'loan') bal[b.id] -= amt; else bal[b.id] += amt; }
    } else if (t.type === 'adjust') {
      bal[a.id] += amt;
    }
  }
  return { bal, pending };
}

// 실제로 쓸 수 있는 돈 = 통장 + 현금 + 금고 − 카드 갚을 돈 (저축 통장 제외)
export function usable(st, bal) {
  let cashSide = 0, debt = 0;
  for (const a of st.accounts) {
    if (['bank', 'cash', 'vault'].includes(a.type)) cashSide += bal[a.id] || 0;
    if (isCard(a)) debt += Math.max(0, bal[a.id] || 0);
  }
  return { cashSide, debt, value: cashSide - debt };
}

// ── 카드 결제 주기 ──────────────────────────────
// cycleStart(S): 이용기간 시작일, cycleOffset(k): 결제월 기준 몇 달 전에 이용기간이 시작되는지(1=전월, 2=전전월)
export function cycle(card) {
  return {
    S: Math.min(Math.max(Number(card.cycleStart) || 1, 1), 28),
    k: Number(card.cycleOffset) === 2 ? 2 : 1,
    pay: Math.min(Math.max(Number(card.payDay) || 14, 1), 31),
  };
}
export function billMonth(card, date) {
  const { S, k } = cycle(card);
  let m = ymOf(date);
  if (dayOf(date) < S) m = addMonths(m, -1);
  return addMonths(m, k);
}
export function periodOf(card, M) {
  const { S, k } = cycle(card);
  const sm = addMonths(M, -k);
  const start = `${sm}-${pad(S)}`;
  const end = S === 1 ? `${sm}-${pad(dim(sm))}` : `${addMonths(sm, 1)}-${pad(S - 1)}`;
  return { start, end };
}
export const payDateOf = (card, M) => dateIn(M, cycle(card).pay);

// 결제월별 청구액과 남은 금액(낸 돈은 오래된 청구부터 차감)
export function cardBills(st, card, today) {
  const charges = {};
  let credit = 0;
  const add = (M, v) => { charges[M] = (charges[M] || 0) + v; };
  for (const t of live(st)) {
    const amt = Number(t.amount) || 0;
    if (t.accountId === card.id) {
      if (isCreditCharge(t, card)) add(billMonth(card, t.date), amt);
      else if (t.type === 'income') credit += amt;           // 환불
      else if (t.type === 'transfer') add(billMonth(card, t.date), amt); // 현금서비스 등
    }
    if (t.type === 'transfer' && t.toAccountId === card.id) credit += amt; // 카드대금 납부
  }
  const init = Number(card.initial) || 0;
  if (init > 0) {
    // 처음 등록할 때 넣은 '아직 안 낸 카드값'은 다가오는 결제일에 청구
    let M = ymOf(today);
    if (payDateOf(card, M) < today) M = addMonths(M, 1);
    add(M, init);
  }
  return Object.keys(charges).sort().map(M => {
    const c = charges[M];
    const used = Math.min(c, credit);
    credit -= used;
    const remaining = c - used;
    const payDate = payDateOf(card, M);
    const { start, end } = periodOf(card, M);
    let status = 'paid';
    if (remaining > 0) status = payDate < today ? 'overdue' : (end < today ? 'upcoming' : 'open');
    return { M, charges: c, remaining, payDate, start, end, status };
  });
}

export function cardMonthUse(st, card, ym) {
  let check = 0, credit = 0;
  for (const t of live(st)) {
    if (t.accountId !== card.id || t.type !== 'expense' || !t.date.startsWith(ym)) continue;
    if (isCreditCharge(t, card)) credit += t.amount; else check += t.amount;
  }
  return { check, credit, total: check + credit };
}

// ── 반복 거래 자동 기록 ──────────────────────────
export function initLastGen(r, today) {
  const cur = ymOf(today);
  return dateIn(cur, r.day) <= today ? cur : addMonths(cur, -1);
}
export function recurringToTx(st, r, date) {
  const A = accMap(st), C = catMap(st);
  const t = {
    id: uid(), createdAt: Date.now(), updatedAt: Date.now(), type: r.type, amount: Number(r.amount) || 0,
    date, accountId: r.accountId, memo: r.name, recurringId: r.id,
  };
  if (r.type === 'transfer') {
    t.toAccountId = r.toAccountId;
    const to = A[r.toAccountId];
    if (to && to.type === 'savings') { t.attribYear = yearOf(date); t.person = r.person || 'me'; }
  } else {
    t.categoryId = r.categoryId;
  }
  const a = A[r.accountId];
  if (r.type === 'expense' && a && a.type === 'hybrid') t.payMode = r.payMode || 'check';
  if (r.type === 'income' && a && a.type === 'vault') {
    const c = C[r.categoryId];
    t.vaultStatus = c && c.cashIncome ? 'pending' : 'in';
  }
  return t;
}
export function runRecurring(st, today) {
  let n = 0;
  const cur = ymOf(today);
  for (const r of st.recurring) {
    if (!r.active || r.manual || r.type === 'fund') continue;   // manual: 받은 날 직접 기록 · fund: 모으는 돈(기록 없음)
    if (!r.lastGen) { r.lastGen = initLastGen(r, today); continue; }
    let m = addMonths(r.lastGen, 1);
    let guard = 0;
    while (m <= cur && guard++ < 24) {
      const date = dateIn(m, r.day);
      if (date > today) break;
      st.tx.push(recurringToTx(st, r, date));
      r.lastGen = m; n++;
      m = addMonths(m, 1);
    }
  }
  return n;
}

// ── 월간 요약(쓴 날 기준) ─────────────────────────
export function isSharedTx(t, c) {
  if (t.shared === true) return true;
  if (t.shared === false) return false;
  return !!c && c.wallet === 'shared';
}
// 가계부 한 달: 시작일(sd)이 25면 11/25~12/24가 '12월'
export const bookYm = (date, sd = 1) => (sd > 1 && dayOf(date) >= sd ? addMonths(ymOf(date), 1) : ymOf(date));
export function bookRange(ym, sd = 1) {
  if (sd <= 1) return [`${ym}-01`, dateIn(ym, 31)];
  const p = addMonths(ym, -1);
  return [dateIn(p, sd), dateIn(ym, sd - 1)];
}
export const monthStart = st => Number(st.settings && st.settings.monthStart) || 1;

export function monthSummary(st, ym) {
  const A = accMap(st), C = catMap(st), sd = monthStart(st);
  const byCat = {}, incomeByCat = {};
  let expense = 0, income = 0, saving = 0, shared = 0, moving = 0;
  const group = { fixed: 0, living: 0, personal: 0, etc: 0 };
  const allowance = { include: 0, separate: {}, hidden: 0 };
  for (const t of live(st)) {
    if (bookYm(t.date, sd) !== ym) continue;
    const amt = Number(t.amount) || 0;
    if (t.type === 'expense') {
      expense += amt;
      byCat[t.categoryId] = (byCat[t.categoryId] || 0) + amt;
      const c = C[t.categoryId];
      group[c && group[c.group] !== undefined ? c.group : 'etc'] += amt;
      if (t.special === 'moving') moving += amt;
      if (isSharedTx(t, c)) shared += amt;
      else {
        const mode = (c && c.allowanceMode) || 'include';
        if (mode === 'separate') allowance.separate[t.categoryId] = (allowance.separate[t.categoryId] || 0) + amt;
        else if (mode === 'hidden') allowance.hidden += amt;
        else allowance.include += amt;
      }
    } else if (t.type === 'income') {
      income += amt;
      incomeByCat[t.categoryId] = (incomeByCat[t.categoryId] || 0) + amt;
    } else if (t.type === 'transfer') {
      const to = A[t.toAccountId];
      if (to && (to.type === 'savings' || to.type === 'loan')) saving += amt;
    }
  }
  return { byCat, incomeByCat, expense, income, saving, shared, moving, group, allowance };
}

export function yearTax(st, Y) {
  const C = catMap(st);
  const out = {};
  for (const t of live(st)) {
    if (t.type !== 'expense' || yearOf(t.date) !== Y) continue;
    const c = C[t.categoryId];
    if (c && c.taxTag) out[c.taxTag] = (out[c.taxTag] || 0) + t.amount;
  }
  return out;
}

// ── 1.2억 저축 진행률(귀속연도 기준) ───────────────────
export function savingsProgress(st, Y, today) {
  const A = accMap(st);
  const set = st.settings;
  const target = Number(set.target) || 0;
  const minBonus = Number(set.minBonus) || 0;
  const isT = id => { const a = A[id]; return !!a && a.type === 'savings' && !!a.includeInTarget; };
  const goal = {}, person = { me: 0, spouse: 0 };
  let net = 0, bonus = 0;
  for (const t of live(st)) {
    if (t.type !== 'transfer') continue;
    const inT = isT(t.toAccountId), outT = isT(t.accountId);
    if (inT === outT) continue;
    const yr = Number(t.attribYear) || yearOf(t.date);
    if (yr !== Y) continue;
    const sign = inT ? 1 : -1;
    const acc = A[inT ? t.toAccountId : t.accountId];
    const g = acc.goal || 'etc';
    const amt = Number(t.amount) || 0;
    goal[g] = (goal[g] || 0) + sign * amt;
    net += sign * amt;
    if (inT) {
      person[t.person === 'spouse' ? 'spouse' : 'me'] += amt;
      if (t.fromBonus) bonus += amt;
    }
  }
  const curY = yearOf(today), curM = Number(today.slice(5, 7));
  const monthly = Math.max(0, (target - minBonus) / 12);
  const elapsed = Y < curY ? 12 : Y === curY ? curM : 0;
  const bonusLeft = Math.max(0, minBonus - bonus);
  let projection;
  if (Y === curY) projection = net + monthly * (12 - curM) + bonusLeft;
  else if (Y === curY - 1 && curM <= 2) projection = net + bonusLeft;   // 1~2월 상여는 지난해 귀속
  else if (Y > curY) projection = net + monthly * 12 + bonusLeft;
  else projection = net;
  const ratio = target ? projection / target : 0;
  const status = ratio >= 1 ? 'good' : ratio >= 0.95 ? 'warn' : 'bad';
  return { target, minBonus, monthly, net, goal, person, bonus, bonusLeft, pace: monthly * elapsed, projection, status, elapsed };
}

// ── 다음 달 미리보기: 유동 가능액 ──────────────────────
function recurringOnCard(r, A) {
  const a = A[r.accountId];
  if (r.type !== 'expense' || !a) return false;
  return a.type === 'credit' || (a.type === 'hybrid' && r.payMode === 'credit');
}

export function cardBillEstimate(st, card, M, today) {
  const { start, end } = periodOf(card, M);
  const A = accMap(st);
  let confirmed = 0, variable = 0;
  for (const t of live(st)) {
    if (t.accountId !== card.id || !isCreditCharge(t, card)) continue;
    if (t.date < start || t.date > end) continue;
    confirmed += t.amount;
    if (!t.recurringId) variable += t.amount;
  }
  // 아직 기록되지 않은 반복 결제(통신요금 등)
  let recurring = 0;
  for (const r of st.recurring) {
    if (!r.active || r.accountId !== card.id || !recurringOnCard(r, A)) continue;
    for (const m of [ymOf(start), ymOf(end)].filter((v, i, arr) => arr.indexOf(v) === i)) {
      const d = dateIn(m, r.day);
      if (d < start || d > end || d <= today) continue;
      const already = st.tx.some(t => !t.deleted && t.recurringId === r.id && ymOf(t.date) === m);
      if (!already) recurring += Number(r.amount) || 0;
    }
  }
  const periodDays = daysBetween(start, end) + 1;
  let estimate = 0, method = 'none';
  if (today < start) {
    if (Number(card.budget) > 0) { estimate = Number(card.budget); method = 'budget'; }
    else {
      const prev = cardBillEstimateVariable(st, card, addMonths(M, -1));
      const prev2 = cardBillEstimateVariable(st, card, addMonths(M, -2));
      const base = prev || prev2;
      if (base) { estimate = base; method = 'history'; }
    }
  } else if (today <= end) {
    const elapsed = daysBetween(start, today) + 1;
    const remain = periodDays - elapsed;
    if (elapsed >= 7 || !(Number(card.budget) > 0)) { estimate = elapsed ? variable / elapsed * remain : 0; method = 'pace'; }
    else { estimate = Number(card.budget) * remain / periodDays; method = 'budget'; }
  }
  estimate = Math.round(estimate / 1000) * 1000;
  // 이미 낸 금액 반영(결제가 끝난 달이면 0)
  const bill = cardBills(st, card, today).find(b => b.M === M);
  const paidPart = bill ? bill.charges - bill.remaining : 0;
  const confirmedLeft = Math.max(0, confirmed - paidPart);
  return { start, end, payDate: payDateOf(card, M), confirmed, confirmedLeft, recurring, estimate, method, total: confirmedLeft + recurring + estimate };
}
function cardBillEstimateVariable(st, card, M) {
  const { start, end } = periodOf(card, M);
  let v = 0;
  for (const t of live(st)) {
    if (t.accountId === card.id && isCreditCharge(t, card) && !t.recurringId && t.date >= start && t.date <= end) v += t.amount;
  }
  return v;
}

export function planPayMonth(st, p, today) {
  const A = accMap(st);
  if (!p.month) return null;
  const a = A[p.accountId];
  const buyDate = p.month === ymOf(today) ? today : `${p.month}-01`;
  if (a && (a.type === 'credit' || (a.type === 'hybrid' && p.payMode === 'credit'))) return billMonth(a, buyDate);
  return p.month;
}

export function forecast(st, M, today) {
  const A = accMap(st);
  const income = [], fixed = [], saving = [], cards = [], plans = [];
  for (const r of st.recurring) {
    if (!r.active) continue;
    const date = dateIn(M, r.day);
    const item = { id: r.id, name: r.name, amount: Number(r.amount) || 0, date };
    if (r.type === 'income') income.push(item);
    else if (r.type === 'expense') { if (!recurringOnCard(r, A)) fixed.push(item); }
    else if (r.type === 'transfer') {
      const to = A[r.toAccountId];
      if (to && (to.type === 'savings' || to.type === 'loan')) saving.push(item);
    }
  }
  for (const a of st.accounts) {
    if (!isCard(a) || a.archived) continue;
    const e = cardBillEstimate(st, a, M, today);
    if (e.total > 0 || e.confirmed > 0) cards.push({ card: a, ...e });
  }
  for (const p of st.plans) {
    if (p.status !== 'planned') continue;
    if (planPayMonth(st, p, today) === M) plans.push(p);
  }
  const sum = arr => arr.reduce((s, x) => s + (Number(x.amount ?? x.total) || 0), 0);
  const tIncome = sum(income), tFixed = sum(fixed), tSaving = sum(saving);
  const tCards = cards.reduce((s, c) => s + c.total, 0);
  const tPlans = plans.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const free = tIncome - tFixed - tSaving - tCards;
  for (const l of [income, fixed, saving]) l.sort((a, b) => a.date.localeCompare(b.date));
  return { M, income, fixed, saving, cards, plans, tIncome, tFixed, tSaving, tCards, tPlans, free, left: free - tPlans };
}

// ── 간단 화면: 한 달 돈 흐름 (가계부 한 달 기준, 이미 기록 + 아직 안 온 반복 항목) ──
// 들어온 돈: income(수입) · borrow(빌린 돈·저축에서 꺼냄)
// 나간 돈: fixed(고정비) · card(카드값) · living(생활비) · saving(저축) · repay(대출 상환)
export const FLOW_KEYS = ['income', 'borrow', 'fixed', 'fund', 'card', 'living', 'saving', 'repay'];
export function flowKey(st, t, A, C) {
  const a = A[t.accountId];
  if (!a) return null;
  if (t.type === 'income') return isCard(a) ? null : 'income';
  if (t.type === 'expense') {
    const c = C[t.categoryId];
    if (c && c.flow) return c.flow;   // 분류에 flow가 있으면 그 흐름으로 따로 본다 (예: 가족에게 빌린 돈의 이자·상환)
    if (c && c.sys === 'cardBill') return 'card';
    if (c && c.group === 'fixed') return 'fixed';
    return 'living';
  }
  if (t.type === 'transfer') {
    const b = A[t.toAccountId];
    if (!b) return null;
    if (isCard(b)) return 'card';
    if (b.type === 'savings') return a.type === 'savings' ? null : 'saving';
    if (b.type === 'loan') return 'repay';
    if (a.type === 'loan' || a.type === 'savings') return 'borrow';
  }
  return null;
}
export function recurringKey(st, r, A, C) {
  if (r.type === 'fund') return 'fund';
  return flowKey(st, { type: r.type, accountId: r.accountId, toAccountId: r.toAccountId, categoryId: r.categoryId }, A, C);
}
export const recordedFor = (st, r, m) => st.tx.some(t => !t.deleted && t.recurringId === r.id && (t.recurMonth || ymOf(t.date)) === m);
// 아직 기록되지 않은 반복 항목: [from, to] 기간 안, 오늘 이후
// 직접 기록하는 항목(manual)은 날짜가 지나도 받기 전까지 '예정'으로 남는다 (late: 예정일 지남)
export function pendingRecurring(st, from, to, today) {
  const out = [];
  for (const r of st.recurring) {
    if (!r.active || r.type === 'fund') continue;
    for (let m = ymOf(from); m <= ymOf(to); m = addMonths(m, 1)) {
      const d = dateIn(m, r.day);
      if (d < from || d > to) continue;
      if (r.manual) {
        if (r.since && m < r.since) continue;
        if (recordedFor(st, r, m)) continue;
        out.push({ r, date: d, m, late: d <= today });
        continue;
      }
      if (d <= today) continue;
      if (r.lastGen && r.lastGen >= m) continue;
      if (recordedFor(st, r, m)) continue;
      out.push({ r, date: d, m });
    }
  }
  return out.sort((x, y) => x.date.localeCompare(y.date));
}
export function monthFlow(st, ym, today) {
  const sd = monthStart(st);
  const [from, to] = bookRange(ym, sd);
  const A = accMap(st), C = catMap(st);
  const done = {}, plan = {};
  for (const k of FLOW_KEYS) { done[k] = 0; plan[k] = 0; }
  const byCat = {};
  // 모으는 돈: 이 달 적립액을 고정비처럼 빼고, 그 분류의 지출은 모은 돈에서 나간 것으로 본다
  const fundOf = {};
  for (const r of st.recurring) {
    if (r.type !== 'fund' || !r.active || (r.since && ym < r.since)) continue;
    (from > today ? plan : done).fund += Number(r.amount) || 0;
    for (const id of r.categoryIds || []) fundOf[id] = r;
  }
  const fundSpent = {};
  for (const t of live(st)) {
    if (t.date < from || t.date > to) continue;
    const k = flowKey(st, t, A, C);
    if (!k) continue;
    const amt = Number(t.amount) || 0;
    if (k === 'living' && fundOf[t.categoryId]) { fundSpent[fundOf[t.categoryId].id] = (fundSpent[fundOf[t.categoryId].id] || 0) + amt; continue; }
    done[k] += amt;
    if (k === 'living' || k === 'fixed') byCat[t.categoryId] = (byCat[t.categoryId] || 0) + amt;
  }
  const pending = pendingRecurring(st, from, to, today).map(p => ({ ...p, key: recurringKey(st, p.r, A, C) })).filter(p => p.key);
  for (const p of pending) plan[p.key] += Number(p.r.amount) || 0;
  const sum = (o, ks) => ks.reduce((x, k) => x + o[k], 0);
  const IN = ['income', 'borrow'], OUT = ['fixed', 'fund', 'card', 'living', 'saving', 'repay'];
  const inDone = sum(done, IN), inPlan = sum(plan, IN), outDone = sum(done, OUT), outPlan = sum(plan, OUT);
  return { from, to, done, plan, byCat, pending, fundSpent, inDone, inPlan, outDone, outPlan, left: inDone + inPlan - outDone - outPlan };
}

// 모으는 돈 잔액: 시작한 달부터 이번 달까지 적립 − 그 분류로 쓴 돈
export function fundStatus(st, r, today) {
  const sd = monthStart(st);
  const cur = bookYm(today, sd);
  const since = r.since || cur;
  if (since > cur) return { months: 0, saved: 0, spent: 0, balance: 0, monthSpent: 0 };
  let months = 0;
  for (let m = since; m <= cur; m = addMonths(m, 1)) months++;
  const start = bookRange(since, sd)[0], [mFrom] = bookRange(cur, sd);
  const ids = new Set(r.categoryIds || []);
  let spent = 0, monthSpent = 0;
  for (const t of live(st)) {
    if (t.type !== 'expense' || !ids.has(t.categoryId) || t.date < start || t.date > today) continue;
    spent += Number(t.amount) || 0;
    if (t.date >= mFrom) monthSpent += Number(t.amount) || 0;
  }
  const saved = months * (Number(r.amount) || 0);
  return { months, saved, spent, balance: saved - spent, monthSpent };
}

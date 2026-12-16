// 첫 실행 때 휴대폰 안에서 만들어지는 기본값. 이름은 모두 앱에서 바꿀 수 있다.
// 실제 은행·카드사·회사 이름은 넣지 않는다(코드가 공개되어도 신원이 드러나지 않게).
import { uid } from './util.js';

export const PALETTE = ['#2f6f62', '#3b6fb6', '#8a5cc2', '#d1782e', '#c2465b', '#4b8b3b', '#b08a1e', '#5c6b7a', '#1f8a9e', '#a0522d'];
export const SCHEMA = 1;

export function seedState() {
  let order = 0;
  const acc = (name, type, extra = {}) => ({
    id: uid(), name, type, wallet: 'me', color: PALETTE[order % PALETTE.length], initial: 0,
    archived: false, order: order++, ...extra,
  });

  const salary = acc('급여통장', 'bank');
  const living = acc('생활비통장', 'bank', { wallet: 'shared' });
  const cardPay = acc('카드대금통장', 'bank');
  const cash = acc('내 현금', 'cash');
  const vault = acc('금고', 'vault', { wallet: 'shared' });
  const cardBase = { payAccountId: cardPay.id, cycleStart: 1, cycleOffset: 1, budget: 0, smsKey: '' };
  const hybrid = acc('겸용카드', 'hybrid', { ...cardBase, linkedAccountId: salary.id, payDay: 14 });
  const cardA = acc('신용카드A', 'credit', { ...cardBase, payDay: 14 });
  const cardB = acc('신용카드B', 'credit', { ...cardBase, payDay: 25 });
  const sv = (name, goal, include, wallet = 'shared') => acc(name, 'savings', { goal, includeInTarget: include, wallet });
  const s1 = sv('1억프로젝트적금', 'house', true);
  const s2 = sv('주택청약통장', 'house', true);
  const s3 = sv('교육 저축', 'edu', true);
  const s4 = sv('노후 저축', 'retire', true);
  const s5 = sv('내 비상금', 'emergency', false, 'me');
  const s6 = sv('여행경비적금', 'travel', false);

  let co = 0;
  const cat = (name, group, wallet, extra = {}) => ({
    id: uid(), name, group, wallet, allowanceMode: 'include', taxTag: '', archived: false, order: co++, ...extra,
  });
  const categories = [
    cat('월급', 'income', 'me'),
    cat('부업 월급', 'income', 'me'),
    cat('통신비', 'income', 'me'),
    cat('팀장수당', 'income', 'me'),
    cat('현금-(신)', 'income', 'me', { cashIncome: true }),
    cat('현금-(월)', 'income', 'me', { cashIncome: true }),
    cat('상여', 'income', 'me', { bonus: true }),
    cat('기타 수입', 'income', 'me'),

    cat('월세', 'fixed', 'shared', { taxTag: 'rent' }),
    cat('관리비/공과금', 'fixed', 'shared'),
    cat('통신요금', 'fixed', 'shared'),
    cat('대출이자', 'fixed', 'shared'),
    cat('보험', 'fixed', 'shared', { taxTag: 'insurance' }),
    cat('아이들 학원비', 'fixed', 'shared'),
    cat('이모님/선생님', 'fixed', 'shared'),
    cat('기부금', 'fixed', 'shared', { taxTag: 'donation' }),
    cat('계(모임비)', 'fixed', 'me'),

    cat('생활비-식비', 'living', 'shared'),
    cat('생활비-생필품', 'living', 'shared'),
    cat('육아템', 'living', 'shared'),
    cat('교통비', 'living', 'shared'),
    cat('의료비', 'living', 'shared', { taxTag: 'medical' }),
    cat('생활비-기타', 'living', 'shared'),
    cat('남편 용돈(금고)', 'living', 'shared', { sys: 'spouseAllowance' }),

    cat('개인-외식', 'personal', 'me'),
    cat('개인-커피', 'personal', 'me'),
    cat('개인-뷰티', 'personal', 'me'),
    cat('개인-의류', 'personal', 'me'),
    cat('개인-생활템', 'personal', 'me'),
    cat('개인-경조사', 'personal', 'me'),
    cat('개인-어머님 쇼핑비', 'personal', 'me', { allowanceMode: 'separate' }),
    cat('개인-육아템', 'personal', 'me', { allowanceMode: 'separate' }),
  ];

  return {
    schema: SCHEMA,
    createdAt: Date.now(),
    settings: {
      people: { me: '나', spouse: '남편' },
      target: 120000000,
      goalTargets: { house: 100000000, edu: 10000000, retire: 10000000 },
      minBonus: 0,
      excess: { house: 80, reserve: 20 },
      vaultCap: 0,
      autoLockMin: 5,
      lastBackup: null,
      lastVaultCount: null,
    },
    accounts: [salary, living, cardPay, cash, vault, hybrid, cardA, cardB, s1, s2, s3, s4, s5, s6],
    categories,
    tx: [],
    recurring: [
      // 금액만 확인된 항목. 출금 통장을 확인한 뒤 '사용'으로 켜면 매달 자동 기록된다.
      { id: uid(), name: '여행경비적금', type: 'transfer', amount: 300000, day: 25, accountId: salary.id, toAccountId: s6.id, active: false, lastGen: null },
    ],
    plans: [],
    budgets: {},
    merchantMap: {},
  };
}

// 이후 버전에서 구조가 바뀌면 여기서 옛 데이터를 고친다.
export function migrate(st) {
  st.settings = Object.assign(seedState().settings, st.settings || {});
  st.plans = st.plans || [];
  st.budgets = st.budgets || {};
  st.merchantMap = st.merchantMap || {};
  st.recurring = st.recurring || [];
  st.imports = st.imports || [];
  // 카드값(통장에서 한 번에 나가는 카드 결제액) 분류 — 간단 화면에서 따로 모아 보여준다
  let cb = st.categories.find(c => c.sys === 'cardBill') || st.categories.find(c => /^카드값/.test(c.name));
  if (!cb) { cb = { id: uid(), name: '카드값', group: 'fixed', wallet: 'shared', allowanceMode: 'include', taxTag: '', archived: false, order: st.categories.length }; st.categories.push(cb); }
  cb.sys = 'cardBill';
  if (cb.name === '카드값(지난달 사용분)') cb.name = '카드값';
  st.schema = SCHEMA;
  return st;
}

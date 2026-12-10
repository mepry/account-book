/**
 * 연말정산 예상 계산 (근로소득자, 2024년 이후 세법 기준으로 단순화).
 * 총급여 → 근로소득공제 → 소득공제(직접 입력 + 카드) → 과세표준 → 산출세액
 * → 세액공제(근로소득·연금저축·기타) → 결정세액 + 지방소득세 − 기납부세액.
 * 결과의 diff가 +면 추가 납부, −면 환급.
 */

/** 이름 + 금액 한 줄 (소득공제·세액공제 직접 입력 항목) */
export interface AmountItem {
  name: string;
  amount: number;
}

export interface TaxInput {
  /** 총급여 */
  salary: number;
  /** 직접 넣는 소득공제 (인적공제·국민연금·건강보험 등) */
  incomeDeductions: AmountItem[];
  /** 신용카드 사용액 (공제율 15%) */
  creditSpend: number;
  /** 체크카드·현금영수증 사용액 (공제율 30%) */
  debitSpend: number;
  /** 연금저축 납입액 */
  pensionSavings: number;
  /** IRP 납입액 */
  irp: number;
  /** 직접 넣는 세액공제 (기부 등, 공제될 세액) */
  taxCredits: AmountItem[];
  /** 기납부세액 (원천징수된 소득세 + 지방소득세) */
  prepaidTax: number;
}

export interface TaxResult {
  salary: number;
  /** 근로소득공제 */
  earnedIncomeDeduction: number;
  /** 근로소득금액 */
  earnedIncome: number;
  /** 직접 넣은 소득공제 합계 */
  manualIncomeDeduction: number;
  /** 카드 사용액 합계 */
  cardSpend: number;
  /** 카드 사용률 (사용액 ÷ 총급여, 0~) */
  cardUsageRate: number;
  /** 총급여 25% 문턱 금액 */
  cardThreshold: number;
  /** 카드 소득공제 */
  cardDeduction: number;
  /** 과세표준 */
  taxBase: number;
  /** 산출세액 */
  calculatedTax: number;
  /** 근로소득세액공제 */
  earnedIncomeCredit: number;
  /** 연금저축·IRP 세액공제 대상 금액 (한도 적용 후) */
  pensionEligible: number;
  /** 연금저축 세액공제율 (국세, 0.15 또는 0.12) */
  pensionRate: number;
  /** 연금저축 세액공제 */
  pensionCredit: number;
  /** 직접 넣은 세액공제 합계 */
  manualTaxCredit: number;
  /** 결정세액 (소득세) */
  determinedTax: number;
  /** 지방소득세 */
  localTax: number;
  /** 총 부담 세금 (결정세액 + 지방소득세) */
  totalTax: number;
  prepaidTax: number;
  /** 총 부담 − 기납부: +면 추가 납부, −면 환급 */
  diff: number;
}

const MAN = 10_000;

/** 종합소득세 누진세율표 (과세표준 상한, 세율) */
const TAX_BRACKETS: [number, number][] = [
  [1_400 * MAN, 0.06],
  [5_000 * MAN, 0.15],
  [8_800 * MAN, 0.24],
  [15_000 * MAN, 0.35],
  [30_000 * MAN, 0.38],
  [50_000 * MAN, 0.4],
  [100_000 * MAN, 0.42],
  [Infinity, 0.45],
];

/** 금액 목록 합계 (음수는 0으로) */
const sumItems = (items: AmountItem[]): number => items.reduce((s, i) => s + Math.max(0, i.amount), 0);

/**
 * 근로소득공제 (한도 2,000만).
 * @param salary 총급여
 */
export function earnedIncomeDeduction(salary: number): number {
  const s = Math.max(0, salary);
  let d: number;
  if (s <= 500 * MAN) d = s * 0.7;
  else if (s <= 1_500 * MAN) d = 350 * MAN + (s - 500 * MAN) * 0.4;
  else if (s <= 4_500 * MAN) d = 750 * MAN + (s - 1_500 * MAN) * 0.15;
  else if (s <= 10_000 * MAN) d = 1_200 * MAN + (s - 4_500 * MAN) * 0.05;
  else d = 1_475 * MAN + (s - 10_000 * MAN) * 0.02;
  return Math.floor(Math.min(d, 2_000 * MAN));
}

/**
 * 산출세액 (누진세율).
 * @param taxBase 과세표준
 */
export function progressiveTax(taxBase: number): number {
  let tax = 0;
  let lower = 0;
  for (const [upper, rate] of TAX_BRACKETS) {
    if (taxBase <= lower) break;
    tax += (Math.min(taxBase, upper) - lower) * rate;
    lower = upper;
  }
  return Math.floor(tax);
}

/**
 * 근로소득세액공제 (총급여별 한도 적용).
 * @param calculatedTax 산출세액
 * @param salary 총급여
 */
export function earnedIncomeCredit(calculatedTax: number, salary: number): number {
  const base = calculatedTax <= 130 * MAN ? calculatedTax * 0.55 : 71.5 * MAN + (calculatedTax - 130 * MAN) * 0.3;
  let limit: number;
  if (salary <= 3_300 * MAN) limit = 74 * MAN;
  else if (salary <= 7_000 * MAN) limit = Math.max(74 * MAN - (salary - 3_300 * MAN) * 0.008, 66 * MAN);
  else if (salary <= 12_000 * MAN) limit = Math.max(66 * MAN - (salary - 7_000 * MAN) * 0.5, 50 * MAN);
  else limit = Math.max(50 * MAN - (salary - 12_000 * MAN) * 0.5, 20 * MAN);
  return Math.floor(Math.min(base, limit));
}

/**
 * 신용카드 등 소득공제. 총급여 25% 문턱은 신용카드 사용분으로 먼저 채운다.
 * @param salary 총급여
 * @param credit 신용카드 사용액 (15%)
 * @param debit 체크카드·현금영수증 사용액 (30%)
 */
export function cardDeduction(salary: number, credit: number, debit: number): number {
  const threshold = salary * 0.25;
  const c = Math.max(0, credit);
  const d = Math.max(0, debit);
  let amount: number;
  if (c >= threshold) amount = (c - threshold) * 0.15 + d * 0.3;
  else amount = Math.max(0, d - (threshold - c)) * 0.3;
  const limit = salary <= 7_000 * MAN ? 300 * MAN : 250 * MAN;
  return Math.floor(Math.min(amount, limit));
}

/**
 * 연말정산 예상 계산.
 * @param input 입력값
 */
export function calcYearEndTax(input: TaxInput): TaxResult {
  const salary = Math.max(0, input.salary);
  const eid = earnedIncomeDeduction(salary);
  const earnedIncome = salary - eid;
  const manualIncomeDeduction = sumItems(input.incomeDeductions);
  const cardSpend = Math.max(0, input.creditSpend) + Math.max(0, input.debitSpend);
  const cardDed = cardDeduction(salary, input.creditSpend, input.debitSpend);
  const taxBase = Math.max(0, earnedIncome - manualIncomeDeduction - cardDed);
  const calculatedTax = progressiveTax(taxBase);
  const eic = earnedIncomeCredit(calculatedTax, salary);

  // 연금저축 한도 600만, IRP 합산 900만
  const pensionEligible = Math.min(Math.min(Math.max(0, input.pensionSavings), 600 * MAN) + Math.max(0, input.irp), 900 * MAN);
  const pensionRate = salary <= 5_500 * MAN ? 0.15 : 0.12;
  const pensionCredit = Math.floor(pensionEligible * pensionRate);
  const manualTaxCredit = sumItems(input.taxCredits);

  const determinedTax = Math.max(0, calculatedTax - eic - pensionCredit - manualTaxCredit);
  const localTax = Math.floor(determinedTax * 0.1);
  const totalTax = determinedTax + localTax;
  const prepaidTax = Math.max(0, input.prepaidTax);

  return {
    salary,
    earnedIncomeDeduction: eid,
    earnedIncome,
    manualIncomeDeduction,
    cardSpend,
    cardUsageRate: salary > 0 ? cardSpend / salary : 0,
    cardThreshold: Math.floor(salary * 0.25),
    cardDeduction: cardDed,
    taxBase,
    calculatedTax,
    earnedIncomeCredit: eic,
    pensionEligible,
    pensionRate,
    pensionCredit,
    manualTaxCredit,
    determinedTax,
    localTax,
    totalTax,
    prepaidTax,
    diff: totalTax - prepaidTax,
  };
}

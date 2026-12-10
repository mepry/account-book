/**
 * 연말정산 예상 계산 테스트.
 */
import {
  calcYearEndTax,
  cardDeduction,
  earnedIncomeCredit,
  earnedIncomeDeduction,
  progressiveTax,
  type TaxInput,
} from '../src/lib/yearEndTax';

const MAN = 10_000;

const base: TaxInput = {
  salary: 0,
  incomeDeductions: [],
  creditSpend: 0,
  debitSpend: 0,
  pensionSavings: 0,
  irp: 0,
  taxCredits: [],
  prepaidTax: 0,
};

test('근로소득공제 구간', () => {
  expect(earnedIncomeDeduction(500 * MAN)).toBe(350 * MAN);
  expect(earnedIncomeDeduction(1_500 * MAN)).toBe(750 * MAN);
  expect(earnedIncomeDeduction(4_000 * MAN)).toBe(1_125 * MAN);
  expect(earnedIncomeDeduction(4_500 * MAN)).toBe(1_200 * MAN);
  expect(earnedIncomeDeduction(10_000 * MAN)).toBe(1_475 * MAN);
  expect(earnedIncomeDeduction(100_000 * MAN)).toBe(2_000 * MAN); // 한도
});

test('누진세율 산출세액', () => {
  expect(progressiveTax(0)).toBe(0);
  expect(progressiveTax(1_400 * MAN)).toBe(84 * MAN);
  expect(progressiveTax(5_000 * MAN)).toBe(624 * MAN);
  expect(progressiveTax(8_800 * MAN)).toBe(1_536 * MAN);
  expect(progressiveTax(2_000 * MAN)).toBe(84 * MAN + 90 * MAN);
});

test('근로소득세액공제와 한도', () => {
  expect(earnedIncomeCredit(100 * MAN, 3_000 * MAN)).toBe(55 * MAN);
  expect(earnedIncomeCredit(200 * MAN, 3_000 * MAN)).toBe(74 * MAN); // 71.5+21=92.5 → 한도 74
  expect(earnedIncomeCredit(300 * MAN, 7_000 * MAN)).toBe(66 * MAN);
  expect(earnedIncomeCredit(1_000 * MAN, 20_000 * MAN)).toBe(20 * MAN);
});

test('카드공제: 문턱 미달이면 0, 신용으로 문턱부터 채움', () => {
  // 총급여 4,000만 → 문턱 1,000만
  expect(cardDeduction(4_000 * MAN, 900 * MAN, 0)).toBe(0);
  expect(cardDeduction(4_000 * MAN, 1_500 * MAN, 0)).toBe(75 * MAN);
  expect(cardDeduction(4_000 * MAN, 1_000 * MAN, 200 * MAN)).toBe(60 * MAN);
  // 신용 800 + 체크 400: 체크 200은 문턱 채우는 데 쓰이고 남은 200 × 30%
  expect(cardDeduction(4_000 * MAN, 800 * MAN, 400 * MAN)).toBe(60 * MAN);
  // 한도 300만 (7,000만 이하)
  expect(cardDeduction(4_000 * MAN, 1_000 * MAN, 2_000 * MAN)).toBe(300 * MAN);
  // 7,000만 초과는 250만
  expect(cardDeduction(8_000 * MAN, 2_000 * MAN, 2_000 * MAN)).toBe(250 * MAN);
});

test('연금저축: 한도와 급여별 비율', () => {
  const low = calcYearEndTax({ ...base, salary: 5_000 * MAN, pensionSavings: 800 * MAN });
  expect(low.pensionEligible).toBe(600 * MAN);
  expect(low.pensionRate).toBe(0.15);
  expect(low.pensionCredit).toBe(90 * MAN);
  const high = calcYearEndTax({ ...base, salary: 6_000 * MAN, pensionSavings: 600 * MAN, irp: 500 * MAN });
  expect(high.pensionEligible).toBe(900 * MAN);
  expect(high.pensionRate).toBe(0.12);
  expect(high.pensionCredit).toBe(108 * MAN);
});

test('전체: 총급여 4,000만, 카드 1,500만, 소득공제 300만, 연금 600만, 기납부 200만', () => {
  const r = calcYearEndTax({
    ...base,
    salary: 4_000 * MAN,
    incomeDeductions: [{ name: '인적공제', amount: 150 * MAN }, { name: '국민연금 등', amount: 150 * MAN }],
    creditSpend: 1_500 * MAN,
    pensionSavings: 600 * MAN,
    prepaidTax: 200 * MAN,
  });
  // 근로소득금액 4,000 − 1,125 = 2,875 / 과표 2,875 − 300 − 75 = 2,500
  expect(r.taxBase).toBe(2_500 * MAN);
  // 산출 84 + 1,100×15% = 249
  expect(r.calculatedTax).toBe(249 * MAN);
  // 근로세액공제 71.5 + 119×30% = 107.2 → 한도 74 − 700×0.8% = 68.4
  expect(r.earnedIncomeCredit).toBe(684_000);
  // 결정 249 − 68.4 − 90 = 90.6만, 지방세 9.06만
  expect(r.determinedTax).toBe(906_000);
  expect(r.localTax).toBe(90_600);
  expect(r.diff).toBe(996_600 - 2_000_000); // 환급
  expect(r.diff).toBeLessThan(0);
});

test('결정세액은 0 아래로 내려가지 않고, 기납부 없으면 납부(+)', () => {
  const r = calcYearEndTax({ ...base, salary: 2_000 * MAN, taxCredits: [{ name: '기부', amount: 1_000 * MAN }] });
  expect(r.determinedTax).toBe(0);
  const p = calcYearEndTax({ ...base, salary: 6_000 * MAN });
  expect(p.diff).toBeGreaterThan(0);
});

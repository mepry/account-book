/**
 * 연말정산: 입력값 저장(app_settings, 해마다 따로)과 1년 급여·카드 사용액 집계.
 */
import type { AmountItem } from '../lib/yearEndTax';
import type { SqlDb } from './adapter';
import { getSetting, setSetting } from './queries';

/** 해마다 저장하는 입력값 */
export interface YearEndTaxSettings {
  /** 총급여 직접 입력 (null = 급여 카테고리 합계 사용) */
  salaryOverride: number | null;
  incomeDeductions: AmountItem[];
  pensionSavings: number;
  irp: number;
  taxCredits: AmountItem[];
  prepaidTax: number;
}

export const EMPTY_TAX_SETTINGS: YearEndTaxSettings = {
  salaryOverride: null,
  incomeDeductions: [],
  pensionSavings: 0,
  irp: 0,
  taxCredits: [],
  prepaidTax: 0,
};

/** 급여 카테고리 id 목록 설정 키 (모든 해 공용) */
const SALARY_CATEGORIES_KEY = 'year_end_tax_salary_categories';

/** 해마다의 입력값 설정 키 */
const yearKey = (year: number): string => `year_end_tax:${year}`;

/**
 * 그 해 입력값. 없으면 전년 값을 기본값으로 쓴다 (저장은 하지 않음). 그것도 없으면 빈 값.
 * @param db DB
 * @param year 연도
 * @returns 입력값과, 전년 값을 빌려 왔는지 여부
 */
export async function getTaxSettings(db: SqlDb, year: number): Promise<{ settings: YearEndTaxSettings; fromPrevYear: boolean }> {
  const own = await getSetting(db, yearKey(year));
  if (own) return { settings: parseSettings(own), fromPrevYear: false };
  const prev = await getSetting(db, yearKey(year - 1));
  if (prev) return { settings: parseSettings(prev), fromPrevYear: true };
  return { settings: EMPTY_TAX_SETTINGS, fromPrevYear: false };
}

/**
 * 저장된 JSON을 읽는다. 빠진 칸은 빈 값으로 채운다.
 * @param json 저장된 문자열
 */
function parseSettings(json: string): YearEndTaxSettings {
  try {
    return { ...EMPTY_TAX_SETTINGS, ...(JSON.parse(json) as Partial<YearEndTaxSettings>) };
  } catch {
    return EMPTY_TAX_SETTINGS;
  }
}

/**
 * 그 해 입력값을 저장한다.
 * @param db DB
 * @param year 연도
 * @param settings 입력값
 */
export async function saveTaxSettings(db: SqlDb, year: number, settings: YearEndTaxSettings): Promise<void> {
  await setSetting(db, yearKey(year), JSON.stringify(settings));
}

/**
 * 급여로 칠 수입 카테고리 id 목록.
 * @param db DB
 */
export async function getSalaryCategoryIds(db: SqlDb): Promise<number[]> {
  const v = await getSetting(db, SALARY_CATEGORIES_KEY);
  if (!v) return [];
  try {
    const ids = JSON.parse(v) as unknown;
    return Array.isArray(ids) ? ids.filter((x): x is number => typeof x === 'number') : [];
  } catch {
    return [];
  }
}

/**
 * 급여로 칠 수입 카테고리 id 목록을 저장한다.
 * @param db DB
 * @param ids 카테고리 id (대분류면 소분류 포함)
 */
export async function saveSalaryCategoryIds(db: SqlDb, ids: number[]): Promise<void> {
  await setSetting(db, SALARY_CATEGORIES_KEY, JSON.stringify(ids));
}

/**
 * 기간 수입 중 고른 카테고리(대분류면 소분류 포함) 합계. 급여라서 "제외" 체크와 관계없이 모두 더한다.
 * @param db DB
 * @param from 시작일 YYYY-MM-DD
 * @param to 끝일 YYYY-MM-DD
 * @param ids 카테고리 id 목록 (비면 0)
 */
export async function getIncomeByCategories(db: SqlDb, from: string, to: string, ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  const marks = ids.map(() => '?').join(', ');
  const row = await db.first<{ total: number }>(
    `SELECT COALESCE(SUM(l.amount), 0) AS total FROM v_ledger l
     WHERE l.type = 'income' AND l.date BETWEEN ? AND ?
       AND l.category_id IN (SELECT id FROM categories WHERE id IN (${marks}) OR parent_id IN (${marks}))`,
    [from, to, ...ids, ...ids],
  );
  return row?.total ?? 0;
}

/** 1년 지출을 결제수단 공제 종류별로 나눈 합계 */
export interface SpendingByKind {
  credit: number;
  debit: number;
  cashReceipt: number;
  none: number;
  /** 종류 미지정 결제수단 + 결제수단 없는 지출 (신용카드로 계산) */
  unset: number;
  /** 종류 미지정인 결제수단 이름 (쓴 금액이 있는 것만) */
  unsetNames: string[];
}

/**
 * 기간 지출을 결제수단 공제 종류별로 합산한다. 실제로 카드를 쓴 금액이라 "통계 제외" 체크와 관계없이 모두 더한다
 * (할부는 분할 건 기준). 저축 이체처럼 공제 대상이 아닌 건 결제수단을 "공제 안 됨"으로 두면 빠진다.
 * @param db DB
 * @param from 시작일 YYYY-MM-DD
 * @param to 끝일 YYYY-MM-DD
 */
export async function getSpendingByDeductionKind(db: SqlDb, from: string, to: string): Promise<SpendingByKind> {
  const rows = await db.all<{ kind: string | null; name: string | null; total: number }>(
    `SELECT pm.deduction_kind AS kind, pm.name AS name, SUM(l.amount) AS total FROM v_ledger l
     LEFT JOIN payment_methods pm ON pm.id = l.payment_method_id
     WHERE l.type = 'expense' AND l.date BETWEEN ? AND ?
     GROUP BY l.payment_method_id`,
    [from, to],
  );
  const out: SpendingByKind = { credit: 0, debit: 0, cashReceipt: 0, none: 0, unset: 0, unsetNames: [] };
  for (const r of rows) {
    if (r.kind === 'credit') out.credit += r.total;
    else if (r.kind === 'debit') out.debit += r.total;
    else if (r.kind === 'cash_receipt') out.cashReceipt += r.total;
    else if (r.kind === 'none') out.none += r.total;
    else {
      out.unset += r.total;
      if (r.total > 0) out.unsetNames.push(r.name ?? '결제수단 없음');
    }
  }
  return out;
}

/**
 * 월급명세서: 지급·공제 항목을 구조화해서 저장하고, 합계(지급·공제·실지급)와
 * 소득세·지방소득세·비과세 합계를 항목에서 자동 계산한다. 보관함 이미지·월급 수입 거래와 연결한다.
 */
import type { SqlDb } from './adapter';
import { linkAttachment } from './attachments';
import { saveTransaction } from './queries';

/** 지급 / 공제 */
export type PayslipSide = 'pay' | 'deduct';

/** 명세서 항목 입력 */
export interface PayslipItemInput {
  side: PayslipSide;
  name: string;
  amount: number;
  /** 지급 항목의 과세 여부 (식대 등 비과세는 false). 공제 항목은 의미 없음 */
  taxable: boolean;
}

/** 명세서 입력 */
export interface PayslipInput {
  attachmentId: number | null;
  /** 귀속 월 YYYY-MM */
  ym: string;
  /** 지급일 YYYY-MM-DD */
  payDate: string | null;
  items: PayslipItemInput[];
  memo: string;
  incomeTransactionId: number | null;
}

/** 항목에서 계산한 합계 */
export interface PayslipTotals {
  gross: number;
  deductionTotal: number;
  net: number;
  incomeTax: number;
  localTax: number;
  nontaxable: number;
}

/** 저장된 명세서 */
export interface Payslip extends PayslipTotals {
  id: number;
  attachmentId: number | null;
  ym: string;
  payDate: string | null;
  memo: string;
  incomeTransactionId: number | null;
  items: PayslipItemInput[];
}

/** 월별 표 한 줄 */
export interface PayslipRow extends PayslipTotals {
  id: number;
  attachmentId: number | null;
  ym: string;
  payDate: string | null;
}

/** 지방소득세 항목 이름 */
const LOCAL_TAX_RE = /지방소득세|주민세/;
/** 소득세 항목 이름 (지방소득세 제외) */
const INCOME_TAX_RE = /소득세|갑근세/;
/** 이름만 보고 비과세로 짐작하는 지급 항목 */
const NONTAXABLE_RE = /식대|식비|비과세|자가운전|차량유지|보육|육아/;

/**
 * 지급 항목 이름으로 비과세인지 짐작한다 (입력할 때 기본값).
 * @param name 항목 이름
 */
export function guessNontaxable(name: string): boolean {
  return NONTAXABLE_RE.test(name);
}

/**
 * 공제 항목 이름이 무슨 세금인지.
 * @param name 항목 이름
 */
export function taxKind(name: string): 'income' | 'local' | null {
  const n = name.replace(/\s/g, '');
  if (LOCAL_TAX_RE.test(n)) return 'local';
  if (INCOME_TAX_RE.test(n)) return 'income';
  return null;
}

/**
 * 항목으로 합계를 계산한다.
 * @param items 지급·공제 항목
 */
export function computeTotals(items: readonly PayslipItemInput[]): PayslipTotals {
  const t: PayslipTotals = { gross: 0, deductionTotal: 0, net: 0, incomeTax: 0, localTax: 0, nontaxable: 0 };
  for (const it of items) {
    if (it.side === 'pay') {
      t.gross += it.amount;
      if (!it.taxable) t.nontaxable += it.amount;
    } else {
      t.deductionTotal += it.amount;
      const kind = taxKind(it.name);
      if (kind === 'income') t.incomeTax += it.amount;
      else if (kind === 'local') t.localTax += it.amount;
    }
  }
  t.net = t.gross - t.deductionTotal;
  return t;
}

interface PayslipDbRow {
  id: number;
  attachment_id: number | null;
  ym: string;
  pay_date: string | null;
  gross: number;
  deduction_total: number;
  net: number;
  income_tax: number;
  local_tax: number;
  nontaxable: number;
  income_transaction_id: number | null;
  memo: string;
}

/** DB 행 → 표 한 줄 */
const toRow = (r: PayslipDbRow): PayslipRow => ({
  id: r.id,
  attachmentId: r.attachment_id,
  ym: r.ym,
  payDate: r.pay_date,
  gross: r.gross,
  deductionTotal: r.deduction_total,
  net: r.net,
  incomeTax: r.income_tax,
  localTax: r.local_tax,
  nontaxable: r.nontaxable,
});

/**
 * 명세서를 저장한다 (합계는 항목에서 계산). 이름이 빈 항목은 버린다.
 * 연결한 수입 거래가 있으면 명세서 이미지도 그 거래에 첨부한다.
 * @param input 명세서 값
 * @param id 고칠 명세서 id (없으면 새로)
 * @returns 명세서 id
 */
export async function savePayslip(db: SqlDb, input: PayslipInput, id?: number): Promise<number> {
  const items = input.items.map((it) => ({ ...it, name: it.name.trim() })).filter((it) => it.name);
  const t = computeTotals(items);
  let savedId = id ?? 0;
  await db.transaction(async () => {
    const values = [
      input.attachmentId,
      input.ym,
      input.payDate,
      t.gross,
      t.deductionTotal,
      t.net,
      t.incomeTax,
      t.localTax,
      t.nontaxable,
      input.incomeTransactionId,
      input.memo.trim(),
    ];
    if (id) {
      await db.run(
        `UPDATE payslips SET attachment_id = ?, ym = ?, pay_date = ?, gross = ?, deduction_total = ?, net = ?,
           income_tax = ?, local_tax = ?, nontaxable = ?, income_transaction_id = ?, memo = ? WHERE id = ?`,
        [...values, id],
      );
      await db.run('DELETE FROM payslip_items WHERE payslip_id = ?', [id]);
    } else {
      const r = await db.run(
        `INSERT INTO payslips (attachment_id, ym, pay_date, gross, deduction_total, net, income_tax, local_tax, nontaxable,
           income_transaction_id, memo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        values,
      );
      savedId = r.lastInsertRowId;
    }
    for (const [i, it] of items.entries()) {
      await db.run('INSERT INTO payslip_items (payslip_id, side, name, amount, taxable, sort) VALUES (?, ?, ?, ?, ?, ?)', [
        savedId,
        it.side,
        it.name,
        it.amount,
        it.side === 'pay' && !it.taxable ? 0 : 1,
        i,
      ]);
    }
    if (input.attachmentId && input.incomeTransactionId) {
      await linkAttachment(db, input.attachmentId, { type: 'transaction', id: input.incomeTransactionId });
    }
  });
  return savedId;
}

/**
 * 명세서 항목 (저장한 순서).
 */
async function getItems(db: SqlDb, payslipId: number): Promise<PayslipItemInput[]> {
  const rows = await db.all<{ side: PayslipSide; name: string; amount: number; taxable: number }>(
    'SELECT side, name, amount, taxable FROM payslip_items WHERE payslip_id = ? ORDER BY sort, id',
    [payslipId],
  );
  return rows.map((r) => ({ side: r.side, name: r.name, amount: r.amount, taxable: r.taxable !== 0 }));
}

/**
 * 명세서 하나 (항목 포함).
 */
export async function getPayslip(db: SqlDb, id: number): Promise<Payslip | null> {
  const r = await db.first<PayslipDbRow>('SELECT * FROM payslips WHERE id = ?', [id]);
  if (!r) return null;
  return { ...toRow(r), memo: r.memo, incomeTransactionId: r.income_transaction_id, items: await getItems(db, r.id) };
}

/**
 * 이미지에 붙은 명세서 (없으면 null).
 */
export async function getPayslipByAttachment(db: SqlDb, attachmentId: number): Promise<Payslip | null> {
  const r = await db.first<{ id: number }>('SELECT id FROM payslips WHERE attachment_id = ?', [attachmentId]);
  return r ? getPayslip(db, r.id) : null;
}

/**
 * 명세서를 지운다 (이미지·수입 거래는 남는다).
 */
export async function deletePayslip(db: SqlDb, id: number): Promise<void> {
  await db.run('DELETE FROM payslips WHERE id = ?', [id]);
}

/**
 * 월별 명세서 표 (귀속 월 최신순).
 * @param year 연도만 (없으면 전체)
 */
export async function listPayslips(db: SqlDb, year?: number): Promise<PayslipRow[]> {
  const rows = await db.all<PayslipDbRow>(
    `SELECT * FROM payslips ${year ? 'WHERE ym LIKE ?' : ''} ORDER BY ym DESC, pay_date DESC, id DESC`,
    year ? [`${year}-%`] : [],
  );
  return rows.map(toRow);
}

/**
 * 이 달 전 가장 최근 명세서의 항목 (새 명세서에 불러오기용). 없으면 빈 목록.
 * @param ym 새 명세서 귀속 월
 * @param exceptId 지금 고치는 명세서 (제외)
 */
export async function getPreviousItems(db: SqlDb, ym: string, exceptId?: number): Promise<PayslipItemInput[]> {
  const r = await db.first<{ id: number }>(
    'SELECT id FROM payslips WHERE ym <= ? AND id != ? ORDER BY ym DESC, pay_date DESC, id DESC LIMIT 1',
    [ym, exceptId ?? 0],
  );
  return r ? getItems(db, r.id) : [];
}

/** 한 해 명세서 합계 (연말정산 채우기용) */
export interface PayslipYearTotals {
  /** 명세서 수 */
  count: number;
  gross: number;
  nontaxable: number;
  /** 총급여(과세분) = 지급 합계 − 비과세 */
  taxable: number;
  incomeTax: number;
  localTax: number;
  /** 기납부세액 = 소득세 + 지방소득세 */
  prepaidTax: number;
}

/**
 * 귀속 연도의 명세서 합계.
 * @param year 연도
 */
export async function getPayslipYearTotals(db: SqlDb, year: number): Promise<PayslipYearTotals> {
  const r = await db.first<{ count: number; gross: number; nontaxable: number; income_tax: number; local_tax: number }>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(gross), 0) AS gross, COALESCE(SUM(nontaxable), 0) AS nontaxable,
       COALESCE(SUM(income_tax), 0) AS income_tax, COALESCE(SUM(local_tax), 0) AS local_tax
     FROM payslips WHERE ym LIKE ?`,
    [`${year}-%`],
  );
  const t = r ?? { count: 0, gross: 0, nontaxable: 0, income_tax: 0, local_tax: 0 };
  return {
    count: t.count,
    gross: t.gross,
    nontaxable: t.nontaxable,
    taxable: t.gross - t.nontaxable,
    incomeTax: t.income_tax,
    localTax: t.local_tax,
    prepaidTax: t.income_tax + t.local_tax,
  };
}

/** 추이 차트 한 달 */
export interface PayslipMonth {
  ym: string;
  net: number;
  /** 소득세 + 지방소득세 */
  tax: number;
  /** 명세서가 있는 달인지 */
  has: boolean;
}

/**
 * 끝 달까지 최근 n개월의 실수령·세금 (같은 달 명세서가 여럿이면 합친다, 없는 달은 0).
 * @param endYm 마지막 달 YYYY-MM
 * @param months 개월 수
 */
export async function getPayslipTrend(db: SqlDb, endYm: string, months: number): Promise<PayslipMonth[]> {
  const list: string[] = [];
  let ym = endYm;
  for (let i = 0; i < months; i++) {
    list.unshift(ym);
    ym = prevYm(ym);
  }
  const rows = await db.all<{ ym: string; net: number; tax: number }>(
    `SELECT ym, SUM(net) AS net, SUM(income_tax + local_tax) AS tax FROM payslips
     WHERE ym BETWEEN ? AND ? GROUP BY ym`,
    [list[0], endYm],
  );
  const byYm = new Map(rows.map((r) => [r.ym, r]));
  return list.map((m) => {
    const r = byYm.get(m);
    return { ym: m, net: r?.net ?? 0, tax: r?.tax ?? 0, has: !!r };
  });
}

/**
 * 지난달 YYYY-MM.
 */
function prevYm(ym: string): string {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** 연결 후보 수입 거래 */
export interface IncomeCandidate {
  id: number;
  date: string;
  title: string;
  amount: number;
}

/**
 * 실지급액과 금액이 같은 수입 거래 (지급일이 있는 달 → 없으면 귀속 월과 다음 달).
 * 급여 카테고리를 정해 두었으면 그 카테고리(소분류 포함)만.
 * @param ym 귀속 월
 * @param payDate 지급일
 * @param net 실지급액
 * @param salaryCategoryIds 급여 카테고리 (비면 전체 수입)
 */
export async function findIncomeCandidates(
  db: SqlDb,
  ym: string,
  payDate: string | null,
  net: number,
  salaryCategoryIds: readonly number[],
): Promise<IncomeCandidate[]> {
  const months = payDate ? [payDate.slice(0, 7)] : [ym, nextYm(ym)];
  const params: (string | number)[] = [net, ...months.map((m) => `${m}-%`)];
  let catFilter = '';
  if (salaryCategoryIds.length) {
    const marks = salaryCategoryIds.map(() => '?').join(', ');
    catFilter = `AND category_id IN (SELECT id FROM categories WHERE id IN (${marks}) OR parent_id IN (${marks}))`;
    params.push(...salaryCategoryIds, ...salaryCategoryIds);
  }
  return db.all<IncomeCandidate>(
    `SELECT id, date, title, amount FROM v_ledger
     WHERE type = 'income' AND amount = ? AND (${months.map(() => 'date LIKE ?').join(' OR ')}) ${catFilter}
     ORDER BY date, id`,
    params,
  );
}

/**
 * 다음 달 YYYY-MM.
 */
function nextYm(ym: string): string {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/**
 * 명세서 실지급액으로 수입 거래를 만든다 (카테고리: 급여 카테고리 첫 번째).
 * @param date 지급일
 * @param net 실지급액
 * @param salaryCategoryIds 급여 카테고리
 * @returns 새 거래 id
 */
export async function createIncomeForPayslip(
  db: SqlDb,
  date: string,
  net: number,
  salaryCategoryIds: readonly number[],
): Promise<number> {
  return saveTransaction(db, {
    type: 'income',
    date,
    time: '09:00',
    amount: net,
    title: '월급',
    detail: '',
    memo: '',
    benefits: [],
    categoryId: salaryCategoryIds[0] ?? null,
    paymentMethodId: null,
    installmentMonths: 1,
    tags: [],
  });
}

/**
 * 월급명세서 테스트: 합계 자동 계산, 세금 항목 인식, 저장·수정·삭제, 지난 항목 불러오기, 수입 거래 추천·생성·연결.
 */
import type { SqlDb } from '../src/db/adapter';
import { getAttachmentsFor } from '../src/db/attachments';
import {
  computeTotals,
  createIncomeForPayslip,
  deletePayslip,
  findIncomeCandidates,
  getPayslip,
  getPayslipByAttachment,
  getPayslipTrend,
  getPayslipYearTotals,
  getPreviousItems,
  guessNontaxable,
  listPayslips,
  savePayslip,
  taxKind,
  type PayslipInput,
  type PayslipItemInput,
} from '../src/db/payslips';
import { saveTransaction, type TxInput } from '../src/db/queries';
import { initSchema } from '../src/db/schema';
import { openMemoryTarget } from './testDb';

let db: SqlDb;
let close: () => void;

beforeEach(async () => {
  const t = openMemoryTarget();
  db = t.db;
  close = () => t.raw.close();
  await initSchema(db);
});
afterEach(() => close());

/** 2026-09 명세서 항목 */
const SEP_ITEMS: PayslipItemInput[] = [
  { side: 'pay', name: '기본급', amount: 4416660, taxable: true },
  { side: 'pay', name: '식대', amount: 200000, taxable: false },
  { side: 'deduct', name: '국민연금', amount: 198750, taxable: true },
  { side: 'deduct', name: '건강보험', amount: 156580, taxable: true },
  { side: 'deduct', name: '장기요양보험', amount: 20270, taxable: true },
  { side: 'deduct', name: '고용보험', amount: 39750, taxable: true },
  { side: 'deduct', name: '소득세', amount: 249360, taxable: true },
  { side: 'deduct', name: '지방소득세', amount: 24930, taxable: true },
  { side: 'deduct', name: '기타공제', amount: 180430, taxable: true },
];

const SEP: PayslipInput = {
  attachmentId: null,
  ym: '2026-09',
  payDate: '2026-09-25',
  items: SEP_ITEMS,
  memo: '',
  incomeTransactionId: null,
};

const income: TxInput = {
  type: 'income',
  date: '2026-09-25',
  time: '09:00',
  amount: 3746590,
  title: '월급',
  detail: '',
  memo: '',
  benefits: [],
  categoryId: null,
  paymentMethodId: null,
  installmentMonths: 1,
  tags: [],
};

test('합계: 2026-09 지급 4,616,660 / 공제 870,070 / 실지급 3,746,590, 소득세·지방소득세·식대', () => {
  expect(computeTotals(SEP_ITEMS)).toEqual({
    gross: 4616660,
    deductionTotal: 870070,
    net: 3746590,
    incomeTax: 249360,
    localTax: 24930,
    nontaxable: 200000,
  });
});

test('세금·비과세 항목 이름 인식', () => {
  expect(taxKind('소득세')).toBe('income');
  expect(taxKind('근로소득세')).toBe('income');
  expect(taxKind('갑근세')).toBe('income');
  expect(taxKind('지방소득세')).toBe('local');
  expect(taxKind('지방 소득세')).toBe('local');
  expect(taxKind('주민세')).toBe('local');
  expect(taxKind('국민연금')).toBeNull();
  expect(guessNontaxable('식대')).toBe(true);
  expect(guessNontaxable('자가운전보조금')).toBe(true);
  expect(guessNontaxable('기본급')).toBe(false);
});

test('저장·조회·수정·삭제, 이름 빈 항목은 버림', async () => {
  const id = await savePayslip(db, { ...SEP, items: [...SEP_ITEMS, { side: 'pay', name: '  ', amount: 5, taxable: true }] });
  const p = await getPayslip(db, id);
  expect(p).toMatchObject({ ym: '2026-09', payDate: '2026-09-25', gross: 4616660, net: 3746590, incomeTax: 249360 });
  expect(p?.items).toEqual(SEP_ITEMS);

  await savePayslip(db, { ...SEP, items: SEP_ITEMS.filter((it) => it.name !== '기타공제') }, id);
  expect(await getPayslip(db, id)).toMatchObject({ deductionTotal: 689640, net: 3927020 });
  expect(await db.all('SELECT id FROM payslip_items')).toHaveLength(8);

  await deletePayslip(db, id);
  expect(await getPayslip(db, id)).toBeNull();
  expect(await db.all('SELECT id FROM payslip_items')).toEqual([]);
});

test('월별 표: 최신순, 연도 필터 / 지난 명세서 항목 불러오기', async () => {
  await savePayslip(db, SEP);
  await savePayslip(db, { ...SEP, ym: '2025-12', payDate: '2025-12-25', items: SEP_ITEMS.slice(0, 3) });
  const oct = await savePayslip(db, { ...SEP, ym: '2026-10', payDate: '2026-10-25' });
  expect((await listPayslips(db)).map((r) => r.ym)).toEqual(['2026-10', '2026-09', '2025-12']);
  expect((await listPayslips(db, 2025)).map((r) => r.ym)).toEqual(['2025-12']);

  expect(await getPreviousItems(db, '2026-11')).toEqual(SEP_ITEMS); // 10월 것
  expect(await getPreviousItems(db, '2026-10', oct)).toEqual(SEP_ITEMS); // 자기 자신 제외 → 9월
  expect(await getPreviousItems(db, '2026-01')).toHaveLength(3);
  expect(await getPreviousItems(db, '2025-01')).toEqual([]);
});

test('수입 거래 추천: 실지급액이 같은 거래, 지급일 달 / 없으면 귀속 월·다음 달, 급여 카테고리', async () => {
  const salary = (await db.first<{ id: number }>("SELECT id FROM categories WHERE type = 'income' LIMIT 1"))!.id;
  const match = await saveTransaction(db, { ...income, categoryId: salary });
  await saveTransaction(db, { ...income, amount: 100 }); // 금액 다름
  const nextMonth = await saveTransaction(db, { ...income, date: '2026-10-05' });

  expect((await findIncomeCandidates(db, '2026-09', '2026-09-25', 3746590, [])).map((c) => c.id)).toEqual([match]);
  expect((await findIncomeCandidates(db, '2026-09', null, 3746590, [])).map((c) => c.id)).toEqual([match, nextMonth]);
  expect((await findIncomeCandidates(db, '2026-09', null, 3746590, [salary])).map((c) => c.id)).toEqual([match]);
});

test('수입 거래 만들기 + 연결하면 명세서 이미지가 그 거래에 첨부된다', async () => {
  await db.run(
    `INSERT INTO attachments (kind, file_name, thumb_name, mime, sha256, created_at)
     VALUES ('payslip', 'a.jpg', 'a.jpg', 'image/jpeg', 'h', '2026-09-26 10:00:00')`,
  );
  const attId = (await db.first<{ id: number }>('SELECT id FROM attachments'))!.id;
  const txId = await createIncomeForPayslip(db, '2026-09-25', 3746590, []);
  expect(await db.first('SELECT type, date, amount, title FROM transactions WHERE id = ?', [txId])).toEqual({
    type: 'income',
    date: '2026-09-25',
    amount: 3746590,
    title: '월급',
  });

  const id = await savePayslip(db, { ...SEP, attachmentId: attId, incomeTransactionId: txId });
  expect((await getPayslipByAttachment(db, attId))?.id).toBe(id);
  expect((await getAttachmentsFor(db, { type: 'transaction', id: txId })).map((a) => a.id)).toEqual([attId]);

  // 거래를 지우면 명세서의 거래 연결만 끊긴다
  await db.run('DELETE FROM transactions WHERE id = ?', [txId]);
  expect((await getPayslip(db, id))?.incomeTransactionId).toBeNull();
});

test('연 합계: 총급여(과세분) = 지급 − 비과세, 기납부세액 = 소득세 + 지방소득세 / 추이', async () => {
  await savePayslip(db, SEP);
  await savePayslip(db, { ...SEP, ym: '2026-10', payDate: '2026-10-25' });
  await savePayslip(db, { ...SEP, ym: '2025-12', payDate: '2025-12-25' });
  expect(await getPayslipYearTotals(db, 2026)).toEqual({
    count: 2,
    gross: 9233320,
    nontaxable: 400000,
    taxable: 8833320,
    incomeTax: 498720,
    localTax: 49860,
    prepaidTax: 548580,
  });
  expect((await getPayslipYearTotals(db, 2024)).count).toBe(0);

  const trend = await getPayslipTrend(db, '2026-10', 12);
  expect(trend).toHaveLength(12);
  expect(trend[0].ym).toBe('2025-11');
  expect(trend[1]).toEqual({ ym: '2025-12', net: 3746590, tax: 274290, has: true });
  expect(trend[2]).toEqual({ ym: '2026-01', net: 0, tax: 0, has: false });
  expect(trend[11]).toEqual({ ym: '2026-10', net: 3746590, tax: 274290, has: true });
});

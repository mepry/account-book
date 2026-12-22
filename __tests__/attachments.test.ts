/**
 * 보관함 저장 계층 테스트: 저장·중복 차단·수정·삭제·연결·고아 파일 정리.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SqlDb } from '../src/db/adapter';
import {
  addAttachment,
  cleanOrphanFiles,
  deleteAttachment,
  DuplicateAttachmentError,
  formatBytes,
  getAttachment,
  getAttachmentCounts,
  getAttachmentsFor,
  getDayAttachments,
  getLinkedDates,
  getAttachmentStats,
  getLinkedTransactions,
  linkAttachment,
  listAttachments,
  setLinkedAttachments,
  setTransactionAttachments,
  unlinkAttachment,
  updateAttachment,
  type AttachmentStore,
} from '../src/db/attachments';
import { deleteTransaction, getDayItems, saveTransaction, type TxInput } from '../src/db/queries';
import { initSchema } from '../src/db/schema';
import { fakeImageTools, fsStore, sha256Hex } from './fsStore';
import { openMemoryTarget } from './testDb';

let db: SqlDb;
let close: () => void;
let root: string;
let store: AttachmentStore;

beforeEach(async () => {
  const t = openMemoryTarget();
  db = t.db;
  close = () => t.raw.close();
  await initSchema(db);
  root = mkdtempSync(join(tmpdir(), 'ab-att-'));
  store = fsStore(join(root, 'files'));
});
afterEach(() => {
  close();
  rmSync(root, { recursive: true, force: true });
});

/** 원본 이미지 파일을 만든다. */
function source(name: string, content: string): string {
  const p = join(root, name);
  writeFileSync(p, content);
  return p;
}

const tx: TxInput = {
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

test('저장: 본 이미지·썸네일 파일과 행이 생긴다', async () => {
  const src = source('a.png', 'image-a');
  const id = await addAttachment(db, store, fakeImageTools, { uri: src, originalName: 'a.png', kind: 'payslip', docDate: '2026-09-25' });
  const a = (await getAttachment(db, id))!;
  expect(a).toMatchObject({ kind: 'payslip', original_name: 'a.png', mime: 'image/jpeg', width: 1000, height: 500, doc_date: '2026-09-25' });
  expect(a.sha256).toBe(sha256Hex(Buffer.from('image-a')));
  expect(a.file_name).toMatch(/^[0-9a-f-]{36}\.jpg$/);
  expect(await store.list('attachments')).toEqual([a.file_name]);
  expect(await store.list('thumbs')).toEqual([a.thumb_name]);
  expect(Buffer.from(await store.read('thumbs', a.thumb_name)).toString()).toBe('400:image-a');
  expect(a.size_bytes).toBe((await store.size('attachments', a.file_name))!);
});

test('같은 이미지는 두 번 저장하지 않는다', async () => {
  const id = await addAttachment(db, store, fakeImageTools, { uri: source('a.png', 'same') });
  const again = addAttachment(db, store, fakeImageTools, { uri: source('b.png', 'same') });
  await expect(again).rejects.toBeInstanceOf(DuplicateAttachmentError);
  await expect(again).rejects.toMatchObject({ existingId: id });
  expect(await store.list('attachments')).toHaveLength(1);
  expect(await store.list('thumbs')).toHaveLength(1);
});

test('수정: 종류·제목·설명·날짜·태그, 태그는 거래 태그와 같은 표를 쓴다', async () => {
  const id = await addAttachment(db, store, fakeImageTools, { uri: source('a.png', 'x') });
  await updateAttachment(db, id, { kind: 'ticket', title: ' 뮤지컬 ', description: '1층 3열', docDate: '2026-10-01', tags: ['#뮤지컬', '공연', '뮤지컬'] });
  const a = (await getAttachment(db, id))!;
  expect(a).toMatchObject({ kind: 'ticket', title: '뮤지컬', description: '1층 3열', doc_date: '2026-10-01' });
  expect(a.tags?.split(' ').sort()).toEqual(['공연', '뮤지컬']);
  await updateAttachment(db, id, { tags: ['공연'] });
  expect((await getAttachment(db, id))!.tags).toBe('공연');
});

test('삭제: 파일·썸네일·태그·연결이 사라지고, 명세서는 이미지 연결만 끊긴다', async () => {
  const id = await addAttachment(db, store, fakeImageTools, { uri: source('a.png', 'x') });
  await updateAttachment(db, id, { tags: ['명세서'] });
  await linkAttachment(db, id, { type: 'date', date: '2026-09-25' });
  await db.run("INSERT INTO payslips (attachment_id, ym, gross, deduction_total, net) VALUES (?, '2026-09', 1, 0, 1)", [id]);

  await deleteAttachment(db, store, id);
  expect(await getAttachment(db, id)).toBeNull();
  expect(await store.list('attachments')).toEqual([]);
  expect(await store.list('thumbs')).toEqual([]);
  expect(await db.first('SELECT COUNT(*) AS n FROM attachment_tags')).toEqual({ n: 0 });
  expect(await db.first('SELECT COUNT(*) AS n FROM attachment_links')).toEqual({ n: 0 });
  expect(await db.first('SELECT attachment_id FROM payslips')).toEqual({ attachment_id: null });
  // 태그 자체는 남는다 (자동완성용)
  expect(await db.first("SELECT COUNT(*) AS n FROM tags WHERE name = '명세서'")).toEqual({ n: 1 });
});

test('연결: 할부 분할 건 id로 연결해도 총액 행 기준, 날짜 연결, 연결 끊기', async () => {
  const parent = await saveTransaction(db, { ...tx, type: 'expense', amount: 30000, installmentMonths: 3 });
  const part = (await getDayItems(db, 'expense', '2026-10-25'))[0];
  const id = await addAttachment(db, store, fakeImageTools, { uri: source('a.png', 'x') });
  await linkAttachment(db, id, { type: 'transaction', id: part.id });
  await linkAttachment(db, id, { type: 'transaction', id: parent }); // 같은 연결은 한 번만
  await linkAttachment(db, id, { type: 'date', date: '2026-09-25' });
  expect(await db.all('SELECT target_type, target_id FROM attachment_links ORDER BY target_type')).toEqual([
    { target_type: 'date', target_id: '2026-09-25' },
    { target_type: 'transaction', target_id: String(parent) },
  ]);
  expect((await getAttachmentsFor(db, { type: 'transaction', id: part.id })).map((a) => a.id)).toEqual([id]);
  expect((await getAttachmentsFor(db, { type: 'date', date: '2026-09-25' })).map((a) => a.id)).toEqual([id]);

  await unlinkAttachment(db, id, { type: 'date', date: '2026-09-25' });
  expect(await getAttachmentsFor(db, { type: 'date', date: '2026-09-25' })).toEqual([]);
  expect(await getLinkedTransactions(db, id)).toEqual([
    { id: parent, type: 'expense', date: '2026-09-25', title: '월급', amount: 30000 },
  ]);
});

test('첨부 수: 분할 건 id는 총액 행 개수, 연결 목록 맞추기, 거래 삭제 후 0', async () => {
  const parent = await saveTransaction(db, { ...tx, type: 'expense', amount: 30000, installmentMonths: 3 });
  const part = (await getDayItems(db, 'expense', '2026-10-25'))[0];
  const other = await saveTransaction(db, tx);
  const a = await addAttachment(db, store, fakeImageTools, { uri: source('a.png', 'a') });
  const b = await addAttachment(db, store, fakeImageTools, { uri: source('b.png', 'b') });
  const c = await addAttachment(db, store, fakeImageTools, { uri: source('c.png', 'c') });

  await setTransactionAttachments(db, part.id, [a, b]);
  let counts = await getAttachmentCounts(db, [part.id, parent, other]);
  expect(counts.get(part.id)).toBe(2);
  expect(counts.get(parent)).toBe(2);
  expect(counts.has(other)).toBe(false);

  await setTransactionAttachments(db, parent, [b, c]); // a 해제, b 그대로, c 추가
  expect((await getAttachmentsFor(db, { type: 'transaction', id: parent })).map((x) => x.id)).toEqual([b, c]);

  await deleteTransaction(db, parent);
  counts = await getAttachmentCounts(db, [part.id, parent]);
  expect(counts.size).toBe(0);
  expect(await getAttachmentCounts(db, [])).toEqual(new Map());
});

test('그날 첨부: 날짜 연결 + 그날 결제한 거래(분할 건 날짜는 제외), 종류별', async () => {
  const parent = await saveTransaction(db, { ...tx, type: 'expense', amount: 30000, installmentMonths: 3 });
  const income = await saveTransaction(db, tx);
  const a = await addAttachment(db, store, fakeImageTools, { uri: source('a.png', 'a') });
  const b = await addAttachment(db, store, fakeImageTools, { uri: source('b.png', 'b') });
  const c = await addAttachment(db, store, fakeImageTools, { uri: source('c.png', 'c') });
  await linkAttachment(db, a, { type: 'transaction', id: parent });
  await linkAttachment(db, a, { type: 'date', date: '2026-09-25' }); // 중복 없이 한 번
  await linkAttachment(db, b, { type: 'date', date: '2026-09-25' });
  await linkAttachment(db, c, { type: 'transaction', id: income });

  expect((await getDayAttachments(db, '2026-09-25', 'expense')).map((x) => x.id)).toEqual([a, b]);
  expect((await getDayAttachments(db, '2026-09-25', 'income')).map((x) => x.id)).toEqual([a, b, c]);
  expect(await getDayAttachments(db, '2026-10-25', 'expense')).toEqual([]);
  expect(await getLinkedDates(db, a)).toEqual(['2026-09-25']);

  await setLinkedAttachments(db, { type: 'date', date: '2026-09-25' }, [c]);
  expect((await getAttachmentsFor(db, { type: 'date', date: '2026-09-25' })).map((x) => x.id)).toEqual([c]);
});

test('거래를 지워도 첨부는 남고 연결만 사라진다 (분할 건 id로 지워도)', async () => {
  await saveTransaction(db, { ...tx, type: 'expense', amount: 30000, installmentMonths: 3 });
  const part = (await getDayItems(db, 'expense', '2026-11-25'))[0];
  const id = await addAttachment(db, store, fakeImageTools, { uri: source('a.png', 'x') });
  await linkAttachment(db, id, { type: 'transaction', id: part.id });
  const other = await saveTransaction(db, tx);
  await linkAttachment(db, id, { type: 'transaction', id: other });

  await deleteTransaction(db, part.id);
  expect(await getAttachment(db, id)).not.toBeNull();
  expect(await store.list('attachments')).toHaveLength(1);
  expect(await db.all('SELECT target_id FROM attachment_links')).toEqual([{ target_id: String(other) }]);
});

test('목록: 종류 필터, 제목·설명·태그 검색, 문서 날짜(없으면 저장일) 최신순', async () => {
  const a = await addAttachment(db, store, fakeImageTools, { uri: source('a', 'a'), kind: 'payslip', title: '9월 명세서', docDate: '2026-09-25' });
  const b = await addAttachment(db, store, fakeImageTools, { uri: source('b', 'b'), kind: 'ticket', title: '레미제라블', docDate: '2026-10-01' });
  const c = await addAttachment(db, store, fakeImageTools, { uri: source('c', 'c'), kind: 'receipt', title: '영수증', docDate: '2000-01-01' });
  await updateAttachment(db, c, { description: '올리브영 화장품' });
  await updateAttachment(db, b, { tags: ['뮤지컬'] });

  expect((await listAttachments(db)).map((x) => x.id)).toEqual([b, a, c]);
  expect((await listAttachments(db, { kind: 'payslip' })).map((x) => x.id)).toEqual([a]);
  expect((await listAttachments(db, { query: '#뮤지컬' })).map((x) => x.id)).toEqual([b]);
  expect((await listAttachments(db, { query: '올리브' })).map((x) => x.id)).toEqual([c]);
  expect((await listAttachments(db, { query: '명세서', kind: 'ticket' })).map((x) => x.id)).toEqual([]);
});

test('고아 파일 정리: DB에 없는 파일만 지운다', async () => {
  const id = await addAttachment(db, store, fakeImageTools, { uri: source('a', 'keep') });
  const a = (await getAttachment(db, id))!;
  await store.write('attachments', 'orphan.jpg', new Uint8Array([1]));
  await store.write('thumbs', 'orphan.jpg', new Uint8Array([1]));
  await store.write('thumbs', 'old.jpg', new Uint8Array([1]));

  expect(await cleanOrphanFiles(db, store)).toBe(3);
  expect(await store.list('attachments')).toEqual([a.file_name]);
  expect(await store.list('thumbs')).toEqual([a.thumb_name]);
  expect(await cleanOrphanFiles(db, store)).toBe(0);
});

test('고아 정리: 폴더가 아직 없어도 괜찮다', async () => {
  expect(await cleanOrphanFiles(db, store)).toBe(0);
});

test('보관함 크기: 이미지 수와 본 파일 + 썸네일 바이트', async () => {
  await addAttachment(db, store, fakeImageTools, { uri: source('a', '12345') });
  // 본 이미지 "2400:12345"(10) + 썸네일 "400:12345"(9)
  expect(await getAttachmentStats(db, store)).toEqual({ count: 1, bytes: 19 });
});

test('formatBytes', () => {
  expect(formatBytes(500)).toBe('500B');
  expect(formatBytes(1536)).toBe('1.5KB');
  expect(formatBytes(3_500_000)).toBe('3.3MB');
  expect(formatBytes(250 * 1024 * 1024)).toBe('250MB');
});

/**
 * zip 백업 테스트: 백업 → 다른 앱 DB·빈 폴더에 복원 왕복, 손상된 백업 거부(기존 데이터 유지), 경로 검사.
 */
import Database from 'better-sqlite3';
import { strToU8, zipSync } from 'fflate';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { SqlDb } from '../src/db/adapter';
import {
  addAttachment,
  cleanOrphanFiles,
  getAttachment,
  linkAttachment,
  listAttachments,
  updateAttachment,
  type AttachmentStore,
} from '../src/db/attachments';
import { restoreFromDb } from '../src/db/backup';
import {
  BACKUP_DB_NAME,
  extractBackupZip,
  isZipHeader,
  listZipEntries,
  MANIFEST_NAME,
  restoreFromBackupZip,
  writeBackupZip,
  type RestoreStaging,
  type ZipReader,
} from '../src/db/backupZip';
import { wrapNodeDb } from '../src/db/nodeAdapter';
import { getTransactionForEdit, saveTransaction, type TxInput } from '../src/db/queries';
import { initSchema } from '../src/db/schema';
import { fakeImageTools, fsStore, sha256Hex } from './fsStore';

let root: string;
const opened: Database.Database[] = [];

/** 파일 DB를 열어 SqlDb로 감싼다. */
function open(path: string): SqlDb {
  const raw = new Database(path);
  opened.push(raw);
  return wrapNodeDb(raw);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ab-zip-'));
});
afterEach(() => {
  while (opened.length) opened.pop()!.close();
  rmSync(root, { recursive: true, force: true });
});

const sha256 = async (b: Uint8Array): Promise<string> => sha256Hex(b);

/** 바이트 배열을 ZipReader로. */
const memReader = (bytes: Uint8Array): ZipReader => ({
  size: bytes.length,
  read: async (o, n) => bytes.subarray(o, o + n),
});

/**
 * Node 임시 공간: root/staging 에 풀고, 성공하면 filesRoot의 첨부 폴더를 바꾼다.
 */
function fsStaging(filesRoot: string): RestoreStaging & { dir: string } {
  const dir = join(root, 'staging');
  return {
    dir,
    async writeFile(path, bytes) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), bytes);
    },
    async openDb() {
      const raw = new Database(join(dir, BACKUP_DB_NAME), { readonly: true });
      return { db: wrapNodeDb(raw), close: () => void raw.close() };
    },
    async commitAttachments() {
      for (const d of ['attachments', 'thumbs']) {
        rmSync(join(filesRoot, d), { recursive: true, force: true });
        if (existsSync(join(dir, d))) {
          mkdirSync(filesRoot, { recursive: true });
          renameSync(join(dir, d), join(filesRoot, d));
        }
      }
    },
    async discard() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const base: TxInput = {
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
  tags: ['#월급'],
};

/** 데이터·이미지가 든 앱을 만들고 zip 백업 바이트를 돌려준다. */
async function makeBackup(): Promise<{ zip: Uint8Array; txId: number; store: AttachmentStore }> {
  const db = open(join(root, 'app.db'));
  await initSchema(db);
  const store = fsStore(join(root, 'app-files'));
  const txId = await saveTransaction(db, base);
  for (const [name, content] of [['a.png', 'payslip-image'], ['b.png', 'ticket-image']]) {
    writeFileSync(join(root, name), content);
  }
  const a = await addAttachment(db, store, fakeImageTools, { uri: join(root, 'a.png'), kind: 'payslip', docDate: '2026-09-25' });
  await addAttachment(db, store, fakeImageTools, { uri: join(root, 'b.png'), kind: 'ticket' });
  await updateAttachment(db, a, { title: '9월 명세서', tags: ['명세서'] });
  await linkAttachment(db, a, { type: 'transaction', id: txId });
  await db.run(
    `INSERT INTO payslips (attachment_id, ym, pay_date, gross, deduction_total, net, income_tax, local_tax, nontaxable, income_transaction_id)
     VALUES (?, '2026-09', '2026-09-25', 4616660, 870070, 3746590, 249360, 24930, 200000, ?)`,
    [a, txId],
  );

  await db.exec(`VACUUM INTO '${join(root, 'snapshot.db').replace(/'/g, "''")}'`);
  const chunks: Uint8Array[] = [];
  const progress: number[] = [];
  const manifest = await writeBackupZip({
    db,
    dbBytes: new Uint8Array(readFileSync(join(root, 'snapshot.db'))),
    store,
    sha256,
    write: async (c) => {
      chunks.push(c);
    },
    appVersion: '1.0.0',
    createdAt: '2026-12-22 10:00',
    onProgress: (done) => progress.push(done),
  });
  expect(manifest.files.map((f) => f.path.split('/')[0])).toEqual([BACKUP_DB_NAME, 'attachments', 'thumbs', 'attachments', 'thumbs']);
  expect(progress.at(-1)).toBe(6);
  return { zip: new Uint8Array(Buffer.concat(chunks)), txId, store };
}

/** 복원 대상 앱 (기존 데이터·파일 하나씩 있음). */
async function makeTarget(): Promise<{ db: SqlDb; store: AttachmentStore; filesRoot: string }> {
  const db = open(join(root, 'target.db'));
  await initSchema(db);
  const filesRoot = join(root, 'target-files');
  const store = fsStore(filesRoot);
  await saveTransaction(db, { ...base, title: '원래 거래', tags: [] });
  writeFileSync(join(root, 'old.png'), 'old-image');
  await addAttachment(db, store, fakeImageTools, { uri: join(root, 'old.png') });
  return { db, store, filesRoot };
}

test('zip 왕복: 거래·이미지·태그·연결·명세서와 파일 해시가 그대로', async () => {
  const { zip, txId, store: srcStore } = await makeBackup();
  expect(isZipHeader(zip.subarray(0, 4))).toBe(true);
  const target = await makeTarget();

  const summary = await restoreFromBackupZip(memReader(zip), target.db, fsStaging(target.filesRoot), sha256);
  expect(summary).toMatchObject({ transactions: 1, attachments: 2, missingTables: [] });

  expect((await getTransactionForEdit(target.db, txId))?.title).toBe('월급');
  const list = await listAttachments(target.db);
  expect(list.map((a) => a.kind).sort()).toEqual(['payslip', 'ticket']);
  const payslip = list.find((a) => a.kind === 'payslip')!;
  expect(payslip).toMatchObject({ title: '9월 명세서', tags: '명세서', doc_date: '2026-09-25' });
  expect(await target.db.first('SELECT target_id FROM attachment_links')).toEqual({ target_id: String(txId) });
  expect(await target.db.first('SELECT net, income_tax, attachment_id FROM payslips')).toEqual({
    net: 3746590,
    income_tax: 249360,
    attachment_id: payslip.id,
  });

  // 파일: 백업에 있던 것만, 내용(해시)도 같다. 예전 파일은 사라진다
  for (const a of list) {
    for (const [dir, name] of [['attachments', a.file_name], ['thumbs', a.thumb_name]] as const) {
      expect(sha256Hex(await target.store.read(dir, name))).toBe(sha256Hex(await srcStore.read(dir, name)));
    }
  }
  expect((await target.store.list('attachments')).sort()).toEqual(list.map((a) => a.file_name).sort());
  expect((await target.store.list('thumbs')).sort()).toEqual(list.map((a) => a.thumb_name).sort());
  expect(existsSync(join(root, 'staging'))).toBe(false);
});

test('파일이 없어진 첨부는 백업에서 건너뛴다', async () => {
  const db = open(join(root, 'app.db'));
  await initSchema(db);
  const store = fsStore(join(root, 'files'));
  writeFileSync(join(root, 'a.png'), 'x');
  const id = await addAttachment(db, store, fakeImageTools, { uri: join(root, 'a.png') });
  await store.delete('thumbs', (await getAttachment(db, id))!.thumb_name);
  const manifest = await writeBackupZip({
    db,
    dbBytes: new Uint8Array([1, 2, 3]),
    store,
    sha256,
    write: async () => undefined,
    appVersion: '1',
    createdAt: 'now',
  });
  expect(manifest.files.map((f) => f.path.split('/')[0])).toEqual([BACKUP_DB_NAME, 'attachments']);
});

test('손상된 백업: 오류, 기존 데이터·파일 그대로, 임시 공간 정리', async () => {
  const { zip } = await makeBackup();
  const target = await makeTarget();
  const beforeFiles = await target.store.list('attachments');

  // 첨부 항목 하나의 내용을 바꾼다 (zip 구조는 멀쩡, sha256만 다름) — 무압축이라 원문 바이트를 찾아 바꿀 수 있다
  const broken = Buffer.from(zip);
  const at = broken.indexOf('2400:payslip-image');
  expect(at).toBeGreaterThan(0);
  broken.write('2400:PAYSLIP-image', at);

  await expect(restoreFromBackupZip(memReader(new Uint8Array(broken)), target.db, fsStaging(target.filesRoot), sha256)).rejects.toThrow(
    /손상/,
  );
  expect((await target.db.first<{ title: string }>('SELECT title FROM transactions'))?.title).toBe('원래 거래');
  expect(await target.store.list('attachments')).toEqual(beforeFiles);
  expect(existsSync(join(root, 'staging'))).toBe(false);
});

test('DB 복원이 실패하면 첨부 폴더는 바꾸지 않는다', async () => {
  const { zip } = await makeBackup();
  const target = await makeTarget();
  const beforeFiles = await target.store.list('attachments');
  const staging = fsStaging(target.filesRoot);
  // 백업 DB 자리에 다른 앱 DB를 넣은 것처럼 만든다
  const bad: RestoreStaging = {
    ...staging,
    async openDb() {
      const raw = new Database(':memory:');
      raw.exec('CREATE TABLE other (x)');
      return { db: wrapNodeDb(raw), close: () => void raw.close() };
    },
  };
  await expect(restoreFromBackupZip(memReader(zip), target.db, bad, sha256)).rejects.toThrow(/백업 파일이 아닙니다/);
  expect(await target.store.list('attachments')).toEqual(beforeFiles);
  expect(await target.db.first('SELECT COUNT(*) AS n FROM attachments')).toEqual({ n: 1 });
});

test('다른 zip·이상한 경로는 거부한다', async () => {
  const other = zipSync({ 'hello.txt': strToU8('hi') });
  await expect(extractBackupZip(memReader(other), sha256, async () => undefined)).rejects.toThrow(/백업 zip이 아닙니다/);

  const evil = zipSync({
    [MANIFEST_NAME]: strToU8(
      JSON.stringify({
        app: 'account-book',
        files: [
          { path: BACKUP_DB_NAME, size: 1, sha256: sha256Hex(new Uint8Array([1])) },
          { path: '../evil.sh', size: 1, sha256: '' },
        ],
      }),
    ),
    [BACKUP_DB_NAME]: new Uint8Array([1]),
  });
  await expect(extractBackupZip(memReader(evil), sha256, async () => undefined)).rejects.toThrow(/알 수 없는 경로/);

  await expect(listZipEntries(memReader(strToU8('not a zip at all')))).rejects.toThrow(/zip/);
});

test('zipSync로 만든 zip(무압축·deflate 섞임)도 읽는다', async () => {
  const z = zipSync({ 'a.txt': [strToU8('aaaa'.repeat(100)), { level: 9 }], 'b.bin': [new Uint8Array([1, 2, 3]), { level: 0 }] });
  const entries = await listZipEntries(memReader(z));
  expect(entries.map((e) => [e.name, e.compression, e.size])).toEqual([
    ['a.txt', 8, 400],
    ['b.bin', 0, 3],
  ]);
});

test('예전 .db 백업 복원: 새 표는 비고, 남은 이미지 파일은 고아 정리로 지워진다', async () => {
  // 예전 버전 백업: 첨부·명세서 표가 없는 DB
  const old = open(join(root, 'old-backup.db'));
  await initSchema(old);
  for (const t of ['payslip_items', 'payslips', 'attachment_links', 'attachment_tags', 'attachments']) await old.exec(`DROP TABLE ${t}`);
  await saveTransaction(old, { ...base, title: '예전 거래' });

  const target = await makeTarget();
  const summary = await restoreFromDb(old, target.db);
  expect(summary.missingTables).toEqual(['attachments', 'attachment_tags', 'attachment_links', 'payslips', 'payslip_items']);
  expect(await target.db.first('SELECT COUNT(*) AS n FROM attachments')).toEqual({ n: 0 });
  expect(await cleanOrphanFiles(target.db, target.store)).toBe(2);
  expect(await target.store.list('attachments')).toEqual([]);
});

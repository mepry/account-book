/**
 * zip 백업 (화면·기기 파일 시스템과 무관한 부분).
 * 백업 파일 = account-book-backup.db + attachments/* + thumbs/* + manifest.json
 * - 만들기: fflate 스트리밍 Zip에 파일을 하나씩 넣고, 나오는 조각을 write 콜백으로 바로 흘려보낸다
 *   (한 번에 메모리에 올리는 건 파일 하나뿐). jpg는 이미 압축돼 있어 무압축, db·manifest는 deflate.
 * - 읽기: zip 끝의 central directory로 항목 위치를 찾아 항목별로 꺼낸다 (임의 위치 읽기만 필요).
 *   manifest의 크기·sha256과 맞지 않으면 오류를 내서, 망가진 백업으로 복원하지 않는다.
 */
import { inflateSync, strFromU8, strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import type { SqlDb } from './adapter';
import { restoreFromDb, type RestoreSummary } from './backup';
import type { AttachmentDir, AttachmentStore } from './attachments';
import { SCHEMA_VERSION } from './schema';

/** zip 안 DB 파일 이름 */
export const BACKUP_DB_NAME = 'account-book-backup.db';
/** zip 안 manifest 이름 */
export const MANIFEST_NAME = 'manifest.json';
const APP_ID = 'account-book';

/** manifest의 파일 한 줄 */
export interface ManifestFile {
  path: string;
  size: number;
  sha256: string;
}

export interface BackupManifest {
  app: typeof APP_ID;
  appVersion: string;
  schemaVersion: number;
  createdAt: string;
  files: ManifestFile[];
}

/** 진행 콜백: 처리한 파일 수 / 전체 */
export type ProgressFn = (done: number, total: number) => void;
/** sha256 16진수 */
export type Sha256Fn = (bytes: Uint8Array) => Promise<string>;

/** zip 안에 둘 수 있는 경로 (다른 경로는 무시해서 폴더 밖으로 풀리지 않게 한다) */
const SAFE_PATH = /^(account-book-backup\.db|(attachments|thumbs)\/[A-Za-z0-9._-]+)$/;

/**
 * zip 안 경로 → 첨부 폴더와 파일 이름 (DB면 null).
 */
export function splitBackupPath(path: string): { dir: AttachmentDir; name: string } | null {
  const m = /^(attachments|thumbs)\/(.+)$/.exec(path);
  return m ? { dir: m[1] as AttachmentDir, name: m[2] } : null;
}

// ---------------- 만들기 ----------------

/** 백업 만들기 입력 */
export interface WriteBackupParams {
  /** 앱 DB (어떤 첨부 파일을 넣을지 고르는 데 씀) */
  db: SqlDb;
  /** 앱 DB 스냅샷 파일 내용 (VACUUM INTO로 만든 것) */
  dbBytes: Uint8Array;
  store: AttachmentStore;
  sha256: Sha256Fn;
  /** zip 조각을 순서대로 기록 */
  write: (chunk: Uint8Array) => Promise<void>;
  appVersion: string;
  createdAt: string;
  onProgress?: ProgressFn;
}

/**
 * zip 백업을 만든다. DB에 있는 첨부만 넣고, 파일이 없어진 첨부는 건너뛴다.
 * @returns 기록한 manifest
 */
export async function writeBackupZip(p: WriteBackupParams): Promise<BackupManifest> {
  const rows = await p.db.all<{ file_name: string; thumb_name: string }>('SELECT file_name, thumb_name FROM attachments ORDER BY id');
  const sources: { path: string; read: () => Promise<Uint8Array>; deflate: boolean }[] = [
    { path: BACKUP_DB_NAME, read: async () => p.dbBytes, deflate: true },
  ];
  for (const r of rows) {
    for (const [dir, name] of [['attachments', r.file_name], ['thumbs', r.thumb_name]] as const) {
      if ((await p.store.size(dir, name)) === null) continue;
      sources.push({ path: `${dir}/${name}`, read: () => p.store.read(dir, name), deflate: false });
    }
  }

  // fflate 콜백은 push 안에서 바로 불리므로 모아 두었다가 push 뒤에 순서대로 기록한다
  const pending: Uint8Array[] = [];
  let zipError: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) zipError = err;
    else pending.push(chunk);
  });
  const flush = async (): Promise<void> => {
    if (zipError) throw zipError;
    while (pending.length) await p.write(pending.shift()!);
  };
  const add = async (path: string, bytes: Uint8Array, deflate: boolean): Promise<void> => {
    const entry = deflate ? new ZipDeflate(path, { level: 6 }) : new ZipPassThrough(path);
    zip.add(entry);
    entry.push(bytes, true);
    await flush();
  };

  const files: ManifestFile[] = [];
  const total = sources.length + 1;
  for (const [i, s] of sources.entries()) {
    const bytes = await s.read();
    files.push({ path: s.path, size: bytes.length, sha256: await p.sha256(bytes) });
    await add(s.path, bytes, s.deflate);
    p.onProgress?.(i + 1, total);
  }
  const manifest: BackupManifest = {
    app: APP_ID,
    appVersion: p.appVersion,
    schemaVersion: SCHEMA_VERSION,
    createdAt: p.createdAt,
    files,
  };
  await add(MANIFEST_NAME, strToU8(JSON.stringify(manifest, null, 2)), true);
  zip.end();
  await flush();
  p.onProgress?.(total, total);
  return manifest;
}

// ---------------- 읽기 ----------------

/** 임의 위치를 읽을 수 있는 zip 파일 */
export interface ZipReader {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** central directory의 항목 */
export interface ZipEntry {
  name: string;
  compression: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number): number => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** 파일 앞 4바이트가 zip 시그니처(PK\x03\x04)인지 */
export function isZipHeader(head: Uint8Array): boolean {
  return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

/**
 * central directory를 읽어 항목 목록을 만든다.
 */
export async function listZipEntries(reader: ZipReader): Promise<ZipEntry[]> {
  // 끝 레코드(EOCD)는 마지막 22바이트 + 주석(최대 65535) 안에 있다
  const tailLen = Math.min(reader.size, 22 + 0xffff);
  const tail = await reader.read(reader.size - tailLen, tailLen);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip 파일이 아니거나 손상되었습니다');
  const count = u16(tail, eocd + 10);
  const cdSize = u32(tail, eocd + 12);
  const cdOffset = u32(tail, eocd + 16);
  if (cdOffset === 0xffffffff || cdOffset + cdSize > reader.size) throw new Error('지원하지 않는 zip 형식입니다');

  const cd = await reader.read(cdOffset, cdSize);
  const entries: ZipEntry[] = [];
  let o = 0;
  for (let i = 0; i < count; i++) {
    if (u32(cd, o) !== 0x02014b50) throw new Error('zip 파일이 손상되었습니다');
    const nameLen = u16(cd, o + 28);
    const extraLen = u16(cd, o + 30);
    const commentLen = u16(cd, o + 32);
    entries.push({
      compression: u16(cd, o + 10),
      compressedSize: u32(cd, o + 20),
      size: u32(cd, o + 24),
      localOffset: u32(cd, o + 42),
      name: strFromU8(cd.subarray(o + 46, o + 46 + nameLen)),
    });
    o += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/**
 * 항목 하나의 내용을 꺼낸다 (무압축 / deflate).
 */
export async function readZipEntry(reader: ZipReader, entry: ZipEntry): Promise<Uint8Array> {
  const header = await reader.read(entry.localOffset, 30);
  if (u32(header, 0) !== 0x04034b50) throw new Error('zip 파일이 손상되었습니다');
  const start = entry.localOffset + 30 + u16(header, 26) + u16(header, 28);
  const data = await reader.read(start, entry.compressedSize);
  if (entry.compression === 0) return data;
  if (entry.compression === 8) return inflateSync(data, { out: new Uint8Array(entry.size) });
  throw new Error(`지원하지 않는 압축 방식입니다 (${entry.compression})`);
}

/**
 * manifest를 읽고 이 앱 백업인지 확인한다.
 */
async function readManifest(reader: ZipReader, entries: ZipEntry[]): Promise<BackupManifest> {
  const entry = entries.find((e) => e.name === MANIFEST_NAME);
  if (!entry) throw new Error(`이 가계부 앱의 백업 zip이 아닙니다 (manifest 없음, 항목 ${entries.length}개)`);
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(strFromU8(await readZipEntry(reader, entry))) as BackupManifest;
  } catch {
    throw new Error('백업 파일의 manifest를 읽을 수 없습니다');
  }
  if (manifest.app !== APP_ID || !Array.isArray(manifest.files)) throw new Error('이 가계부 앱의 백업 zip이 아닙니다 (manifest 내용 다름)');
  if (!manifest.files.some((f) => f.path === BACKUP_DB_NAME)) throw new Error('백업 파일에 DB가 없습니다');
  return manifest;
}

/**
 * zip 백업을 검증하면서 풀어서 out에 넘긴다. 하나라도 크기·sha256이 다르면 오류.
 * @param reader zip 파일
 * @param sha256 해시 함수
 * @param out 풀린 파일 기록 (경로는 account-book-backup.db, attachments/x.jpg, thumbs/x.jpg)
 * @param onProgress 진행
 * @returns manifest
 */
export async function extractBackupZip(
  reader: ZipReader,
  sha256: Sha256Fn,
  out: (path: string, bytes: Uint8Array) => Promise<void>,
  onProgress?: ProgressFn,
): Promise<BackupManifest> {
  const entries = await listZipEntries(reader);
  const manifest = await readManifest(reader, entries);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const total = manifest.files.length;
  for (const [i, f] of manifest.files.entries()) {
    if (!SAFE_PATH.test(f.path)) throw new Error(`백업 파일에 알 수 없는 경로가 있습니다: ${f.path}`);
    const entry = byName.get(f.path);
    if (!entry) throw new Error(`백업 파일에서 ${f.path}가 빠져 있습니다`);
    const bytes = await readZipEntry(reader, entry);
    if (bytes.length !== f.size || (await sha256(bytes)) !== f.sha256) throw new Error(`백업 파일이 손상되었습니다 (${f.path})`);
    await out(f.path, bytes);
    onProgress?.(i + 1, total);
  }
  return manifest;
}

// ---------------- 복원 ----------------

/** 복원 중 임시 공간 (기기 / 테스트 구현) */
export interface RestoreStaging {
  /** 풀린 파일을 임시 공간에 기록 */
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  /** 임시 공간의 백업 DB를 연다 */
  openDb(): Promise<{ db: SqlDb; close: () => Promise<void> | void }>;
  /** 복원 성공 후 앱의 attachments/·thumbs/를 임시 공간 것으로 바꾼다 */
  commitAttachments(): Promise<void>;
  /** 임시 공간을 지운다 (성공·실패 모두 마지막에 호출) */
  discard(): Promise<void>;
}

export interface ZipRestoreSummary extends RestoreSummary {
  /** 복원된 이미지 수 */
  attachments: number;
}

/**
 * zip 백업으로 앱 데이터를 바꾼다.
 * 풀기·검증 → DB 복원(한 트랜잭션) → 첨부 폴더 교체 순서라, 앞 단계에서 실패하면 기존 데이터·파일이 그대로 남는다.
 * @param reader zip 파일
 * @param target 앱 DB
 * @param staging 임시 공간
 * @param sha256 해시 함수
 * @param onProgress 풀기 진행
 */
export async function restoreFromBackupZip(
  reader: ZipReader,
  target: SqlDb,
  staging: RestoreStaging,
  sha256: Sha256Fn,
  onProgress?: ProgressFn,
): Promise<ZipRestoreSummary> {
  try {
    await extractBackupZip(reader, sha256, (path, bytes) => staging.writeFile(path, bytes), onProgress);
    const source = await staging.openDb();
    let summary: RestoreSummary;
    try {
      summary = await restoreFromDb(source.db, target);
    } finally {
      await source.close();
    }
    await staging.commitAttachments();
    const n = await target.first<{ n: number }>('SELECT COUNT(*) AS n FROM attachments');
    return { ...summary, attachments: n?.n ?? 0 };
  } finally {
    await staging.discard();
  }
}

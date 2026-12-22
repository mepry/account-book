/**
 * 백업 파일 만들기·저장하기, 백업 파일 골라서 복원하기 (기기 파일 시스템 쪽).
 * - 백업: 앱 DB를 캐시에 통째로 복사(VACUUM INTO) → DB + 보관함 이미지를 zip 하나로 묶음 → 사용자가 고른 폴더에 저장
 * - 복원: 백업 파일(.zip 또는 예전 .db) 선택 → 복원 직전 상태를 앱 폴더에 zip으로 자동 저장 → 표 내용 옮기기 →
 *   zip이면 이미지 폴더 교체. 앞 단계에서 실패하면 지금 데이터·이미지는 그대로 남는다.
 */
import Constants from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, FileMode, Paths, type FileHandle } from 'expo-file-system';
import { deserializeDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import type { SqlDb } from '../db/adapter';
import { ATTACHMENT_DIRS, cleanOrphanFiles, getAttachmentStats, type AttachmentStats } from '../db/attachments';
import { BACKUP_DIR_KEY, backupFileName, formatBackupTime, LAST_BACKUP_KEY, restoreFromDb, type RestoreSummary } from '../db/backup';
import {
  BACKUP_DB_NAME,
  isZipHeader,
  restoreFromBackupZip,
  splitBackupPath,
  writeBackupZip,
  type ProgressFn,
  type RestoreStaging,
  type ZipReader,
} from '../db/backupZip';
import { wrapExpoDb } from '../db/expoAdapter';
import { getSetting, setSetting } from '../db/queries';
import { attachmentDirectory, expoAttachmentStore, expoImageTools } from './attachmentFiles';
import { log } from './logger';

/** 복원 직전 자동 저장 파일 이름 (앱 문서 폴더, 매번 덮어씀) */
const BEFORE_RESTORE_NAME = '복원전_자동백업.zip';
/** zip을 풀어 두는 임시 폴더 (캐시) */
const STAGING_DIR = 'restore-staging';
/** 고른 백업 파일을 복사해 두는 이름 (캐시) */
const PICKED_NAME = 'restore-source.bin';

/**
 * file:// URI를 SQLite가 쓰는 파일 경로로 바꾼다.
 */
const toPath = (uri: string): string => decodeURIComponent(uri.replace(/^file:\/\//i, ''));

/** SQL 문자열 리터럴용 작은따옴표 처리 */
const quote = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/** 사용자가 선택 창을 닫았는지 */
const isCancel = (e: unknown): boolean => e instanceof Error && /cancel/i.test(e.message);

/**
 * 앱 DB를 파일 하나로 통째로 복사한다 (같은 이름이 있으면 지우고 새로 만든다).
 * @param db 앱 DB
 * @param file 만들 파일
 */
async function snapshot(db: SqlDb, file: File): Promise<void> {
  if (file.exists) file.delete();
  await db.exec(`VACUUM INTO ${quote(toPath(file.uri))}`);
}

/** 앱 버전 (manifest 기록용) */
const appVersion = (): string => Constants.expoConfig?.version ?? 'unknown';

/** 복원 결과 (zip이면 이미지 수도) */
export interface BackupRestoreResult extends RestoreSummary {
  /** 복원된 이미지 수 (예전 .db 백업이면 0) */
  attachments: number;
}

/**
 * 앱 데이터 전체(DB + 이미지)를 zip 파일 하나로 만든다.
 * @param db 앱 DB
 * @param file 만들 파일 (있으면 덮어씀)
 * @param now 기록 시각
 * @param onProgress 진행
 */
async function writeZipTo(db: SqlDb, file: File, now: Date, onProgress?: ProgressFn): Promise<void> {
  const snap = new File(Paths.cache, BACKUP_DB_NAME);
  if (file.exists) file.delete();
  file.create();
  let handle: FileHandle | null = null;
  try {
    await snapshot(db, snap);
    handle = file.open(FileMode.Truncate);
    const h = handle;
    await writeBackupZip({
      db,
      dbBytes: await snap.bytes(),
      store: expoAttachmentStore,
      sha256: expoImageTools.sha256,
      write: (chunk) => h.writeBytes(chunk),
      appVersion: appVersion(),
      createdAt: formatBackupTime(now),
      onProgress,
    });
  } finally {
    handle?.close();
    if (snap.exists) snap.delete();
  }
}

/**
 * 백업 파일(zip)을 만들어 사용자가 고른 폴더에 저장한다. 폴더 선택을 취소하면 null.
 * @param db 앱 DB
 * @param onProgress 진행 (넣은 파일 수 / 전체)
 * @returns 저장한 파일 이름과 시각
 */
export async function saveBackup(db: SqlDb, onProgress?: ProgressFn): Promise<{ name: string; at: string } | null> {
  const now = new Date();
  const name = backupFileName(now);

  let dir: Directory;
  try {
    const lastDir = await getSetting(db, BACKUP_DIR_KEY);
    dir = await Directory.pickDirectoryAsync(lastDir ?? undefined);
  } catch (e) {
    if (isCancel(e)) return null;
    throw e;
  }

  const temp = new File(Paths.cache, name);
  try {
    await writeZipTo(db, temp, now, onProgress);
    try {
      // 네이티브 복사 (파일 전체를 JS 메모리에 올리지 않음)
      await temp.copy(dir, { overwrite: true });
    } catch (e) {
      log.warn('[backup] 폴더로 복사 실패, 한 번에 저장', e);
      dir.createFile(name, 'application/zip').write(await temp.bytes());
    }
    log.info(`[backup] 저장: ${dir.uri}/${name} (${temp.size ?? '?'} bytes)`);
  } finally {
    if (temp.exists) temp.delete();
  }

  const at = formatBackupTime(now);
  await setSetting(db, LAST_BACKUP_KEY, at);
  await setSetting(db, BACKUP_DIR_KEY, dir.uri);
  return { name, at };
}

/**
 * 백업 DB 파일 내용을 메모리 DB로 연다 (파일 경로를 쓰지 않아 Expo Go 등 저장소 차이에 영향받지 않음).
 * 어떤 표가 들어 있는지 로그로 남긴다.
 * @param bytes SQLite 파일 내용
 */
async function openBackupBytes(bytes: Uint8Array): Promise<{ db: SqlDb; close: () => Promise<void> }> {
  const head = String.fromCharCode(...bytes.subarray(0, 15));
  if (head !== 'SQLite format 3') throw new Error(`백업 DB 파일이 아닙니다 (${bytes.length} bytes)`);
  const raw: SQLiteDatabase = await deserializeDatabaseAsync(bytes);
  const db = wrapExpoDb(raw);
  const tables = await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
  log.info(`[restore] 백업 DB ${bytes.length} bytes, 표 ${tables.length}개: ${tables.map((t) => t.name).join(', ')}`);
  return { db, close: () => raw.closeAsync() };
}

/**
 * 파일을 임의 위치에서 읽는 ZipReader.
 */
function fileReader(handle: FileHandle): ZipReader {
  return {
    size: handle.size ?? 0,
    async read(offset, length) {
      handle.offset = offset;
      return handle.readBytes(length);
    },
  };
}

/**
 * 캐시 임시 폴더에 zip을 풀고, 성공하면 앱 이미지 폴더를 바꾸는 RestoreStaging.
 */
function expoStaging(): RestoreStaging {
  const root = new Directory(Paths.cache, STAGING_DIR);
  if (root.exists) root.delete();
  root.create({ intermediates: true });
  return {
    async writeFile(path, bytes) {
      const parts = splitBackupPath(path);
      const parent = parts ? new Directory(root, parts.dir) : root;
      if (!parent.exists) parent.create({ intermediates: true, idempotent: true });
      const f = new File(parent, parts ? parts.name : path);
      f.create({ overwrite: true });
      f.write(bytes);
    },
    async openDb() {
      return openBackupBytes(await new File(root, BACKUP_DB_NAME).bytes());
    },
    async commitAttachments() {
      for (const d of ATTACHMENT_DIRS) {
        const current = new Directory(Paths.document, d);
        const old = new Directory(Paths.document, `${d}.old`);
        if (old.exists) old.delete();
        if (current.exists) current.rename(`${d}.old`);
        const staged = new Directory(root, d);
        if (staged.exists) await staged.move(new Directory(Paths.document, d));
        else attachmentDirectory(d);
        const leftover = new Directory(Paths.document, `${d}.old`);
        if (leftover.exists) leftover.delete();
      }
    },
    async discard() {
      if (root.exists) root.delete();
    },
  };
}

/**
 * 고른 백업 파일을 앱 캐시 폴더로 복사한다.
 * 문서 선택기의 원본(content://)은 읽을 수 있지만, 선택기가 캐시에 만든 복사본은 파일 API 권한 검사에 걸릴 수 있어
 * (Expo Go 등) 직접 앱 캐시 폴더로 복사한다. 다 복사되지 않았으면 오류.
 * @param uri 선택한 파일 URI
 * @param expectedSize 선택기가 알려 준 크기 (모르면 undefined)
 */
async function copyPickedToCache(uri: string, expectedSize?: number | null): Promise<File> {
  const src = new File(uri);
  const local = new File(Paths.cache, PICKED_NAME);
  if (local.exists) local.delete();
  try {
    await src.copy(local, { overwrite: true });
  } catch (e) {
    log.warn('[restore] 네이티브 복사 실패, 한 번에 읽기', e);
    local.create({ overwrite: true });
    local.write(await src.bytes());
  }
  const size = local.exists ? local.size : 0;
  log.info(`[restore] 복사: ${size} bytes (선택기 크기 ${expectedSize ?? '?'})`);
  if (!size) throw new Error('선택한 파일을 읽을 수 없습니다');
  if (expectedSize && size !== expectedSize) throw new Error('선택한 파일을 끝까지 읽지 못했습니다');
  return local;
}

/**
 * 백업 파일(.zip 또는 예전 .db)을 골라 복원한다. 선택을 취소하면 null.
 * 복원 직전 데이터는 앱 문서 폴더에 '복원전_자동백업.zip'으로 남겨 둔다.
 * @param db 앱 DB
 * @param onProgress 압축 풀기 진행
 */
export async function pickAndRestoreBackup(db: SqlDb, onProgress?: ProgressFn): Promise<BackupRestoreResult | null> {
  const picked = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: false });
  if (picked.canceled) return null;
  const asset = picked.assets[0];
  log.info(`[restore] 선택한 파일: ${asset.name} (${asset.size ?? '?'} bytes)`);

  const local = await copyPickedToCache(asset.uri, asset.size);
  try {
    return await restoreFromLocalFile(db, local, onProgress);
  } finally {
    if (local.exists) local.delete();
  }
}

/**
 * 앱 캐시에 복사한 백업 파일로 복원한다.
 */
async function restoreFromLocalFile(db: SqlDb, file: File, onProgress?: ProgressFn): Promise<BackupRestoreResult> {
  const handle = file.open(FileMode.ReadOnly);
  let isZip: boolean;
  try {
    isZip = isZipHeader(await handle.readBytes(4));
  } catch (e) {
    handle.close();
    throw e;
  }

  // 이 기기의 백업 기록(마지막 백업 시각·폴더)은 백업 파일 값으로 덮지 않고 그대로 둔다
  const keep = await Promise.all([LAST_BACKUP_KEY, BACKUP_DIR_KEY].map(async (k) => [k, await getSetting(db, k)] as const));
  const restoreKeep = async (): Promise<void> => {
    for (const [k, v] of keep) if (v !== null) await setSetting(db, k, v);
  };

  if (isZip) {
    try {
      await writeZipTo(db, new File(Paths.document, BEFORE_RESTORE_NAME), new Date());
      const result = await restoreFromBackupZip(fileReader(handle), db, expoStaging(), expoImageTools.sha256, onProgress);
      await restoreKeep();
      return result;
    } finally {
      handle.close();
    }
  }
  handle.close();

  // 예전 .db 백업: 캐시에 복사한 파일을 SQLite로 연다
  let source: { db: SqlDb; close: () => Promise<void> } | null = null;
  try {
    source = await openBackupBytes(await file.bytes());
    await writeZipTo(db, new File(Paths.document, BEFORE_RESTORE_NAME), new Date());
    const summary = await restoreFromDb(source.db, db);
    await restoreKeep();
    // 예전 백업에는 이미지가 없으므로 남은 이미지 파일을 정리한다
    await cleanOrphanFiles(db, expoAttachmentStore);
    return { ...summary, attachments: 0 };
  } catch (e) {
    // SQLite 파일이 아니면 "file is not a database" 같은 오류가 난다
    if (e instanceof Error && /not a database|malformed/i.test(e.message)) {
      throw new Error('백업 파일(.zip / .db)이 아닙니다');
    }
    throw e;
  } finally {
    await source?.close();
  }
}

/**
 * 보관함 이미지 수와 총 용량.
 * @param db 앱 DB
 */
export function getBackupAttachmentStats(db: SqlDb): Promise<AttachmentStats> {
  return getAttachmentStats(db, expoAttachmentStore);
}

/**
 * 마지막 백업 시각 (없으면 null).
 * @param db 앱 DB
 */
export function getLastBackupAt(db: SqlDb): Promise<string | null> {
  return getSetting(db, LAST_BACKUP_KEY);
}

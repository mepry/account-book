/**
 * 보관함 이미지(첨부) 저장 계층.
 * 파일 입출력(AttachmentStore)과 이미지 처리(ImageTools)는 주입받아서, 앱에서는 expo 구현,
 * 테스트(Node)에서는 node:fs 구현을 쓴다.
 * - 본 이미지: attachments/{uuid}.jpg (긴 변 최대 2400px, JPEG 0.85)
 * - 썸네일: thumbs/{uuid}.jpg (긴 변 최대 400px)
 * - 원본 바이트의 sha256으로 같은 이미지를 두 번 저장하지 않는다.
 */
import type { SqlDb, SqlParam } from './adapter';
import { normalizeTags } from './queries';

/** 파일이 들어가는 폴더 */
export type AttachmentDir = 'attachments' | 'thumbs';
export const ATTACHMENT_DIRS: readonly AttachmentDir[] = ['attachments', 'thumbs'];

/** 첨부 종류 */
export type AttachmentKind = 'payslip' | 'receipt' | 'ticket' | 'etc';
export const ATTACHMENT_KINDS: readonly AttachmentKind[] = ['payslip', 'receipt', 'ticket', 'etc'];
/** 종류 이름 (화면 표시용) */
export const ATTACHMENT_KIND_LABELS: Record<AttachmentKind, string> = {
  payslip: '월급명세서',
  receipt: '영수증',
  ticket: '티켓',
  etc: '기타',
};

/** 본 이미지 긴 변 최대(px) */
export const IMAGE_MAX_SIDE = 2400;
/** 썸네일 긴 변 최대(px) */
export const THUMB_MAX_SIDE = 400;
/** JPEG 품질 */
export const IMAGE_QUALITY = 0.85;
const THUMB_QUALITY = 0.8;

/** 첨부 파일 저장소 (앱 전용 폴더) */
export interface AttachmentStore {
  write(dir: AttachmentDir, name: string, bytes: Uint8Array): Promise<void>;
  read(dir: AttachmentDir, name: string): Promise<Uint8Array>;
  /** 없으면 아무것도 하지 않는다 */
  delete(dir: AttachmentDir, name: string): Promise<void>;
  /** 폴더 안 파일 이름 (폴더가 없으면 빈 목록) */
  list(dir: AttachmentDir): Promise<string[]>;
  /** 파일 크기(byte), 없으면 null */
  size(dir: AttachmentDir, name: string): Promise<number | null>;
}

/** 줄인 이미지 */
export interface ProcessedImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/** 이미지 처리·해시·id 도구 */
export interface ImageTools {
  /** 원본 바이트 */
  readSource(uri: string): Promise<Uint8Array>;
  /** 긴 변이 maxSide를 넘으면 줄이고 JPEG로 다시 저장한 결과 */
  toJpeg(uri: string, maxSide: number, quality: number): Promise<ProcessedImage>;
  /** sha256 16진수 문자열 */
  sha256(bytes: Uint8Array): Promise<string>;
  /** 새 파일 이름용 고유 id */
  uuid(): string;
}

export interface Attachment {
  id: number;
  kind: AttachmentKind;
  file_name: string;
  thumb_name: string;
  original_name: string | null;
  mime: string;
  width: number | null;
  height: number | null;
  size_bytes: number | null;
  sha256: string | null;
  title: string;
  description: string;
  doc_date: string | null;
  created_at: string;
  /** 공백으로 이은 태그 이름 (없으면 null) */
  tags: string | null;
}

/** 같은 이미지가 이미 있을 때 */
export class DuplicateAttachmentError extends Error {
  constructor(public readonly existingId: number) {
    super('이미 저장된 이미지입니다');
    this.name = 'DuplicateAttachmentError';
  }
}

/** 새 첨부 입력 */
export interface NewAttachment {
  /** 원본 이미지 URI (앱) 또는 경로 (테스트) */
  uri: string;
  originalName?: string | null;
  kind?: AttachmentKind;
  title?: string;
  docDate?: string | null;
}

/** 지금 시각 YYYY-MM-DD HH:MM:SS (로컬) */
const nowText = (): string => {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const SELECT_ATTACHMENT = `SELECT a.*,
  (SELECT GROUP_CONCAT(tg.name, ' ') FROM attachment_tags at JOIN tags tg ON tg.id = at.tag_id
    WHERE at.attachment_id = a.id) AS tags
  FROM attachments a`;

/**
 * 이미지를 보관함에 저장한다. 같은 이미지(원본 sha256)가 있으면 DuplicateAttachmentError.
 * @param db 앱 DB
 * @param store 파일 저장소
 * @param tools 이미지 도구
 * @param input 원본과 기본 정보
 * @returns 새 첨부 id
 */
export async function addAttachment(db: SqlDb, store: AttachmentStore, tools: ImageTools, input: NewAttachment): Promise<number> {
  const hash = await tools.sha256(await tools.readSource(input.uri));
  const dup = await db.first<{ id: number }>('SELECT id FROM attachments WHERE sha256 = ?', [hash]);
  if (dup) throw new DuplicateAttachmentError(dup.id);

  const image = await tools.toJpeg(input.uri, IMAGE_MAX_SIDE, IMAGE_QUALITY);
  const thumb = await tools.toJpeg(input.uri, THUMB_MAX_SIDE, THUMB_QUALITY);
  const name = `${tools.uuid()}.jpg`;
  await store.write('attachments', name, image.bytes);
  try {
    await store.write('thumbs', name, thumb.bytes);
    const r = await db.run(
      `INSERT INTO attachments (kind, file_name, thumb_name, original_name, mime, width, height, size_bytes, sha256,
         title, doc_date, created_at)
       VALUES (?, ?, ?, ?, 'image/jpeg', ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.kind ?? 'etc',
        name,
        name,
        input.originalName ?? null,
        image.width,
        image.height,
        image.bytes.length,
        hash,
        input.title?.trim() ?? '',
        input.docDate ?? null,
        nowText(),
      ],
    );
    return r.lastInsertRowId;
  } catch (e) {
    // 행이 없으면 파일도 남기지 않는다
    await store.delete('attachments', name);
    await store.delete('thumbs', name);
    throw e;
  }
}

/**
 * 첨부 한 개 (없으면 null).
 */
export async function getAttachment(db: SqlDb, id: number): Promise<Attachment | null> {
  return db.first<Attachment>(`${SELECT_ATTACHMENT} WHERE a.id = ?`, [id]);
}

/** 수정할 수 있는 값 */
export interface AttachmentPatch {
  kind?: AttachmentKind;
  title?: string;
  description?: string;
  docDate?: string | null;
  /** 넘기면 태그 전체를 이 목록으로 바꾼다 */
  tags?: string[];
}

/**
 * 첨부 정보를 고친다.
 */
export async function updateAttachment(db: SqlDb, id: number, patch: AttachmentPatch): Promise<void> {
  await db.transaction(async () => {
    const sets: string[] = [];
    const params: SqlParam[] = [];
    if (patch.kind !== undefined) {
      sets.push('kind = ?');
      params.push(patch.kind);
    }
    if (patch.title !== undefined) {
      sets.push('title = ?');
      params.push(patch.title.trim());
    }
    if (patch.description !== undefined) {
      sets.push('description = ?');
      params.push(patch.description.trim());
    }
    if (patch.docDate !== undefined) {
      sets.push('doc_date = ?');
      params.push(patch.docDate);
    }
    if (sets.length) await db.run(`UPDATE attachments SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    if (patch.tags !== undefined) {
      await db.run('DELETE FROM attachment_tags WHERE attachment_id = ?', [id]);
      for (const name of normalizeTags(patch.tags)) {
        await db.run('INSERT OR IGNORE INTO tags (name) VALUES (?)', [name]);
        await db.run('INSERT OR IGNORE INTO attachment_tags (attachment_id, tag_id) SELECT ?, id FROM tags WHERE name = ?', [id, name]);
      }
    }
  });
}

/**
 * 첨부를 지운다: 행(태그·연결은 같이, 명세서는 이미지 연결만 끊김)과 본 파일·썸네일.
 */
export async function deleteAttachment(db: SqlDb, store: AttachmentStore, id: number): Promise<void> {
  const row = await db.first<{ file_name: string; thumb_name: string }>('SELECT file_name, thumb_name FROM attachments WHERE id = ?', [id]);
  if (!row) return;
  await db.run('DELETE FROM attachments WHERE id = ?', [id]);
  await store.delete('attachments', row.file_name);
  await store.delete('thumbs', row.thumb_name);
}

/** 연결 대상 */
export type AttachmentTarget = { type: 'transaction'; id: number } | { type: 'date'; date: string };

const targetKey = (t: AttachmentTarget): [string, string] =>
  t.type === 'transaction' ? ['transaction', String(t.id)] : ['date', t.date];

/**
 * 거래(할부면 분할 건 id여도 총액 행으로) 또는 날짜에 첨부를 연결한다.
 */
export async function linkAttachment(db: SqlDb, attachmentId: number, target: AttachmentTarget): Promise<void> {
  let t = target;
  if (t.type === 'transaction') {
    const row = await db.first<{ root: number }>('SELECT COALESCE(parent_id, id) AS root FROM transactions WHERE id = ?', [t.id]);
    if (!row) throw new Error('거래를 찾을 수 없습니다');
    t = { type: 'transaction', id: row.root };
  }
  await db.run('INSERT OR IGNORE INTO attachment_links (attachment_id, target_type, target_id) VALUES (?, ?, ?)', [
    attachmentId,
    ...targetKey(t),
  ]);
}

/**
 * 연결을 끊는다 (이미지는 남는다).
 */
export async function unlinkAttachment(db: SqlDb, attachmentId: number, target: AttachmentTarget): Promise<void> {
  await db.run('DELETE FROM attachment_links WHERE attachment_id = ? AND target_type = ? AND target_id = ?', [
    attachmentId,
    ...targetKey(target),
  ]);
}

/**
 * 거래(할부 분할 건 id면 총액 행) 또는 날짜에 연결된 첨부 목록 (오래된 순).
 */
export async function getAttachmentsFor(db: SqlDb, target: AttachmentTarget): Promise<Attachment[]> {
  let key = targetKey(target);
  if (target.type === 'transaction') {
    const row = await db.first<{ root: number }>('SELECT COALESCE(parent_id, id) AS root FROM transactions WHERE id = ?', [target.id]);
    if (row) key = ['transaction', String(row.root)];
  }
  return db.all<Attachment>(
    `${SELECT_ATTACHMENT}
     JOIN attachment_links l ON l.attachment_id = a.id
     WHERE l.target_type = ? AND l.target_id = ?
     ORDER BY a.created_at, a.id`,
    key,
  );
}

/**
 * 거래마다 연결된 첨부 수 (목록의 📎 표시용). 할부 분할 건 id는 총액 행의 개수를 받는다.
 * @param ids 목록에 보이는 거래 id (분할 건 id 가능)
 * @returns 넘긴 id → 개수 (0개면 없음)
 */
export async function getAttachmentCounts(db: SqlDb, ids: readonly number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const unique = [...new Set(ids)];
  const rows = await db.all<{ id: number; n: number }>(
    `SELECT t.id, COUNT(l.attachment_id) AS n
     FROM transactions t
     JOIN attachment_links l ON l.target_type = 'transaction' AND l.target_id = CAST(COALESCE(t.parent_id, t.id) AS TEXT)
     WHERE t.id IN (${unique.map(() => '?').join(', ')})
     GROUP BY t.id`,
    unique,
  );
  for (const r of rows) out.set(r.id, r.n);
  return out;
}

/**
 * 거래(분할 건 id면 총액 행) 또는 날짜에 연결된 첨부를 이 목록과 똑같이 맞춘다 (빠진 것은 연결 해제, 새것은 연결).
 * @param target 거래 또는 날짜
 * @param attachmentIds 연결할 첨부 id
 */
export async function setLinkedAttachments(db: SqlDb, target: AttachmentTarget, attachmentIds: readonly number[]): Promise<void> {
  let t = target;
  if (t.type === 'transaction') {
    const row = await db.first<{ root: number }>('SELECT COALESCE(parent_id, id) AS root FROM transactions WHERE id = ?', [t.id]);
    if (!row) throw new Error('거래를 찾을 수 없습니다');
    t = { type: 'transaction', id: row.root };
  }
  const resolved = t;
  await db.transaction(async () => {
    const current = (await getAttachmentsFor(db, resolved)).map((a) => a.id);
    for (const id of current) if (!attachmentIds.includes(id)) await unlinkAttachment(db, id, resolved);
    for (const id of attachmentIds) if (!current.includes(id)) await linkAttachment(db, id, resolved);
  });
}

/**
 * 거래에 연결된 첨부를 이 목록과 똑같이 맞춘다.
 * @param txId 거래 id (분할 건 id면 총액 행)
 * @param attachmentIds 연결할 첨부 id
 */
export async function setTransactionAttachments(db: SqlDb, txId: number, attachmentIds: readonly number[]): Promise<void> {
  await setLinkedAttachments(db, { type: 'transaction', id: txId }, attachmentIds);
}

/**
 * 그날의 첨부: 날짜에 연결된 것 + 그날 거래(할부는 원래 결제한 날 기준)에 연결된 것 (중복 없이, 오래된 순).
 * @param date YYYY-MM-DD
 * @param type 거래 종류 (지출 시트에는 지출 거래 첨부만)
 */
export async function getDayAttachments(db: SqlDb, date: string, type: 'expense' | 'income'): Promise<Attachment[]> {
  return db.all<Attachment>(
    `${SELECT_ATTACHMENT}
     WHERE a.id IN (
       SELECT attachment_id FROM attachment_links WHERE target_type = 'date' AND target_id = ?
       UNION
       SELECT l.attachment_id FROM attachment_links l
       JOIN transactions t ON l.target_type = 'transaction' AND l.target_id = CAST(t.id AS TEXT)
       WHERE t.parent_id IS NULL AND t.date = ? AND t.type = ?
     )
     ORDER BY a.created_at, a.id`,
    [date, date, type],
  );
}

/**
 * 첨부에 연결된 날짜 목록 (날짜순).
 */
export async function getLinkedDates(db: SqlDb, attachmentId: number): Promise<string[]> {
  const rows = await db.all<{ d: string }>(
    "SELECT target_id AS d FROM attachment_links WHERE attachment_id = ? AND target_type = 'date' ORDER BY target_id",
    [attachmentId],
  );
  return rows.map((r) => r.d);
}

/** 첨부에 연결된 거래 한 줄 */
export interface LinkedTransaction {
  /** 거래 id (할부면 총액 행) */
  id: number;
  type: 'expense' | 'income';
  date: string;
  title: string;
  /** 거래 금액 (할부면 총액) */
  amount: number;
}

/**
 * 첨부에 연결된 거래 목록 (날짜순).
 */
export async function getLinkedTransactions(db: SqlDb, attachmentId: number): Promise<LinkedTransaction[]> {
  return db.all<LinkedTransaction>(
    `SELECT t.id, t.type, t.date, t.title, t.amount
     FROM attachment_links l JOIN transactions t ON t.id = CAST(l.target_id AS INTEGER)
     WHERE l.attachment_id = ? AND l.target_type = 'transaction'
     ORDER BY t.date, t.id`,
    [attachmentId],
  );
}

/** 보관함 목록 조건 */
export interface AttachmentQuery {
  kind?: AttachmentKind | null;
  /** 제목·설명·태그 검색어 */
  query?: string;
}

/**
 * 보관함 목록 (기준일 최신순: 문서 날짜, 없으면 저장한 날).
 */
export async function listAttachments(db: SqlDb, q: AttachmentQuery = {}): Promise<Attachment[]> {
  const where: string[] = [];
  const params: SqlParam[] = [];
  if (q.kind) {
    where.push('a.kind = ?');
    params.push(q.kind);
  }
  const text = q.query?.trim().replace(/^#/, '').replace(/[%_]/g, '');
  if (text) {
    const like = `%${text}%`;
    where.push(`(a.title LIKE ? OR a.description LIKE ? OR EXISTS (
      SELECT 1 FROM attachment_tags at JOIN tags tg ON tg.id = at.tag_id WHERE at.attachment_id = a.id AND tg.name LIKE ?))`);
    params.push(like, like, like);
  }
  return db.all<Attachment>(
    `${SELECT_ATTACHMENT}
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY COALESCE(a.doc_date, substr(a.created_at, 1, 10)) DESC, a.created_at DESC, a.id DESC`,
    params,
  );
}

/** 보관함 크기 (설정 화면 표시용) */
export interface AttachmentStats {
  count: number;
  /** 본 이미지 + 썸네일 바이트 */
  bytes: number;
}

/**
 * 저장된 이미지 수와 실제 파일 총 크기.
 */
export async function getAttachmentStats(db: SqlDb, store: AttachmentStore): Promise<AttachmentStats> {
  const rows = await db.all<{ file_name: string; thumb_name: string }>('SELECT file_name, thumb_name FROM attachments');
  let bytes = 0;
  for (const r of rows) {
    bytes += (await store.size('attachments', r.file_name)) ?? 0;
    bytes += (await store.size('thumbs', r.thumb_name)) ?? 0;
  }
  return { count: rows.length, bytes };
}

/**
 * DB에 없는 파일(고아)을 두 폴더에서 지운다.
 * @returns 지운 파일 수
 */
export async function cleanOrphanFiles(db: SqlDb, store: AttachmentStore): Promise<number> {
  const rows = await db.all<{ file_name: string; thumb_name: string }>('SELECT file_name, thumb_name FROM attachments');
  const keep: Record<AttachmentDir, Set<string>> = {
    attachments: new Set(rows.map((r) => r.file_name)),
    thumbs: new Set(rows.map((r) => r.thumb_name)),
  };
  let removed = 0;
  for (const dir of ATTACHMENT_DIRS) {
    for (const name of await store.list(dir)) {
      if (keep[dir].has(name)) continue;
      await store.delete(dir, name);
      removed++;
    }
  }
  return removed;
}

/**
 * 바이트 수를 읽기 쉬운 크기로. 예) 1536 → "1.5KB", 3_500_000 → "3.3MB"
 */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10}${units[i]}`;
}

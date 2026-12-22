/**
 * 보관함 이미지의 기기 쪽 구현 (expo-file-system / expo-image-manipulator / expo-crypto).
 * 파일은 앱 전용 문서 폴더의 attachments/, thumbs/ 에 둔다. 처음 쓸 때 폴더를 만들고, 권한 요청은 없다.
 * 앱을 지우면 같이 지워지므로 백업 zip에 함께 넣는다.
 */
import { CryptoDigestAlgorithm, digest, randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import type { SqlDb } from '../db/adapter';
import {
  addAttachment,
  DuplicateAttachmentError,
  type AttachmentDir,
  type AttachmentStore,
  type ImageTools,
  type ProcessedImage,
} from '../db/attachments';
import { today } from './date';
import { log } from './logger';

/**
 * 첨부 폴더 (없으면 만든다).
 * @param dir attachments / thumbs
 */
export function attachmentDirectory(dir: AttachmentDir): Directory {
  const d = new Directory(Paths.document, dir);
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}

/** 앱 전용 폴더 저장소 */
export const expoAttachmentStore: AttachmentStore = {
  async write(dir, name, bytes) {
    const f = new File(attachmentDirectory(dir), name);
    if (f.exists) f.delete();
    f.create();
    f.write(bytes);
  },
  async read(dir, name) {
    return new File(attachmentDirectory(dir), name).bytes();
  },
  async delete(dir, name) {
    const f = new File(Paths.document, dir, name);
    if (f.exists) f.delete();
  },
  async list(dir) {
    const d = new Directory(Paths.document, dir);
    if (!d.exists) return [];
    return d.list().filter((e): e is File => e instanceof File).map((f) => f.name);
  },
  async size(dir, name) {
    const f = new File(Paths.document, dir, name);
    return f.exists ? f.size : null;
  },
};

/** 바이트 → 16진수 */
const toHex = (buf: ArrayBuffer): string =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/** 이미지 처리 도구 */
export const expoImageTools: ImageTools = {
  async readSource(uri) {
    try {
      return await new File(uri).bytes();
    } catch (e) {
      // 선택기가 만든 캐시 파일을 파일 API가 못 읽는 환경(Expo Go 등): 다시 인코딩한 원본 크기 JPEG로 대신한다
      // (같은 사진은 같은 결과가 나오므로 중복 확인에는 충분하다)
      log.warn('[attachments] 원본 읽기 실패, 다시 인코딩한 바이트로 해시', e);
      const ref = await ImageManipulator.manipulate(uri).renderAsync();
      const saved = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 1 });
      const out = new File(saved.uri);
      try {
        return await out.bytes();
      } finally {
        if (out.exists) out.delete();
      }
    }
  },
  async toJpeg(uri, maxSide, quality): Promise<ProcessedImage> {
    // 원래 크기를 먼저 보고, 긴 변이 maxSide를 넘을 때만 줄인다
    const original = await ImageManipulator.manipulate(uri).renderAsync();
    const { width, height } = original;
    const ctx = ImageManipulator.manipulate(uri);
    if (Math.max(width, height) > maxSide) {
      ctx.resize(width >= height ? { width: maxSide } : { height: maxSide });
    }
    const ref = await ctx.renderAsync();
    const saved = await ref.saveAsync({ format: SaveFormat.JPEG, compress: quality });
    const out = new File(saved.uri);
    try {
      return { bytes: await out.bytes(), width: saved.width, height: saved.height };
    } finally {
      if (out.exists) out.delete();
    }
  },
  async sha256(bytes) {
    return toHex(await digest(CryptoDigestAlgorithm.SHA256, bytes as Uint8Array<ArrayBuffer>));
  },
  uuid: () => randomUUID(),
};

/**
 * 첨부 파일의 file:// URI (화면 표시·공유용).
 * @param dir attachments / thumbs
 * @param name 파일 이름
 */
export function attachmentUri(dir: AttachmentDir, name: string): string {
  return new File(Paths.document, dir, name).uri;
}

/** 이미지 가져올 곳 */
export type ImageSource = 'gallery' | 'camera' | 'file';

/** 고른 이미지 (URI와 원래 이름) */
export interface PickedImage {
  uri: string;
  name: string | null;
}

/**
 * 갤러리(여러 장) / 카메라 / 파일(이미지, 여러 개)에서 이미지를 고른다. 취소하면 빈 목록.
 * @param source 가져올 곳
 */
export async function pickImages(source: ImageSource): Promise<PickedImage[]> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('카메라 권한이 없습니다');
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
    return r.canceled ? [] : r.assets.map((a) => ({ uri: a.uri, name: a.fileName ?? null }));
  }
  if (source === 'gallery') {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, quality: 1 });
    return r.canceled ? [] : r.assets.map((a) => ({ uri: a.uri, name: a.fileName ?? null }));
  }
  // 파일: 선택기 원본(content://)을 그대로 쓴다 (캐시 복사본은 파일 API 권한에 걸릴 수 있음)
  const r = await DocumentPicker.getDocumentAsync({ type: 'image/*', multiple: true, copyToCacheDirectory: false });
  return r.canceled ? [] : r.assets.map((a) => ({ uri: a.uri, name: a.name ?? null }));
}

/** 여러 장 저장 결과 */
export interface ImportResult {
  /** 새로 저장한 첨부 id */
  added: number[];
  /** 이미 있던 이미지의 첨부 id */
  duplicates: number[];
  /** 실패한 수 */
  failed: number;
}

/** 여러 장 저장 옵션 */
export interface ImportOptions {
  /** 문서 날짜 (기본: 오늘) */
  docDate?: string;
  /** 한 장 끝날 때마다 (끝난 수) */
  onProgress?: (done: number) => void;
}

/**
 * 고른 이미지들을 보관함에 저장한다. 문서 날짜 기본값은 저장하는 날.
 * @param db 앱 DB
 * @param images 고른 이미지
 * @param opts 문서 날짜·진행률
 */
export async function importImages(db: SqlDb, images: PickedImage[], opts: ImportOptions = {}): Promise<ImportResult> {
  const { onProgress } = opts;
  const result: ImportResult = { added: [], duplicates: [], failed: 0 };
  const docDate = opts.docDate ?? today();
  for (const [i, img] of images.entries()) {
    onProgress?.(i);
    try {
      result.added.push(await addAttachment(db, expoAttachmentStore, expoImageTools, { uri: img.uri, originalName: img.name, docDate }));
    } catch (e) {
      if (e instanceof DuplicateAttachmentError) result.duplicates.push(e.existingId);
      else {
        log.error('[attachments] 이미지 저장 실패', e);
        result.failed++;
      }
    }
  }
  onProgress?.(images.length);
  return result;
}

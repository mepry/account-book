/**
 * 테스트 공용: node:fs 폴더 기반 첨부 저장소와, 가짜 이미지 도구.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AttachmentStore, ImageTools } from '../src/db/attachments';

/**
 * root 아래 attachments/, thumbs/ 를 쓰는 저장소.
 * @param root 기준 폴더
 */
export function fsStore(root: string): AttachmentStore {
  const path = (dir: string, name: string): string => join(root, dir, name);
  return {
    async write(dir, name, bytes) {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(path(dir, name), bytes);
    },
    async read(dir, name) {
      return new Uint8Array(readFileSync(path(dir, name)));
    },
    async delete(dir, name) {
      rmSync(path(dir, name), { force: true });
    },
    async list(dir) {
      return existsSync(join(root, dir)) ? readdirSync(join(root, dir)) : [];
    },
    async size(dir, name) {
      return existsSync(path(dir, name)) ? statSync(path(dir, name)).size : null;
    },
  };
}

/** 바이트 sha256 16진수 */
export const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/**
 * 가짜 이미지 도구: 원본 파일을 읽고, "리사이즈"는 maxSide를 앞에 붙인 바이트로 흉내 낸다.
 * 크기는 1000×500 원본으로 가정해 긴 변을 maxSide로 줄인 값.
 */
export const fakeImageTools: ImageTools = {
  async readSource(uri) {
    return new Uint8Array(readFileSync(uri));
  },
  async toJpeg(uri, maxSide) {
    const src = readFileSync(uri);
    const scale = Math.min(1, maxSide / 1000);
    return {
      bytes: new Uint8Array(Buffer.concat([Buffer.from(`${maxSide}:`), src])),
      width: Math.round(1000 * scale),
      height: Math.round(500 * scale),
    };
  },
  async sha256(bytes) {
    return sha256Hex(bytes);
  },
  uuid: () => randomUUID(),
};

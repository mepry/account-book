/**
 * 목록에 보이는 거래들의 첨부 수 (📎 표시용). 데이터가 바뀌면 다시 조회한다.
 */
import { useEffect, useState } from 'react';
import { getAttachmentCounts } from '../db/attachments';
import { useDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { useDb } from './useDb';

/** 비어 있는 결과 */
const EMPTY = new Map<number, number>();

/**
 * 거래 id → 첨부 수 (없으면 항목 없음).
 * @param ids 거래 id (할부 분할 건 id 가능)
 */
export function useAttachmentCounts(ids: readonly number[]): Map<number, number> {
  const db = useDb();
  const version = useDataVersion();
  const key = ids.join(',');
  const [data, setData] = useState<{ key: string; counts: Map<number, number> }>({ key: '', counts: EMPTY });
  useEffect(() => {
    if (!key) return;
    let alive = true;
    getAttachmentCounts(db, key.split(',').map(Number))
      .then((counts) => alive && setData({ key, counts }))
      .catch((e) => log.error('첨부 수 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, key, version]);
  return data.key === key ? data.counts : EMPTY;
}

/**
 * 📎 표시 글자 (없으면 빈 글자, 2개 이상이면 개수).
 * @param n 첨부 수
 */
export function clipLabel(n: number | undefined): string {
  if (!n) return '';
  return n > 1 ? `  📎${n}` : '  📎';
}

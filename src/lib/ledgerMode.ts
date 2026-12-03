/**
 * 가계부 탭 모드: 같은 탭을 다시 누를 때마다 지출 → 수입 → 일자 → 지출 … 로 바뀐다.
 * 탭 바 이름·아이콘과 화면이 같이 봐야 해서 전역 저장소로 둔다.
 */
import { useSyncExternalStore } from 'react';

export type LedgerMode = 'expense' | 'income' | 'day';

/** 누를 때 바뀌는 순서 */
const ORDER: LedgerMode[] = ['expense', 'income', 'day'];

/** 탭 이름 */
export const LEDGER_MODE_LABEL: Record<LedgerMode, string> = { expense: '지출', income: '수입', day: '일자' };
/** 탭 아이콘 글자 */
export const LEDGER_MODE_ICON: Record<LedgerMode, string> = { expense: '−', income: '+', day: '✓' };

let mode: LedgerMode = 'expense';
const listeners = new Set<() => void>();

/** 다음 모드로 바꾼다. */
export function cycleLedgerMode(): void {
  mode = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
  for (const l of listeners) l();
}

/** 지금 모드 (바뀔 때마다 리렌더). */
export function useLedgerMode(): LedgerMode {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => mode,
  );
}

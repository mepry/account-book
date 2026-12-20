/**
 * 가계부 탭 상태 (전역 저장소: 탭 바 이름·아이콘과 화면이 같이 본다).
 * - 화면: 가계부 / 일정 — 상단 제목 옆 ▾ 버튼으로 바꾼다.
 * - 모드: 가계부 화면에서 같은 탭을 다시 누를 때마다 지출 ↔ 수입.
 */
import { useSyncExternalStore } from 'react';

export type LedgerMode = 'expense' | 'income';
export type LedgerScreenKind = 'ledger' | 'schedule';

/** 탭 이름 */
export const LEDGER_MODE_LABEL: Record<LedgerMode, string> = { expense: '지출', income: '수입' };
/** 탭 아이콘 글자 */
export const LEDGER_MODE_ICON: Record<LedgerMode, string> = { expense: '−', income: '+' };
/** 일정 화면일 때 탭 이름·아이콘 */
export const SCHEDULE_LABEL = '일정';
export const SCHEDULE_ICON = '✓';

let mode: LedgerMode = 'expense';
let screen: LedgerScreenKind = 'ledger';
const listeners = new Set<() => void>();

/** 바뀐 것을 알린다. */
const emit = (): void => {
  for (const l of listeners) l();
};

/** 구독 (useSyncExternalStore용) */
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** 지출 ↔ 수입을 바꾼다. */
export function cycleLedgerMode(): void {
  mode = mode === 'expense' ? 'income' : 'expense';
  emit();
}

/** 가계부 ↔ 일정 화면을 바꾼다. */
export function toggleLedgerScreen(): void {
  screen = screen === 'ledger' ? 'schedule' : 'ledger';
  emit();
}

/** 지금 모드 (바뀔 때마다 리렌더). */
export function useLedgerMode(): LedgerMode {
  return useSyncExternalStore(subscribe, () => mode);
}

/** 지금 화면 (바뀔 때마다 리렌더). */
export function useLedgerScreen(): LedgerScreenKind {
  return useSyncExternalStore(subscribe, () => screen);
}

/**
 * 날짜 색 목록 다루기 (화면과 무관한 순수 함수).
 * DB(day_colors.color)에는 색 키를 쉼표로 이어 붙여 저장한다. 예: "red,blue"
 * 예전 값처럼 키가 하나뿐이면("red") 1개짜리 목록으로 읽힌다.
 */
import { DAY_COLORS } from '../theme';

/** 하루에 칠할 수 있는 색 최대 개수 */
export const MAX_COLORS = 4;

/**
 * 저장된 값을 색 키 목록으로 바꾼다. 모르는 키·중복은 빼고 최대 개수까지만.
 * @param value day_colors.color 값
 */
export function parseColors(value: string | null | undefined): string[] {
  if (!value) return [];
  const out: string[] = [];
  for (const raw of value.split(',')) {
    const key = raw.trim();
    if (!key || !(key in DAY_COLORS) || out.includes(key)) continue;
    out.push(key);
    if (out.length >= MAX_COLORS) break;
  }
  return out;
}

/**
 * 색 키 목록을 저장할 값으로 바꾼다. 비어 있으면 null (지우기).
 * @param list 색 키 목록
 */
export function joinColors(list: readonly string[]): string | null {
  return list.length ? list.join(',') : null;
}

/**
 * 색을 넣거나 뺀다. 이미 있으면 빼고, 없으면 끝에 넣는다 (최대 개수가 차 있으면 그대로).
 * @param list 현재 목록
 * @param key 누른 색 키
 * @param max 최대 개수
 */
export function toggleColor(list: readonly string[], key: string, max = MAX_COLORS): string[] {
  if (list.includes(key)) return list.filter((k) => k !== key);
  if (list.length >= max) return [...list];
  return [...list, key];
}

/**
 * 칸을 칠할 배치를 줄 단위로 나눈다 (고른 순서대로 왼쪽 위부터).
 * 1개: [[A]] / 2개: [[A, B]] / 3개: [[A, B], [C]] / 4개: [[A, B], [C, D]]
 * @param list 색 목록
 */
export function colorRows<T>(list: readonly T[]): T[][] {
  if (list.length <= 2) return list.length ? [[...list]] : [];
  return [list.slice(0, 2), list.slice(2, 4)];
}

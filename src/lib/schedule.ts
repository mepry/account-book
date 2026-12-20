/**
 * 일정 시간 칸 배치 계산 (화면과 무관한 순수 함수).
 * 시간 칸은 오전(0~11시) | 오후(12~23시) 두 열이고, 열마다 12줄이다.
 */

/** 한 열의 줄 수 */
export const HOURS_PER_HALF = 12;

/** 배치에 필요한 일정 값 */
export interface TimedItem {
  id: number;
  start_hour: number;
  hours: number;
}

/** 한 열 안의 조각 */
export interface Segment<T extends TimedItem> {
  item: T;
  /** 0 = 오전, 1 = 오후 */
  half: 0 | 1;
  /** 열 안 시작 줄 0~11 */
  start: number;
  /** 열 안 끝 줄 (포함 안 함) 1~12 */
  end: number;
  /** 일정의 첫 조각인지 (내용 글자는 첫 조각에만) */
  head: boolean;
}

/** 레인까지 정한 조각 */
export interface LaidSegment<T extends TimedItem> extends Segment<T> {
  /** 0부터 시작하는 레인 번호 */
  lane: number;
  /** 이 조각과 겹치는 묶음의 레인 수 (폭 = 1 / lanes) */
  lanes: number;
}

/**
 * 일정을 오전·오후 열 조각으로 나눈다 (11시~13시 → 오전 11시 조각 + 오후 0시 조각).
 * @param items 일정
 */
export function splitByHalf<T extends TimedItem>(items: T[]): Segment<T>[] {
  const out: Segment<T>[] = [];
  for (const item of items) {
    const from = item.start_hour;
    const to = Math.min(24, item.start_hour + item.hours);
    for (const half of [0, 1] as const) {
      const lo = Math.max(from, half * HOURS_PER_HALF);
      const hi = Math.min(to, (half + 1) * HOURS_PER_HALF);
      if (lo >= hi) continue;
      out.push({ item, half, start: lo - half * HOURS_PER_HALF, end: hi - half * HOURS_PER_HALF, head: lo === from });
    }
  }
  return out;
}

/**
 * 한 열의 조각에 레인을 붙인다. 서로 겹치는 조각끼리 묶고, 묶음 안에서 빈 레인 중 가장 앞을 준다.
 * @param segments 같은 열의 조각
 */
export function assignLanes<T extends TimedItem>(segments: Segment<T>[]): LaidSegment<T>[] {
  const sorted = [...segments].sort((a, b) => a.start - b.start || b.end - a.end || a.item.id - b.item.id);
  const out: LaidSegment<T>[] = [];
  let group: LaidSegment<T>[] = [];
  let groupEnd = -1;
  /** 묶음이 끝나면 레인 수를 채운다 */
  const flush = (): void => {
    const lanes = group.reduce((m, s) => Math.max(m, s.lane + 1), 1);
    for (const s of group) s.lanes = lanes;
    out.push(...group);
    group = [];
  };
  for (const seg of sorted) {
    if (seg.start >= groupEnd) {
      flush();
      groupEnd = -1;
    }
    // 이 조각 시작 시점에 끝나지 않은 조각들이 쓰는 레인은 피한다
    const busy = new Set(group.filter((s) => s.end > seg.start).map((s) => s.lane));
    let lane = 0;
    while (busy.has(lane)) lane++;
    group.push({ ...seg, lane, lanes: 1 });
    groupEnd = Math.max(groupEnd, seg.end);
  }
  flush();
  return out;
}

/** 달력 칸에서 체크한 할 일 앞에 붙이는 표시 */
export const DONE_TODO_PREFIX = '☑ ';

/** 날짜별 제목 + 시 */
type DayTitles = Record<string, { text: string; hour: number }[]>;

/**
 * 일정과 체크한 할 일을 날짜마다 합쳐 달력 칸 글자 목록으로 만든다.
 * 체크한 할 일('☑ ' 붙임, 체크한 시 순서)이 먼저, 그다음 일정(시작 시 순서).
 * @param schedules 날짜별 일정 (시작 시)
 * @param doneTodos 날짜별 체크한 할 일 (체크한 시)
 */
export function mergeDayTitles(schedules: DayTitles, doneTodos: DayTitles): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const date of new Set([...Object.keys(schedules), ...Object.keys(doneTodos)])) {
    /** 시 순서 (같은 시는 원래 순서) */
    const byHour = (list: { text: string; hour: number }[]): string[] =>
      list
        .map((r, i) => ({ ...r, i }))
        .sort((a, b) => a.hour - b.hour || a.i - b.i)
        .map((r) => r.text);
    out[date] = [...byHour(doneTodos[date] ?? []).map((t) => DONE_TODO_PREFIX + t), ...byHour(schedules[date] ?? [])];
  }
  return out;
}

/**
 * 시를 '오전 9시' / '오후 1시' 로 (0시 = 오전 0시, 12시 = 오후 0시).
 * @param hour 0~24
 */
export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return `${h < HOURS_PER_HALF ? '오전' : '오후'} ${h % HOURS_PER_HALF}시`;
}

/**
 * 일정 시간 칸 배치 계산 테스트 (오전·오후 나누기, 겹침 레인).
 */
import { assignLanes, hourLabel, mergeDayTitles, splitByHalf, type TimedItem } from '../src/lib/schedule';
import { withAlpha } from '../src/lib/color';

const item = (id: number, start_hour: number, hours: number): TimedItem => ({ id, start_hour, hours });

/** 비교하기 쉬운 모양으로 */
const brief = (segs: ReturnType<typeof assignLanes<TimedItem>>) =>
  segs.map((s) => [s.item.id, s.start, s.end, s.lane, s.lanes]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

test('오전 → 오후로 넘어가는 일정은 두 열 조각으로 나눈다', () => {
  expect(splitByHalf([item(1, 11, 2)]).map((s) => [s.half, s.start, s.end, s.head])).toEqual([
    [0, 11, 12, true],
    [1, 0, 1, false],
  ]);
  expect(splitByHalf([item(2, 13, 3)]).map((s) => [s.half, s.start, s.end, s.head])).toEqual([[1, 1, 4, true]]);
  expect(splitByHalf([item(3, 0, 24)]).map((s) => [s.half, s.start, s.end])).toEqual([
    [0, 0, 12],
    [1, 0, 12],
  ]);
});

test('겹치지 않으면 모두 레인 1개', () => {
  const segs = splitByHalf([item(1, 1, 2), item(2, 3, 1), item(3, 6, 1)]);
  expect(brief(assignLanes(segs))).toEqual([
    [1, 1, 3, 0, 1],
    [2, 3, 4, 0, 1],
    [3, 6, 7, 0, 1],
  ]);
});

test('겹치면 나란히, 이어서 겹치는 묶음은 같은 레인 수', () => {
  // 1: 1~4, 2: 2~3, 3: 3~5 → 1과 2가 겹치고, 2가 끝난 자리(레인 1)에 3이 들어간다
  const segs = splitByHalf([item(1, 1, 3), item(2, 2, 1), item(3, 3, 2), item(4, 8, 1)]);
  expect(brief(assignLanes(segs))).toEqual([
    [1, 1, 4, 0, 2],
    [2, 2, 3, 1, 2],
    [3, 3, 5, 1, 2],
    [4, 8, 9, 0, 1],
  ]);
});

test('같은 시간 셋이면 레인 3개', () => {
  const segs = splitByHalf([item(1, 9, 1), item(2, 9, 1), item(3, 9, 1)]);
  expect(brief(assignLanes(segs)).map((s) => [s[3], s[4]])).toEqual([
    [0, 3],
    [1, 3],
    [2, 3],
  ]);
});

test('시 라벨', () => {
  expect(hourLabel(0)).toBe('오전 0시');
  expect(hourLabel(9)).toBe('오전 9시');
  expect(hourLabel(12)).toBe('오후 0시');
  expect(hourLabel(23)).toBe('오후 11시');
});

test('체크한 할 일이 먼저(시 순서), 그다음 일정(시 순서)', () => {
  const merged = mergeDayTitles(
    { '2026-12-01': [{ text: '회의', hour: 10 }, { text: '저녁', hour: 19 }] },
    {
      '2026-12-01': [{ text: '빨래', hour: 10 }, { text: '장보기', hour: 8 }],
      '2026-12-02': [{ text: '청소', hour: 0 }],
    },
  );
  expect(merged).toEqual({
    '2026-12-01': ['☑ 장보기', '☑ 빨래', '회의', '저녁'],
    '2026-12-02': ['☑ 청소'],
  });
});

test('체크한 할 일(음수 id)과 일정이 같은 시간이면 나란히', () => {
  const segs = splitByHalf([item(5, 9, 2), item(-3, 10, 1)]);
  expect(brief(assignLanes(segs)).map((s) => [s[0], s[3], s[4]])).toEqual([
    [-3, 1, 2],
    [5, 0, 2],
  ]);
});

test('hex 색에 투명도', () => {
  expect(withAlpha('#7c9cff', 0.3)).toBe('rgba(124, 156, 255, 0.3)');
  expect(withAlpha('red', 0.3)).toBe('red');
});

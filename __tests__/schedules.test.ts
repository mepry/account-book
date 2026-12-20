/**
 * 일정(시간 투두) 쿼리 테스트.
 */
import type { SqlDb } from '../src/db/adapter';
import {
  addSchedule,
  clampHours,
  deleteSchedule,
  getScheduleTitlesBetween,
  getSchedulesOn,
  setScheduleDone,
  updateSchedule,
} from '../src/db/schedules';
import { initSchema } from '../src/db/schema';
import { openMemoryTarget } from './testDb';

let db: SqlDb;
let close: () => void;

beforeEach(async () => {
  const t = openMemoryTarget();
  db = t.db;
  close = () => t.raw.close();
  await initSchema(db);
});
afterEach(() => close());

const at = '2026-12-20 09:00';

test('추가·수정·완료·삭제', async () => {
  const a = (await addSchedule(db, { date: '2026-12-21', start_hour: 14, hours: 2, text: ' 회의 ' }, at))!;
  const b = (await addSchedule(db, { date: '2026-12-21', start_hour: 9, hours: 1, text: '운동' }, at))!;
  expect(await addSchedule(db, { date: '2026-12-21', start_hour: 9, hours: 1, text: '  ' }, at)).toBeNull();

  // 시작 시각 순
  expect((await getSchedulesOn(db, '2026-12-21')).map((s) => [s.id, s.text, s.start_hour, s.hours, s.done])).toEqual([
    [b, '운동', 9, 1, 0],
    [a, '회의', 14, 2, 0],
  ]);

  await updateSchedule(db, a, { date: '2026-12-22', start_hour: 11, hours: 3, text: '점심 회의' });
  await setScheduleDone(db, b, true);
  expect((await getSchedulesOn(db, '2026-12-21')).map((s) => [s.text, s.done])).toEqual([['운동', 1]]);
  expect((await getSchedulesOn(db, '2026-12-22')).map((s) => [s.text, s.start_hour, s.hours])).toEqual([['점심 회의', 11, 3]]);

  // 공백 내용으로는 안 바뀐다
  await updateSchedule(db, a, { date: '2026-12-22', start_hour: 11, hours: 3, text: ' ' });
  expect((await getSchedulesOn(db, '2026-12-22'))[0].text).toBe('점심 회의');

  await deleteSchedule(db, b);
  expect(await getSchedulesOn(db, '2026-12-21')).toEqual([]);
});

test('시간 범위는 하루 안으로 맞춘다', async () => {
  expect(clampHours(23, 3)).toEqual({ start_hour: 23, hours: 1 });
  expect(clampHours(-2, 0)).toEqual({ start_hour: 0, hours: 1 });
  expect(clampHours(30, 5)).toEqual({ start_hour: 23, hours: 1 });
  expect(clampHours(0, 30)).toEqual({ start_hour: 0, hours: 24 });
  const id = (await addSchedule(db, { date: '2026-12-21', start_hour: 22, hours: 5, text: '야근' }, at))!;
  expect((await getSchedulesOn(db, '2026-12-21')).find((s) => s.id === id)?.hours).toBe(2);
});

test('기간 안 일정 제목을 날짜별로 시작 시각 순으로 묶는다', async () => {
  await addSchedule(db, { date: '2026-12-01', start_hour: 15, hours: 1, text: '카페' }, at);
  await addSchedule(db, { date: '2026-12-01', start_hour: 8, hours: 1, text: '출근' }, at);
  await addSchedule(db, { date: '2026-12-31', start_hour: 20, hours: 2, text: '뮤지컬' }, at);
  await addSchedule(db, { date: '2027-01-01', start_hour: 0, hours: 1, text: '새해' }, at);
  expect(await getScheduleTitlesBetween(db, '2026-12-01', '2026-12-31')).toEqual({
    '2026-12-01': [
      { text: '출근', hour: 8 },
      { text: '카페', hour: 15 },
    ],
    '2026-12-31': [{ text: '뮤지컬', hour: 20 }],
  });
});

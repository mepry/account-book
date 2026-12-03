/**
 * 할 일(TODO)·날짜 메모·직접 지정 휴일 쿼리 테스트.
 */
import type { SqlDb } from '../src/db/adapter';
import { getDayHolidays, getDayMemos, setDayHoliday, setDayMemo } from '../src/db/queries';
import { initSchema } from '../src/db/schema';
import { addTodo, deleteTodo, getTodos, getTodosDoneBetween, getTodosDoneOn, searchTodos, setTodoDone, updateTodoText } from '../src/db/todos';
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

test('할 일 추가·체크·해제·수정·삭제', async () => {
  const a = (await addTodo(db, ' 장보기 ', '2026-12-01 09:00'))!;
  const b = (await addTodo(db, '세탁', '2026-12-01 09:01'))!;
  const c = (await addTodo(db, '청소', '2026-12-01 09:02'))!;
  expect(await addTodo(db, '   ', '2026-12-01 09:03')).toBeNull();

  await setTodoDone(db, a, '2026-12-01');
  // 안 한 일 먼저(추가 순), 한 일은 아래
  expect((await getTodos(db, '2026-12')).map((t) => [t.text, t.done_date])).toEqual([
    ['세탁', null],
    ['청소', null],
    ['장보기', '2026-12-01'],
  ]);
  expect((await getTodosDoneOn(db, '2026-12-01')).map((t) => t.id)).toEqual([a]);

  // 해제하면 체크한 날이 NULL이 되고 그날 목록에서도 빠진다
  await setTodoDone(db, a, null);
  expect(await getTodosDoneOn(db, '2026-12-01')).toEqual([]);

  await updateTodoText(db, b, '빨래');
  await updateTodoText(db, b, '  '); // 빈 값은 무시
  await deleteTodo(db, c);
  expect((await getTodos(db, '2026-12')).map((t) => t.text)).toEqual(['장보기', '빨래']);
});

test('그날 체크한 할 일은 누른 순서대로', async () => {
  const a = (await addTodo(db, '첫째', '2026-12-01 09:00'))!;
  const b = (await addTodo(db, '둘째', '2026-12-01 09:01'))!;
  const c = (await addTodo(db, '셋째', '2026-12-01 09:02'))!;
  await setTodoDone(db, c, '2026-12-01', 1000);
  await setTodoDone(db, a, '2026-12-01', 2000);
  await setTodoDone(db, b, '2026-12-01', 3000);
  expect((await getTodosDoneOn(db, '2026-12-01')).map((t) => t.text)).toEqual(['셋째', '첫째', '둘째']);
  // 해제하면 체크 시각도 지워진다
  await setTodoDone(db, a, null);
  expect((await getTodos(db, '2026-12')).find((t) => t.id === a)).toMatchObject({ done_date: null, done_at: null });
});

test('기간 안에 체크한 할 일을 날짜별로 (체크한 순서, 범위 밖·미완료 제외)', async () => {
  const a = (await addTodo(db, '병원', '2026-12-01 09:00'))!;
  const b = (await addTodo(db, '장보기', '2026-12-01 09:01'))!;
  const c = (await addTodo(db, '세탁', '2026-12-01 09:02'))!;
  const d = (await addTodo(db, '다음 달', '2026-12-01 09:03'))!;
  await addTodo(db, '안 한 일', '2026-12-01 09:04');
  await setTodoDone(db, b, '2026-12-03', 1000);
  await setTodoDone(db, a, '2026-12-03', 2000);
  await setTodoDone(db, c, '2026-12-05', 3000);
  await setTodoDone(db, d, '2027-01-02', 4000);
  expect(await getTodosDoneBetween(db, '2026-11-29', '2027-01-01')).toEqual({
    '2026-12-03': ['장보기', '병원'],
    '2026-12-05': ['세탁'],
  });
});

test('할 일 검색: 전체 기간, 대소문자 무시, 최근 달부터, 빈 검색어는 결과 없음', async () => {
  const a = (await addTodo(db, '병원 예약', '2026-11-01 09:00', '2026-11'))!;
  await addTodo(db, '치과 병원', '2026-12-01 09:00', '2026-12');
  const c = (await addTodo(db, '병원비 정산', '2026-12-01 09:01', '2026-12'))!;
  await addTodo(db, 'Gym 등록', '2026-12-01 09:02', '2026-12');
  await addTodo(db, '100% 완료', '2026-12-01 09:03', '2026-12');
  await setTodoDone(db, a, '2026-11-05');
  await setTodoDone(db, c, '2026-12-02');
  expect((await searchTodos(db, ' 병원 ')).map((t) => [t.text, t.done_date])).toEqual([
    ['병원비 정산', '2026-12-02'],
    ['치과 병원', null],
    ['병원 예약', '2026-11-05'],
  ]);
  expect((await searchTodos(db, 'gym')).map((t) => t.text)).toEqual(['Gym 등록']);
  expect((await searchTodos(db, '%')).map((t) => t.text)).toEqual(['100% 완료']);
  expect(await searchTodos(db, '  ')).toEqual([]);
});

test('할 일은 달별로 나뉜다', async () => {
  await addTodo(db, '11월 일', '2026-11-30 09:00', '2026-11');
  await addTodo(db, '12월 일', '2026-11-30 09:01', '2026-12'); // 11월에 12월 할 일을 미리 넣기
  await addTodo(db, '기본은 추가한 달', '2026-12-01 09:00');
  expect((await getTodos(db, '2026-11')).map((t) => t.text)).toEqual(['11월 일']);
  expect((await getTodos(db, '2026-12')).map((t) => t.text)).toEqual(['12월 일', '기본은 추가한 달']);
  expect(await getTodos(db, '2027-01')).toEqual([]);
});

test('예전 todos 표(done_at·ym 없음)에 열을 더하고 기존 할 일은 추가한 달로', async () => {
  await db.exec('DROP TABLE todos');
  await db.exec('CREATE TABLE todos (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, done_date TEXT, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)');
  await db.run("INSERT INTO todos (text, created_at) VALUES ('예전 할 일', '2026-11-20 10:00')");
  await initSchema(db);
  expect((await getTodos(db, '2026-11')).map((t) => t.text)).toEqual(['예전 할 일']);
  const id = (await addTodo(db, '할 일', '2026-12-01 09:00'))!;
  await setTodoDone(db, id, '2026-12-01', 5);
  expect((await getTodosDoneOn(db, '2026-12-01'))[0].done_at).toBe(5);
});

test('날짜 메모: 저장·바꾸기·빈 값이면 지우기', async () => {
  await setDayMemo(db, '2026-12-01', '병원 예약\n10시');
  await setDayMemo(db, '2026-12-02', '첫 메모');
  await setDayMemo(db, '2026-12-02', '바꾼 메모');
  await setDayMemo(db, '2026-12-01', ' \n ');
  expect(await getDayMemos(db, '2026-12-01', '2026-12-31')).toEqual({ '2026-12-02': '바꾼 메모' });
});

test('직접 지정 휴일: 저장·바꾸기·빈 값이면 해제', async () => {
  await setDayHoliday(db, '2026-12-24', '연차');
  await setDayHoliday(db, '2026-12-31', '종무식');
  await setDayHoliday(db, '2026-12-31', null);
  expect(await getDayHolidays(db, '2026-12-01', '2026-12-31')).toEqual({ '2026-12-24': '연차' });
});

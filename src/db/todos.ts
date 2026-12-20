/**
 * 할 일(TODO) 쿼리. 할 일은 달(ym)별로 나뉜다. 체크하면 done_date에 체크한 날을 넣고, 해제하면 NULL로 되돌린다.
 */
import type { SqlDb } from './adapter';

export interface Todo {
  id: number;
  text: string;
  /** 체크한 날 YYYY-MM-DD (NULL = 아직 안 함) */
  done_date: string | null;
  /** 체크한 시각 (ms, 체크한 순서 정렬용) */
  done_at: number | null;
  /** 이 할 일이 속한 달 YYYY-MM */
  ym: string;
  sort: number;
  created_at: string;
}

const COLUMNS = 'id, text, done_date, done_at, ym, sort, created_at';

/**
 * 한 달의 할 일. 안 한 일 먼저(추가 순), 한 일은 아래(최근 체크 순).
 * @param db DB
 * @param ym YYYY-MM
 */
export async function getTodos(db: SqlDb, ym: string): Promise<Todo[]> {
  return db.all<Todo>(
    `SELECT ${COLUMNS} FROM todos WHERE ym = ?
     ORDER BY done_date IS NOT NULL, CASE WHEN done_date IS NULL THEN sort END, done_date DESC, done_at DESC, id`,
    [ym],
  );
}

/**
 * 할 일을 그 달 맨 아래에 추가한다. 공백뿐이면 무시.
 * @param db DB
 * @param text 내용
 * @param createdAt 추가 시각 (YYYY-MM-DD HH:MM)
 * @param ym 넣을 달 YYYY-MM (기본: 추가한 날의 달)
 * @returns 새 id (추가 안 했으면 null)
 */
export async function addTodo(db: SqlDb, text: string, createdAt: string, ym: string = createdAt.slice(0, 7)): Promise<number | null> {
  const value = text.trim();
  if (!value) return null;
  const row = await db.first<{ next: number }>('SELECT COALESCE(MAX(sort), -1) + 1 AS next FROM todos');
  const { lastInsertRowId } = await db.run('INSERT INTO todos (text, sort, created_at, ym) VALUES (?, ?, ?, ?)', [
    value,
    row?.next ?? 0,
    createdAt,
    ym,
  ]);
  return lastInsertRowId;
}

/**
 * 할 일 내용을 바꾼다. 공백뿐이면 바꾸지 않는다.
 * @param db DB
 * @param id 할 일 id
 * @param text 새 내용
 */
export async function updateTodoText(db: SqlDb, id: number, text: string): Promise<void> {
  const value = text.trim();
  if (!value) return;
  await db.run('UPDATE todos SET text = ? WHERE id = ?', [value, id]);
}

/**
 * 체크하거나 해제한다. 체크하면 체크한 시각도 남겨 그날 목록을 누른 순서대로 보여준다.
 * @param db DB
 * @param id 할 일 id
 * @param date 체크한 날 YYYY-MM-DD (null = 해제)
 * @param at 체크한 시각 ms (기본 지금)
 */
export async function setTodoDone(db: SqlDb, id: number, date: string | null, at: number = Date.now()): Promise<void> {
  await db.run('UPDATE todos SET done_date = ?, done_at = ? WHERE id = ?', [date, date ? at : null, id]);
}

/**
 * 할 일을 지운다.
 * @param db DB
 * @param id 할 일 id
 */
export async function deleteTodo(db: SqlDb, id: number): Promise<void> {
  await db.run('DELETE FROM todos WHERE id = ?', [id]);
}

/**
 * 그날 체크한 할 일 (체크한 순서).
 * @param db DB
 * @param date YYYY-MM-DD
 */
export async function getTodosDoneOn(db: SqlDb, date: string): Promise<Todo[]> {
  return db.all<Todo>(`SELECT ${COLUMNS} FROM todos WHERE done_date = ? ORDER BY done_at, id`, [date]);
}

/**
 * 할 일 내용 검색 (전체 기간, 영문 대소문자 무시). 최근 달부터, 같은 달 안에서는 최근 체크 순 → 안 한 일.
 * @param db DB
 * @param query 검색어 (공백뿐이면 빈 목록)
 * @param limit 최대 개수
 */
export async function searchTodos(db: SqlDb, query: string, limit = 300): Promise<Todo[]> {
  const q = query.trim();
  if (!q) return [];
  // LIKE 대신 instr: %·_ 같은 글자도 그대로 찾는다
  return db.all<Todo>(
    `SELECT ${COLUMNS} FROM todos WHERE instr(lower(text), lower(?)) > 0
     ORDER BY ym DESC, done_date IS NULL, done_date DESC, done_at DESC, id DESC LIMIT ?`,
    [q, limit],
  );
}

/** 일정 화면에 1시간짜리로 보여 줄 체크한 할 일 */
export interface DoneTodo {
  id: number;
  text: string;
  /** 체크한 시 0~23 (체크 시각이 없는 예전 기록은 0) */
  hour: number;
  /** 이 할 일이 속한 달 목록 YYYY-MM */
  ym: string;
  /** 체크한 날 YYYY-MM-DD */
  done_date: string;
  /** 체크한 시각 ms (예전 기록은 null) */
  done_at: number | null;
}

/**
 * 체크한 시각(ms)의 로컬 시. 없으면 0.
 * @param doneAt 체크한 시각 ms
 */
export function doneHour(doneAt: number | null): number {
  return doneAt == null ? 0 : new Date(doneAt).getHours();
}

/**
 * 그날 체크한 할 일과 체크한 시 (체크한 순서). 일정 시간 칸용.
 * @param db DB
 * @param date YYYY-MM-DD
 */
export async function getTodosDoneOnWithHour(db: SqlDb, date: string): Promise<DoneTodo[]> {
  const rows = await getTodosDoneOn(db, date);
  return rows.map((t) => ({
    id: t.id,
    text: t.text,
    hour: doneHour(t.done_at),
    ym: t.ym,
    done_date: t.done_date ?? date,
    done_at: t.done_at,
  }));
}

/**
 * 체크한 할 일의 내용·체크한 날·체크한 시를 고친다 (일정 시간 칸에서 수정).
 * 날짜나 시가 바뀔 때만 체크 시각을 그 날짜·시 정각으로 바꾸고, 그대로면 원래 체크 시각(순서)을 둔다.
 * @param db DB
 * @param todo 원래 값 (id·done_date·done_at 사용)
 * @param next 새 내용(공백뿐이면 내용은 그대로)·날짜·시
 */
export async function updateDoneTodo(
  db: SqlDb,
  todo: Pick<DoneTodo, 'id' | 'done_date' | 'done_at'>,
  next: { text: string; date: string; hour: number },
): Promise<void> {
  await updateTodoText(db, todo.id, next.text);
  if (next.date === todo.done_date && next.hour === doneHour(todo.done_at)) return;
  const [y, m, d] = next.date.split('-').map((s) => parseInt(s, 10));
  await setTodoDone(db, todo.id, next.date, new Date(y, m - 1, d, next.hour).getTime());
}

/**
 * 기간 안에 체크한 할 일을 날짜별로 묶는다 (각 날짜 안은 체크한 순서). 일정 달력 칸용.
 * @param db DB
 * @param from 시작일 YYYY-MM-DD (포함)
 * @param to 끝일 YYYY-MM-DD (포함)
 */
export async function getTodosDoneBetween(
  db: SqlDb,
  from: string,
  to: string,
): Promise<Record<string, { text: string; hour: number }[]>> {
  const rows = await db.all<{ done_date: string; text: string; done_at: number | null }>(
    'SELECT done_date, text, done_at FROM todos WHERE done_date BETWEEN ? AND ? ORDER BY done_date, done_at, id',
    [from, to],
  );
  const byDate: Record<string, { text: string; hour: number }[]> = {};
  for (const r of rows) (byDate[r.done_date] ??= []).push({ text: r.text, hour: doneHour(r.done_at) });
  return byDate;
}

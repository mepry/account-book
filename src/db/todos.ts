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

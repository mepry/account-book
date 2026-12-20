/**
 * 시간 투두(일정) 쿼리. 날짜 + 시작 시(0~23) + 시간 수(1시간 단위). 같은 시간에 여러 개 겹칠 수 있다.
 * 시간 없는 할 일은 todos 표 (todos.ts).
 */
import type { SqlDb } from './adapter';

export interface Schedule {
  id: number;
  /** YYYY-MM-DD */
  date: string;
  /** 시작 시 0~23 */
  start_hour: number;
  /** 시간 수 1~24 (start_hour + hours <= 24) */
  hours: number;
  text: string;
  /** 1 = 완료 */
  done: number;
  created_at: string;
}

/** 넣거나 고칠 때 쓰는 값 */
export interface ScheduleInput {
  date: string;
  start_hour: number;
  hours: number;
  text: string;
}

const COLUMNS = 'id, date, start_hour, hours, text, done, created_at';

/**
 * 시작 시와 시간 수를 하루 안으로 맞춘다.
 * @param startHour 시작 시
 * @param hours 시간 수
 */
export function clampHours(startHour: number, hours: number): { start_hour: number; hours: number } {
  const start = Math.min(23, Math.max(0, Math.floor(startHour)));
  return { start_hour: start, hours: Math.min(24 - start, Math.max(1, Math.floor(hours))) };
}

/**
 * 그날 일정 (시작 시각 순).
 * @param db DB
 * @param date YYYY-MM-DD
 */
export async function getSchedulesOn(db: SqlDb, date: string): Promise<Schedule[]> {
  return db.all<Schedule>(`SELECT ${COLUMNS} FROM schedules WHERE date = ? ORDER BY start_hour, id`, [date]);
}

/**
 * 기간 안 일정 내용과 시작 시를 날짜별로 묶는다 (각 날짜 안은 시작 시각 순). 일정 달력 칸용.
 * @param db DB
 * @param from 시작일 YYYY-MM-DD (포함)
 * @param to 끝일 YYYY-MM-DD (포함)
 */
export async function getScheduleTitlesBetween(
  db: SqlDb,
  from: string,
  to: string,
): Promise<Record<string, { text: string; hour: number }[]>> {
  const rows = await db.all<{ date: string; text: string; start_hour: number }>(
    'SELECT date, text, start_hour FROM schedules WHERE date BETWEEN ? AND ? ORDER BY date, start_hour, id',
    [from, to],
  );
  const byDate: Record<string, { text: string; hour: number }[]> = {};
  for (const r of rows) (byDate[r.date] ??= []).push({ text: r.text, hour: r.start_hour });
  return byDate;
}

/**
 * 일정을 추가한다. 내용이 공백뿐이면 무시.
 * @param db DB
 * @param input 날짜·시작 시·시간 수·내용
 * @param createdAt 추가 시각 (YYYY-MM-DD HH:MM)
 * @returns 새 id (추가 안 했으면 null)
 */
export async function addSchedule(db: SqlDb, input: ScheduleInput, createdAt: string): Promise<number | null> {
  const text = input.text.trim();
  if (!text) return null;
  const { start_hour, hours } = clampHours(input.start_hour, input.hours);
  const { lastInsertRowId } = await db.run(
    'INSERT INTO schedules (date, start_hour, hours, text, created_at) VALUES (?, ?, ?, ?, ?)',
    [input.date, start_hour, hours, text, createdAt],
  );
  return lastInsertRowId;
}

/**
 * 일정을 고친다. 내용이 공백뿐이면 바꾸지 않는다.
 * @param db DB
 * @param id 일정 id
 * @param input 새 값
 */
export async function updateSchedule(db: SqlDb, id: number, input: ScheduleInput): Promise<void> {
  const text = input.text.trim();
  if (!text) return;
  const { start_hour, hours } = clampHours(input.start_hour, input.hours);
  await db.run('UPDATE schedules SET date = ?, start_hour = ?, hours = ?, text = ? WHERE id = ?', [
    input.date,
    start_hour,
    hours,
    text,
    id,
  ]);
}

/**
 * 완료 체크를 바꾼다.
 * @param db DB
 * @param id 일정 id
 * @param done 완료 여부
 */
export async function setScheduleDone(db: SqlDb, id: number, done: boolean): Promise<void> {
  await db.run('UPDATE schedules SET done = ? WHERE id = ?', [done ? 1 : 0, id]);
}

/**
 * 일정을 지운다.
 * @param db DB
 * @param id 일정 id
 */
export async function deleteSchedule(db: SqlDb, id: number): Promise<void> {
  await db.run('DELETE FROM schedules WHERE id = ?', [id]);
}

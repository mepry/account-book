/**
 * 대한민국 공휴일 계산 (오프라인, 화면과 무관한 순수 함수).
 * - 양력 고정 공휴일 + 음력 공휴일(설날·부처님오신날·추석) + 대체공휴일 규칙 + 선거일·임시공휴일 목록.
 * - 사용자가 날짜 메모에서 직접 넣은 휴일(day_holidays)은 화면에서 이 결과 위에 덮어쓴다.
 */
import KoreanLunarCalendar from 'korean-lunar-calendar';
import { parseYmd, ymd } from './date';

/** 연도마다 바뀌는 선거일·임시공휴일 (규칙으로 계산할 수 없는 날) */
export const EXTRA_HOLIDAYS: Readonly<Record<string, string>> = {
  '2015-08-14': '임시공휴일',
  '2016-04-13': '국회의원선거',
  '2016-05-06': '임시공휴일',
  '2017-05-09': '대통령선거',
  '2017-10-02': '임시공휴일',
  '2018-06-13': '지방선거',
  '2020-04-15': '국회의원선거',
  '2020-08-17': '임시공휴일',
  '2022-03-09': '대통령선거',
  '2022-06-01': '지방선거',
  '2023-10-02': '임시공휴일',
  '2024-04-10': '국회의원선거',
  '2024-10-01': '임시공휴일',
  '2025-01-27': '임시공휴일',
  '2025-06-03': '대통령선거',
  '2026-06-03': '지방선거',
};

/** 대체공휴일 이름 */
const SUBSTITUTE = '대체공휴일';

/** 대체공휴일 규칙 묶음: 이름 → 적용 시작일 */
const SUBSTITUTE_FROM: Readonly<Record<string, string>> = {
  설날: '2014-01-01',
  추석: '2014-01-01',
  어린이날: '2014-01-01',
  삼일절: '2021-08-04',
  광복절: '2021-08-04',
  개천절: '2021-08-04',
  한글날: '2021-08-04',
  부처님오신날: '2023-05-04',
  성탄절: '2023-05-04',
};

/** 설·추석처럼 토요일은 빼고 일요일·다른 공휴일과 겹칠 때만 대체하는 연휴 */
const LONG_HOLIDAYS = ['설날', '추석'];

/** 같은 연도는 한 번만 계산한다 */
const cache = new Map<number, Record<string, string>>();

/**
 * 음력 날짜를 양력 YYYY-MM-DD로 바꾼다.
 * @param year 음력 연도
 * @param month 음력 월
 * @param day 음력 일
 */
function lunarToSolar(year: number, month: number, day: number): string | null {
  const cal = new KoreanLunarCalendar();
  if (!cal.setLunarDate(year, month, day, false)) return null;
  const s = cal.getSolarCalendar();
  return ymd(s.year, s.month, s.day);
}

/**
 * 날짜에 일 수를 더한다.
 * @param date YYYY-MM-DD
 * @param days 더할 일 수
 */
function addDays(date: string, days: number): string {
  const { year, month, day } = parseYmd(date);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/**
 * 요일 (0 = 일요일).
 * @param date YYYY-MM-DD
 */
function weekdayOf(date: string): number {
  const { year, month, day } = parseYmd(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * 한 해의 공휴일을 계산한다.
 * @param year 연도
 * @returns { 'YYYY-MM-DD': '설날' } (같은 날 여러 개면 '·'로 이어 붙임)
 */
export function getYearHolidays(year: number): Record<string, string> {
  const cached = cache.get(year);
  if (cached) return cached;

  /** 날짜별 공휴일 이름들 */
  const names = new Map<string, string[]>();
  const add = (date: string | null, name: string): void => {
    if (!date) return;
    const list = names.get(date) ?? [];
    if (!list.includes(name)) list.push(name);
    names.set(date, list);
  };

  add(ymd(year, 1, 1), '신정');
  add(ymd(year, 3, 1), '삼일절');
  // 2026년부터 노동절로 이름이 바뀌며 관공서 공휴일이 됨
  add(ymd(year, 5, 1), year >= 2026 ? '노동절' : '근로자의날');
  add(ymd(year, 5, 5), '어린이날');
  add(ymd(year, 6, 6), '현충일');
  // 제헌절은 2008년 공휴일에서 빠졌다가 2026년 다시 공휴일
  if (year < 2008 || year >= 2026) add(ymd(year, 7, 17), '제헌절');
  add(ymd(year, 8, 15), '광복절');
  add(ymd(year, 10, 3), '개천절');
  add(ymd(year, 10, 9), '한글날');
  add(ymd(year, 12, 25), '성탄절');

  // 음력 공휴일. 설날 전날은 음력 전년도 마지막 날이라 설날 양력 하루 전으로 구한다.
  const seollal = lunarToSolar(year, 1, 1);
  const chuseok = lunarToSolar(year, 8, 15);
  /** 설·추석 연휴(3일) */
  const periods: { name: string; days: string[] }[] = [];
  if (seollal) {
    const days = [addDays(seollal, -1), seollal, addDays(seollal, 1)];
    days.forEach((d) => add(d, '설날'));
    periods.push({ name: '설날', days });
  }
  add(lunarToSolar(year, 4, 8), '부처님오신날');
  if (chuseok) {
    const days = [addDays(chuseok, -1), chuseok, addDays(chuseok, 1)];
    days.forEach((d) => add(d, '추석'));
    periods.push({ name: '추석', days });
  }

  for (const [date, name] of Object.entries(EXTRA_HOLIDAYS)) {
    if (date.startsWith(`${year}-`)) add(date, name);
  }

  // 대체공휴일: 겹친 날 수만큼, 연휴(또는 그날) 다음의 첫 평일 비공휴일
  const isOff = (d: string): boolean => names.has(d) || weekdayOf(d) === 0 || weekdayOf(d) === 6;
  /** 대체공휴일을 하나 붙인다 */
  const addSubstitute = (after: string): void => {
    let d = addDays(after, 1);
    while (isOff(d)) d = addDays(d, 1);
    add(d, SUBSTITUTE);
  };
  /** 대체 대상인지 (적용 시작일 이후) */
  const applies = (name: string, date: string): boolean => {
    const from = SUBSTITUTE_FROM[name];
    return from !== undefined && date >= from;
  };

  // 날짜 순서대로 처리해야 앞에서 정한 대체공휴일을 뒤에서 피해 간다
  const triggers: { date: string; after: string }[] = [];
  for (const p of periods) {
    const last = p.days[p.days.length - 1];
    for (const d of p.days) {
      if (!applies(p.name, d)) continue;
      const overlapped = (names.get(d) ?? []).length > 1;
      if (weekdayOf(d) === 0 || overlapped) triggers.push({ date: d, after: last });
    }
  }
  for (const [d, list] of names) {
    for (const name of list) {
      if (LONG_HOLIDAYS.includes(name) || !applies(name, d)) continue;
      const wd = weekdayOf(d);
      // 다른 공휴일과 겹친 경우는 한 날에 한 번만 (설·추석과 겹치면 위에서 이미 처리)
      const overlappedFirst = list.length > 1 && list[0] === name && !list.some((n) => LONG_HOLIDAYS.includes(n));
      if (wd === 0 || wd === 6 || overlappedFirst) triggers.push({ date: d, after: d });
    }
  }
  triggers.sort((a, b) => (a.after === b.after ? a.date.localeCompare(b.date) : a.after.localeCompare(b.after)));
  for (const t of triggers) addSubstitute(t.after);

  const out: Record<string, string> = {};
  for (const [d, list] of [...names].sort(([a], [b]) => a.localeCompare(b))) out[d] = list.join('·');
  cache.set(year, out);
  return out;
}

/**
 * 기간 안의 공휴일.
 * @param from 시작 YYYY-MM-DD
 * @param to 끝 YYYY-MM-DD
 * @returns { 'YYYY-MM-DD': '공휴일 이름' }
 */
export function getHolidays(from: string, to: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (let y = parseYmd(from).year; y <= parseYmd(to).year; y++) {
    for (const [d, name] of Object.entries(getYearHolidays(y))) {
      if (d >= from && d <= to) out[d] = name;
    }
  }
  return out;
}

/**
 * 그날 공휴일 이름 (아니면 null).
 * @param date YYYY-MM-DD
 */
export function holidayName(date: string): string | null {
  return getYearHolidays(parseYmd(date).year)[date] ?? null;
}

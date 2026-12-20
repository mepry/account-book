/**
 * 날짜 꾸밈(이모지·색·메모·휴일) 저장 핸들러. 가계부·일정 화면이 같이 쓰고, 저장하면 모든 달력이 다시 조회한다.
 */
import { setDayColor, setDayHoliday, setDayMark, setDayMemo } from '../db/queries';
import { bumpDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { useDb } from './useDb';

/** DB 작업 후 다시 조회하고, 실패하면 남긴다. */
const run = (task: Promise<unknown>, what: string): void => {
  task.then(bumpDataVersion).catch((e) => log.error(`${what} 실패`, e));
};

/**
 * 날짜 꾸밈 저장 핸들러.
 * @param sheetDate 시트에 열린 날짜 (이모지·색은 이 날짜에 저장)
 */
export function useDayDecor(sheetDate: string | null) {
  const db = useDb();
  return {
    /** 날짜 이모지 (null = 지우기) */
    changeMark: (emoji: string | null): void => {
      if (sheetDate) run(setDayMark(db, sheetDate, emoji), '날짜 이모지 저장');
    },
    /** 날짜 칸 배경색 (null = 지우기) */
    changeColor: (color: string | null): void => {
      if (sheetDate) run(setDayColor(db, sheetDate, color), '날짜 색 저장');
    },
    /** 날짜 메모 (null = 지우기) */
    changeMemo: (date: string, memo: string | null): void => run(setDayMemo(db, date, memo), '날짜 메모 저장'),
    /** 직접 지정 휴일 (null = 해제) */
    changeHoliday: (date: string, name: string | null): void => run(setDayHoliday(db, date, name), '휴일 저장'),
  };
}

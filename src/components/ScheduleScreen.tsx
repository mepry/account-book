/**
 * 일정 화면 (가계부 탭을 다시 누르면 지출 → 수입 → 일정 순서로 전환): 월 달력에
 * 그날 일정(시간 투두)과 체크한 할 일('☑')을 시 순서로 보여준다.
 * 날짜를 누르면 시트에 오전 | 오후 시간 칸이 나오고, 칸을 눌러 그 시간에 할 일을 넣는다.
 * 오른쪽 위 '완료 / 전체'는 그 달 시간 없는 할 일 수이고, 누르면 할 일 목록 화면으로 간다.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { getDailyTotals, getDayColors, getDayHolidays, getDayItems, getDayMarks, getDayMemos, type LedgerItem } from '../db/queries';
import { getScheduleTitlesBetween, getSchedulesOn, type Schedule } from '../db/schedules';
import { getTodos, getTodosDoneBetween, getTodosDoneOnWithHour, type DoneTodo } from '../db/todos';
import { useDayDecor } from '../hooks/useDayDecor';
import { useDb } from '../hooks/useDb';
import { useMonthSwipe } from '../hooks/useMonthSwipe';
import { calendarRange } from '../lib/calendar';
import { useDataVersion } from '../lib/dataVersion';
import { today as todayFn } from '../lib/date';
import { getHolidays } from '../lib/holidays';
import { log } from '../lib/logger';
import { formatNumber } from '../lib/money';
import { mergeDayTitles } from '../lib/schedule';
import { type Theme } from '../theme';
import { useStyles, useTheme } from '../lib/theme';
import { DaySheet } from './DaySheet';
import { MonthCalendar } from './MonthCalendar';
import { shiftYm } from './MonthNav';
import { DatePickerModal } from './Pickers';
import { ScheduleEditModal, type ScheduleTarget } from './ScheduleEditModal';
import { ScheduleGrid } from './ScheduleGrid';
import { TabScreen, TodayButton, TopBar } from './TopBar';

/** 한 달치 화면 데이터 (다 불러온 뒤 한 번에 바꾼다) */
interface MonthView {
  ym: string;
  marks: Record<string, string>;
  colors: Record<string, string>;
  memos: Record<string, string>;
  autoHolidays: Record<string, string>;
  holidays: Record<string, string>;
  /** 날짜별 칸 글자 (일정 + 체크한 할 일, 시 순서) */
  schedules: Record<string, string[]>;
  /** 이 달 시간 없는 할 일: 완료한 수 / 전체 수 */
  todoProgress: { done: number; total: number };
  /** 이번 달 수입 − 지출 (가계부 화면과 같은 값) */
  net: number;
}

/** 날짜 시트 데이터 */
interface SheetData {
  date: string;
  schedules: Schedule[];
  /** 그날 체크한 할 일 (체크한 시) */
  doneTodos: DoneTodo[];
  /** 그날 지출·수입 합계 */
  dayTotals: { expense: number; income: number };
}

/** 거래 금액 합 */
const sumAmount = (items: LedgerItem[]): number => items.reduce((s, i) => s + i.amount, 0);

/** 일별 합계 값의 합 */
const sumValues = (totals: Record<string, number>): number => Object.values(totals).reduce((s, v) => s + v, 0);

/** 상단 아이콘 크기 (가계부 화면과 같게) */
const ICON_SIZE = 28;

/** 지금 시 (0~23) */
const nowHour = (): number => new Date().getHours();

/**
 * 일정 화면.
 */
export function ScheduleScreen() {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const version = useDataVersion();
  const today = todayFn();
  const [ym, setYm] = useState(today.slice(0, 7));
  const [view, setView] = useState<MonthView>({
    ym,
    marks: {},
    colors: {},
    memos: {},
    autoHolidays: {},
    holidays: {},
    schedules: {},
    todoProgress: { done: 0, total: 0 },
    net: 0,
  });
  const [sheetDate, setSheetDate] = useState<string | null>(null);
  const [sheetData, setSheetData] = useState<SheetData | null>(null);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [edit, setEdit] = useState<ScheduleTarget | null>(null);

  useEffect(() => {
    let alive = true;
    const range = calendarRange(ym);
    Promise.all([
      getDayMarks(db, range.from, range.to),
      getDayColors(db, range.from, range.to),
      getDayMemos(db, range.from, range.to),
      getDayHolidays(db, range.from, range.to),
      getScheduleTitlesBetween(db, range.from, range.to),
      getTodosDoneBetween(db, range.from, range.to),
      getTodos(db, ym),
      getDailyTotals(db, 'income', ym),
      getDailyTotals(db, 'expense', ym),
    ])
      .then(([marks, colors, memos, custom, schedules, doneTodos, monthTodos, income, expense]) => {
        if (!alive) return;
        const autoHolidays = getHolidays(range.from, range.to);
        setView({
          ym,
          marks,
          colors,
          memos,
          autoHolidays,
          holidays: { ...autoHolidays, ...custom },
          schedules: mergeDayTitles(schedules, doneTodos),
          todoProgress: { done: monthTodos.filter((t) => t.done_date).length, total: monthTodos.length },
          net: sumValues(income) - sumValues(expense),
        });
      })
      .catch((e) => log.error('일정 달력 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, ym, version]);

  useEffect(() => {
    if (!sheetDate) return;
    let alive = true;
    Promise.all([
      getSchedulesOn(db, sheetDate),
      getTodosDoneOnWithHour(db, sheetDate),
      getDayItems(db, 'expense', sheetDate, { skipInstallmentParts: true }),
      getDayItems(db, 'income', sheetDate, { skipInstallmentParts: true }),
    ])
      .then(([schedules, doneTodos, expense, income]) => {
        if (alive) {
          setSheetData({
            date: sheetDate,
            schedules,
            doneTodos,
            dayTotals: { expense: sumAmount(expense), income: sumAmount(income) },
          });
        }
      })
      .catch((e) => log.error('그날 일정 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, sheetDate, version]);

  const { panHandlers, calendarStyle } = useMonthSwipe(setYm, view.ym);
  const { changeMark, changeColor, changeMemo, changeHoliday } = useDayDecor(sheetDate);

  /** 달력 팝업에서 고른 날짜의 달로 이동하고 그날 시트를 연다. */
  const jumpTo = (date: string): void => {
    setYm(date.slice(0, 7));
    setSheetDate(date);
  };

  const { marks, colors, memos, autoHolidays, holidays, schedules, todoProgress, net } = view;
  const [y, m] = ym.split('-');
  const sheet = sheetData && sheetData.date === sheetDate ? sheetData : null;

  return (
    <TabScreen>
      <TopBar title="일정" titleAccessory={<TodayButton onPress={() => setYm(today.slice(0, 7))} />}>
        <Pressable style={styles.iconButton} hitSlop={8} onPress={() => router.push('/settings')} accessibilityLabel="설정">
          <Ionicons name="settings-outline" size={ICON_SIZE - 2} color={theme.colors.headerText} />
        </Pressable>
        <Pressable
          style={styles.iconButton}
          hitSlop={8}
          onPress={() => setEdit({ mode: 'new', date: today, hour: nowHour() })}
          accessibilityLabel="일정 추가"
        >
          <Ionicons name="add" size={ICON_SIZE + 4} color={theme.colors.headerText} />
        </Pressable>
        <Pressable style={styles.iconButton} hitSlop={8} onPress={() => router.push('/todo-search')} accessibilityLabel="할 일 검색">
          <Ionicons name="search-outline" size={ICON_SIZE - 2} color={theme.colors.headerText} />
        </Pressable>
      </TopBar>

      <View style={styles.body}>
        <View style={styles.controls}>
          <Pressable style={[styles.pill, styles.arrow]} onPress={() => setYm(shiftYm(ym, -1))}>
            <Text style={styles.pillText}>←</Text>
          </Pressable>
          <Pressable style={[styles.pill, { flex: 3 }]} onPress={() => setJumpOpen(true)} accessibilityLabel="날짜 이동">
            <Text style={styles.pillText}>
              {y}년 {parseInt(m, 10)}월
            </Text>
          </Pressable>
          <Pressable style={[styles.pill, styles.arrow]} onPress={() => setYm(shiftYm(ym, 1))}>
            <Text style={styles.pillText}>→</Text>
          </Pressable>
          <Pressable
            style={[styles.pill, { flex: 3 }]}
            onPress={() => router.push({ pathname: '/todos', params: { ym } })}
            accessibilityLabel={`이번 달 할 일 ${todoProgress.total}개 중 ${todoProgress.done}개 완료`}
          >
            <Text style={[styles.pillText, { fontWeight: '700' }]} numberOfLines={1}>
              {todoProgress.done} / {todoProgress.total}
            </Text>
          </Pressable>
        </View>

        {/* 가계부 화면과 같은 줄이라 달력 위치도 같다 */}
        <View style={styles.subRow}>
          <Text style={styles.net}>
            이번 달 수입-지출 :{' '}
            <Text style={{ color: net < 0 ? theme.colors.expense : theme.colors.income }}>
              {net < 0 ? '-' : ''}₩{formatNumber(Math.abs(net))}
            </Text>
          </Text>
        </View>

        <Animated.View {...panHandlers} style={calendarStyle}>
          <MonthCalendar
            ym={view.ym}
            totals={{}}
            marks={marks}
            colors={colors}
            memos={memos}
            holidays={holidays}
            todos={schedules}
            today={today}
            selectedDate={sheetDate}
            onPressDay={setSheetDate}
            onLongPressDay={setSheetDate}
          />
        </Animated.View>
      </View>

      <DaySheet
        date={sheetDate}
        mode="schedule"
        items={[]}
        loading={!sheet}
        onClose={() => setSheetDate(null)}
        onPressItem={() => undefined}
        onAdd={() => undefined}
        onLongPressItem={() => undefined}
        mark={sheetDate ? marks[sheetDate] : undefined}
        onChangeMark={changeMark}
        color={sheetDate ? colors[sheetDate] : undefined}
        onChangeColor={changeColor}
        memo={sheetDate ? memos[sheetDate] : undefined}
        onChangeMemo={changeMemo}
        holiday={sheetDate ? holidays[sheetDate] : undefined}
        autoHoliday={sheetDate ? autoHolidays[sheetDate] : undefined}
        onChangeHoliday={changeHoliday}
        todos={[]}
        dayTotals={sheet?.dayTotals}
      >
        {sheetDate ? (
          <ScheduleGrid
            items={sheet?.schedules ?? []}
            doneTodos={sheet?.doneTodos ?? []}
            onPressTodo={(todo) => setEdit({ mode: 'todo', todo })}
            onPressHour={(hour) => setEdit({ mode: 'new', date: sheetDate, hour })}
            onPressItem={(item) => setEdit({ mode: 'edit', item })}
          />
        ) : null}
      </DaySheet>
      <DatePickerModal
        visible={jumpOpen}
        value={sheetDate ?? (ym === today.slice(0, 7) ? today : `${ym}-01`)}
        onSelect={jumpTo}
        onClose={() => setJumpOpen(false)}
      />
      <ScheduleEditModal target={edit} onClose={() => setEdit(null)} />
    </TabScreen>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    iconButton: { width: ICON_SIZE + 6, height: ICON_SIZE + 6, alignItems: 'center', justifyContent: 'center' },
    body: { flex: 1, backgroundColor: t.colors.bg },
    // 가계부 화면과 같은 컨트롤 줄
    controls: { flexDirection: 'row', gap: 6, padding: 6, paddingTop: 14, backgroundColor: t.colors.bg },
    pill: {
      flex: 1,
      backgroundColor: t.colors.surface,
      borderRadius: t.radius,
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    arrow: { flex: 1 },
    pillText: { fontSize: 17, color: t.colors.text },
    subRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      paddingHorizontal: 12,
      paddingBottom: 8,
      backgroundColor: t.colors.bg,
    },
    net: { fontSize: 14, color: t.colors.text },
  });

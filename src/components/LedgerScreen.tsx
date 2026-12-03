/**
 * 가계부 탭 화면: 월 이동, 이번 달 합계, 제외 포함 토글, 달력, 그날 내역 시트, 입력 폼.
 * 모드가 셋이다: 지출 / 수입 (금액 달력) / 일자 (그날 체크한 TODO 달력, 금액·입력 없음).
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  getDailyTotals,
  getDayColors,
  getDayHolidays,
  getDayItems,
  getDayMarks,
  getDayMemos,
  getMonthInstallments,
  setDayColor,
  setDayHoliday,
  setDayMark,
  setDayMemo,
  setTransactionExcluded,
  type InstallmentItem,
  type LedgerItem,
  type TxType,
} from '../db/queries';
import { getTodos, getTodosDoneBetween, getTodosDoneOn, type Todo } from '../db/todos';
import { useConfirmDelete } from '../hooks/useConfirmDelete';
import { useDb } from '../hooks/useDb';
import { calendarRange } from '../lib/calendar';
import { bumpDataVersion, useDataVersion } from '../lib/dataVersion';
import { elapsedDays, nowTime, today as todayFn } from '../lib/date';
import { getHolidays } from '../lib/holidays';
import type { LedgerMode } from '../lib/ledgerMode';
import { log } from '../lib/logger';
import { formatNumber } from '../lib/money';
import { type Theme } from '../theme';
import { useStyles, useTheme } from '../lib/theme';
import { DaySheet } from './DaySheet';
import { InstallmentSection } from './InstallmentSection';
import { MonthCalendar } from './MonthCalendar';
import { DatePickerModal } from './Pickers';
import { TabScreen, TodayButton, TopBar } from './TopBar';
import { TodoAddModal } from './TodoAddModal';
import { TransactionForm, type FormTarget } from './TransactionForm';

/**
 * YYYY-MM에 개월 수를 더한다.
 */
function shiftYm(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map((s) => parseInt(s, 10));
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

const sum = (r: Record<string, number>): number => Object.values(r).reduce((s, v) => s + v, 0);

/** 손가락을 왼쪽으로 밀 때 이동할 달 수 (+1 = 다음 달). 오른쪽으로 밀면 반대. */
const SWIPE_LEFT_DELTA = +1;
/** 달 이동으로 인정하는 가로 이동 거리(px) */
const SWIPE_MIN_DX = 50;
/** 상단 아이콘 크기 */
const ICON_SIZE = 28;
/** 달 바뀜 애니메이션 시간(ms) */
const MONTH_ANIM_MS = 180;

/** 화면에 그리는 한 달치 데이터. 다 불러온 뒤 한 번에 바꿔서 이전 달 잔상이 섞이지 않게 한다. */
interface MonthView {
  ym: string;
  /** 달력 칸 일별 합계 (제외 항목도 포함해서 항상 보여준다) */
  totals: Record<string, number>;
  /** 상단 이번 달 합계 (할부 제외 일반 건, 제외 항목은 토글에 따라) */
  monthSum: number;
  otherTotal: number;
  marks: Record<string, string>;
  /** 날짜별 칸 배경색 키 */
  colors: Record<string, string>;
  /** 날짜별 메모 */
  memos: Record<string, string>;
  /** 자동 공휴일 이름 */
  autoHolidays: Record<string, string>;
  /** 휴일 이름 (자동 공휴일 위에 직접 지정을 덮어쓴 것) */
  holidays: Record<string, string>;
  /** 이번 달 할부 분할 건 (달력 칸 대신 달력 아래에 따로 보여준다) */
  installments: InstallmentItem[];
  /** 일자 모드: 날짜별 체크한 할 일 (지출·수입 모드에서는 비어 있음) */
  todos: Record<string, string[]>;
  /** 일자 모드: 이번 달 할 일 중 완료한 수 / 전체 수 */
  todoProgress: { done: number; total: number };
}

/** 날짜 시트에 쓰는 그날 데이터 */
interface SheetData {
  date: string;
  /** 이 모드의 거래 (일자 모드에서는 비어 있음) */
  items: LedgerItem[];
  todos: Todo[];
  /** 일자 모드: 그날 지출·수입 합계 (제외 항목 빼고) */
  dayTotals?: { expense: number; income: number };
}

/** 제외 안 한 거래 금액 합 (날짜 시트 헤더 합계와 같은 기준) */
const sumIncluded = (items: LedgerItem[]): number => items.filter((i) => !i.excluded).reduce((s, i) => s + i.amount, 0);

/**
 * 가계부 달력 화면.
 * @param mode 지출 / 수입 / 일자
 */
export function LedgerScreen({ mode }: { mode: LedgerMode }) {
  const isDay = mode === 'day';
  // 일자 모드는 거래를 조회하지 않지만, 폼처럼 타입이 꼭 필요한 곳은 지출로 둔다
  const type: TxType = mode === 'income' ? 'income' : 'expense';
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const version = useDataVersion();
  const today = todayFn();
  const [ym, setYm] = useState(today.slice(0, 7));
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [view, setView] = useState<MonthView>({
    ym,
    totals: {},
    monthSum: 0,
    otherTotal: 0,
    marks: {},
    colors: {},
    memos: {},
    autoHolidays: {},
    holidays: {},
    installments: [],
    todos: {},
    todoProgress: { done: 0, total: 0 },
  });
  const [sheetDate, setSheetDate] = useState<string | null>(null);
  // 내역은 어느 날짜의 것인지 같이 들고 있어야, 다른 날짜를 눌렀을 때 이전 날짜 내역이 잠깐 보이지 않는다
  const [sheetData, setSheetData] = useState<SheetData | null>(null);
  const [form, setForm] = useState<FormTarget | null>(null);
  const [showAverage, setShowAverage] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [installmentsOpen, setInstallmentsOpen] = useState(false);
  /** 일자 모드: 할 일 추가 창 */
  const [todoAddOpen, setTodoAddOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    const other: TxType = type === 'expense' ? 'income' : 'expense';
    const range = calendarRange(ym);
    if (isDay) {
      // 일자 모드: 금액은 안 보고 날짜 꾸밈 + 그날 체크한 할 일만
      Promise.all([
        getDayMarks(db, range.from, range.to),
        getDayColors(db, range.from, range.to),
        getDayMemos(db, range.from, range.to),
        getDayHolidays(db, range.from, range.to),
        getTodosDoneBetween(db, range.from, range.to),
        getTodos(db, ym),
      ])
        .then(([marks, colors, memos, custom, todos, monthTodos]) => {
          if (!alive) return;
          const autoHolidays = getHolidays(range.from, range.to);
          setView({
            ym,
            totals: {},
            monthSum: 0,
            otherTotal: 0,
            marks,
            colors,
            memos,
            autoHolidays,
            holidays: { ...autoHolidays, ...custom },
            installments: [],
            todos,
            todoProgress: { done: monthTodos.filter((t) => t.done_date).length, total: monthTodos.length },
          });
        })
        .catch((e) => log.error('일자 달력 조회 실패', e));
      return () => {
        alive = false;
      };
    }
    Promise.all([
      // 할부 분할 건은 말일 칸에 몰리지 않게 달력에서 빼고 아래 할부금 영역에 따로 보여준다.
      // 달력 칸에는 제외 항목도 보여주고, 상단 합계에서만 뺀다.
      getDailyTotals(db, type, ym, true, { skipInstallmentParts: true }),
      getDailyTotals(db, type, ym, includeExcluded, { skipInstallmentParts: true }),
      getDailyTotals(db, other, ym, includeExcluded),
      getDayMarks(db, range.from, range.to),
      getDayColors(db, range.from, range.to),
      getMonthInstallments(db, type, ym, true),
      getDayMemos(db, range.from, range.to),
      getDayHolidays(db, range.from, range.to),
    ])
      .then(([cells, mine, theirs, marks, colors, installments, memos, custom]) => {
        if (!alive) return;
        const autoHolidays = getHolidays(range.from, range.to);
        setView({
          ym,
          totals: cells,
          monthSum: sum(mine),
          otherTotal: sum(theirs),
          marks,
          colors,
          memos,
          autoHolidays,
          holidays: { ...autoHolidays, ...custom },
          installments,
          todos: {},
          todoProgress: { done: 0, total: 0 },
        });
      })
      .catch((e) => log.error('월 합계 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, type, isDay, ym, includeExcluded, version]);

  useEffect(() => {
    if (!sheetDate) return;
    let alive = true;
    const load: Promise<SheetData> = isDay
      ? Promise.all([
          getDayItems(db, 'expense', sheetDate, { skipInstallmentParts: true }),
          getDayItems(db, 'income', sheetDate, { skipInstallmentParts: true }),
          getTodosDoneOn(db, sheetDate),
        ]).then(([expense, income, todos]) => ({
          date: sheetDate,
          items: [],
          todos,
          dayTotals: { expense: sumIncluded(expense), income: sumIncluded(income) },
        }))
      : Promise.all([getDayItems(db, type, sheetDate, { skipInstallmentParts: true }), getTodosDoneOn(db, sheetDate)]).then(
          ([items, todos]) => ({ date: sheetDate, items, todos }),
        );
    load.then((data) => alive && setSheetData(data)).catch((e) => log.error('일별 내역 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, type, isDay, sheetDate, version]);

  // 달력 가로 스와이프로 달 이동 (세로 스크롤·날짜 탭은 그대로)
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 20 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderTerminationRequest: () => false,
        onPanResponderRelease: (_, g) => {
          if (Math.abs(g.dx) < SWIPE_MIN_DX) return;
          const delta = g.dx < 0 ? SWIPE_LEFT_DELTA : -SWIPE_LEFT_DELTA;
          setYm((cur) => shiftYm(cur, delta));
        },
      }),
    // setYm은 바뀌지 않지만 React Compiler 검사를 위해 명시한다
    [setYm],
  );

  // 달이 바뀌면 달력이 이동 방향으로 살짝 밀려 들어오며 나타난다
  // (그려지기 전에 시작값을 넣어야 새 달이 한 프레임 번쩍이지 않으므로 useLayoutEffect)
  const [opacity] = useState(() => new Animated.Value(1));
  const [shift] = useState(() => new Animated.Value(0));
  const shownYm = useRef(view.ym);
  useLayoutEffect(() => {
    if (shownYm.current === view.ym) return;
    const dir = view.ym > shownYm.current ? 1 : -1;
    shownYm.current = view.ym;
    opacity.setValue(0.4);
    shift.setValue(dir * 28);
    const config = { toValue: 0, duration: MONTH_ANIM_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true };
    Animated.parallel([Animated.timing(opacity, { ...config, toValue: 1 }), Animated.timing(shift, config)]).start();
  }, [view.ym, opacity, shift]);
  const calendarStyle = { opacity, transform: [{ translateX: shift }] };

  // React Compiler가 메모이즈하므로 useCallback 없이 둔다
  const onPressDay = (date: string): void => setSheetDate(date);
  // 일자 모드에는 입력 폼이 없어서 길게 눌러도 시트를 연다
  const onLongPressDay = (date: string): void => (isDay ? setSheetDate(date) : setForm({ mode: 'new', date, time: nowTime() }));

  /** 달력 팝업에서 고른 날짜의 달로 이동하고 그날 내역을 연다. */
  const jumpTo = (date: string): void => {
    setYm(date.slice(0, 7));
    setSheetDate(date);
  };

  const confirmDelete = useConfirmDelete();

  /** 내역 시트에서 통계 제외를 바로 바꾼다. */
  const toggleExcluded = (item: LedgerItem): void => {
    setTransactionExcluded(db, item.edit_id, !item.excluded)
      .then(bumpDataVersion)
      .catch((e) => log.error('제외 설정 실패', e));
  };

  /** 날짜 이모지를 바꾼다. 지출·수입 탭 모두 다시 조회해서 같이 바뀐다. */
  const changeMark = (emoji: string | null): void => {
    if (!sheetDate) return;
    setDayMark(db, sheetDate, emoji)
      .then(bumpDataVersion)
      .catch((e) => log.error('날짜 이모지 저장 실패', e));
  };

  /** 날짜 칸 배경색을 바꾼다. 지출·수입 탭 모두 같이 바뀐다. */
  const changeColor = (color: string | null): void => {
    if (!sheetDate) return;
    setDayColor(db, sheetDate, color)
      .then(bumpDataVersion)
      .catch((e) => log.error('날짜 색 저장 실패', e));
  };

  /** 날짜 메모를 저장한다. 지출·수입 탭 모두 같이 바뀐다. */
  const changeMemo = (date: string, memo: string | null): void => {
    setDayMemo(db, date, memo)
      .then(bumpDataVersion)
      .catch((e) => log.error('날짜 메모 저장 실패', e));
  };

  /** 직접 지정 휴일을 저장한다 (null = 해제). */
  const changeHoliday = (date: string, name: string | null): void => {
    setDayHoliday(db, date, name)
      .then(bumpDataVersion)
      .catch((e) => log.error('휴일 저장 실패', e));
  };

  const { totals, monthSum, otherTotal, marks, colors, memos, autoHolidays, holidays, installments, todos, todoProgress } = view;
  // 이번 달 합계에는 할부금도 포함한다 (달력 칸에서만 뺐음). 제외 항목은 토글을 켰을 때만 더한다.
  const installmentTotal = installments.reduce((s, i) => s + (i.excluded && !includeExcluded ? 0 : i.amount), 0);
  const monthTotal = monthSum + installmentTotal;
  const days = elapsedDays(view.ym, today);
  const [y, m] = ym.split('-');
  const net = type === 'income' ? monthTotal - otherTotal : otherTotal - monthTotal;

  return (
    <TabScreen>
      <TopBar title="가계부" titleAccessory={<TodayButton onPress={() => setYm(today.slice(0, 7))} />}>
        <Pressable style={styles.iconButton} hitSlop={8} onPress={() => router.push('/settings')} accessibilityLabel="설정">
          <Ionicons name="settings-outline" size={ICON_SIZE - 2} color={theme.colors.headerText} />
        </Pressable>
        {/* 일자 모드: + 는 할 일 추가(계획 탭 TODO, 보고 있는 달), 검색은 할 일 검색 */}
        <Pressable
          style={styles.iconButton}
          hitSlop={8}
          onPress={() => (isDay ? setTodoAddOpen(true) : setForm({ mode: 'new', date: today, time: nowTime() }))}
          accessibilityLabel={isDay ? '할 일 추가' : '추가'}
        >
          <Ionicons name="add" size={ICON_SIZE + 4} color={theme.colors.headerText} />
        </Pressable>
        <Pressable
          style={styles.iconButton}
          hitSlop={8}
          onPress={() => (isDay ? router.push('/todo-search') : router.push({ pathname: '/search', params: { type } }))}
          accessibilityLabel={isDay ? '할 일 검색' : '검색'}
        >
          <Ionicons name="search-outline" size={ICON_SIZE - 2} color={theme.colors.headerText} />
        </Pressable>
      </TopBar>

      <ScrollView style={{ backgroundColor: theme.colors.bg }}>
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
          {isDay ? (
            // 이번 달 할 일 (계획 탭 TODO 목록 기준): 완료한 수 / 전체 수
            <View
              style={[styles.pill, { flex: 3 }]}
              accessibilityLabel={`이번 달 할 일 ${todoProgress.total}개 중 ${todoProgress.done}개 완료`}
            >
              <Text style={[styles.pillText, { fontWeight: '700' }]} numberOfLines={1}>
                {todoProgress.done} / {todoProgress.total}
              </Text>
            </View>
          ) : (
            <Pressable
              style={[styles.pill, { flex: 3 }]}
              onPress={() => setShowAverage(!showAverage)}
              accessibilityLabel={showAverage ? '일평균 (탭하면 합계)' : '합계 (탭하면 일평균)'}
            >
              <Text style={[styles.pillText, { fontWeight: '700' }]} numberOfLines={1} adjustsFontSizeToFit>
                {showAverage ? (
                  <>
                    <Text style={styles.pillCaption}>일평균 </Text>
                    {days > 0 ? `₩${formatNumber(Math.round(monthTotal / days))}` : '—'}
                  </>
                ) : (
                  `₩${formatNumber(monthTotal)}`
                )}
              </Text>
            </Pressable>
          )}
        </View>

        {/* 일자 모드에서도 자리는 그대로 두고 안 보이게만 해서, 달력 위치가 지출·수입과 같게 한다 */}
        <View
          style={[styles.subRow, isDay && styles.hidden]}
          pointerEvents={isDay ? 'none' : 'auto'}
          importantForAccessibility={isDay ? 'no-hide-descendants' : 'auto'}
        >
          <Pressable
            style={styles.toggle}
            onPress={() => setIncludeExcluded(!includeExcluded)}
            accessibilityRole="switch"
            accessibilityState={{ checked: includeExcluded }}
          >
            <Text style={styles.toggleText}>{includeExcluded ? '☑' : '☐'} 제외 항목 포함</Text>
          </Pressable>
          <Text style={styles.net}>
            이번 달 수입-지출 :{' '}
            <Text style={{ color: net < 0 ? theme.colors.expense : theme.colors.income }}>
              {net < 0 ? '-' : ''}₩{formatNumber(Math.abs(net))}
            </Text>
          </Text>
        </View>

        <Animated.View {...swipe.panHandlers} style={calendarStyle}>
          <MonthCalendar
            ym={view.ym}
            totals={totals}
            marks={marks}
            colors={colors}
            memos={memos}
            holidays={holidays}
            todos={isDay ? todos : undefined}
            today={today}
            selectedDate={sheetDate}
            onPressDay={onPressDay}
            onLongPressDay={onLongPressDay}
          />
        </Animated.View>

        {isDay ? null : (
          <InstallmentSection
            items={installments}
            open={installmentsOpen}
            onToggle={() => setInstallmentsOpen(!installmentsOpen)}
            onPressItem={(id) => setForm({ mode: 'edit', id })}
          />
        )}
      </ScrollView>

      <DaySheet
        date={form ? null : sheetDate}
        mode={mode}
        items={sheetData && sheetData.date === sheetDate ? sheetData.items : []}
        loading={!sheetData || sheetData.date !== sheetDate}
        onClose={() => setSheetDate(null)}
        onPressItem={(item) => setForm({ mode: 'edit', id: item.edit_id })}
        onAdd={(date) => setForm({ mode: 'new', date, time: nowTime() })}
        onToggleExcluded={toggleExcluded}
        onLongPressItem={(item) => confirmDelete(item.edit_id, item.kind === 'installment_part')}
        mark={sheetDate ? marks[sheetDate] : undefined}
        onChangeMark={changeMark}
        color={sheetDate ? colors[sheetDate] : undefined}
        onChangeColor={changeColor}
        memo={sheetDate ? memos[sheetDate] : undefined}
        onChangeMemo={changeMemo}
        holiday={sheetDate ? holidays[sheetDate] : undefined}
        autoHoliday={sheetDate ? autoHolidays[sheetDate] : undefined}
        onChangeHoliday={changeHoliday}
        todos={sheetData && sheetData.date === sheetDate ? sheetData.todos : []}
        dayTotals={sheetData && sheetData.date === sheetDate ? sheetData.dayTotals : undefined}
      />
      <DatePickerModal
        visible={jumpOpen}
        value={sheetDate ?? (ym === today.slice(0, 7) ? today : `${ym}-01`)}
        onSelect={jumpTo}
        onClose={() => setJumpOpen(false)}
      />
      <TransactionForm type={type} target={form} onClose={() => setForm(null)} />
      <TodoAddModal visible={todoAddOpen} ym={ym} onClose={() => setTodoAddOpen(false)} />
    </TabScreen>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    // 세 아이콘이 같은 크기의 칸 가운데에 오도록 한다
    iconButton: { width: ICON_SIZE + 6, height: ICON_SIZE + 6, alignItems: 'center', justifyContent: 'center' },
    // 상단바 바로 아래가 답답해 보이지 않게 위쪽 여백을 넉넉히 둔다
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
    pillCaption: { fontSize: 13, fontWeight: '400', color: t.colors.subText },
    subRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingBottom: 8,
      backgroundColor: t.colors.bg,
    },
    hidden: { opacity: 0 },
    toggle: { paddingVertical: 4 },
    toggleText: { fontSize: 14, color: t.colors.text },
    net: { fontSize: 14, color: t.colors.text },
  });

/**
 * 월 달력. 칸마다 날짜, 날짜 이모지, 일 합계를 보여준다.
 * todos를 넘기면 '일정' 달력: 합계 자리에 그날 일정 제목 (칸 높이에 들어가는 만큼, 넘치면 마지막 줄에 +n).
 * fill을 켜면 부모 높이를 꽉 채우도록 칸 높이를 늘린다 (일정 화면).
 * 공휴일(자동 + 직접 지정)은 일요일처럼 빨간 숫자, 메모가 있는 날은 칸 오른쪽 위에 빨간 삼각형.
 * 날짜 탭 → onPressDay, 길게 누르기 → onLongPressDay.
 */
import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { buildWeeks } from '../lib/calendar';
import { MAX_MARKS, parseMarks } from '../lib/dayMarks';
import { parseColors } from '../lib/dayColors';
import { formatNumber } from '../lib/money';
import { type Theme, WEEKDAYS } from '../theme';
import { DayColorFill } from './DayColorFill';
import { useStyles, useTheme } from '../lib/theme';

interface Props {
  /** YYYY-MM */
  ym: string;
  totals: Record<string, number>;
  /** 날짜별 이모지 (지출·수입 공용) */
  marks: Record<string, string>;
  /** 날짜별 칸 배경색 키 (지출·수입 공용) */
  colors: Record<string, string>;
  /** 날짜별 메모 (지출·수입 공용) — 있으면 삼각형 표시 */
  memos: Record<string, string>;
  /** 날짜별 휴일 이름 (자동 공휴일 + 직접 지정) */
  holidays: Record<string, string>;
  /** 일정 모드: 날짜별 일정 제목 (넘기면 금액 대신 일정을 보여준다) */
  todos?: Record<string, string[]>;
  /** 부모 높이를 꽉 채운다 (부모가 높이를 정해 줘야 함) */
  fill?: boolean;
  today: string;
  selectedDate: string | null;
  onPressDay: (date: string) => void;
  onLongPressDay: (date: string) => void;
}

/** 기본 날짜 칸 높이 */
export const DEFAULT_CELL_HEIGHT = 78;
/** 날짜 숫자 + 이모지 줄이 차지하는 칸 위쪽 높이 (일정 줄 수 계산용) */
const CELL_TOP = 58;
/** 일정 한 줄 높이 */
const TODO_LINE_HEIGHT = 13;

/** 요일별 글자색 (휴일은 일요일 색) */
const dayColor = (t: Theme, weekday: number, holiday = false): string =>
  weekday === 0 || holiday ? t.colors.sunday : weekday === 6 ? t.colors.saturday : t.colors.text;

function MonthCalendarImpl({
  ym,
  totals,
  marks,
  colors,
  memos,
  holidays,
  todos,
  fill = false,
  today,
  selectedDate,
  onPressDay,
  onLongPressDay,
}: Props) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const weeks = useMemo(() => buildWeeks(ym), [ym]);
  const circle = theme.todayShape === 'circle';
  /** fill일 때 주 줄들이 쓸 수 있는 높이 */
  const [bodyHeight, setBodyHeight] = useState(0);
  // 격자 없는 테마는 칸 위아래 margin 1씩, 격자 테마는 아래 테두리 한 줄을 뺀다
  const rowExtra = theme.calendarGrid ? StyleSheet.hairlineWidth : 2;
  const cellHeight =
    fill && bodyHeight > 0
      ? Math.max(DEFAULT_CELL_HEIGHT, Math.floor(bodyHeight / weeks.length - rowExtra))
      : DEFAULT_CELL_HEIGHT;
  /** 칸에 이름을 보여주는 일정 수 (나머지는 마지막 줄에 +n) */
  const todoLines = Math.max(1, Math.floor((cellHeight - CELL_TOP) / TODO_LINE_HEIGHT));

  return (
    <View style={[styles.wrap, fill && styles.fill]}>
      <View style={[styles.row, styles.headerRow]}>
        {WEEKDAYS.map((w, i) => (
          <Text key={w} style={[styles.weekday, { color: dayColor(theme, i) }]}>
            {w}
          </Text>
        ))}
      </View>

      <View
        style={fill ? styles.fill : null}
        onLayout={fill ? (e) => setBodyHeight(e.nativeEvent.layout.height) : undefined}
      >
        {weeks.map((week) => (
          <View key={week[0].date} style={styles.row}>
            {week.map((c) => {
              const isToday = c.date === today;
              const isSelected = c.date === selectedDate;
              const total = totals[c.date];
              const markList = parseMarks(marks[c.date]);
              const mark = markList.join('');
              const hasColor = parseColors(colors[c.date]).length > 0;
              const showTotal = (c.inMonth && c.date <= today) || total !== undefined;
              const holiday = holidays[c.date];
              const red = c.weekday === 0 || holiday !== undefined;
              const numColor = c.inMonth ? dayColor(theme, c.weekday, holiday !== undefined) : theme.colors.muted;
              const dayTodos = todos?.[c.date] ?? [];
              const summary = todos ? `일정 ${dayTodos.length}개` : `합계 ${total ?? 0}원`;
              // 넘치면 마지막 줄 자리에 +n을 붙인다
              const shown = dayTodos.length > todoLines ? todoLines - 1 : todoLines;
              const more = dayTodos.length - shown;
              return (
                <Pressable
                  key={c.date}
                  style={[
                    styles.dayCell,
                    { height: cellHeight },
                    isToday && !circle && styles.todayCell,
                    isSelected && !(isToday && !circle) && styles.selectedCell,
                    // 날짜 색은 오늘·선택 배경보다 우선 (오늘 테두리는 그대로 남는다). 시트에서 고른 색이 바로 보이게.
                    // 색 조각(DayColorFill)이 칸 배경 대신 보이게 칸 자체 배경은 비운다
                    hasColor ? { backgroundColor: 'transparent' } : null,
                  ]}
                  onPress={() => onPressDay(c.date)}
                  onLongPress={() => onLongPressDay(c.date)}
                  delayLongPress={400}
                  accessibilityLabel={`${c.date}${holiday ? ` ${holiday}` : ''}${mark ? ` ${mark}` : ''}${memos[c.date] ? ' 메모 있음' : ''} ${summary}`}
                >
                  {hasColor ? <DayColorFill value={colors[c.date]} /> : null}
                  {memos[c.date] ? <View style={[styles.memoFlag, !c.inMonth && styles.markOut]} /> : null}
                  <View style={[styles.dayNumWrap, isToday && circle && styles.todayCircle]}>
                    <Text
                      style={[
                        styles.dayNum,
                        { color: numColor },
                        isToday && {
                          color: circle ? theme.colors.onPrimary : theme.colors.today,
                        },
                      ]}
                    >
                      {c.day}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.mark,
                      markList.length >= MAX_MARKS && styles.markSmall,
                      !c.inMonth && styles.markOut,
                    ]}
                    numberOfLines={1}
                  >
                    {mark}
                  </Text>
                  {todos ? (
                    // 일정 이름은 칸 폭만큼 잘리고, 넘치는 개수는 마지막 줄에 +n
                    <View style={[styles.todoBox, !c.inMonth && styles.markOut]}>
                      {dayTodos.slice(0, Math.max(0, shown)).map((text, i) => (
                        <Text key={i} style={styles.todoLine} numberOfLines={1}>
                          {text}
                        </Text>
                      ))}
                      {more > 0 ? <Text style={styles.todoMore}>+{more}</Text> : null}
                    </View>
                  ) : showTotal ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.dayTotal,
                        !c.inMonth && { color: theme.colors.muted },
                        red && c.inMonth && { color: theme.colors.sunday },
                        isToday && { color: theme.colors.today },
                      ]}
                    >
                      {formatNumber(total ?? 0)}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

export const MonthCalendar = memo(MonthCalendarImpl);

const makeStyles = (t: Theme) => {
  const line = t.calendarGrid ? StyleSheet.hairlineWidth : 0;
  const circle = t.todayShape === 'circle';
  return StyleSheet.create({
    // 격자 없는 테마는 칸 사이 여백으로 카드처럼 보이게 한다
    wrap: t.calendarGrid ? {} : { paddingHorizontal: 4, paddingBottom: 6 },
    fill: { flex: 1 },
    row: {
      flexDirection: 'row',
      borderBottomWidth: line,
      borderColor: t.colors.border,
    },
    headerRow: t.calendarGrid
      ? {
          paddingVertical: 8,
          borderTopWidth: 2,
          borderBottomWidth: 2,
          borderColor: t.colors.border,
        }
      : { paddingVertical: 10 },
    weekday: {
      flex: 1,
      textAlign: 'center',
      fontSize: t.calendarGrid ? 14 : 12,
      fontWeight: t.calendarGrid ? '400' : '600',
    },
    dayCell: {
      flex: 1,
      alignItems: 'center',
      paddingTop: circle ? 6 : 8,
      borderRightWidth: line,
      borderColor: t.colors.border,
      borderRadius: t.calendarGrid ? 0 : t.radius - 4,
      margin: t.calendarGrid ? 0 : 1,
      // 둥근 칸에서 메모 삼각형이 모서리 밖으로 삐져나오지 않게
      overflow: 'hidden',
    },
    // dayCell의 borderRightWidth가 borderWidth보다 우선하므로 오른쪽도 명시한다
    todayCell: {
      borderWidth: 2,
      borderRightWidth: 2,
      borderColor: t.colors.today,
      backgroundColor: t.colors.todayBg,
    },
    selectedCell: { backgroundColor: t.colors.surface },
    dayNumWrap: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    todayCircle: { backgroundColor: t.colors.today },
    dayNum: { fontSize: circle ? 15 : 16, fontWeight: '600' },
    // 이모지 칸은 비어 있어도 높이를 차지해서 합계 위치가 흔들리지 않게 한다
    mark: { fontSize: 15, lineHeight: 20, height: 20 },
    // 이모지가 꽉 차면(3개) 칸 폭을 넘지 않게 조금 작게
    markSmall: { fontSize: 12 },
    markOut: { opacity: 0.4 },
    // 메모 표시: 칸 오른쪽 위 빨간 직각삼각형 (테두리 두 변으로 그린다)
    memoFlag: {
      position: 'absolute',
      top: 0,
      right: 0,
      width: 0,
      height: 0,
      borderTopWidth: 10,
      borderLeftWidth: 10,
      borderTopColor: t.colors.sunday,
      borderLeftColor: 'transparent',
    },
    todoBox: {
      alignSelf: 'stretch',
      alignItems: 'center',
      marginTop: 2,
      paddingHorizontal: 2,
    },
    todoLine: {
      fontSize: 11,
      lineHeight: TODO_LINE_HEIGHT,
      color: t.colors.text,
    },
    todoMore: {
      fontSize: 11,
      lineHeight: TODO_LINE_HEIGHT,
      color: t.colors.subText,
      fontWeight: '700',
    },
    dayTotal: {
      marginTop: 2,
      fontSize: 11,
      color: t.colors.text,
      paddingHorizontal: 2,
    },
  });
};

/**
 * 일정 시간 칸: 오전 | 오후 두 열, 열마다 0~11시 12줄 (1시간 = 1줄).
 * 빈 줄을 누르면 그 시간에 일정 추가, 일정 블록을 누르면 수정.
 * 일정은 시간 수만큼 줄을 반투명하게 채우고, 오전→오후로 넘어가면 두 열에 나눠 그린다. 겹치면 나란히 나눈다.
 * 할 일 목록에서 체크한 할 일도 체크한 시각에 1시간짜리 '☑' 블록으로 같이 보여 준다 (누르면 할 일 수정).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Schedule } from '../db/schedules';
import type { DoneTodo } from '../db/todos';
import { withAlpha } from '../lib/color';
import { assignLanes, DONE_TODO_PREFIX, HOURS_PER_HALF, hourLabel, splitByHalf } from '../lib/schedule';
import { type Theme } from '../theme';
import { useStyles } from '../lib/theme';

/** 한 시간 줄 높이 */
const ROW_H = 30;
/** 시간 숫자 칸 폭 */
const LABEL_W = 24;
/** 블록 글자 줄 높이 */
const TEXT_LINE_H = 16;

interface Props {
  items: Schedule[];
  /** 그날 체크한 할 일 (체크한 시에 1시간) */
  doneTodos: DoneTodo[];
  /** 빈 줄 누르기 (0~23시) */
  onPressHour: (hour: number) => void;
  /** 일정 블록 누르기 */
  onPressItem: (item: Schedule) => void;
  /** 체크한 할 일 블록 누르기 (수정 창) */
  onPressTodo: (todo: DoneTodo) => void;
}

/** 칸에 그리는 블록 하나 (일정 또는 체크한 할 일) */
interface Block {
  /** 일정 id, 체크한 할 일은 -(할 일 id) */
  id: number;
  start_hour: number;
  hours: number;
  text: string;
  done: boolean;
  schedule: Schedule | null;
  /** 체크한 할 일 원본 */
  todo: DoneTodo | null;
}

/**
 * 일정 시간 칸.
 */
export function ScheduleGrid({ items, doneTodos, onPressHour, onPressItem, onPressTodo }: Props) {
  const styles = useStyles(makeStyles);
  const blocks: Block[] = [
    ...items.map((s) => ({ id: s.id, start_hour: s.start_hour, hours: s.hours, text: s.text, done: s.done === 1, schedule: s, todo: null })),
    ...doneTodos.map((t) => ({ id: -t.id, start_hour: t.hour, hours: 1, text: DONE_TODO_PREFIX + t.text, done: false, schedule: null, todo: t })),
  ];
  const segments = splitByHalf(blocks);
  return (
    <View style={styles.wrap}>
      {([0, 1] as const).map((half) => (
        <View key={half} style={styles.column}>
          <Text style={styles.columnTitle}>{half === 0 ? '오전' : '오후'}</Text>
          <View style={styles.body}>
            {Array.from({ length: HOURS_PER_HALF }, (_, i) => {
              const hour = half * HOURS_PER_HALF + i;
              return (
                <Pressable
                  key={i}
                  style={styles.row}
                  onPress={() => onPressHour(hour)}
                  android_ripple={{ color: 'rgba(0,0,0,0.08)' }}
                  accessibilityLabel={`${hourLabel(hour)} 일정 추가`}
                >
                  <Text style={styles.hour}>{i}</Text>
                </Pressable>
              );
            })}
            {/* 블록 층: 빈 곳 터치는 아래 줄로 넘긴다 */}
            <View style={styles.blocks} pointerEvents="box-none">
              {assignLanes(segments.filter((s) => s.half === half)).map((s) => {
                const b = s.item;
                const isTodo = b.schedule === null;
                const rows = s.end - s.start;
                return (
                  <Pressable
                    key={`${b.id}-${half}`}
                    style={[
                      styles.block,
                      isTodo ? styles.blockTodo : b.done && styles.blockDone,
                      {
                        top: s.start * ROW_H + 1,
                        height: rows * ROW_H - 2,
                        left: `${(s.lane / s.lanes) * 100}%`,
                        width: `${100 / s.lanes}%`,
                      },
                    ]}
                    onPress={() => (b.schedule ? onPressItem(b.schedule) : b.todo && onPressTodo(b.todo))}
                    accessibilityLabel={
                      isTodo
                        ? `${hourLabel(b.start_hour)} 완료한 할 일 ${b.text.slice(DONE_TODO_PREFIX.length)}`
                        : `${hourLabel(b.start_hour)}부터 ${b.hours}시간 ${b.text}${b.done ? ' 완료' : ''}`
                    }
                  >
                    <Text
                      style={[styles.blockText, b.done && styles.blockTextDone, !s.head && styles.blockTextCont]}
                      numberOfLines={Math.max(1, Math.floor((rows * ROW_H - 6) / TEXT_LINE_H))}
                    >
                      {b.text}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    wrap: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingBottom: 8 },
    column: { flex: 1 },
    columnTitle: { textAlign: 'center', fontSize: 13, fontWeight: '700', color: t.colors.subText, paddingBottom: 4 },
    body: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.colors.border },
    row: {
      height: ROW_H,
      flexDirection: 'row',
      alignItems: 'center',
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
    },
    hour: { width: LABEL_W, textAlign: 'center', fontSize: 12, color: t.colors.subText },
    blocks: { position: 'absolute', top: 0, bottom: 0, left: LABEL_W, right: 0 },
    // 반투명 블록: 칸 줄이 비쳐 보인다
    block: {
      position: 'absolute',
      paddingHorizontal: 4,
      paddingVertical: 2,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: withAlpha(t.colors.primary, 0.7),
      backgroundColor: withAlpha(t.colors.primary, 0.3),
      overflow: 'hidden',
    },
    blockDone: { backgroundColor: withAlpha(t.colors.muted, 0.15), borderColor: t.colors.border, opacity: 0.7 },
    // 체크한 할 일: 점선 테두리로 일정과 구분
    blockTodo: { backgroundColor: withAlpha(t.colors.muted, 0.15), borderColor: t.colors.muted, borderStyle: 'dashed' },
    blockText: { fontSize: 12, lineHeight: TEXT_LINE_H, color: t.colors.text },
    blockTextDone: { color: t.colors.muted, textDecorationLine: 'line-through' },
    blockTextCont: { opacity: 0.7 },
  });

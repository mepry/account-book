/**
 * 할 일 목록 (일정 화면의 '완료 / 전체'에서 열림): 달마다 시간 없는 할 일을 입력하고, 체크로 완료 표시 (오른쪽에 체크한 날).
 * 줄 노트 한 장처럼 화면에 들어가는 만큼만 보여 주고, 넘치면 아래 < 1/3 > 로 페이지를 넘긴다.
 * 안 한 일이 앞, 완료한 일은 맨 뒤.
 * 체크는 바로 되고, 해제는 확인 창에서 "예"를 눌러야 한다. 해제하면 체크한 날이 지워진다.
 * 체크한 할 일은 지출·수입 달력의 그날 시트에도 나온다.
 * 할 일을 누르면 내용 수정, 길게 누르면 삭제 확인.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { addTodo, deleteTodo, getTodos, setTodoDone, updateTodoText, type Todo } from '../db/todos';
import { useDb } from '../hooks/useDb';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { ConfirmDialog } from './ConfirmDialog';
import { bumpDataVersion, useDataVersion } from '../lib/dataVersion';
import { nowTime, today as todayFn } from '../lib/date';
import { log } from '../lib/logger';
import { type Theme } from '../theme';
import { useStyles, useTheme } from '../lib/theme';

/** 노트 한 줄 높이 */
const ROW_H = 48;
/** 페이지 넘김 줄 높이 */
const PAGER_H = 52;
/** 화면이 작아도 한 페이지에 보일 최소 줄 수 */
const MIN_ROWS = 4;

/** 'YYYY-MM-DD' → 'YY.MM.DD' */
const shortDate = (d: string): string => d.slice(2).replace(/-/g, '.');

/**
 * TODO 목록 화면 본문.
 * @param ym 보고 있는 달 YYYY-MM (이 달의 할 일만 보이고, 새 할 일도 이 달에 들어간다)
 * @param header 스크롤 맨 위에 놓을 것 (달 이동)
 */
export function TodoList({ ym, header }: { ym: string; header?: ReactNode }) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const version = useDataVersion();
  // 어느 달 목록인지 같이 들고 있어 달을 바꿀 때 이전 달 목록이 잠깐 보이지 않게 한다
  const [data, setData] = useState<{ ym: string; todos: Todo[] } | null>(null);
  const todos = data && data.ym === ym ? data.todos : [];
  const [input, setInput] = useState('');
  /** 내용을 고치는 중인 할 일 */
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  /** 체크 해제 확인 중인 할 일 */
  const [unchecking, setUnchecking] = useState<Todo | null>(null);

  // 키보드에 가린 수정 칸을 위로 올리기 위한 위치 정보
  const keyboardHeight = useKeyboardHeight();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollY = useRef(0);
  /** 스크롤 화면 높이와 노트의 위쪽 위치 (한 페이지 줄 수 계산용) */
  const [viewportHeight, setViewportHeight] = useState(0);
  const [noteY, setNoteY] = useState(0);
  // 어느 달의 페이지인지 같이 들고 있어 다른 달로 가면 첫 페이지부터 보인다
  const [pageState, setPageState] = useState({ ym, page: 0 });
  const page = pageState.ym === ym ? pageState.page : 0;
  /** 이 달의 페이지를 바꾼다. */
  const setPage = (p: number): void => setPageState({ ym, page: Math.max(0, p) });

  const pageSize = viewportHeight
    ? Math.max(MIN_ROWS, Math.floor((viewportHeight - noteY - PAGER_H - 16) / ROW_H))
    : 10;
  const pageCount = Math.max(1, Math.ceil(todos.length / pageSize));
  // 지우거나 화면이 커져 페이지가 줄면 마지막 페이지로
  const curPage = Math.min(page, pageCount - 1);
  const pageTodos = todos.slice(curPage * pageSize, (curPage + 1) * pageSize);

  const editingId = editing?.id;
  useEffect(() => {
    if (!keyboardHeight || editingId == null) return;
    const index = pageTodos.findIndex((t) => t.id === editingId);
    if (index < 0) return;
    // 키보드 위로 보이는 영역의 아래 끝 (탭바도 키보드에 덮이므로 키보드 높이를 그대로 빼면 조금 넉넉하다)
    const visibleBottom = scrollY.current + viewportHeight - keyboardHeight;
    const rowBottom = noteY + (index + 1) * ROW_H;
    if (rowBottom > visibleBottom) {
      scrollRef.current?.scrollTo({ y: scrollY.current + rowBottom - visibleBottom + 12, animated: true });
    }
    // 수정을 시작하거나 키보드가 뜰 때만 맞춘다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyboardHeight, editingId]);

  useEffect(() => {
    let alive = true;
    getTodos(db, ym)
      .then((list) => alive && setData({ ym, todos: list }))
      .catch((e) => log.error('TODO 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, ym, version]);

  /** DB 작업 후 모든 화면(달력 레이어 포함)을 다시 불러온다. */
  const run = (task: Promise<unknown>, what: string): void => {
    task.then(bumpDataVersion).catch((e) => log.error(`${what} 실패`, e));
  };

  /** 입력한 할 일을 추가한다. */
  const add = (): void => {
    if (!input.trim()) return;
    run(addTodo(db, input, `${todayFn()} ${nowTime()}`, ym), 'TODO 추가');
    setInput('');
    // 새 할 일은 안 한 일의 맨 끝에 들어가므로 그 페이지로 간다
    setPage(Math.floor(todos.filter((t) => !t.done_date).length / pageSize));
  };

  /** 체크는 바로 오늘 날짜로 하고, 해제는 확인 창을 띄운다. */
  const toggle = (t: Todo): void => {
    if (t.done_date) setUnchecking(t);
    else run(setTodoDone(db, t.id, todayFn()), 'TODO 체크');
  };

  /** 확인 창에서 "예": 체크한 날을 지운다. */
  const confirmUncheck = (): void => {
    if (unchecking) run(setTodoDone(db, unchecking.id, null), 'TODO 체크 해제');
    setUnchecking(null);
  };

  /** 고친 내용을 저장한다. */
  const saveEdit = (): void => {
    if (!editing) return;
    run(updateTodoText(db, editing.id, editing.text), 'TODO 수정');
    setEditing(null);
  };

  /** 길게 누르면 삭제 확인 */
  const confirmDelete = (t: Todo): void => {
    Alert.alert('삭제', `"${t.text}"을(를) 삭제할까요?`, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => run(deleteTodo(db, t.id), 'TODO 삭제') },
    ]);
  };

  return (
    <ScrollView
      ref={scrollRef}
      style={{ backgroundColor: theme.colors.bg }}
      // 키보드가 떠 있으면 그만큼 아래 여백을 늘려 맨 아래 할 일도 키보드 위로 올릴 수 있게 한다
      contentContainerStyle={[styles.content, { paddingBottom: 16 + keyboardHeight }]}
      keyboardShouldPersistTaps="handled"
      onLayout={(e) => setViewportHeight(e.nativeEvent.layout.height)}
      onScroll={(e) => (scrollY.current = e.nativeEvent.contentOffset.y)}
      scrollEventThrottle={32}
    >
      {header}
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder="할 일을 입력하세요"
          placeholderTextColor={theme.colors.subText}
          returnKeyType="done"
          onSubmitEditing={add}
          submitBehavior="submit"
        />
        <Pressable style={styles.addButton} onPress={add} accessibilityLabel="할 일 추가">
          <Text style={styles.addText}>추가</Text>
        </Pressable>
      </View>

      {/* 줄 노트 한 장: 빈 줄까지 그려 페이지 높이를 일정하게 한다 */}
      <View style={styles.note} onLayout={(e) => setNoteY(e.nativeEvent.layout.y)}>
        <View style={styles.margin} pointerEvents="none" />
        {Array.from({ length: pageSize }, (_, i) => {
          const t = pageTodos[i];
          if (!t) {
            const showEmpty = i === 0 && data?.ym === ym && todos.length === 0;
            return (
              <View key={`empty-${i}`} style={styles.row}>
                {showEmpty ? <Text style={styles.empty}>할 일이 없습니다</Text> : null}
              </View>
            );
          }
          const done = !!t.done_date;
          const isEditing = editing?.id === t.id;
          return (
            <View key={t.id} style={styles.row}>
              <Pressable
                style={styles.check}
                hitSlop={8}
                onPress={() => toggle(t)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: done }}
                accessibilityLabel={`${t.text} 완료`}
              >
                <Text style={[styles.checkBox, done && styles.checkOn]}>{done ? '☑' : '☐'}</Text>
              </Pressable>
              {isEditing ? (
                <TextInput
                  style={styles.editInput}
                  value={editing.text}
                  onChangeText={(text) => setEditing({ id: t.id, text })}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={saveEdit}
                  onBlur={saveEdit}
                />
              ) : (
                <Pressable
                  style={styles.textWrap}
                  onPress={() => setEditing({ id: t.id, text: t.text })}
                  onLongPress={() => confirmDelete(t)}
                  accessibilityHint="누르면 수정, 길게 누르면 삭제"
                >
                  <Text style={[styles.text, done && styles.textDone]} numberOfLines={1}>
                    {t.text}
                  </Text>
                </Pressable>
              )}
              {t.done_date && !isEditing ? <Text style={styles.checkDate}>{shortDate(t.done_date)}</Text> : null}
            </View>
          );
        })}
      </View>

      {pageCount > 1 ? (
        <View style={styles.pager}>
          <PagerButton icon="chevron-back" disabled={curPage === 0} onPress={() => setPage(curPage - 1)} label="이전 페이지" />
          <Text style={styles.pageText}>
            {curPage + 1} / {pageCount}
          </Text>
          <PagerButton
            icon="chevron-forward"
            disabled={curPage >= pageCount - 1}
            onPress={() => setPage(curPage + 1)}
            label="다음 페이지"
          />
        </View>
      ) : null}
      <ConfirmDialog
        visible={!!unchecking}
        message="체크 해제하시겠습니까?"
        onConfirm={confirmUncheck}
        onCancel={() => setUnchecking(null)}
      />
    </ScrollView>
  );
}

/** 페이지 넘김 < > 버튼 (끝 페이지에서는 흐리게) */
function PagerButton({
  icon,
  disabled,
  onPress,
  label,
}: {
  icon: 'chevron-back' | 'chevron-forward';
  disabled: boolean;
  onPress: () => void;
  label: string;
}) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      style={[styles.pagerButton, disabled && styles.pagerDisabled]}
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityLabel={label}
    >
      <Ionicons name={icon} size={22} color={theme.colors.text} />
    </Pressable>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    content: { paddingBottom: 16 },
    inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10 },
    input: {
      flex: 1,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: t.radius,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 16,
      color: t.colors.text,
    },
    addButton: { paddingHorizontal: 16, paddingVertical: 11, borderRadius: t.radius, backgroundColor: t.colors.primary },
    addText: { fontSize: 15, fontWeight: '700', color: t.colors.onPrimary },
    // 공책 한 장
    note: {
      marginHorizontal: 10,
      borderRadius: t.radius,
      backgroundColor: t.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
      overflow: 'hidden',
    },
    // 공책 왼쪽 여백 세로줄
    margin: { position: 'absolute', top: 0, bottom: 0, left: 44, width: 1, backgroundColor: t.colors.border },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      height: ROW_H,
      paddingRight: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
    },
    empty: { flex: 1, paddingLeft: 56, fontSize: 13, color: t.colors.subText },
    check: { width: 44, alignItems: 'center' },
    checkBox: { fontSize: 22, color: t.colors.muted },
    checkOn: { color: t.colors.primary },
    textWrap: { flex: 1, height: ROW_H, justifyContent: 'center', paddingLeft: 12 },
    text: { fontSize: 16, color: t.colors.text },
    textDone: { color: t.colors.muted, textDecorationLine: 'line-through' },
    editInput: { flex: 1, height: ROW_H - 8, paddingLeft: 12, paddingVertical: 0, fontSize: 16, color: t.colors.text },
    checkDate: { fontSize: 11, color: t.colors.subText, marginLeft: 8 },
    pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 20, height: PAGER_H },
    pagerButton: { padding: 8, borderRadius: t.radius },
    pagerDisabled: { opacity: 0.25 },
    pageText: { fontSize: 15, fontWeight: '600', color: t.colors.text, minWidth: 56, textAlign: 'center' },
  });

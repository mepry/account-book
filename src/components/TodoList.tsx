/**
 * 계획 탭 > TODO: 달마다 할 일을 입력하고, 오른쪽 체크로 완료 표시 (체크 아래에 체크한 날).
 * 체크는 바로 되고, 해제는 확인 창에서 "예"를 눌러야 한다. 해제하면 체크한 날이 지워진다.
 * 체크한 할 일은 지출·수입 달력의 그날 레이어에도 나온다.
 * 할 일을 누르면 내용 수정, 길게 누르면 삭제 확인.
 */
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

/** 'YYYY-MM-DD' → 'YY.MM.DD' */
const shortDate = (d: string): string => d.slice(2).replace(/-/g, '.');

/**
 * TODO 목록 화면 본문.
 * @param ym 보고 있는 달 YYYY-MM (이 달의 할 일만 보이고, 새 할 일도 이 달에 들어간다)
 * @param header 스크롤 맨 위에 놓을 것 (계획 탭 세그먼트·달 이동)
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
  const viewportHeight = useRef(0);
  /** 할 일 id → 스크롤 내용 안에서의 행 위치 */
  const rowLayouts = useRef(new Map<number, { y: number; height: number }>());

  const editingId = editing?.id;
  useEffect(() => {
    if (!keyboardHeight || editingId == null) return;
    const row = rowLayouts.current.get(editingId);
    if (!row) return;
    // 키보드 위로 보이는 영역의 아래 끝 (탭바도 키보드에 덮이므로 키보드 높이를 그대로 빼면 조금 넉넉하다)
    const visibleBottom = scrollY.current + viewportHeight.current - keyboardHeight;
    const rowBottom = row.y + row.height;
    if (rowBottom > visibleBottom) {
      scrollRef.current?.scrollTo({ y: scrollY.current + rowBottom - visibleBottom + 12, animated: true });
    }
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
      contentContainerStyle={[styles.content, { paddingBottom: 24 + keyboardHeight }]}
      keyboardShouldPersistTaps="handled"
      onLayout={(e) => (viewportHeight.current = e.nativeEvent.layout.height)}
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

      {todos.length || !data || data.ym !== ym ? null : (
        <Text style={styles.empty}>이 달의 할 일이 없습니다. 위에 입력해서 추가해 보세요.</Text>
      )}

      {todos.map((t) => {
        const done = !!t.done_date;
        const isEditing = editing?.id === t.id;
        return (
          <View
            key={t.id}
            style={styles.row}
            onLayout={(e) => rowLayouts.current.set(t.id, { y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height })}
          >
            {isEditing ? (
              <TextInput
                style={[styles.input, styles.editInput]}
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
                <Text style={[styles.text, done && styles.textDone]}>{t.text}</Text>
              </Pressable>
            )}
            <Pressable
              style={styles.check}
              hitSlop={10}
              onPress={() => toggle(t)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: done }}
              accessibilityLabel={`${t.text} 완료`}
            >
              <Text style={[styles.checkBox, done && styles.checkOn]}>{done ? '☑' : '☐'}</Text>
              {t.done_date ? <Text style={styles.checkDate}>{shortDate(t.done_date)}</Text> : null}
            </Pressable>
          </View>
        );
      })}
      <ConfirmDialog
        visible={!!unchecking}
        message="체크 해제하시겠습니까?"
        onConfirm={confirmUncheck}
        onCancel={() => setUnchecking(null)}
      />
    </ScrollView>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    content: { paddingBottom: 24 },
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
    empty: { padding: 24, textAlign: 'center', color: t.colors.subText },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 56,
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
    },
    textWrap: { flex: 1, paddingVertical: 8 },
    text: { fontSize: 16, color: t.colors.text },
    textDone: { color: t.colors.muted, textDecorationLine: 'line-through' },
    editInput: { paddingVertical: 6 },
    check: { alignItems: 'center', marginLeft: 12, minWidth: 56 },
    checkBox: { fontSize: 24, color: t.colors.muted },
    checkOn: { color: t.colors.primary },
    checkDate: { fontSize: 11, color: t.colors.subText },
  });

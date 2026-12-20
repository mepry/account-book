/**
 * 일정(시간 투두) 입력·수정 창: 내용, 날짜, 시작 시각, 시간 수(1시간 단위).
 * 수정일 때는 완료 체크와 삭제가 더 있다.
 * 'todo' 모드는 시간 칸의 체크한 할 일(점선 블록) 수정: 내용·체크한 날·시 (1시간 고정), 완료를 끄면 체크 해제.
 */
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  addSchedule,
  clampHours,
  deleteSchedule,
  setScheduleDone,
  updateSchedule,
  type Schedule,
} from '../db/schedules';
import { deleteTodo, setTodoDone, updateDoneTodo, type DoneTodo } from '../db/todos';
import { useDb } from '../hooks/useDb';
import { bumpDataVersion } from '../lib/dataVersion';
import { formatDayHeader, nowTime, today as todayFn } from '../lib/date';
import { log } from '../lib/logger';
import { hourLabel } from '../lib/schedule';
import { type Theme } from '../theme';
import { useStyles, useTheme } from '../lib/theme';
import { ConfirmDialog } from './ConfirmDialog';
import { DatePickerModal, OptionPicker } from './Pickers';

/** 새로 넣기(날짜·시작 시), 일정 고치기, 체크한 할 일 고치기 */
export type ScheduleTarget =
  { mode: 'new'; date: string; hour: number } | { mode: 'edit'; item: Schedule } | { mode: 'todo'; todo: DoneTodo };

interface Props {
  target: ScheduleTarget | null;
  onClose: () => void;
}

/** 시작 시각 선택지 0~23시 */
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({ label: hourLabel(h), value: h }));

/**
 * 일정 입력 창.
 */
export function ScheduleEditModal({ target, onClose }: Props) {
  const styles = useStyles(makeStyles);
  return (
    <Modal visible={target !== null} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.dialog} onPress={() => undefined}>
          {/* 열릴 때마다 새로 그려서 target 기준으로 초기화한다 */}
          {target ? <Body target={target} onClose={onClose} /> : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * 창 내용.
 */
function Body({ target, onClose }: { target: ScheduleTarget; onClose: () => void }) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const editing = target.mode === 'edit' ? target.item : null;
  const todo = target.mode === 'todo' ? target.todo : null;
  const init =
    target.mode === 'new'
      ? { text: '', date: target.date, hour: target.hour, hours: 1, done: false }
      : target.mode === 'edit'
        ? {
            text: target.item.text,
            date: target.item.date,
            hour: target.item.start_hour,
            hours: target.item.hours,
            done: target.item.done === 1,
          }
        : { text: target.todo.text, date: target.todo.done_date, hour: target.todo.hour, hours: 1, done: true };
  const [text, setText] = useState(init.text);
  const [date, setDate] = useState(init.date);
  const [startHour, setStartHour] = useState(init.hour);
  const [hours, setHours] = useState(init.hours);
  const [done, setDone] = useState(init.done);
  const [dateOpen, setDateOpen] = useState(false);
  const [hourOpen, setHourOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const maxHours = 24 - startHour;

  /** DB 작업 후 다시 조회하고 닫는다. */
  const finish = (task: Promise<unknown>, what: string): void => {
    task.then(bumpDataVersion).catch((e) => log.error(`${what} 실패`, e));
    onClose();
  };

  /** 저장 (내용이 비면 무시) */
  const save = (): void => {
    if (!text.trim()) return;
    if (todo) {
      // 완료를 끄면 체크 해제 (일정에서 빠지고 할 일 목록에서 미완료로)
      const task = done
        ? updateDoneTodo(db, todo, { text, date, hour: startHour })
        : updateDoneTodo(db, todo, { text, date: todo.done_date, hour: todo.hour }).then(() =>
            setTodoDone(db, todo.id, null),
          );
      finish(task, '할 일 수정');
      return;
    }
    const input = { date, text, ...clampHours(startHour, hours) };
    if (editing) {
      const task = updateSchedule(db, editing.id, input).then(() =>
        done !== (editing.done === 1) ? setScheduleDone(db, editing.id, done) : undefined,
      );
      finish(task, '일정 수정');
    } else {
      finish(addSchedule(db, input, `${todayFn()} ${nowTime()}`), '일정 추가');
    }
  };

  /** 삭제 확인 창에서 "삭제" */
  const remove = (): void => {
    if (todo) finish(deleteTodo(db, todo.id), '할 일 삭제');
    else if (editing) finish(deleteSchedule(db, editing.id), '일정 삭제');
  };

  /** 시작 시각을 바꾸면 시간 수가 하루를 넘지 않게 줄인다. */
  const pickHour = (h: number): void => {
    setStartHour(h);
    setHours((cur) => Math.min(cur, 24 - h));
  };

  return (
    <>
      <Text style={styles.title}>{todo ? '할 일 수정' : editing ? '일정 수정' : '일정 추가'}</Text>
      <View style={styles.body}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder="할 일을 입력하세요"
          placeholderTextColor={theme.colors.subText}
          autoFocus={target.mode === 'new'}
          returnKeyType="done"
          onSubmitEditing={save}
          submitBehavior="submit"
        />
        <Pressable style={styles.field} onPress={() => setDateOpen(true)} accessibilityLabel="날짜 고르기">
          <Text style={styles.fieldLabel}>날짜</Text>
          <Text style={styles.fieldValue}>{formatDayHeader(date)}</Text>
        </Pressable>
        <Pressable style={styles.field} onPress={() => setHourOpen(true)} accessibilityLabel="시작 시각 고르기">
          <Text style={styles.fieldLabel}>{todo ? '시각' : '시작'}</Text>
          <Text style={styles.fieldValue}>{hourLabel(startHour)}</Text>
        </Pressable>
        {/* 체크한 할 일은 1시간 고정 */}
        {todo ? null : (
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>시간</Text>
            <View style={styles.stepper}>
              <Pressable
                style={[styles.stepButton, hours <= 1 && styles.disabled]}
                disabled={hours <= 1}
                onPress={() => setHours(hours - 1)}
                hitSlop={6}
                accessibilityLabel="한 시간 줄이기"
              >
                <Text style={styles.stepText}>−</Text>
              </Pressable>
              <Text style={styles.fieldValue}>
                {hours}시간 <Text style={styles.until}>~ {hourLabel(startHour + hours)}</Text>
              </Text>
              <Pressable
                style={[styles.stepButton, hours >= maxHours && styles.disabled]}
                disabled={hours >= maxHours}
                onPress={() => setHours(hours + 1)}
                hitSlop={6}
                accessibilityLabel="한 시간 늘리기"
              >
                <Text style={styles.stepText}>+</Text>
              </Pressable>
            </View>
          </View>
        )}
        {editing || todo ? (
          <Pressable
            style={styles.field}
            onPress={() => setDone(!done)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: done }}
          >
            <Text style={styles.fieldLabel}>완료</Text>
            <Text style={[styles.check, done && styles.checkOn]}>{done ? '☑' : '☐'}</Text>
          </Pressable>
        ) : null}
        <View style={styles.actions}>
          {editing || todo ? (
            <Pressable style={[styles.button, styles.cancel]} onPress={() => setConfirmDelete(true)}>
              <Text style={[styles.cancelText, { color: theme.colors.expense }]}>삭제</Text>
            </Pressable>
          ) : null}
          <Pressable style={[styles.button, styles.cancel]} onPress={onClose}>
            <Text style={styles.cancelText}>취소</Text>
          </Pressable>
          <Pressable style={[styles.button, styles.saveButton, !text.trim() && styles.disabled]} onPress={save}>
            <Text style={styles.saveText}>{target.mode === 'new' ? '추가' : '저장'}</Text>
          </Pressable>
        </View>
      </View>
      <DatePickerModal visible={dateOpen} value={date} onSelect={setDate} onClose={() => setDateOpen(false)} />
      <OptionPicker
        visible={hourOpen}
        title={todo ? '시각' : '시작 시각'}
        options={HOUR_OPTIONS}
        selected={startHour}
        onSelect={pickHour}
        onClose={() => setHourOpen(false)}
      />
      <ConfirmDialog
        visible={confirmDelete}
        message="삭제하시겠습니까?"
        confirmText="삭제"
        cancelText="취소"
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 24 },
    dialog: { backgroundColor: t.colors.bg, borderRadius: t.radius, overflow: 'hidden' },
    title: {
      backgroundColor: t.colors.header,
      color: t.colors.headerText,
      fontSize: 18,
      fontWeight: '700',
      padding: 16,
    },
    body: { padding: 16, gap: 10 },
    input: {
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 10,
      fontSize: 16,
      color: t.colors.text,
    },
    field: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 44,
      paddingHorizontal: 4,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
    },
    fieldLabel: { fontSize: 15, color: t.colors.subText },
    fieldValue: { fontSize: 16, color: t.colors.text },
    until: { fontSize: 13, color: t.colors.subText },
    stepper: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    stepButton: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.colors.surface,
    },
    stepText: { fontSize: 20, color: t.colors.text },
    check: { fontSize: 22, color: t.colors.muted },
    checkOn: { color: t.colors.primary },
    actions: { flexDirection: 'row', gap: 8, marginTop: 6 },
    button: { flex: 1, paddingVertical: 12, borderRadius: t.radius, alignItems: 'center' },
    cancel: { backgroundColor: t.colors.surface },
    cancelText: { fontSize: 15, color: t.colors.text },
    saveButton: { backgroundColor: t.colors.primary },
    saveText: { fontSize: 15, fontWeight: '700', color: t.colors.onPrimary },
    disabled: { opacity: 0.4 },
  });

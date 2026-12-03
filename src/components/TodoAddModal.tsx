/**
 * 가계부 탭 '일자' 모드의 + 버튼: 할 일을 입력해 계획 탭 TODO(보고 있는 달)에 추가한다.
 */
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { addTodo } from '../db/todos';
import { useDb } from '../hooks/useDb';
import { bumpDataVersion } from '../lib/dataVersion';
import { nowTime, today as todayFn } from '../lib/date';
import { log } from '../lib/logger';
import { type Theme } from '../theme';
import { useStyles, useTheme } from '../lib/theme';

interface Props {
  visible: boolean;
  /** 할 일을 넣을 달 YYYY-MM */
  ym: string;
  onClose: () => void;
}

/**
 * 할 일 추가 창.
 */
export function TodoAddModal({ visible, ym, onClose }: Props) {
  const styles = useStyles(makeStyles);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.dialog} onPress={() => undefined}>
          {/* 열릴 때마다 새로 그려서 입력칸을 비운다 */}
          {visible ? <Body ym={ym} onClose={onClose} /> : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * 창 내용: 입력칸 + 취소/추가.
 */
function Body({ ym, onClose }: Omit<Props, 'visible'>) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const [text, setText] = useState('');
  const [y, m] = ym.split('-');

  /** 입력한 할 일을 그 달 목록 맨 아래에 넣고 닫는다. */
  const add = (): void => {
    if (!text.trim()) return;
    addTodo(db, text, `${todayFn()} ${nowTime()}`, ym)
      .then(bumpDataVersion)
      .catch((e) => log.error('TODO 추가 실패', e));
    onClose();
  };

  return (
    <>
      <Text style={styles.title}>
        {y}년 {parseInt(m, 10)}월 할 일 추가
      </Text>
      <View style={styles.body}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder="할 일을 입력하세요"
          placeholderTextColor={theme.colors.subText}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={add}
          submitBehavior="submit"
        />
        <View style={styles.actions}>
          <Pressable style={[styles.button, styles.cancel]} onPress={onClose}>
            <Text style={styles.cancelText}>취소</Text>
          </Pressable>
          <Pressable style={[styles.button, styles.addButton, !text.trim() && styles.disabled]} onPress={add}>
            <Text style={styles.addText}>추가</Text>
          </Pressable>
        </View>
      </View>
    </>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 24 },
    dialog: { backgroundColor: t.colors.bg, borderRadius: t.radius, overflow: 'hidden' },
    title: { backgroundColor: t.colors.header, color: t.colors.headerText, fontSize: 18, fontWeight: '700', padding: 16 },
    body: { padding: 16, gap: 12 },
    input: {
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 10,
      fontSize: 16,
      color: t.colors.text,
    },
    actions: { flexDirection: 'row', gap: 8 },
    button: { flex: 1, paddingVertical: 12, borderRadius: t.radius, alignItems: 'center' },
    cancel: { backgroundColor: t.colors.surface },
    cancelText: { fontSize: 15, color: t.colors.text },
    addButton: { backgroundColor: t.colors.primary },
    addText: { fontSize: 15, fontWeight: '700', color: t.colors.onPrimary },
    disabled: { opacity: 0.5 },
  });

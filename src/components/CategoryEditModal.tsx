/**
 * 설정 화면 카테고리 추가·이름 바꾸기·삭제 레이어.
 * 삭제할 때 그 카테고리(대분류면 하위 소분류 포함)로 입력된 거래가 있으면, 거래를 옮길 카테고리(또는 미분류)를 고른 뒤 확인받는다.
 */
import { useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  addCategory,
  countCategoryUsage,
  deleteCategory,
  getCategories,
  renameCategory,
  type Category,
  type TxType,
} from '../db/queries';
import { CategoryTreePicker } from './CategoryTreePicker';
import { useDb } from '../hooks/useDb';
import { bumpDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { formatNumber } from '../lib/money';
import { type Theme } from '../theme';
import { useStyles, useTheme } from '../lib/theme';

export type CategoryEditTarget =
  | { mode: 'add'; type: TxType; parent: Category | null }
  | { mode: 'edit'; category: Category; parent: Category | null; childCount: number };

interface Props {
  target: CategoryEditTarget | null;
  onClose: () => void;
}

/**
 * 카테고리 편집 모달.
 */
export function CategoryEditModal({ target, onClose }: Props) {
  const styles = useStyles(makeStyles);
  return (
    <Modal visible={target !== null} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.dialog} onPress={() => undefined}>
          {/* 열릴 때마다 새로 그려서 대상 이름으로 초기화한다 */}
          {target ? <Body target={target} onClose={onClose} /> : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * 모달 내용: 이름 입력 + 저장/삭제.
 */
function Body({ target, onClose }: { target: CategoryEditTarget; onClose: () => void }) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const [name, setName] = useState(target.mode === 'edit' ? target.category.name : '');
  const [error, setError] = useState<string | null>(null);
  /** 삭제할 카테고리의 거래를 옮길 곳 고르기 (열려 있을 때만 값이 있음) */
  const [moveFrom, setMoveFrom] = useState<{ used: number; categories: Category[] } | null>(null);

  const title =
    target.mode === 'add'
      ? target.parent
        ? `'${target.parent.name}'에 소분류 추가`
        : '대분류 추가'
      : target.parent
        ? `소분류 수정 (${target.parent.name})`
        : '대분류 수정';

  /** 저장 (추가 또는 이름 바꾸기). 이름이 비었거나 겹치면 안내만 하고 닫지 않는다. */
  const save = async (): Promise<void> => {
    try {
      if (target.mode === 'add') await addCategory(db, target.type, name, target.parent?.id ?? null);
      else await renameCategory(db, target.category.id, name);
      bumpDataVersion();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** 삭제를 실행하고 닫는다. */
  const runDelete = (id: number, moveToId: number | null): void => {
    deleteCategory(db, id, moveToId)
      .then(() => {
        bumpDataVersion();
        onClose();
      })
      .catch((e) => {
        log.error('카테고리 삭제 실패', e);
        setError(e instanceof Error ? e.message : String(e));
      });
  };

  /** 쓰인 거래가 없으면 바로 확인받고, 있으면 옮길 카테고리부터 고르게 한다. */
  const remove = async (): Promise<void> => {
    if (target.mode !== 'edit') return;
    const { category, childCount } = target;
    try {
      const used = await countCategoryUsage(db, category.id);
      if (used > 0) {
        setMoveFrom({ used, categories: await getCategories(db, category.type) });
        return;
      }
      Alert.alert(`'${category.name}' 삭제`, childCount > 0 ? `하위 소분류 ${childCount}개도 같이 삭제됩니다.` : undefined, [
        { text: '취소', style: 'cancel' },
        { text: '삭제', style: 'destructive', onPress: () => runDelete(category.id, null) },
      ]);
    } catch (e) {
      log.error('카테고리 사용 건수 조회 실패', e);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** 옮길 곳을 고르면 최종 확인 후 삭제한다. */
  const confirmMove = (moveToId: number | null): void => {
    if (target.mode !== 'edit' || !moveFrom) return;
    const { category, childCount } = target;
    const to = moveToId !== null ? moveFrom.categories.find((c) => c.id === moveToId) : undefined;
    const toParent = to?.parent_id != null ? moveFrom.categories.find((c) => c.id === to.parent_id) : undefined;
    const toName = to ? `${toParent ? `${toParent.name} > ` : ''}${to.name}` : '미분류';
    const lines = [
      childCount > 0 ? `하위 소분류 ${childCount}개도 같이 삭제됩니다.` : null,
      `내역 ${formatNumber(moveFrom.used)}건을 '${toName}'(으)로 옮깁니다.`,
    ].filter(Boolean);
    Alert.alert(`'${category.name}' 삭제`, lines.join('\n'), [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => runDelete(category.id, moveToId) },
    ]);
  };

  return (
    <>
      <Text style={styles.title}>{title}</Text>
      <View style={styles.body}>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={(t) => {
            setName(t);
            setError(null);
          }}
          placeholder="카테고리 이름"
          placeholderTextColor={theme.colors.subText}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={() => void save()}
        />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <View style={styles.actions}>
          {target.mode === 'edit' ? (
            <Pressable style={[styles.button, styles.danger]} onPress={() => void remove()}>
              <Text style={styles.dangerText}>삭제</Text>
            </Pressable>
          ) : null}
          <Pressable style={[styles.button, styles.cancel]} onPress={onClose}>
            <Text style={styles.cancelText}>취소</Text>
          </Pressable>
          <Pressable style={[styles.button, styles.save]} onPress={() => void save()}>
            <Text style={styles.saveText}>저장</Text>
          </Pressable>
        </View>
      </View>
      {target.mode === 'edit' && moveFrom ? (
        <CategoryTreePicker
          visible
          title={`'${target.category.name}' 내역 ${formatNumber(moveFrom.used)}건 옮길 곳`}
          categories={moveFrom.categories}
          selected={target.parent?.id ?? null}
          allLabel="미분류"
          disabledIds={moveFrom.categories
            .filter((c) => c.id === target.category.id || c.parent_id === target.category.id)
            .map((c) => c.id)}
          onSelect={confirmMove}
          onClose={() => setMoveFrom(null)}
        />
      ) : null}
    </>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 24 },
    dialog: { backgroundColor: t.colors.bg, borderRadius: t.radius, overflow: 'hidden' },
    title: { backgroundColor: t.colors.header, color: t.colors.headerText, fontSize: 18, fontWeight: '700', padding: 16 },
    body: { padding: 16, gap: 8 },
    input: {
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 10,
      fontSize: 16,
      color: t.colors.text,
    },
    error: { fontSize: 13, color: t.colors.danger },
    actions: { flexDirection: 'row', gap: 8, marginTop: 8 },
    button: { flex: 1, paddingVertical: 12, borderRadius: t.radius, alignItems: 'center' },
    danger: { backgroundColor: t.colors.danger },
    dangerText: { fontSize: 15, fontWeight: '700', color: t.colors.onDanger },
    cancel: { backgroundColor: t.colors.surface },
    cancelText: { fontSize: 15, color: t.colors.text },
    save: { backgroundColor: t.colors.primary },
    saveText: { fontSize: 15, fontWeight: '700', color: t.colors.onPrimary },
  });

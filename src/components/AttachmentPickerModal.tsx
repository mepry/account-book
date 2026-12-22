/**
 * 보관함에서 고르기: 보관함 화면(종류·검색·격자)을 선택 모드로 띄우고, 누른 순서대로 여러 장 고른다.
 */
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStyles } from '../lib/theme';
import { type Theme } from '../theme';
import { ArchiveView } from './ArchiveView';
import { TOP_BAR_HEIGHT } from './TopBar';

interface Props {
  visible: boolean;
  /** 처음부터 선택돼 있을 첨부 (이미 붙은 것) */
  initial: readonly number[];
  onClose: () => void;
  /**
   * 확인.
   * @param ids 고른 첨부 id (고른 순서)
   */
  onConfirm: (ids: number[]) => void;
}

/**
 * 보관함 선택 창.
 */
export function AttachmentPickerModal({ visible, initial, onClose, onConfirm }: Props) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      {/* 열릴 때마다 새로 그려서 initial 기준으로 시작한다 */}
      {visible ? <PickerBody initial={initial} onClose={onClose} onConfirm={onConfirm} /> : null}
    </Modal>
  );
}

/**
 * 선택 창 내용.
 */
function PickerBody({ initial, onClose, onConfirm }: Omit<Props, 'visible'>) {
  const styles = useStyles(makeStyles);
  const { top } = useSafeAreaInsets();
  const [selected, setSelected] = useState<number[]>([...initial]);

  return (
    <View style={styles.screen}>
      <View style={[styles.bar, { marginTop: top }]}>
        <Pressable hitSlop={8} onPress={onClose} accessibilityRole="button">
          <Text style={styles.barButton}>취소</Text>
        </Pressable>
        <Text style={styles.title}>보관함</Text>
        <Pressable hitSlop={8} onPress={() => onConfirm(selected)} accessibilityRole="button">
          <Text style={[styles.barButton, styles.confirm]}>확인 {selected.length}</Text>
        </Pressable>
      </View>
      <ArchiveView
        selected={selected}
        onPressItem={(a) => setSelected((cur) => (cur.includes(a.id) ? cur.filter((x) => x !== a.id) : [...cur, a.id]))}
      />
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.colors.header },
    bar: { height: TOP_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, gap: 14 },
    title: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '700', color: t.colors.headerText },
    barButton: { fontSize: 16, color: t.colors.headerText },
    confirm: { fontWeight: '700' },
  });

/**
 * 테마에 맞춘 예/아니오 확인 창 (시스템 Alert 대신).
 * 바깥을 누르거나 뒤로 가기를 누르면 "아니오"와 같다.
 */
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { type Theme } from '../theme';
import { useStyles } from '../lib/theme';

interface Props {
  visible: boolean;
  /** 물어볼 말 */
  message: string;
  /** 확인 버튼 글자 (기본 '예') */
  confirmText?: string;
  /** 취소 버튼 글자 (기본 '아니오') */
  cancelText?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * 확인 창.
 */
export function ConfirmDialog({ visible, message, confirmText = '예', cancelText = '아니오', onConfirm, onCancel }: Props) {
  const styles = useStyles(makeStyles);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <Pressable style={styles.backdrop} onPress={onCancel}>
        <Pressable style={styles.dialog} onPress={() => undefined}>
          <Text style={styles.message}>{message}</Text>
          <View style={styles.actions}>
            <Pressable style={[styles.button, styles.cancel]} onPress={onCancel}>
              <Text style={styles.cancelText}>{cancelText}</Text>
            </Pressable>
            <Pressable style={[styles.button, styles.confirm]} onPress={onConfirm}>
              <Text style={styles.confirmText}>{confirmText}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 32 },
    dialog: { backgroundColor: t.colors.bg, borderRadius: t.radius, padding: 20, gap: 20 },
    message: { fontSize: 16, color: t.colors.text, textAlign: 'center' },
    actions: { flexDirection: 'row', gap: 8 },
    button: { flex: 1, paddingVertical: 12, borderRadius: t.radius, alignItems: 'center' },
    cancel: { backgroundColor: t.colors.surface },
    cancelText: { fontSize: 15, color: t.colors.text },
    confirm: { backgroundColor: t.colors.primary },
    confirmText: { fontSize: 15, fontWeight: '700', color: t.colors.onPrimary },
  });

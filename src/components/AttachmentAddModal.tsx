/**
 * 이미지 가져올 곳 선택 창: 갤러리(여러 장) / 카메라 / 파일 (+ 보관함에서 선택, 선택).
 * 고른 이미지는 보관함에 저장하고, 새로 저장한 것과 이미 있던 것의 id를 onAdded로 넘긴다.
 */
import { useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useDb } from '../hooks/useDb';
import { importImages, pickImages, type ImageSource, type ImportResult } from '../lib/attachmentFiles';
import { bumpDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { useStyles, useTheme } from '../lib/theme';
import { type Theme } from '../theme';

const SOURCES: { value: ImageSource; label: string }[] = [
  { value: 'gallery', label: '갤러리' },
  { value: 'camera', label: '카메라' },
  { value: 'file', label: '파일' },
];

interface Props {
  visible: boolean;
  onClose: () => void;
  /** 새로 저장한 이미지의 문서 날짜 (기본: 오늘) */
  docDate?: string;
  /**
   * 저장이 끝나면 (창은 이미 닫힌 뒤).
   * @param ids 새로 저장한 것 + 이미 있던 것 (고른 순서)
   * @param result 자세한 결과
   */
  onAdded: (ids: number[], result: ImportResult) => void;
  /** 있으면 "보관함에서 선택" 항목을 보여주고, 누르면 창을 닫고 부른다 */
  onPickArchive?: () => void;
}

/**
 * 가져올 곳 선택 창.
 */
export function AttachmentAddModal({ visible, onClose, docDate, onAdded, onPickArchive }: Props) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);

  /**
   * 고른 곳에서 이미지를 가져와 저장한다.
   * @param source 가져올 곳
   */
  const add = async (source: ImageSource): Promise<void> => {
    try {
      const picked = await pickImages(source);
      if (!picked.length) return;
      setBusy({ done: 0, total: picked.length });
      const r = await importImages(db, picked, { docDate, onProgress: (done) => setBusy({ done, total: picked.length }) });
      bumpDataVersion();
      setBusy(null);
      onClose();
      if (r.failed) Alert.alert('이미지 추가', `저장 ${r.added.length + r.duplicates.length} · 실패 ${r.failed}`);
      onAdded([...r.added, ...r.duplicates], r);
    } catch (e) {
      log.error('이미지 추가 실패', e);
      setBusy(null);
      Alert.alert('이미지 추가 실패', e instanceof Error ? e.message : String(e));
    }
  };

  /** 닫기 (저장 중에는 막음) */
  const close = (): void => {
    if (!busy) onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close}>
        <Pressable style={styles.dialog} onPress={() => undefined}>
          {busy ? (
            <View style={styles.busy}>
              <ActivityIndicator color={theme.colors.primary} />
              <Text style={styles.busyText}>
                {busy.done} / {busy.total}
              </Text>
            </View>
          ) : (
            <>
              {SOURCES.map((s) => (
                <Pressable key={s.value} style={styles.row} onPress={() => void add(s.value)} accessibilityRole="button">
                  <Text style={styles.rowText}>{s.label}</Text>
                </Pressable>
              ))}
              {onPickArchive ? (
                <Pressable
                  style={styles.row}
                  onPress={() => {
                    onClose();
                    onPickArchive();
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.rowText}>보관함에서 선택</Text>
                </Pressable>
              ) : null}
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 40 },
    dialog: { backgroundColor: t.colors.bg, borderRadius: t.radius, paddingVertical: 6 },
    row: { paddingVertical: 15, paddingHorizontal: 20 },
    rowText: { fontSize: 16, color: t.colors.text },
    busy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 20 },
    busyText: { fontSize: 15, color: t.colors.text },
  });

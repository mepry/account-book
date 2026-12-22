/**
 * 첨부 썸네일 가로 줄 (입력 폼·날짜 시트). 끝에 + 버튼(선택).
 */
import { Image } from 'expo-image';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import type { Attachment } from '../db/attachments';
import { attachmentUri } from '../lib/attachmentFiles';
import { useStyles } from '../lib/theme';
import { type Theme } from '../theme';

/** 썸네일 한 변 */
export const STRIP_SIZE = 64;

interface Props {
  items: readonly Attachment[];
  onPress: (a: Attachment) => void;
  onLongPress?: (a: Attachment) => void;
  /** 있으면 끝에 + 버튼 */
  onAdd?: () => void;
}

/**
 * 썸네일 줄.
 */
export function AttachmentStrip({ items, onPress, onLongPress, onAdd }: Props) {
  const styles = useStyles(makeStyles);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} keyboardShouldPersistTaps="handled">
      {items.map((a) => (
        <Pressable
          key={a.id}
          onPress={() => onPress(a)}
          onLongPress={onLongPress ? () => onLongPress(a) : undefined}
          accessibilityLabel={a.title || '첨부 이미지'}
        >
          <Image source={{ uri: attachmentUri('thumbs', a.thumb_name) }} style={styles.thumb} contentFit="cover" recyclingKey={String(a.id)} />
        </Pressable>
      ))}
      {onAdd ? (
        <Pressable style={[styles.thumb, styles.add]} onPress={onAdd} accessibilityLabel="이미지 첨부">
          <Text style={styles.addText}>+</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    row: { gap: 6, alignItems: 'center' },
    thumb: { width: STRIP_SIZE, height: STRIP_SIZE, borderRadius: 6, backgroundColor: t.colors.surface },
    add: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: t.colors.border, borderStyle: 'dashed' },
    addText: { fontSize: 26, color: t.colors.subText },
  });

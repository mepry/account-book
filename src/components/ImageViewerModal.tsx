/**
 * 전체 화면 이미지 뷰어 (검은 배경, 핀치·두 번 탭 확대). 닫기: ✕, 뒤로 가기, 길게 누르기.
 */
import { Ionicons } from '@expo/vector-icons';
import { Modal, Pressable, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ZoomableImage } from './ZoomableImage';

interface Props {
  /** 보여줄 이미지 (null이면 닫힘) */
  uri: string | null;
  onClose: () => void;
}

/**
 * 전체 화면 뷰어.
 */
export function ImageViewerModal({ uri, onClose }: Props) {
  const { top } = useSafeAreaInsets();
  return (
    <Modal visible={uri !== null} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {/* 안드로이드 Modal은 루트 바깥에 그려지므로 제스처 루트를 따로 둔다 */}
      <GestureHandlerRootView style={styles.root}>
        {uri ? <ZoomableImage uri={uri} style={StyleSheet.absoluteFill} onLongPress={onClose} /> : null}
        <Pressable style={[styles.close, { top: top + 12 }]} hitSlop={10} onPress={onClose} accessibilityLabel="닫기">
          <Ionicons name="close" size={28} color="#fff" />
        </Pressable>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  close: { position: 'absolute', right: 16, padding: 6, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.4)' },
});

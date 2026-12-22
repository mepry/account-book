/**
 * 보관함 + 버튼: 이미지를 저장한 뒤 한 장이면 그 상세로 간다
 * (이미 있던 이미지 한 장이면 알리고 그 기존 이미지 상세로). 여러 장이면 이미 있던 수를 알린다.
 */
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { AttachmentAddModal } from './AttachmentAddModal';

interface Props {
  visible: boolean;
  onClose: () => void;
}

/**
 * 이미지 상세로 간다.
 * @param id 첨부 id
 */
const goTo = (id: number): void => router.push({ pathname: '/attachment/[id]', params: { id: String(id) } });

/**
 * 보관함 이미지 추가 창.
 */
export function ArchiveAddModal({ visible, onClose }: Props) {
  return (
    <AttachmentAddModal
      visible={visible}
      onClose={onClose}
      onAdded={(_, r) => {
        if (r.failed) return;
        if (r.added.length === 1 && !r.duplicates.length) goTo(r.added[0]);
        else if (!r.added.length && r.duplicates.length === 1) {
          Alert.alert('이미 저장된 이미지', '', [{ text: '확인', onPress: () => goTo(r.duplicates[0]) }]);
        } else if (r.duplicates.length) {
          Alert.alert('이미지 추가', `저장 ${r.added.length} · 이미 있음 ${r.duplicates.length}`);
        }
      }}
    />
  );
}

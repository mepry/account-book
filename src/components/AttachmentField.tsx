/**
 * 입력 폼의 첨부 칸: 붙인 이미지 썸네일 줄 + 추가(갤러리·카메라·파일·보관함에서 선택).
 * 썸네일 탭 → 전체 화면, 길게 누르기 → 첨부 해제 확인. 값은 부모가 들고 있다가 저장할 때 연결한다.
 */
import { useState } from 'react';
import { getAttachment, type Attachment } from '../db/attachments';
import { useDb } from '../hooks/useDb';
import { attachmentUri } from '../lib/attachmentFiles';
import { log } from '../lib/logger';
import { AttachmentAddModal } from './AttachmentAddModal';
import { AttachmentPickerModal } from './AttachmentPickerModal';
import { AttachmentStrip } from './AttachmentStrip';
import { ConfirmDialog } from './ConfirmDialog';
import { ImageViewerModal } from './ImageViewerModal';

interface Props {
  items: readonly Attachment[];
  onChange: (items: Attachment[]) => void;
  /** 새로 저장하는 이미지의 문서 날짜 */
  docDate?: string;
}

/**
 * 첨부 칸.
 */
export function AttachmentField({ items, onChange, docDate }: Props) {
  const db = useDb();
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Attachment | null>(null);

  /**
   * id 목록으로 첨부를 불러와 목록을 바꾼다.
   * @param ids 첨부 id (순서대로)
   * @param append true면 지금 목록 뒤에 붙인다 (이미 있으면 건너뜀)
   */
  const apply = async (ids: number[], append: boolean): Promise<void> => {
    try {
      const known = new Map(items.map((a) => [a.id, a]));
      const loaded: Attachment[] = [];
      for (const id of ids) {
        const a = known.get(id) ?? (await getAttachment(db, id));
        if (a) loaded.push(a);
      }
      onChange(append ? [...items, ...loaded.filter((a) => !known.has(a.id))] : loaded);
    } catch (e) {
      log.error('첨부 불러오기 실패', e);
    }
  };

  return (
    <>
      <AttachmentStrip
        items={items}
        onPress={(a) => setViewing(attachmentUri('attachments', a.file_name))}
        onLongPress={setRemoving}
        onAdd={() => setAdding(true)}
      />
      <AttachmentAddModal
        visible={adding}
        onClose={() => setAdding(false)}
        docDate={docDate}
        onAdded={(ids) => void apply(ids, true)}
        onPickArchive={() => setPicking(true)}
      />
      <AttachmentPickerModal
        visible={picking}
        initial={items.map((a) => a.id)}
        onClose={() => setPicking(false)}
        onConfirm={(ids) => {
          setPicking(false);
          void apply(ids, false);
        }}
      />
      <ImageViewerModal uri={viewing} onClose={() => setViewing(null)} />
      <ConfirmDialog
        visible={removing !== null}
        message="첨부를 뺄까요?"
        confirmText="빼기"
        cancelText="취소"
        onConfirm={() => {
          if (removing) onChange(items.filter((a) => a.id !== removing.id));
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    </>
  );
}

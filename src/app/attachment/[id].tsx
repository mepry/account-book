/**
 * 이미지 상세 화면: 위는 확대 뷰어(길게 누르면 전체 화면), 아래는 정보(종류·제목·설명·문서 날짜·태그·연결 거래·파일 정보).
 * 고친 값은 잠시 뒤 자동 저장한다. 상단바 오른쪽: 공유, 삭제.
 */
import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DatePickerModal } from '../../components/Pickers';
import { ImageViewerModal } from '../../components/ImageViewerModal';
import { PayslipForm, type PayslipFormTarget } from '../../components/PayslipForm';
import { TransactionForm, type FormTarget } from '../../components/TransactionForm';
import { ZoomableImage } from '../../components/ZoomableImage';
import {
  ATTACHMENT_KIND_LABELS,
  ATTACHMENT_KINDS,
  deleteAttachment,
  formatBytes,
  getAttachment,
  getLinkedDates,
  getLinkedTransactions,
  unlinkAttachment,
  updateAttachment,
  type Attachment,
  type AttachmentKind,
  type LinkedTransaction,
} from '../../db/attachments';
import { getPayslipByAttachment, type Payslip } from '../../db/payslips';
import { searchTags } from '../../db/queries';
import { useDb } from '../../hooks/useDb';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import { attachmentUri, expoAttachmentStore } from '../../lib/attachmentFiles';
import { bumpDataVersion, useDataVersion } from '../../lib/dataVersion';
import { today as todayFn } from '../../lib/date';
import { log } from '../../lib/logger';
import { formatWon } from '../../lib/money';
import { useStyles, useTheme } from '../../lib/theme';
import { type Theme } from '../../theme';

/** 자동 저장까지 기다리는 시간 (ms) */
const SAVE_DELAY = 600;

/** 고칠 수 있는 값 */
interface Draft {
  kind: AttachmentKind;
  title: string;
  description: string;
  docDate: string | null;
  tags: string[];
}

/**
 * 이미지 상세 화면.
 */
export default function AttachmentScreen() {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const { bottom } = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const scrollRef = useRef<ScrollViewInstance>(null);
  /** 입력칸마다 스크롤 안 위치 (키보드가 뜨면 그 칸이 보이게 옮긴다) */
  const fieldY = useRef<Record<string, number>>({});
  const [focused, setFocused] = useState<string | null>(null);
  const { id: idParam } = useLocalSearchParams<{ id: string }>();
  const id = Number(idParam);
  const [item, setItem] = useState<Attachment | null>(null);
  const [links, setLinks] = useState<LinkedTransaction[]>([]);
  const [dates, setDates] = useState<string[]>([]);
  const [payslip, setPayslip] = useState<Payslip | null>(null);
  const [payslipForm, setPayslipForm] = useState<PayslipFormTarget | null>(null);
  /** 연결 거래를 눌러 연 수정 폼 */
  const [form, setForm] = useState<{ type: 'expense' | 'income'; target: FormTarget } | null>(null);
  const version = useDataVersion();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [pickingDate, setPickingDate] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  /** 마지막으로 저장한 값 (같으면 저장하지 않음) */
  const saved = useRef<string>('');
  /** 지운 뒤에는 저장하지 않는다 */
  const deleted = useRef(false);

  useEffect(() => {
    let alive = true;
    getAttachment(db, id)
      .then((a) => {
        if (!alive) return;
        setItem(a);
        if (a) {
          const d: Draft = {
            kind: a.kind,
            title: a.title,
            description: a.description,
            docDate: a.doc_date,
            tags: a.tags ? a.tags.split(' ') : [],
          };
          saved.current = JSON.stringify(d);
          setDraft(d);
        }
      })
      .catch((e) => log.error('이미지 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, id]);

  // 연결 거래·날짜 (거래를 고치거나 지우면 다시 불러온다)
  useEffect(() => {
    let alive = true;
    Promise.all([getLinkedTransactions(db, id), getLinkedDates(db, id), getPayslipByAttachment(db, id)])
      .then(([l, d, p]) => {
        if (!alive) return;
        setLinks(l);
        setDates(d);
        setPayslip(p);
      })
      .catch((e) => log.error('이미지 연결 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, id, version]);

  /**
   * 날짜 연결을 끊는다.
   * @param date YYYY-MM-DD
   */
  const unlinkDate = async (date: string): Promise<void> => {
    try {
      await unlinkAttachment(db, id, { type: 'date', date });
      bumpDataVersion();
    } catch (e) {
      log.error('날짜 연결 해제 실패', e);
    }
  };

  // 고친 값 자동 저장
  useEffect(() => {
    if (!draft) return;
    const text = JSON.stringify(draft);
    if (text === saved.current) return;
    const timer = setTimeout(() => {
      if (deleted.current) return;
      saved.current = text;
      updateAttachment(db, id, draft)
        .then(bumpDataVersion)
        .catch((e) => log.error('이미지 정보 저장 실패', e));
    }, SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [db, id, draft]);

  // 태그 자동완성
  useEffect(() => {
    const q = tagInput.replace(/^#/, '').trim();
    if (!q) return;
    let alive = true;
    searchTags(db, q)
      .then((r) => alive && setSuggestions(r.filter((t) => !draft?.tags.includes(t)).slice(0, 8)))
      .catch((e) => log.error('태그 검색 실패', e));
    return () => {
      alive = false;
    };
  }, [db, tagInput, draft?.tags]);

  // 키보드가 뜨거나 입력칸이 바뀌면 그 칸(라벨 포함)이 보이게 스크롤한다
  useEffect(() => {
    if (!keyboard || !focused) return;
    const y = fieldY.current[focused];
    if (y === undefined) return;
    const timer = setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true }), 50);
    return () => clearTimeout(timer);
  }, [keyboard, focused]);

  /**
   * 입력칸 묶음의 위치를 기억한다.
   * @param key 입력칸 이름
   * @param y 스크롤 안 위치
   */
  const rememberY = (key: string, y: number): void => {
    fieldY.current[key] = y;
  };

  /**
   * 값 일부를 바꾼다.
   * @param patch 바꿀 값
   */
  const change = (patch: Partial<Draft>): void => setDraft((d) => (d ? { ...d, ...patch } : d));

  /**
   * 입력한 태그(띄어쓰기·쉼표로 여러 개)를 더한다.
   * @param raw 입력 글자
   */
  const addTag = (raw: string): void => {
    const names = raw
      .split(/[\s,]+/)
      .map((t) => t.replace(/^#/, '').trim())
      .filter(Boolean);
    if (draft && names.length)
      change({
        tags: [...draft.tags, ...names.filter((n) => !draft.tags.includes(n))],
      });
    setTagInput('');
  };

  /** 공유 */
  const share = async (): Promise<void> => {
    if (!item) return;
    try {
      await Sharing.shareAsync(attachmentUri('attachments', item.file_name), {
        mimeType: 'image/jpeg',
      });
    } catch (e) {
      log.error('이미지 공유 실패', e);
      Alert.alert('공유 실패', e instanceof Error ? e.message : String(e));
    }
  };

  /** 삭제 */
  const remove = async (): Promise<void> => {
    setConfirming(false);
    try {
      deleted.current = true;
      await deleteAttachment(db, expoAttachmentStore, id);
      bumpDataVersion();
      router.back();
    } catch (e) {
      deleted.current = false;
      log.error('이미지 삭제 실패', e);
      Alert.alert('삭제 실패', e instanceof Error ? e.message : String(e));
    }
  };

  const header = (
    <Stack.Screen
      options={{
        title: draft?.title || (item ? ATTACHMENT_KIND_LABELS[item.kind] : '이미지'),
        headerRight: () =>
          item ? (
            <View style={styles.headerButtons}>
              <Pressable hitSlop={8} onPress={() => void share()} accessibilityLabel="공유">
                <Ionicons name="share-social-outline" size={24} color={theme.colors.headerText} />
              </Pressable>
              <Pressable hitSlop={8} onPress={() => setConfirming(true)} accessibilityLabel="삭제">
                <Ionicons name="trash-outline" size={24} color={theme.colors.headerText} />
              </Pressable>
            </View>
          ) : null,
      }}
    />
  );

  if (!item || !draft) return header;
  const visibleSuggestions = tagInput.replace(/^#/, '').trim() ? suggestions : [];
  const uri = attachmentUri('attachments', item.file_name);

  return (
    // 키보드가 떠도 화면이 줄지 않으므로(edge-to-edge) 키보드 높이만큼 아래를 비우고, 그동안 뷰어를 줄인다
    <View
      style={{
        flex: 1,
        backgroundColor: theme.colors.bg,
        paddingBottom: keyboard,
      }}
    >
      {header}
      <ZoomableImage
        uri={uri}
        style={[styles.viewer, keyboard > 0 && styles.viewerSmall]}
        onLongPress={() => setFullScreen(true)}
        accessibilityLabel={draft.title || '이미지'}
      />
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.info, { paddingBottom: (keyboard ? 0 : bottom) + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.chips}>
          {ATTACHMENT_KINDS.map((k) => {
            const active = draft.kind === k;
            return (
              <Pressable
                key={k}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => change({ kind: k })}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{ATTACHMENT_KIND_LABELS[k]}</Text>
              </Pressable>
            );
          })}
        </View>

        {draft.kind === 'payslip' || payslip ? (
          <>
            <Text style={styles.label}>명세서</Text>
            {payslip ? (
              <Pressable
                style={styles.payslip}
                onPress={() => setPayslipForm({ mode: 'edit', id: payslip.id })}
                accessibilityRole="button"
              >
                <View style={styles.payslipRow}>
                  <Text style={styles.payslipYm}>
                    {payslip.ym.slice(0, 4)}년 {Number(payslip.ym.slice(5, 7))}월
                  </Text>
                  <Text style={styles.payslipNet}>{formatWon(payslip.net)}</Text>
                </View>
                <Text style={styles.metaText}>
                  지급 {formatWon(payslip.gross)} · 공제 {formatWon(payslip.deductionTotal)} · 소득세 {formatWon(payslip.incomeTax)}
                </Text>
              </Pressable>
            ) : (
              <Pressable
                style={styles.payslipAdd}
                onPress={() => setPayslipForm({ mode: 'new', attachmentId: id, docDate: draft.docDate })}
                accessibilityRole="button"
              >
                <Text style={styles.payslipAddText}>+ 명세서 입력</Text>
              </Pressable>
            )}
          </>
        ) : null}

        <View onLayout={(e) => rememberY('title', e.nativeEvent.layout.y)}>
          <Text style={styles.label}>제목</Text>
          <TextInput
            style={styles.input}
            value={draft.title}
            onChangeText={(title) => change({ title })}
            onFocus={() => setFocused('title')}
            placeholderTextColor={theme.colors.muted}
          />
        </View>

        <View onLayout={(e) => rememberY('description', e.nativeEvent.layout.y)}>
          <Text style={styles.label}>설명</Text>
          <TextInput
            style={[styles.input, styles.multiline]}
            value={draft.description}
            onChangeText={(description) => change({ description })}
            onFocus={() => setFocused('description')}
            multiline
            textAlignVertical="top"
          />
        </View>

        <Text style={styles.label}>문서 날짜</Text>
        <View style={styles.dateRow}>
          <Pressable style={[styles.input, styles.dateButton]} onPress={() => setPickingDate(true)} accessibilityRole="button">
            <Text style={[styles.inputText, !draft.docDate && { color: theme.colors.muted }]}>{draft.docDate ?? '-'}</Text>
          </Pressable>
          {draft.docDate ? (
            <Pressable hitSlop={8} onPress={() => change({ docDate: null })} accessibilityLabel="문서 날짜 지우기">
              <Ionicons name="close-circle" size={22} color={theme.colors.muted} />
            </Pressable>
          ) : null}
        </View>

        <View onLayout={(e) => rememberY('tags', e.nativeEvent.layout.y)}>
          <Text style={styles.label}>태그</Text>
          {draft.tags.length ? (
            <View style={styles.tags}>
              {draft.tags.map((t) => (
                <Pressable
                  key={t}
                  style={styles.tag}
                  onPress={() => change({ tags: draft.tags.filter((x) => x !== t) })}
                  accessibilityLabel={`태그 ${t} 지우기`}
                >
                  <Text style={styles.tagText}>#{t} ✕</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <TextInput
            style={styles.input}
            value={tagInput}
            onChangeText={(text) => (/[\s,]$/.test(text) ? addTag(text) : setTagInput(text))}
            onSubmitEditing={() => addTag(tagInput)}
            onFocus={() => setFocused('tags')}
            onBlur={() => tagInput.trim() && addTag(tagInput)}
            placeholder="#태그"
            placeholderTextColor={theme.colors.muted}
            submitBehavior="submit"
          />
          {visibleSuggestions.length ? (
            <View style={styles.tags}>
              {visibleSuggestions.map((s) => (
                <Pressable key={s} style={[styles.tag, styles.suggestion]} onPress={() => addTag(s)}>
                  <Text style={styles.tagText}>#{s}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>

        {links.length ? (
          <>
            <Text style={styles.label}>연결 거래</Text>
            {links.map((l) => (
              <Pressable
                key={l.id}
                style={styles.linkRow}
                onPress={() => setForm({ type: l.type, target: { mode: 'edit', id: l.id } })}
                accessibilityRole="button"
              >
                <Text style={styles.linkDate}>{l.date}</Text>
                <Text style={styles.linkTitle} numberOfLines={1}>
                  {l.title}
                </Text>
                <Text style={[styles.linkAmount, { color: l.type === 'income' ? theme.colors.income : theme.colors.expense }]}>
                  {formatWon(l.amount)}
                </Text>
              </Pressable>
            ))}
          </>
        ) : null}

        {dates.length ? (
          <>
            <Text style={styles.label}>연결 날짜</Text>
            {dates.map((d) => (
              <View key={d} style={styles.linkRow}>
                <Text style={styles.linkTitle}>{d}</Text>
                <Pressable style={styles.dateUnlink} hitSlop={8} onPress={() => void unlinkDate(d)} accessibilityLabel={`${d} 연결 해제`}>
                  <Ionicons name="close-circle" size={22} color={theme.colors.muted} />
                </Pressable>
              </View>
            ))}
          </>
        ) : null}

        <Text style={styles.label}>파일</Text>
        <View style={styles.meta}>
          {item.original_name ? <Text style={styles.metaText}>{item.original_name}</Text> : null}
          <Text style={styles.metaText}>
            {[item.width && item.height ? `${item.width}×${item.height}` : null, item.size_bytes ? formatBytes(item.size_bytes) : null]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          <Text style={styles.metaText}>{item.created_at.slice(0, 16)}</Text>
        </View>
      </ScrollView>

      <ImageViewerModal uri={fullScreen ? uri : null} onClose={() => setFullScreen(false)} />
      <TransactionForm type={form?.type ?? 'expense'} target={form?.target ?? null} onClose={() => setForm(null)} />
      <PayslipForm target={payslipForm} onClose={() => setPayslipForm(null)} />
      <DatePickerModal
        visible={pickingDate}
        value={draft.docDate ?? todayFn()}
        onSelect={(docDate) => {
          change({ docDate });
          setPickingDate(false);
        }}
        onClose={() => setPickingDate(false)}
      />
      <ConfirmDialog
        visible={confirming}
        message="이 이미지를 삭제할까요?"
        confirmText="삭제"
        cancelText="취소"
        onConfirm={() => void remove()}
        onCancel={() => setConfirming(false)}
      />
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    headerButtons: { flexDirection: 'row', gap: 20, paddingRight: 4 },
    viewer: { height: '45%', backgroundColor: '#000' },
    viewerSmall: { height: '22%' },
    info: { padding: 16 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: {
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 6,
      backgroundColor: t.colors.surface,
    },
    chipActive: { backgroundColor: t.colors.primary },
    chipText: { fontSize: 14, color: t.colors.text },
    chipTextActive: { color: t.colors.onPrimary, fontWeight: '700' },
    label: {
      fontSize: 13,
      color: t.colors.subText,
      marginTop: 16,
      marginBottom: 6,
    },
    input: {
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: t.radius,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 15,
      color: t.colors.text,
    },
    inputText: { fontSize: 15, color: t.colors.text },
    multiline: { minHeight: 80 },
    dateRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    dateButton: { flex: 1 },
    tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
    tag: {
      backgroundColor: t.colors.tagBg,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    suggestion: { marginTop: 8 },
    tagText: { fontSize: 14, color: t.colors.text },
    linkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 6,
    },
    linkDate: { fontSize: 14, color: t.colors.subText },
    linkTitle: { flex: 1, fontSize: 15, color: t.colors.text },
    linkAmount: { fontSize: 15, fontWeight: '600' },
    meta: { gap: 3 },
    metaText: { fontSize: 13, color: t.colors.subText },
    dateUnlink: { marginLeft: 'auto' },
    payslip: { padding: 12, borderRadius: t.radius, backgroundColor: t.colors.surface, gap: 4 },
    payslipRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    payslipYm: { fontSize: 15, color: t.colors.text },
    payslipNet: { fontSize: 17, fontWeight: '700', color: t.colors.income },
    payslipAdd: { padding: 12, borderRadius: t.radius, borderWidth: 1, borderStyle: 'dashed', borderColor: t.colors.border, alignItems: 'center' },
    payslipAddText: { fontSize: 15, color: t.colors.saturday },
  });

/**
 * 보관함 화면 본문: 종류 칩·검색, 연·월로 묶은 썸네일 격자. 썸네일을 누르면 이미지 상세로 간다.
 * 이미지 추가(갤러리·카메라·파일)는 ArchiveAddModal, 추가 버튼은 관리 탭 상단바에 있다.
 */
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import {
  ATTACHMENT_KIND_LABELS,
  ATTACHMENT_KINDS,
  listAttachments,
  type Attachment,
  type AttachmentKind,
} from '../db/attachments';
import { useDb } from '../hooks/useDb';
import { attachmentUri } from '../lib/attachmentFiles';
import { useDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { useStyles, useTheme } from '../lib/theme';
import { type Theme } from '../theme';
import { PayslipSummary } from './PayslipSummary';

/** 한 줄 썸네일 수 */
const COLUMNS = 3;
/** 썸네일 간격 */
const GAP = 4;
/** 좌우 여백 */
const PAD = 10;

/** 연·월 묶음 */
interface MonthGroup {
  ym: string;
  items: Attachment[];
}

/**
 * 첨부의 기준 날짜 (문서 날짜, 없으면 저장한 날).
 */
export function attachmentBaseDate(a: Attachment): string {
  return a.doc_date ?? a.created_at.slice(0, 10);
}

interface Props {
  /** 스크롤 맨 위에 놓을 것 (관리 탭 세그먼트) */
  header?: ReactNode;
  /** 선택 모드: 선택된 첨부 id (체크 표시) */
  selected?: readonly number[];
  /** 썸네일을 누르면 (없으면 이미지 상세로 이동) */
  onPressItem?: (a: Attachment) => void;
}

/**
 * 보관함 화면 (보관함에서 고르기 창에서는 선택 모드로 쓴다).
 */
export function ArchiveView({ header, selected, onPressItem }: Props) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const version = useDataVersion();
  const { width } = useWindowDimensions();
  const [kind, setKind] = useState<AttachmentKind | null>(null);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Attachment[]>([]);
  /** 월급명세서 추이·월별 표 (월급명세서 칩을 골랐고, 고르기 창이 아닐 때) */
  const showTable = kind === 'payslip' && !onPressItem;

  useEffect(() => {
    let alive = true;
    listAttachments(db, { kind, query })
      .then((r) => alive && setItems(r))
      .catch((e) => log.error('보관함 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, kind, query, version]);

  const groups = useMemo(() => {
    const out: MonthGroup[] = [];
    for (const a of items) {
      const ym = attachmentBaseDate(a).slice(0, 7);
      const last = out[out.length - 1];
      if (last?.ym === ym) last.items.push(a);
      else out.push({ ym, items: [a] });
    }
    return out;
  }, [items]);

  const size = Math.floor((width - PAD * 2 - GAP * (COLUMNS - 1)) / COLUMNS);
  const chips: { value: AttachmentKind | null; label: string }[] = [
    { value: null, label: '전체' },
    ...ATTACHMENT_KINDS.map((k) => ({ value: k, label: ATTACHMENT_KIND_LABELS[k] })),
  ];

  return (
    <ScrollView style={{ backgroundColor: theme.colors.bg }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {header}
      <View style={styles.chips}>
        {chips.map((c) => {
          const active = c.value === kind;
          return (
            <Pressable
              key={c.label}
              style={[styles.chip, active && styles.chipActive]}
              onPress={() => setKind(c.value)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>{c.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder="제목·설명·#태그"
        placeholderTextColor={theme.colors.muted}
        returnKeyType="search"
      />
      {showTable ? <PayslipSummary /> : null}
      {groups.map((g) => (
        <View key={g.ym} style={styles.group}>
          <Text style={styles.groupTitle}>
            {g.ym.slice(0, 4)}년 {Number(g.ym.slice(5, 7))}월 · {g.items.length}
          </Text>
          <View style={styles.grid}>
            {g.items.map((a) => (
              <Pressable
                key={a.id}
                style={{ width: size }}
                onPress={() =>
                  onPressItem ? onPressItem(a) : router.push({ pathname: '/attachment/[id]', params: { id: String(a.id) } })
                }
                accessibilityLabel={a.title || ATTACHMENT_KIND_LABELS[a.kind]}
                accessibilityState={selected ? { selected: selected.includes(a.id) } : undefined}
              >
                <Image
                  source={{ uri: attachmentUri('thumbs', a.thumb_name) }}
                  style={[styles.thumb, { width: size, height: size }]}
                  contentFit="cover"
                  recyclingKey={String(a.id)}
                  transition={0}
                />
                {selected?.includes(a.id) ? (
                  <View style={[styles.selected, { width: size, height: size }]}>
                    <Text style={styles.check}>{selected.indexOf(a.id) + 1}</Text>
                  </View>
                ) : null}
                {a.title ? (
                  <Text style={styles.thumbTitle} numberOfLines={1}>
                    {a.title}
                  </Text>
                ) : null}
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    content: { paddingHorizontal: PAD, paddingBottom: 24 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 10 },
    chip: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: t.colors.surface },
    chipActive: { backgroundColor: t.colors.primary },
    chipText: { fontSize: 14, color: t.colors.text },
    chipTextActive: { color: t.colors.onPrimary, fontWeight: '700' },
    search: {
      marginTop: 8,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: t.radius,
      paddingHorizontal: 12,
      paddingVertical: 8,
      fontSize: 15,
      color: t.colors.text,
    },
    group: { marginTop: 14 },
    groupTitle: { fontSize: 14, fontWeight: '700', color: t.colors.subText, marginBottom: 6 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
    thumb: { borderRadius: 4, backgroundColor: t.colors.surface },
    selected: {
      position: 'absolute',
      top: 0,
      left: 0,
      borderRadius: 4,
      borderWidth: 3,
      borderColor: t.colors.primary,
      backgroundColor: 'rgba(0,0,0,0.25)',
      alignItems: 'flex-end',
      padding: 4,
    },
    check: {
      minWidth: 24,
      height: 24,
      borderRadius: 12,
      overflow: 'hidden',
      textAlign: 'center',
      lineHeight: 24,
      fontSize: 13,
      fontWeight: '700',
      color: t.colors.onPrimary,
      backgroundColor: t.colors.primary,
    },
    thumbTitle: { fontSize: 12, color: t.colors.text, marginTop: 2 },
  });

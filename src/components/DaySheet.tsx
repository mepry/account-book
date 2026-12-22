/**
 * 날짜를 탭하면 아래에서 올라오는 그날 내역 목록. 항목을 탭하면 수정 폼, 길게 누르면 삭제 확인.
 * 제목 옆 이모지 버튼으로 그 날짜에 이모지(최대 3개)를, 색 버튼으로 달력 칸 배경색을,
 * 메모 아이콘 버튼으로 날짜 메모와 휴일 이름을 고친다 (지출·수입·일정 달력 공용).
 * 메모가 있으면 날짜 아래에 늘 보여준다 (보기 전용, 고칠 때만 메모 버튼).
 * 날짜 아래에는 그날 체크한 TODO를 체크한 순서로 보여준다 (보기 전용, 3개 넘으면 스크롤).
 * 일정 모드에서는 거래 목록·추가 버튼 대신 children(시간 칸)과 그날 지출·수입 합계 한 줄을 보여준다.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  getAttachmentCounts,
  getAttachmentsFor,
  getDayAttachments,
  linkAttachment,
  setLinkedAttachments,
  type Attachment,
} from '../db/attachments';
import type { LedgerItem } from '../db/queries';
import type { Todo } from '../db/todos';
import { useDb } from '../hooks/useDb';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { bumpDataVersion, useDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { formatDayHeader } from '../lib/date';
import type { LedgerMode } from '../lib/ledgerMode';
import { addMarks, joinMarks, MAX_MARKS, parseMarks, toggleMark } from '../lib/dayMarks';
import { joinColors, MAX_COLORS, parseColors, toggleColor } from '../lib/dayColors';
import { formatWon } from '../lib/money';
import { DAY_COLOR_KEYS, DAY_COLORS, type Theme } from '../theme';
import { AttachmentAddModal } from './AttachmentAddModal';
import { AttachmentPickerModal } from './AttachmentPickerModal';
import { AttachmentStrip } from './AttachmentStrip';
import { DayColorFill } from './DayColorFill';
import { useStyles, useTheme } from '../lib/theme';

interface Props {
  date: string | null;
  /** 지출 / 수입 / 일정 */
  mode: LedgerMode | 'schedule';
  items: LedgerItem[];
  /** 이 날짜 내역을 아직 불러오는 중 (이전 날짜 내역을 보여주지 않기 위함) */
  loading?: boolean;
  onClose: () => void;
  onPressItem: (item: LedgerItem) => void;
  onAdd: (date: string) => void;
  /** 항목 길게 누르기 (삭제 확인) */
  onLongPressItem: (item: LedgerItem) => void;
  /** 이 날짜의 이모지 (공백으로 이어 붙인 값) */
  mark?: string;
  /** 이모지 변경 (null = 지우기) */
  onChangeMark: (emoji: string | null) => void;
  /** 이 날짜 칸 배경색 키 */
  color?: string;
  /** 배경색 변경 (null = 지우기) */
  onChangeColor: (color: string | null) => void;
  /** 이 날짜 메모 */
  memo?: string;
  /** 메모 저장 (null = 지우기). 날짜를 같이 넘겨 시트가 닫히는 중에도 맞는 날짜에 저장한다. */
  onChangeMemo: (date: string, memo: string | null) => void;
  /** 이 날짜 휴일 이름 (직접 지정 우선, 없으면 자동 공휴일) */
  holiday?: string;
  /** 자동 공휴일 이름 (직접 지정을 풀면 돌아갈 이름) */
  autoHoliday?: string;
  /** 직접 지정 휴일 저장 (null = 직접 지정 해제) */
  onChangeHoliday: (date: string, name: string | null) => void;
  /** 이 날짜에 체크한 TODO */
  todos: Todo[];
  /** 일정 모드: 그날 지출·수입 합계 */
  dayTotals?: { expense: number; income: number };
  /** 일정 모드: 시간 칸 */
  children?: ReactNode;
}

/** 자주 쓰는 이모지: 티켓, 팝콘, 밥, 술, 병원, 뮤지컬, 선물, 커피, 쇼핑백 */
const PRESET_EMOJIS = ['🎫', '🍿', '🍚', '🍺', '🏥', '🎭', '🎁', '☕', '🛍️'];

type PaletteKind = 'emoji' | 'color' | 'memo';

/** 펼친 팔레트 (날짜와 함께 들고 있어서 날짜가 바뀌면 자동으로 닫힌다) */
type Palette = { date: string; kind: PaletteKind } | null;

/** 메모 입력 중인 값과 열었을 때의 원래 값 (닫을 때 바뀐 것만 저장) */
interface MemoDraft {
  date: string;
  memo: string;
  holiday: string;
  origMemo: string;
  origHoliday: string;
  autoHoliday: string;
}

/** TODO 한 줄 높이 — 이 높이로 최대 3줄까지 보이고 나머지는 스크롤 */
const TODO_ROW_HEIGHT = 30;
const TODO_MAX_ROWS = 3;
/** 메모 보기 칸 최대 높이 (약 4줄, 넘치면 스크롤) */
const MEMO_VIEW_MAX_HEIGHT = 84;

/**
 * 그날 내역 바텀시트.
 */
export function DaySheet({
  date,
  mode,
  items,
  loading,
  onClose,
  onPressItem,
  onAdd,
  onLongPressItem,
  mark,
  onChangeMark,
  color,
  onChangeColor,
  memo,
  onChangeMemo,
  holiday,
  autoHoliday,
  onChangeHoliday,
  todos,
  dayTotals,
  children,
}: Props) {
  const isSchedule = mode === 'schedule';
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  // 하단 내비게이션 바(홈 버튼)만큼 시트 아래 여백을 더 둔다
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const window = useWindowDimensions();
  const total = items.reduce((s, i) => s + i.amount, 0);
  const [palette, setPalette] = useState<Palette>(null);
  const [customEmoji, setCustomEmoji] = useState('');
  const [draft, setDraft] = useState<MemoDraft | null>(null);
  const openKind = palette !== null && palette.date === date ? palette.kind : null;
  const marks = parseMarks(mark);
  const full = marks.length >= MAX_MARKS;
  // 프리셋에 없는 선택 이모지 (직접 입력한 것) — 팔레트에서 해제할 수 있게 따로 보여준다
  const customMarks = marks.filter((e) => !PRESET_EMOJIS.includes(e));
  const colorList = parseColors(color);
  const colorsFull = colorList.length >= MAX_COLORS;
  const db = useDb();
  const version = useDataVersion();
  /** 그날 첨부와 내역별 첨부 수 (어느 날짜 것인지 같이 들고 있어 이전 날짜 것이 잠깐 보이지 않게 한다) */
  const [attData, setAttData] = useState<{ date: string; items: Attachment[]; counts: Map<number, number> } | null>(null);
  const [attAdding, setAttAdding] = useState(false);
  /** 보관함에서 고르기: 지금 날짜에 직접 연결된 첨부 id */
  const [attPicking, setAttPicking] = useState<{ date: string; ids: number[] } | null>(null);
  const itemIds = items.map((i) => i.id).join(',');

  // 그날 첨부(날짜 연결 + 그날 거래 연결)와 내역별 첨부 수
  useEffect(() => {
    if (!date || isSchedule) return;
    let alive = true;
    const ids = itemIds ? itemIds.split(',').map(Number) : [];
    Promise.all([getDayAttachments(db, date, mode), getAttachmentCounts(db, ids)])
      .then(([list, counts]) => alive && setAttData({ date, items: list, counts }))
      .catch((e) => log.error('그날 첨부 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, date, mode, isSchedule, itemIds, version]);
  const dayAtts = attData && attData.date === date ? attData : null;

  /** 보관함에서 고르기 창을 연다 (날짜에 직접 연결된 것이 선택된 채로) */
  const openAttPicker = (): void => {
    if (!date) return;
    getAttachmentsFor(db, { type: 'date', date })
      .then((list) => setAttPicking({ date, ids: list.map((a) => a.id) }))
      .catch((e) => log.error('날짜 첨부 조회 실패', e));
  };

  /** 입력 중인 메모·휴일 이름을 바뀐 것만 저장하고 입력 상태를 비운다. */
  const flushMemo = (): void => {
    if (!draft) return;
    if (draft.memo.trim() !== draft.origMemo.trim()) onChangeMemo(draft.date, draft.memo);
    const name = draft.holiday.trim();
    if (name !== draft.origHoliday) {
      // 비우거나 자동 공휴일 이름으로 되돌리면 직접 지정을 푼다
      onChangeHoliday(draft.date, name === '' || name === draft.autoHoliday ? null : name);
    }
    setDraft(null);
  };

  /** 팔레트를 열고 닫는다 (이모지·색·메모 중 하나만 열린다). 메모를 닫을 때 자동 저장. */
  const togglePalette = (kind: PaletteKind): void => {
    if (!date) return;
    flushMemo();
    const opening = openKind !== kind;
    setPalette(opening ? { date, kind } : null);
    setCustomEmoji('');
    if (opening && kind === 'memo') {
      setDraft({
        date,
        memo: memo ?? '',
        holiday: holiday ?? '',
        origMemo: memo ?? '',
        origHoliday: holiday ?? '',
        autoHoliday: autoHoliday ?? '',
      });
    }
  };

  /** 시트를 닫거나 다른 화면(입력 폼)으로 넘어가기 전에 메모를 저장한다. */
  const leave = (next: () => void): void => {
    flushMemo();
    setPalette(null);
    next();
  };
  const memoOpen = openKind === 'memo' && draft !== null && draft.date === date;

  /** 이모지 목록을 저장한다. */
  const saveMarks = (list: string[]): void => onChangeMark(joinMarks(list));

  /** 직접 입력한 이모지를 더한다. */
  const addCustom = (): void => {
    const input = customEmoji.trim();
    if (!input) return;
    saveMarks(addMarks(marks, input));
    setCustomEmoji('');
  };

  /** 색을 넣거나 뺀다 (최대 4개, 고른 순서대로 칠한다). 여러 개 고를 수 있게 팔레트는 열어 둔다. */
  const pickColor = (key: string): void => onChangeColor(joinColors(toggleColor(colorList, key)));

  return (
    <Modal visible={date !== null} transparent animationType="slide" onRequestClose={() => leave(onClose)}>
      <Pressable style={styles.backdrop} onPress={() => leave(onClose)} />
      <View
        style={[
          styles.sheet,
          {
            // 키보드가 올라오면 시트를 키보드 위로 밀어 올려 입력창이 가리지 않게 한다
            paddingBottom: 16 + Math.max(keyboard, insets.bottom),
            maxHeight: keyboard > 0 ? window.height - keyboard * 0.9 : isSchedule ? '90%' : '70%',
          },
        ]}
      >
        <View style={styles.handle} />
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Text style={[styles.title, holiday ? { color: theme.colors.sunday } : null]}>{date}</Text>
            <Pressable
              style={[styles.markButton, openKind === 'emoji' && styles.markButtonOpen]}
              hitSlop={8}
              onPress={() => togglePalette('emoji')}
              accessibilityLabel={`날짜 이모지 고르기${marks.length ? ` (${marks.join(' ')})` : ''}`}
            >
              {/* 이모지마다 Text를 따로 두고 줄 높이를 정해 둬야 안드로이드에서 여러 개 붙은 이모지가 잘리지 않는다 */}
              {marks.length ? (
                marks.map((e) => (
                  <Text key={e} style={styles.markText} numberOfLines={1}>
                    {e}
                  </Text>
                ))
              ) : (
                <Text style={styles.markPlaceholder}>☺︎+</Text>
              )}
            </Pressable>
            <Pressable
              style={[styles.markButton, openKind === 'color' && styles.markButtonOpen]}
              hitSlop={8}
              onPress={() => togglePalette('color')}
              accessibilityLabel="날짜 색 고르기"
            >
              <View style={[styles.colorDot, colorList.length ? styles.colorDotFilled : styles.colorDotEmpty]}>
                <DayColorFill value={color} />
              </View>
            </Pressable>
            <Pressable
              style={[styles.markButton, memoOpen && styles.markButtonOpen]}
              hitSlop={8}
              onPress={() => togglePalette('memo')}
              accessibilityLabel={memo ? '날짜 메모 고치기' : '날짜 메모 추가'}
            >
              {/* 메모 아이콘은 늘 같은 메모지, 색은 옆 이모지·색 버튼과 같은 회색 (메모가 있는지는 아래 메모 칸·달력 삼각형으로 보인다) */}
              <Ionicons
                name="document-text"
                size={20}
                color={theme.colors.subText}
              />
            </Pressable>
            {isSchedule ? null : (
              <Pressable style={styles.markButton} hitSlop={8} onPress={() => setAttAdding(true)} accessibilityLabel="날짜에 이미지 첨부">
                <Ionicons name="attach" size={22} color={theme.colors.subText} />
              </Pressable>
            )}
          </View>
        </View>
        {openKind === 'emoji' ? (
          <View style={styles.palette}>
            <View style={styles.paletteGrid}>
              {PRESET_EMOJIS.map((e) => {
                const on = marks.includes(e);
                return (
                  <Pressable
                    key={e}
                    style={[styles.emojiCell, on && styles.emojiCellOn, !on && full && styles.emojiCellDim]}
                    onPress={() => saveMarks(toggleMark(marks, e))}
                    accessibilityState={{ selected: on }}
                  >
                    <Text style={styles.emoji}>{e}</Text>
                  </Pressable>
                );
              })}
            </View>
            {customMarks.length ? (
              <View style={styles.selectedRow}>
                <Text style={styles.hint}>직접 입력:</Text>
                {customMarks.map((e) => (
                  <Pressable key={e} style={[styles.emojiChip, styles.emojiCellOn]} onPress={() => saveMarks(toggleMark(marks, e))}>
                    <Text style={styles.chipEmoji}>{e}</Text>
                    <Text style={styles.chipX}>✕</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <View style={styles.paletteActions}>
              <TextInput
                style={styles.customInput}
                value={customEmoji}
                onChangeText={setCustomEmoji}
                placeholder={full ? `최대 ${MAX_MARKS}개까지 붙일 수 있어요` : '직접 입력 (키보드 이모지)'}
                placeholderTextColor={theme.colors.subText}
                editable={!full}
                returnKeyType="done"
                onSubmitEditing={addCustom}
              />
              {customEmoji.trim() ? (
                <Pressable style={styles.paletteButton} onPress={addCustom}>
                  <Text style={styles.paletteButtonText}>추가</Text>
                </Pressable>
              ) : null}
              {marks.length ? (
                <Pressable style={styles.paletteButton} onPress={() => saveMarks([])}>
                  <Text style={styles.paletteButtonText}>모두 지우기</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}
        {openKind === 'color' ? (
          <View style={[styles.palette, styles.colorRow]}>
            {DAY_COLOR_KEYS.map((key) => {
              const order = colorList.indexOf(key);
              const on = order >= 0;
              return (
                <Pressable
                  key={key}
                  style={[styles.colorCell, on && styles.colorCellOn, !on && colorsFull && styles.emojiCellDim]}
                  onPress={() => pickColor(key)}
                  accessibilityLabel={`색 ${key}${on ? ` ${order + 1}번째` : ''}`}
                  accessibilityState={{ selected: on }}
                >
                  <View style={[styles.colorSwatch, { backgroundColor: DAY_COLORS[key] }]}>
                    {/* 여러 색을 고르면 칠하는 순서(왼쪽 위부터)를 번호로 보여 준다 */}
                    {on && colorList.length > 1 ? <Text style={styles.colorOrder}>{order + 1}</Text> : null}
                  </View>
                </Pressable>
              );
            })}
            {colorList.length ? (
              <Pressable style={styles.paletteButton} onPress={() => onChangeColor(null)}>
                <Text style={styles.paletteButtonText}>지우기</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {memoOpen && draft ? (
          <View style={styles.palette}>
            {/* 날짜·요일은 고정, 괄호 안은 휴일 이름 (넣으면 그날 숫자가 빨간색) */}
            <View style={styles.memoHeader}>
              <Text style={styles.memoHeaderText}>{formatDayHeader(draft.date)} (</Text>
              <TextInput
                style={[styles.holidayInput, draft.holiday.trim() ? { color: theme.colors.sunday } : null]}
                value={draft.holiday}
                onChangeText={(v) => setDraft({ ...draft, holiday: v })}
                placeholder="휴일 이름"
                placeholderTextColor={theme.colors.muted}
                returnKeyType="done"
                accessibilityLabel="휴일 이름"
              />
              <Text style={styles.memoHeaderText}>)</Text>
            </View>
            <TextInput
              style={styles.memoInput}
              value={draft.memo}
              onChangeText={(v) => setDraft({ ...draft, memo: v })}
              placeholder="메모를 입력하세요 (닫으면 자동 저장)"
              placeholderTextColor={theme.colors.subText}
              multiline
              textAlignVertical="top"
              accessibilityLabel="날짜 메모"
            />
          </View>
        ) : null}
        {memo && !memoOpen ? (
          <View style={styles.memoView}>
            <ScrollView style={{ maxHeight: MEMO_VIEW_MAX_HEIGHT }} nestedScrollEnabled persistentScrollbar>
              <Text style={styles.memoViewText}>{memo}</Text>
            </ScrollView>
          </View>
        ) : null}
        {dayAtts && dayAtts.items.length > 0 ? (
          <View style={styles.attachments}>
            <AttachmentStrip
              items={dayAtts.items}
              onPress={(a) =>
                leave(() => {
                  onClose();
                  router.push({ pathname: '/attachment/[id]', params: { id: String(a.id) } });
                })
              }
            />
          </View>
        ) : null}
        {todos.length > 0 && !isSchedule ? (
          <View style={styles.todoBox}>
            <ScrollView
              key={date ?? ''}
              style={{ maxHeight: TODO_ROW_HEIGHT * TODO_MAX_ROWS }}
              nestedScrollEnabled
              // 안드로이드: 스크롤 막대를 늘 보여서 더 있다는 걸 알 수 있게
              persistentScrollbar
            >
              {todos.map((t) => (
                <View key={t.id} style={styles.todoRow}>
                  <Text style={styles.todoCheck}>☑</Text>
                  <Text style={styles.todoText} numberOfLines={1}>
                    {t.text}
                  </Text>
                </View>
              ))}
            </ScrollView>
          </View>
        ) : null}
        {isSchedule ? (
          <>
            {/* 메모·팔레트를 펼쳐 화면이 모자라면 시간 칸만 스크롤 */}
            <ScrollView style={styles.scheduleScroll} nestedScrollEnabled>
              {children}
            </ScrollView>
            {dayTotals ? (
              <Text style={styles.dayTotals}>
                지출 <Text style={{ color: theme.colors.expense }}>{formatWon(dayTotals.expense)}</Text>
                {'  ·  '}수입 <Text style={{ color: theme.colors.income }}>{formatWon(dayTotals.income)}</Text>
              </Text>
            ) : null}
          </>
        ) : (
          <FlatList
            data={items}
            keyExtractor={(i) => String(i.id)}
            ListEmptyComponent={loading ? <View style={styles.emptyBox} /> : <Text style={styles.empty}>내역이 없습니다</Text>}
            renderItem={({ item }) => (
              <Pressable style={styles.item} onPress={() => leave(() => onPressItem(item))} onLongPress={() => onLongPressItem(item)}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitle} numberOfLines={1}>
                    {item.title}
                    {item.detail ? <Text style={styles.detail}> · {item.detail}</Text> : null}
                    {dayAtts?.counts.get(item.id) ? (
                      <Text style={styles.detail}>
                        {'  '}📎{(dayAtts.counts.get(item.id) ?? 0) > 1 ? dayAtts.counts.get(item.id) : ''}
                      </Text>
                    ) : null}
                    {item.kind === 'installment_part' ? (
                      <Text style={styles.badge}>
                        {'  '}할부 {item.installment_seq}/{item.installment_months}
                      </Text>
                    ) : null}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {[item.time, item.category, item.payment].filter(Boolean).join(' · ')}
                  </Text>
                  {item.tags ? (
                    <Text style={styles.tags} numberOfLines={1}>
                      {item.tags
                        .split(' ')
                        .map((t) => `#${t}`)
                        .join(' ')}
                    </Text>
                  ) : null}
                  {item.memo ? (
                    <Text style={styles.meta} numberOfLines={1}>
                      {item.memo}
                    </Text>
                  ) : null}
                </View>
                <Text style={styles.amount}>{formatWon(item.amount)}</Text>
              </Pressable>
            )}
          />
        )}
        {/* 합계: 목록이 길어도 늘 보이게 "+ 이 날짜에 추가" 바로 위에 고정 */}
        {!isSchedule && items.length > 0 && !loading ? (
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>합계</Text>
            <Text style={[styles.total, { color: mode === 'expense' ? theme.colors.expense : theme.colors.income }]}>
              {formatWon(total)}
            </Text>
          </View>
        ) : null}
        {date && !isSchedule ? (
          <Pressable style={styles.addButton} onPress={() => leave(() => onAdd(date))}>
            <Text style={styles.addText}>+ 이 날짜에 추가</Text>
          </Pressable>
        ) : null}
      </View>
      {date ? (
        <AttachmentAddModal
          visible={attAdding}
          onClose={() => setAttAdding(false)}
          docDate={date}
          onAdded={(ids) => {
            Promise.all(ids.map((id) => linkAttachment(db, id, { type: 'date', date })))
              .then(bumpDataVersion)
              .catch((e) => log.error('날짜 첨부 연결 실패', e));
          }}
          onPickArchive={openAttPicker}
        />
      ) : null}
      <AttachmentPickerModal
        visible={attPicking !== null}
        initial={attPicking?.ids ?? []}
        onClose={() => setAttPicking(null)}
        onConfirm={(ids) => {
          const target = attPicking;
          setAttPicking(null);
          if (!target) return;
          setLinkedAttachments(db, { type: 'date', date: target.date }, ids)
            .then(bumpDataVersion)
            .catch((e) => log.error('날짜 첨부 연결 실패', e));
        }}
      />
    </Modal>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    scheduleScroll: { flexShrink: 1 },
    dayTotals: {
      fontSize: 14,
      color: t.colors.subText,
      textAlign: 'center',
      paddingVertical: 14,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
    },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
    sheet: {
      backgroundColor: t.colors.bg,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      maxHeight: '70%',
      paddingBottom: 16,
    },
    handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: t.colors.muted, marginTop: 8 },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16 },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    markButton: {
      minWidth: 40,
      minHeight: 34,
      paddingHorizontal: 6,
      borderRadius: t.radius + 6,
      borderWidth: 1,
      borderColor: t.colors.border,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
    },
    markButtonOpen: { backgroundColor: t.colors.surface },
    markText: { fontSize: 20, lineHeight: 26, includeFontPadding: false, color: t.colors.text },
    markPlaceholder: { fontSize: 14, lineHeight: 20, color: t.colors.subText },
    colorDot: { width: 20, height: 20, borderRadius: 10 },
    colorDotFilled: { overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: t.colors.border },
    colorDotEmpty: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.colors.subText },
    palette: { paddingHorizontal: 12, paddingBottom: 10, gap: 8 },
    // 프리셋 9개를 한 줄에
    paletteGrid: { flexDirection: 'row', flexWrap: 'wrap' },
    emojiCell: { width: '11.1%', height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
    emojiCellOn: { backgroundColor: t.colors.surface, borderWidth: 1.5, borderColor: t.colors.primary },
    emojiCellDim: { opacity: 0.35 },
    emoji: { fontSize: 24, lineHeight: 30, includeFontPadding: false },
    selectedRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
    hint: { fontSize: 13, color: t.colors.subText },
    emojiChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
    chipEmoji: { fontSize: 20, lineHeight: 26, includeFontPadding: false },
    chipX: { fontSize: 11, color: t.colors.subText },
    colorRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
    colorCell: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
    colorCellOn: { borderWidth: 2, borderColor: t.colors.text },
    colorSwatch: {
      width: 26,
      height: 26,
      borderRadius: 13,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    colorOrder: { fontSize: 12, fontWeight: '700', color: t.colors.text },
    paletteActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    customInput: {
      flex: 1,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 15,
      color: t.colors.text,
    },
    // 메모 보기: 왼쪽 빨간 줄로 메모임을 표시
    memoView: {
      marginHorizontal: 16,
      marginBottom: 8,
      paddingLeft: 10,
      paddingVertical: 2,
      borderLeftWidth: 3,
      borderColor: t.colors.sunday,
    },
    memoViewText: { fontSize: 15, lineHeight: 21, color: t.colors.text },
    memoHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 },
    memoHeaderText: { fontSize: 15, fontWeight: '600', color: t.colors.text },
    holidayInput: {
      minWidth: 70,
      paddingHorizontal: 4,
      paddingVertical: 2,
      fontSize: 15,
      fontWeight: '600',
      color: t.colors.text,
      borderBottomWidth: 1,
      borderColor: t.colors.border,
    },
    memoInput: {
      // 높이를 고정해 길게 써도 아래 TODO·내역을 밀어내지 않고 입력칸 안에서 스크롤된다
      height: 110,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 15,
      color: t.colors.text,
    },
    todoBox: { paddingHorizontal: 16, paddingBottom: 8 },
    todoRow: { height: TODO_ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 8 },
    todoCheck: { fontSize: 18, color: t.colors.primary },
    todoText: { flex: 1, fontSize: 15, color: t.colors.text },
    paletteButton: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: t.radius, backgroundColor: t.colors.surface },
    paletteButtonText: { fontSize: 14, color: t.colors.text },
    title: { fontSize: 18, fontWeight: '700', color: t.colors.text },
    totalRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderTopWidth: 1,
      borderColor: t.colors.text,
    },
    totalLabel: { fontSize: 15, fontWeight: '700', color: t.colors.text },
    total: { fontSize: 18, fontWeight: '700' },
    empty: { textAlign: 'center', color: t.colors.subText, padding: 24 },
    emptyBox: { height: 66 },
    item: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
    },
    itemTitle: { fontSize: 16, color: t.colors.text },
    detail: { color: t.colors.subText },
    attachments: { paddingHorizontal: 16, paddingVertical: 6 },
    badge: { fontSize: 12, color: t.colors.saturday },
    meta: { fontSize: 12, color: t.colors.subText, marginTop: 2 },
    tags: { fontSize: 12, color: t.colors.saturday, marginTop: 2 },
    amount: { fontSize: 16, fontWeight: '600', color: t.colors.text, marginLeft: 12 },
    addButton: { margin: 16, marginBottom: 0, padding: 12, borderRadius: t.radius, backgroundColor: t.colors.surface },
    addText: { textAlign: 'center', fontSize: 15, color: t.colors.text },
  });

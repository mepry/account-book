/**
 * 월급명세서 입력 폼 (전체 화면): 귀속 월·지급일, 지급/공제 항목 행, 지난 명세서 항목 불러오기,
 * 합계(지급·공제·실지급·소득세·지방소득세·비과세) 자동 계산, 수입 거래 연결(실지급액이 같은 거래 추천 / 새로 만들기).
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  computeTotals,
  createIncomeForPayslip,
  deletePayslip,
  findIncomeCandidates,
  getPayslip,
  getPreviousItems,
  guessNontaxable,
  savePayslip,
  taxKind,
  type IncomeCandidate,
  type PayslipItemInput,
  type PayslipSide,
} from '../db/payslips';
import { getSalaryCategoryIds } from '../db/yearEndTax';
import { useDb } from '../hooks/useDb';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { bumpDataVersion } from '../lib/dataVersion';
import { today as todayFn } from '../lib/date';
import { log } from '../lib/logger';
import { formatNumber, formatWon, parseAmount } from '../lib/money';
import { useStyles, useTheme } from '../lib/theme';
import { type Theme } from '../theme';
import { ConfirmDialog } from './ConfirmDialog';
import { DatePickerModal } from './Pickers';

/** 폼을 여는 대상 */
export type PayslipFormTarget =
  | { mode: 'new'; attachmentId: number | null; docDate: string | null }
  | { mode: 'edit'; id: number };

interface Props {
  target: PayslipFormTarget | null;
  onClose: () => void;
}

/** 입력 중인 항목 한 줄 */
interface Row {
  key: number;
  side: PayslipSide;
  name: string;
  amountText: string;
  taxable: boolean;
}

/** 폼 값 */
interface Draft {
  id?: number;
  attachmentId: number | null;
  ym: string;
  payDate: string | null;
  rows: Row[];
  memo: string;
  /** 연결한 수입 거래 */
  income: IncomeCandidate | null;
  /** 저장할 때 수입 거래를 새로 만든다 */
  createIncome: boolean;
}

let rowKey = 0;
/**
 * 새 입력 줄.
 */
const newRow = (side: PayslipSide, it?: PayslipItemInput): Row => ({
  key: ++rowKey,
  side,
  name: it?.name ?? '',
  amountText: it ? formatNumber(it.amount) : '',
  taxable: it?.taxable ?? true,
});

/**
 * 귀속 월을 옮긴다.
 * @param ym YYYY-MM
 * @param delta 개월 수
 */
const shiftYm = (ym: string, delta: number): string => {
  const total = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};

/**
 * 입력 줄 → 저장할 항목.
 */
const toItems = (rows: readonly Row[]): PayslipItemInput[] =>
  rows.map((r) => ({ side: r.side, name: r.name, amount: r.amountText ? parseAmount(r.amountText) : 0, taxable: r.taxable }));

/**
 * 명세서 입력 폼.
 */
export function PayslipForm({ target, onClose }: Props) {
  return (
    <Modal visible={target !== null} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      {target ? <FormBody target={target} onClose={onClose} /> : null}
    </Modal>
  );
}

/**
 * 폼 내용 (열릴 때마다 새로 그린다).
 */
function FormBody({ target, onClose }: { target: PayslipFormTarget; onClose: () => void }) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const { top, bottom } = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [salaryIds, setSalaryIds] = useState<number[]>([]);
  const [candidates, setCandidates] = useState<IncomeCandidate[]>([]);
  const [pickingDate, setPickingDate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // 처음 값: 고치기면 저장된 명세서, 새로면 이미지 문서 날짜 기준 + 지난 명세서 항목
  useEffect(() => {
    let alive = true;
    (async () => {
      const ids = await getSalaryCategoryIds(db);
      if (!alive) return;
      setSalaryIds(ids);
      if (target.mode === 'edit') {
        const p = await getPayslip(db, target.id);
        if (!alive || !p) return;
        let income: IncomeCandidate | null = null;
        if (p.incomeTransactionId) {
          income =
            (await db.first<IncomeCandidate>('SELECT id, date, title, amount FROM transactions WHERE id = ?', [p.incomeTransactionId])) ??
            null;
        }
        if (!alive) return;
        setDraft({
          id: p.id,
          attachmentId: p.attachmentId,
          ym: p.ym,
          payDate: p.payDate,
          rows: p.items.map((it) => newRow(it.side, it)),
          memo: p.memo,
          income,
          createIncome: false,
        });
        return;
      }
      const payDate = target.docDate;
      const ym = (payDate ?? todayFn()).slice(0, 7);
      const prev = await getPreviousItems(db, ym);
      if (!alive) return;
      setDraft({
        attachmentId: target.attachmentId,
        ym,
        payDate,
        rows: prev.length ? prev.map((it) => newRow(it.side, it)) : [newRow('pay'), newRow('deduct')],
        memo: '',
        income: null,
        createIncome: false,
      });
    })().catch((e) => log.error('명세서 폼 초기화 실패', e));
    return () => {
      alive = false;
    };
  }, [db, target]);

  const totals = draft ? computeTotals(toItems(draft.rows)) : null;
  const net = totals?.net ?? 0;

  // 실지급액이 같은 수입 거래 추천
  useEffect(() => {
    if (!draft || draft.income || net <= 0) return;
    let alive = true;
    const timer = setTimeout(() => {
      findIncomeCandidates(db, draft.ym, draft.payDate, net, salaryIds)
        .then((r) => alive && setCandidates(r))
        .catch((e) => log.error('수입 거래 추천 실패', e));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [db, draft, net, salaryIds]);

  if (!draft || !totals) return <View style={[styles.screen, { paddingTop: top }]} />;

  /**
   * 폼 값 일부를 바꾼다.
   */
  const change = (patch: Partial<Draft>): void => setDraft((d) => (d ? { ...d, ...patch } : d));
  /**
   * 한 줄을 고친다.
   */
  const changeRow = (key: number, patch: Partial<Row>): void =>
    change({ rows: draft.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) });

  /** 지난 명세서 항목으로 바꾼다 (이름·금액) */
  const loadPrevious = async (): Promise<void> => {
    try {
      const prev = await getPreviousItems(db, draft.ym, draft.id);
      if (!prev.length) {
        Alert.alert('지난 명세서가 없습니다');
        return;
      }
      change({ rows: prev.map((it) => newRow(it.side, it)) });
    } catch (e) {
      log.error('지난 명세서 불러오기 실패', e);
    }
  };

  /** 저장 (수입 거래 만들기를 골랐으면 먼저 만든다) */
  const save = async (): Promise<void> => {
    try {
      let incomeId = draft.income?.id ?? null;
      if (draft.createIncome) {
        if (!draft.payDate) {
          Alert.alert('지급일을 입력하세요');
          return;
        }
        incomeId = await createIncomeForPayslip(db, draft.payDate, net, salaryIds);
      }
      await savePayslip(
        db,
        {
          attachmentId: draft.attachmentId,
          ym: draft.ym,
          payDate: draft.payDate,
          items: toItems(draft.rows),
          memo: draft.memo,
          incomeTransactionId: incomeId,
        },
        draft.id,
      );
      bumpDataVersion();
      onClose();
    } catch (e) {
      log.error('명세서 저장 실패', e);
      Alert.alert('저장하지 못했습니다', e instanceof Error ? e.message : String(e));
    }
  };

  /** 삭제 */
  const remove = async (): Promise<void> => {
    setConfirmDelete(false);
    if (!draft.id) return;
    try {
      await deletePayslip(db, draft.id);
      bumpDataVersion();
      onClose();
    } catch (e) {
      log.error('명세서 삭제 실패', e);
    }
  };

  /**
   * 지급 또는 공제 항목 묶음.
   */
  const section = (side: PayslipSide, label: string, total: number) => (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{label}</Text>
        <Text style={styles.sectionTotal}>{formatWon(total)}</Text>
      </View>
      {draft.rows
        .filter((r) => r.side === side)
        .map((r) => {
          const kind = side === 'deduct' ? taxKind(r.name) : null;
          return (
            <View key={r.key} style={styles.itemRow}>
              <TextInput
                style={[styles.input, styles.nameInput]}
                value={r.name}
                onChangeText={(name) => {
                  // 이름으로 짐작한 비과세 여부가 바뀔 때만 따라 바꾼다 (직접 누른 값은 유지)
                  const flipped = side === 'pay' && guessNontaxable(name) !== guessNontaxable(r.name);
                  changeRow(r.key, flipped ? { name, taxable: !guessNontaxable(name) } : { name });
                }}
                placeholder="항목"
                placeholderTextColor={theme.colors.muted}
              />
              <TextInput
                style={[styles.input, styles.amountInput]}
                value={r.amountText}
                onChangeText={(t) => {
                  const digits = t.replace(/[^0-9]/g, '');
                  changeRow(r.key, { amountText: digits ? formatNumber(Number(digits)) : '' });
                }}
                keyboardType="number-pad"
                placeholder="0"
                placeholderTextColor={theme.colors.muted}
              />
              {side === 'pay' ? (
                <Pressable
                  style={[styles.flag, !r.taxable && styles.flagOn]}
                  onPress={() => changeRow(r.key, { taxable: !r.taxable })}
                  accessibilityRole="button"
                  accessibilityState={{ selected: !r.taxable }}
                >
                  <Text style={[styles.flagText, !r.taxable && styles.flagTextOn]}>비과세</Text>
                </Pressable>
              ) : (
                <Text style={styles.kind}>{kind === 'income' ? '소득세' : kind === 'local' ? '지방세' : ''}</Text>
              )}
              <Pressable
                hitSlop={8}
                onPress={() => change({ rows: draft.rows.filter((x) => x.key !== r.key) })}
                accessibilityLabel="항목 지우기"
              >
                <Text style={styles.remove}>✕</Text>
              </Pressable>
            </View>
          );
        })}
      <Pressable style={styles.addLine} onPress={() => change({ rows: [...draft.rows, newRow(side)] })}>
        <Text style={styles.addLineText}>+ {label} 항목</Text>
      </Pressable>
    </View>
  );

  const summary: [string, number][] = [
    ['실지급액', totals.net],
    ['소득세', totals.incomeTax],
    ['지방소득세', totals.localTax],
    ['비과세', totals.nontaxable],
  ];

  return (
    <View style={[styles.screen, { paddingTop: top, paddingBottom: keyboard }]}>
      <View style={styles.bar}>
        <Pressable hitSlop={8} onPress={onClose} accessibilityRole="button">
          <Text style={styles.barButton}>취소</Text>
        </Pressable>
        <Text style={styles.barTitle}>월급명세서</Text>
        <Pressable hitSlop={8} onPress={() => void save()} accessibilityRole="button">
          <Text style={[styles.barButton, styles.barSave]}>저장</Text>
        </Pressable>
      </View>
      <ScrollView
        style={{ backgroundColor: theme.colors.bg }}
        contentContainerStyle={[styles.content, { paddingBottom: (keyboard ? 0 : bottom) + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.line}>
          <Text style={styles.label}>귀속 월</Text>
          <View style={styles.ymNav}>
            <Pressable hitSlop={8} onPress={() => change({ ym: shiftYm(draft.ym, -1) })} accessibilityLabel="이전 달">
              <Ionicons name="chevron-back" size={22} color={theme.colors.text} />
            </Pressable>
            <Text style={styles.value}>
              {draft.ym.slice(0, 4)}년 {Number(draft.ym.slice(5, 7))}월
            </Text>
            <Pressable hitSlop={8} onPress={() => change({ ym: shiftYm(draft.ym, 1) })} accessibilityLabel="다음 달">
              <Ionicons name="chevron-forward" size={22} color={theme.colors.text} />
            </Pressable>
          </View>
        </View>
        <View style={styles.line}>
          <Text style={styles.label}>지급일</Text>
          <Pressable style={styles.dateBox} onPress={() => setPickingDate(true)} accessibilityRole="button">
            <Text style={[styles.value, !draft.payDate && { color: theme.colors.muted }]}>{draft.payDate ?? '-'}</Text>
          </Pressable>
        </View>

        <Pressable style={styles.loadPrev} onPress={() => void loadPrevious()} accessibilityRole="button">
          <Text style={styles.loadPrevText}>지난 명세서 항목 불러오기</Text>
        </Pressable>

        {section('pay', '지급', totals.gross)}
        {section('deduct', '공제', totals.deductionTotal)}

        <View style={styles.summary}>
          {summary.map(([k, v], i) => (
            <View key={k} style={styles.summaryRow}>
              <Text style={[styles.summaryLabel, i === 0 && styles.summaryMain]}>{k}</Text>
              <Text style={[styles.summaryValue, i === 0 && styles.summaryMain]}>{formatWon(v)}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.groupLabel}>수입 거래</Text>
        {draft.income ? (
          <View style={styles.incomeRow}>
            <Text style={styles.incomeText} numberOfLines={1}>
              {draft.income.date} · {draft.income.title} · {formatWon(draft.income.amount)}
            </Text>
            <Pressable hitSlop={8} onPress={() => change({ income: null })} accessibilityLabel="수입 거래 연결 해제">
              <Ionicons name="close-circle" size={22} color={theme.colors.muted} />
            </Pressable>
          </View>
        ) : draft.createIncome ? (
          <View style={styles.incomeRow}>
            <Text style={styles.incomeText} numberOfLines={1}>
              + {draft.payDate ?? '-'} · 월급 · {formatWon(net)}
            </Text>
            <Pressable hitSlop={8} onPress={() => change({ createIncome: false })} accessibilityLabel="수입 거래 만들기 취소">
              <Ionicons name="close-circle" size={22} color={theme.colors.muted} />
            </Pressable>
          </View>
        ) : (
          <>
            {net > 0
              ? candidates.map((c) => (
                  <Pressable key={c.id} style={styles.candidate} onPress={() => change({ income: c })} accessibilityRole="button">
                    <Text style={styles.incomeText} numberOfLines={1}>
                      {c.date} · {c.title} · {formatWon(c.amount)}
                    </Text>
                    <Text style={styles.candidateLink}>연결</Text>
                  </Pressable>
                ))
              : null}
            <Pressable style={styles.addLine} onPress={() => change({ createIncome: true })} disabled={net <= 0}>
              <Text style={[styles.addLineText, net <= 0 && { color: theme.colors.muted }]}>+ 수입 거래 만들기</Text>
            </Pressable>
          </>
        )}

        <Text style={styles.groupLabel}>메모</Text>
        <TextInput
          style={[styles.input, styles.memo]}
          value={draft.memo}
          onChangeText={(memo) => change({ memo })}
          multiline
          textAlignVertical="top"
        />

        {draft.id ? (
          <Pressable style={styles.delete} onPress={() => setConfirmDelete(true)} accessibilityRole="button">
            <Text style={styles.deleteText}>명세서 삭제</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <DatePickerModal
        visible={pickingDate}
        value={draft.payDate ?? `${draft.ym}-25`}
        onSelect={(payDate) => {
          change({ payDate });
          setPickingDate(false);
        }}
        onClose={() => setPickingDate(false)}
      />
      <ConfirmDialog
        visible={confirmDelete}
        message="명세서를 삭제할까요?"
        confirmText="삭제"
        cancelText="취소"
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      />
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.colors.header },
    bar: { height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, gap: 14 },
    barTitle: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '700', color: t.colors.headerText },
    barButton: { fontSize: 16, color: t.colors.headerText },
    barSave: { fontWeight: '700' },
    content: { padding: 16 },
    line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
    label: { fontSize: 15, color: t.colors.subText },
    value: { fontSize: 16, color: t.colors.text },
    ymNav: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    dateBox: { borderWidth: 1, borderColor: t.colors.border, borderRadius: t.radius, paddingHorizontal: 14, paddingVertical: 7 },
    loadPrev: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 7, borderRadius: t.radius, backgroundColor: t.colors.surface },
    loadPrevText: { fontSize: 14, color: t.colors.text },
    section: { marginTop: 18 },
    sectionHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingBottom: 6,
      marginBottom: 6,
      borderBottomWidth: 1,
      borderColor: t.colors.border,
    },
    sectionTitle: { fontSize: 16, fontWeight: '700', color: t.colors.text },
    sectionTotal: { fontSize: 16, fontWeight: '700', color: t.colors.text },
    itemRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
    input: {
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: t.radius,
      paddingHorizontal: 10,
      paddingVertical: 7,
      fontSize: 15,
      color: t.colors.text,
    },
    nameInput: { flex: 1 },
    amountInput: { width: 120, textAlign: 'right' },
    flag: { width: 54, alignItems: 'center', paddingVertical: 6, borderRadius: 12, backgroundColor: t.colors.surface },
    flagOn: { backgroundColor: t.colors.primary },
    flagText: { fontSize: 12, color: t.colors.subText },
    flagTextOn: { color: t.colors.onPrimary, fontWeight: '700' },
    kind: { width: 54, textAlign: 'center', fontSize: 12, color: t.colors.saturday },
    remove: { fontSize: 16, color: t.colors.muted, paddingHorizontal: 2 },
    addLine: { paddingVertical: 8 },
    addLineText: { fontSize: 15, color: t.colors.saturday },
    summary: { marginTop: 18, padding: 12, borderRadius: t.radius, backgroundColor: t.colors.surface, gap: 4 },
    summaryRow: { flexDirection: 'row', justifyContent: 'space-between' },
    summaryLabel: { fontSize: 14, color: t.colors.subText },
    summaryValue: { fontSize: 14, color: t.colors.text },
    summaryMain: { fontSize: 17, fontWeight: '700', color: t.colors.text },
    groupLabel: { fontSize: 13, color: t.colors.subText, marginTop: 18, marginBottom: 6 },
    incomeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
    incomeText: { flex: 1, fontSize: 15, color: t.colors.text },
    candidate: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
    candidateLink: { fontSize: 14, fontWeight: '700', color: t.colors.saturday },
    memo: { minHeight: 64 },
    delete: { marginTop: 24, padding: 12, borderRadius: t.radius, alignItems: 'center', backgroundColor: t.colors.surface },
    deleteText: { fontSize: 15, color: t.colors.danger },
  });

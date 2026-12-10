/**
 * 통계 > 수입 맨 아래 연말정산 예상 카드.
 * 총급여(급여 카테고리 합계 또는 직접 입력) / 소득공제(직접 입력 + 카드 사용률·카드공제)
 * / 세액공제(연금저축·IRP, 기타, 근로소득) / 예상 세금(+ 추가 납부, − 환급).
 * 소득공제·세액공제는 합계만 보이고 ▾를 누르면 상세 항목, 예상 금액을 누르면 계산 단계를 펼친다.
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { getCategories, type Category } from '../db/queries';
import {
  EMPTY_TAX_SETTINGS,
  getIncomeByCategories,
  getSalaryCategoryIds,
  getSpendingByDeductionKind,
  getTaxSettings,
  type SpendingByKind,
  type YearEndTaxSettings,
} from '../db/yearEndTax';
import { useDb } from '../hooks/useDb';
import { useDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { formatWon } from '../lib/money';
import { calcYearEndTax } from '../lib/yearEndTax';
import { type Theme } from '../theme';
import { useStyles, useTheme } from '../lib/theme';
import { YearEndTaxModal } from './YearEndTaxModal';

interface Loaded {
  year: number;
  settings: YearEndTaxSettings;
  salaryCategoryIds: number[];
  categorySalary: number;
  spending: SpendingByKind;
  categories: Category[];
}

/** 소수점 한 자리 퍼센트 */
const pct1 = (r: number): string => `${(Math.round(r * 1000) / 10).toFixed(1)}%`;

/** 부호 붙인 원화 (+1,000원 / −1,000원) */
const signedWon = (n: number): string => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatWon(Math.abs(n))}`;

/**
 * 연말정산 예상 카드.
 * @param year 연도
 */
export function YearEndTaxSection({ year }: { year: number }) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const version = useDataVersion();
  const [data, setData] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  /** 소득공제·세액공제 상세 펼침 */
  const [openIncome, setOpenIncome] = useState(false);
  const [openCredit, setOpenCredit] = useState(false);

  useEffect(() => {
    let alive = true;
    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    (async () => {
      const [{ settings }, ids, spending, categories] = await Promise.all([
        getTaxSettings(db, year),
        getSalaryCategoryIds(db),
        getSpendingByDeductionKind(db, from, to),
        getCategories(db, 'income'),
      ]);
      const categorySalary = await getIncomeByCategories(db, from, to, ids);
      if (alive) setData({ year, settings, salaryCategoryIds: ids, categorySalary, spending, categories });
    })().catch((e) => log.error('연말정산 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, year, version]);

  const d = data && data.year === year ? data : null;
  const settings = d?.settings ?? EMPTY_TAX_SETTINGS;
  const salary = settings.salaryOverride ?? d?.categorySalary ?? 0;
  const sp = d?.spending;
  const credit = (sp?.credit ?? 0) + (sp?.unset ?? 0);
  const debit = (sp?.debit ?? 0) + (sp?.cashReceipt ?? 0);
  const r = calcYearEndTax({
    salary,
    incomeDeductions: settings.incomeDeductions,
    creditSpend: credit,
    debitSpend: debit,
    pensionSavings: settings.pensionSavings,
    irp: settings.irp,
    taxCredits: settings.taxCredits,
    prepaidTax: settings.prepaidTax,
  });
  const thresholdGap = r.cardThreshold - r.cardSpend;
  const diffColor = r.diff > 0 ? theme.colors.expense : theme.colors.income;
  // 소득공제·세액공제 합계 (세액공제는 산출세액보다 커도 그대로 합친 금액)
  const incomeDeductionTotal = r.earnedIncomeDeduction + r.manualIncomeDeduction + r.cardDeduction;
  const taxCreditTotal = r.earnedIncomeCredit + r.pensionCredit + r.manualTaxCredit;
  // 연금저축 먼저 한도(600만)까지, IRP는 남은 합산 한도까지
  const pensionSavingsCredit = Math.floor(Math.min(Math.max(0, settings.pensionSavings), 6_000_000) * r.pensionRate);
  const irpCredit = r.pensionCredit - pensionSavingsCredit;
  const pensionRateText = r.pensionRate === 0.15 ? '15%' : '12%';

  return (
    <View style={styles.box}>
      <View style={styles.header}>
        <Text style={styles.title}>{year}년 연말정산 (예상)</Text>
        <Pressable style={styles.editButton} onPress={() => setEditing(true)} accessibilityLabel="연말정산 입력">
          <Text style={styles.editText}>입력</Text>
        </Pressable>
      </View>
      <View style={styles.divider} />

      <MajorRow label={`총급여${settings.salaryOverride != null ? ' (직접 입력)' : ''}`} value={formatWon(salary)} />

      <MajorRow
        label="소득공제"
        value={formatWon(incomeDeductionTotal)}
        open={openIncome}
        onToggle={() => setOpenIncome(!openIncome)}
      />
      {openIncome ? (
        <View style={styles.details}>
          <Row label="근로소득공제" value={formatWon(r.earnedIncomeDeduction)} />
          {settings.incomeDeductions.map((i, k) => (
            <Row key={k} label={i.name || '(이름 없음)'} value={formatWon(i.amount)} />
          ))}
          <Row label="카드공제" value={formatWon(r.cardDeduction)} />
          <View style={styles.cardBox}>
            <Row label="카드 등 사용액" value={`${formatWon(r.cardSpend)} (${pct1(r.cardUsageRate)})`} small />
            <Text style={styles.sub}>
              신용 {formatWon(credit)} · 체크·현금영수증 {formatWon(debit)}
              {salary > 0
                ? thresholdGap > 0
                  ? `\n총급여 25%(${formatWon(r.cardThreshold)})까지 ${formatWon(thresholdGap)} 남음`
                  : `\n총급여 25%(${formatWon(r.cardThreshold)}) 넘음`
                : ''}
            </Text>
            {sp && sp.unsetNames.length > 0 ? (
              <Text style={styles.warn}>
                공제 종류 미지정 {formatWon(sp.unset)} ({sp.unsetNames.join(', ')})
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}

      <MajorRow label="과세표준" value={formatWon(r.taxBase)} />

      <MajorRow
        label="세액공제"
        value={formatWon(taxCreditTotal)}
        open={openCredit}
        onToggle={() => setOpenCredit(!openCredit)}
      />
      {openCredit ? (
        <View style={styles.details}>
          <Row label="산출세액" value={formatWon(r.calculatedTax)} />
          <Row label="근로소득세액공제" value={`−${formatWon(r.earnedIncomeCredit)}`} />
          <Row label={`연금저축 ${pensionRateText}`} value={`−${formatWon(pensionSavingsCredit)}`} />
          <Row label={`IRP ${pensionRateText}`} value={`−${formatWon(irpCredit)}`} />
          {settings.taxCredits.map((i, k) => (
            <Row key={k} label={i.name || '(이름 없음)'} value={`−${formatWon(i.amount)}`} />
          ))}
        </View>
      ) : null}

      <Pressable style={styles.totalRow} onPress={() => setExpanded(!expanded)} accessibilityHint="누르면 계산 단계를 펼치거나 접기">
        <Text style={styles.totalLabel}>예상 세금 {expanded ? '▴' : '▾'}</Text>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[styles.totalValue, { color: diffColor }]}>{signedWon(r.diff)}</Text>
          <Text style={[styles.totalSub, { color: diffColor }]}>{r.diff > 0 ? '추가 납부' : r.diff < 0 ? '환급' : '±0'}</Text>
        </View>
      </Pressable>
      {expanded ? (
        <View style={styles.details}>
          <Row label="결정세액 (소득세)" value={formatWon(r.determinedTax)} />
          <Row label="지방소득세 (10%)" value={formatWon(r.localTax)} />
          <Row label="총 부담 세금" value={formatWon(r.totalTax)} />
          <Row label="기납부세액" value={`−${formatWon(r.prepaidTax)}`} />
        </View>
      ) : null}

      <YearEndTaxModal
        year={editing && d ? year : null}
        settings={settings}
        salaryCategoryIds={d?.salaryCategoryIds ?? []}
        categories={d?.categories ?? []}
        onClose={() => setEditing(false)}
      />
    </View>
  );
}

/** 상세 한 줄: 이름 + 금액 */
function Row({ label, value, bold, small }: { label: string; value: string; bold?: boolean; small?: boolean }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.row}>
      <Text style={[styles.label, bold && styles.bold, small && styles.small]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.value, bold && styles.bold, small && styles.small]}>{value}</Text>
    </View>
  );
}

/**
 * 큰 항목 한 줄 (총급여·소득공제·과세표준·세액공제). onToggle이 있으면 눌러서 상세를 펼친다.
 */
function MajorRow({ label, value, open, onToggle }: { label: string; value: string; open?: boolean; onToggle?: () => void }) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      style={styles.major}
      onPress={onToggle}
      disabled={!onToggle}
      accessibilityState={onToggle ? { expanded: !!open } : undefined}
    >
      <Text style={styles.majorLabel}>
        {label}
        {onToggle ? <Text style={styles.arrow}> {open ? '▴' : '▾'}</Text> : null}
      </Text>
      <Text style={styles.majorValue}>{value}</Text>
    </Pressable>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    box: { marginHorizontal: 12, marginBottom: 24, padding: 14, borderRadius: t.radius, backgroundColor: t.colors.surface, gap: 6 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { fontSize: 16, fontWeight: '700', color: t.colors.text },
    editButton: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: t.radius, backgroundColor: t.colors.primary },
    editText: { fontSize: 14, fontWeight: '700', color: t.colors.onPrimary },
    divider: { height: StyleSheet.hairlineWidth, backgroundColor: t.colors.border, marginVertical: 4 },
    major: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },
    majorLabel: { fontSize: 16, fontWeight: '700', color: t.colors.text },
    majorValue: { fontSize: 16, fontWeight: '700', color: t.colors.text },
    arrow: { fontSize: 13, color: t.colors.subText },
    details: { gap: 4, paddingLeft: 12, paddingBottom: 6 },
    cardBox: { paddingLeft: 12, gap: 2 },
    small: { fontSize: 13, color: t.colors.subText },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
    label: { flex: 1, fontSize: 14, color: t.colors.text },
    value: { fontSize: 14, color: t.colors.text },
    bold: { fontWeight: '700' },
    sub: { fontSize: 12, color: t.colors.subText },
    warn: { fontSize: 12, color: t.colors.danger },
    totalRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
      paddingTop: 10,
      marginTop: 6,
    },
    totalLabel: { fontSize: 16, fontWeight: '700', color: t.colors.text },
    totalValue: { fontSize: 20, fontWeight: '700' },
    totalSub: { fontSize: 12 },
  });

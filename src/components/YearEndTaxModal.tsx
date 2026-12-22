/**
 * 연말정산 입력 창: 급여 카테고리(여러 개), 총급여 직접 입력, 소득공제 항목, 연금저축·IRP,
 * 기타 세액공제 항목(기부 등), 기납부세액. 저장하면 그 해 값으로 남는다.
 */
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { getPayslipYearTotals, type PayslipYearTotals } from '../db/payslips';
import type { Category } from '../db/queries';
import { saveSalaryCategoryIds, saveTaxSettings, type YearEndTaxSettings } from '../db/yearEndTax';
import { useDb } from '../hooks/useDb';
import { bumpDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { formatNumber, formatWon, parseAmount } from '../lib/money';
import type { AmountItem } from '../lib/yearEndTax';
import { type Theme } from '../theme';
import { useStyles, useTheme } from '../lib/theme';

interface Props {
  /** 열려 있으면 연도, 닫혀 있으면 null */
  year: number | null;
  settings: YearEndTaxSettings;
  salaryCategoryIds: number[];
  /** 수입 카테고리 전체 */
  categories: Category[];
  onClose: () => void;
}

/** 입력 중인 이름·금액 한 줄 (금액은 콤마 붙은 글자) */
interface ItemDraft {
  name: string;
  amount: string;
}

/** 금액 → 입력 칸 글자 (0이면 빈칸) */
const toText = (n: number): string => (n > 0 ? formatNumber(n) : '');

/** 입력 중 자동 콤마 */
const commaInput = (v: string): string => toText(parseAmount(v));

/** 입력 줄 → 저장 항목 (이름·금액 둘 다 빈 줄은 버림) */
const toItems = (drafts: ItemDraft[]): AmountItem[] =>
  drafts
    .map((d) => ({ name: d.name.trim(), amount: parseAmount(d.amount) }))
    .filter((d) => d.name !== '' || d.amount > 0);

/**
 * 연말정산 입력 창. 닫혀 있으면 그리지 않아 열 때마다 저장된 값으로 새로 채워진다.
 */
export function YearEndTaxModal(props: Props) {
  return props.year !== null ? <Dialog {...props} year={props.year} /> : null;
}

/**
 * 열린 상태의 창.
 */
function Dialog({ year, settings, salaryCategoryIds, categories, onClose }: Props & { year: number }) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const [catIds, setCatIds] = useState<number[]>(salaryCategoryIds);
  const [salaryText, setSalaryText] = useState(settings.salaryOverride != null ? toText(settings.salaryOverride) : '');
  const [incomeDeductions, setIncomeDeductions] = useState<ItemDraft[]>(
    settings.incomeDeductions.map((i) => ({ name: i.name, amount: toText(i.amount) })),
  );
  const [pension, setPension] = useState(toText(settings.pensionSavings));
  const [irp, setIrp] = useState(toText(settings.irp));
  const [taxCredits, setTaxCredits] = useState<ItemDraft[]>(settings.taxCredits.map((i) => ({ name: i.name, amount: toText(i.amount) })));
  const [prepaid, setPrepaid] = useState(toText(settings.prepaidTax));
  /** 그해 월급명세서 합계 (없으면 null) */
  const [payslips, setPayslips] = useState<PayslipYearTotals | null>(null);

  useEffect(() => {
    let alive = true;
    getPayslipYearTotals(db, year)
      .then((t) => alive && setPayslips(t.count ? t : null))
      .catch((e) => log.error('명세서 연 합계 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, year]);

  const byId = new Map(categories.map((c) => [c.id, c]));
  const catLabel = (c: Category): string => {
    const parent = c.parent_id != null ? byId.get(c.parent_id) : undefined;
    return parent ? `${parent.name} > ${c.name}` : c.name;
  };
  // 대분류 바로 아래에 그 소분류
  const tops = categories.filter((c) => c.parent_id === null);
  const ordered = tops.flatMap((top) => [top, ...categories.filter((c) => c.parent_id === top.id)]);

  /** 급여 카테고리 켜고 끄기 */
  const toggleCat = (id: number): void => setCatIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  /** 저장하고 닫는다. */
  const save = (): void => {
    const next: YearEndTaxSettings = {
      salaryOverride: salaryText.trim() ? parseAmount(salaryText) : null,
      incomeDeductions: toItems(incomeDeductions),
      pensionSavings: parseAmount(pension),
      irp: parseAmount(irp),
      taxCredits: toItems(taxCredits),
      prepaidTax: parseAmount(prepaid),
    };
    Promise.all([saveTaxSettings(db, year, next), saveSalaryCategoryIds(db, catIds)])
      .then(() => {
        bumpDataVersion();
        onClose();
      })
      .catch((e) => log.error('연말정산 입력 저장 실패', e));
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior="height">
        <View style={styles.dialog}>
          <Text style={styles.title}>{year}년 연말정산 입력</Text>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <Text style={styles.section}>총급여</Text>
            <Text style={styles.label}>급여 카테고리</Text>
            <View style={styles.chips}>
              {ordered.map((c) => {
                const on = catIds.includes(c.id);
                return (
                  <Pressable
                    key={c.id}
                    style={[styles.chip, on && styles.chipOn]}
                    onPress={() => toggleCat(c.id)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{catLabel(c)}</Text>
                  </Pressable>
                );
              })}
            </View>
            <AmountField label="총급여 직접 입력" value={salaryText} onChange={setSalaryText} />
            {payslips ? (
              <FillButton
                text={`명세서 ${payslips.count}개월 과세 합계 ${formatWon(payslips.taxable)}`}
                onPress={() => setSalaryText(toText(payslips.taxable))}
              />
            ) : null}

            <Text style={styles.section}>소득공제</Text>
            <ItemList items={incomeDeductions} onChange={setIncomeDeductions} namePlaceholder="예) 인적공제" />

            <Text style={styles.section}>세액공제</Text>
            <AmountField label="연금저축 납입액" value={pension} onChange={setPension} />
            <AmountField label="IRP 납입액" value={irp} onChange={setIrp} />
            <ItemList items={taxCredits} onChange={setTaxCredits} namePlaceholder="예) 기부금" />

            <Text style={styles.section}>기납부세액</Text>
            <AmountField label="소득세 + 지방소득세" value={prepaid} onChange={setPrepaid} />
            {payslips ? (
              <FillButton
                text={`명세서 ${payslips.count}개월 ${formatWon(payslips.prepaidTax)}`}
                onPress={() => setPrepaid(toText(payslips.prepaidTax))}
              />
            ) : null}
          </ScrollView>
          <View style={styles.buttons}>
            <View style={{ flex: 1 }} />
            <Pressable style={styles.button} onPress={onClose}>
              <Text style={styles.buttonText}>취소</Text>
            </Pressable>
            <Pressable style={[styles.button, styles.primary]} onPress={save}>
              <Text style={[styles.buttonText, { color: theme.colors.onPrimary }]}>저장</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * 월급명세서 합계로 칸을 채우는 버튼.
 * @param text 버튼 글자 (명세서 개월 수·금액)
 */
function FillButton({ text, onPress }: { text: string; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable style={styles.fill} onPress={onPress} accessibilityRole="button">
      <Text style={styles.fillText}>↓ {text}</Text>
    </Pressable>
  );
}

/**
 * 이름표 + 금액 입력 칸 (입력 중 자동 콤마).
 */
function AmountField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.amountRow}>
        <TextInput
          style={[styles.field, styles.amountInput]}
          value={value}
          onChangeText={(v) => onChange(commaInput(v))}
          keyboardType="number-pad"
          placeholder="0"
          placeholderTextColor={theme.colors.subText}
        />
        <Text style={styles.won}>원</Text>
      </View>
    </>
  );
}

/**
 * 이름 + 금액 줄 목록. 줄 추가·삭제.
 */
function ItemList({
  items,
  onChange,
  namePlaceholder,
}: {
  items: ItemDraft[];
  onChange: (items: ItemDraft[]) => void;
  namePlaceholder: string;
}) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  /** i번째 줄을 바꾼다. */
  const update = (i: number, patch: Partial<ItemDraft>): void => onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  return (
    <>
      {items.map((it, i) => (
        <View key={i} style={styles.itemRow}>
          <TextInput
            style={[styles.field, styles.itemName]}
            value={it.name}
            onChangeText={(name) => update(i, { name })}
            placeholder={namePlaceholder}
            placeholderTextColor={theme.colors.subText}
          />
          <TextInput
            style={[styles.field, styles.itemAmount]}
            value={it.amount}
            onChangeText={(v) => update(i, { amount: commaInput(v) })}
            keyboardType="number-pad"
            placeholder="0"
            placeholderTextColor={theme.colors.subText}
          />
          <Pressable hitSlop={8} onPress={() => onChange(items.filter((_, j) => j !== i))} accessibilityLabel="줄 삭제">
            <Text style={styles.remove}>✕</Text>
          </Pressable>
        </View>
      ))}
      <Pressable style={styles.addRow} onPress={() => onChange([...items, { name: '', amount: '' }])}>
        <Text style={styles.addRowText}>+ 항목 추가</Text>
      </Pressable>
    </>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    fill: { alignSelf: 'flex-start', marginTop: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: t.radius, backgroundColor: t.colors.surface },
    fillText: { fontSize: 13, color: t.colors.saturday },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', paddingVertical: 40, paddingHorizontal: 16 },
    dialog: { flexShrink: 1, backgroundColor: t.colors.bg, borderRadius: t.radius + 4, paddingVertical: 16 },
    title: { fontSize: 18, fontWeight: '700', color: t.colors.text, paddingHorizontal: 18, marginBottom: 6 },
    body: { paddingHorizontal: 18, gap: 6, paddingBottom: 8 },
    section: { fontSize: 15, fontWeight: '700', color: t.colors.text, marginTop: 14 },
    label: { fontSize: 13, color: t.colors.subText, marginTop: 6 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
    chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: t.radius, borderWidth: 1, borderColor: t.colors.border },
    chipOn: { borderColor: t.colors.primary, backgroundColor: t.colors.surface },
    chipText: { fontSize: 13, color: t.colors.subText },
    chipTextOn: { color: t.colors.text, fontWeight: '700' },
    field: {
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: t.radius,
      paddingHorizontal: 10,
      paddingVertical: 8,
      backgroundColor: t.colors.surface,
      fontSize: 15,
      color: t.colors.text,
    },
    amountRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    amountInput: { flex: 1, textAlign: 'right' },
    won: { fontSize: 15, color: t.colors.text },
    itemRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    itemName: { flex: 1 },
    itemAmount: { width: 130, textAlign: 'right' },
    remove: { fontSize: 16, color: t.colors.subText, paddingHorizontal: 4 },
    addRow: { paddingVertical: 8 },
    addRowText: { fontSize: 14, color: t.colors.primary, fontWeight: '600' },
    buttons: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, paddingTop: 12 },
    button: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: t.radius, backgroundColor: t.colors.surface },
    buttonText: { fontSize: 15, color: t.colors.text, fontWeight: '600' },
    primary: { backgroundColor: t.colors.primary },
  });

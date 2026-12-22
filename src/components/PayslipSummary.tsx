/**
 * 보관함 > 월급명세서: 실수령·세금(소득세 + 지방소득세) 추이 막대 차트(12 / 24개월)와 월별 표(귀속 월·지급·공제·실지급).
 * 막대를 누르면 그 달 값, 표 줄을 누르면 그 명세서 이미지 상세로 간다.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { BarChart } from 'react-native-gifted-charts';
import { getPayslipTrend, listPayslips, type PayslipMonth, type PayslipRow } from '../db/payslips';
import { useDb } from '../hooks/useDb';
import { useDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { formatNumber, formatWon, shortWon } from '../lib/money';
import { useStyles, useTheme } from '../lib/theme';
import { type Theme } from '../theme';

/** 차트 기간 */
const RANGES = [12, 24] as const;
type Range = (typeof RANGES)[number];

/**
 * 명세서 추이·월별 표.
 */
export function PayslipSummary() {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const version = useDataVersion();
  const { width } = useWindowDimensions();
  const [rows, setRows] = useState<PayslipRow[]>([]);
  const [range, setRange] = useState<Range>(12);
  const [trend, setTrend] = useState<PayslipMonth[]>([]);
  const [picked, setPicked] = useState<string | null>(null);

  // 표 + 추이 (마지막 달 = 가장 최근 명세서 귀속 월)
  useEffect(() => {
    let alive = true;
    (async () => {
      const list = await listPayslips(db);
      const t = list.length ? await getPayslipTrend(db, list[0].ym, range) : [];
      if (!alive) return;
      setRows(list);
      setTrend(t);
    })().catch((e) => log.error('명세서 요약 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, range, version]);

  if (!rows.length) return null;

  const chartWidth = width - 20 - 60;
  const barWidth = Math.max(6, chartWidth / range - (range === 12 ? 8 : 4));
  const stackData = trend.map((m, i) => ({
    stacks: m.has
      ? [
          { value: m.net, color: theme.colors.income },
          { value: m.tax, color: theme.colors.expense },
        ]
      : [{ value: 0, color: theme.colors.muted }],
    // 24개월이면 라벨을 한 달 건너 하나씩
    label: range === 12 || i % 2 === 1 ? `${Number(m.ym.slice(5, 7))}월` : '',
    labelTextStyle: { fontSize: 10, color: m.ym === picked ? theme.colors.primary : theme.colors.subText },
  }));
  const pickedMonth = trend.find((m) => m.ym === picked);

  return (
    <View style={styles.wrap}>
      <View style={styles.rangeRow}>
        {RANGES.map((r) => (
          <Pressable
            key={r}
            style={[styles.range, r === range && styles.rangeOn]}
            onPress={() => setRange(r)}
            accessibilityRole="button"
            accessibilityState={{ selected: r === range }}
          >
            <Text style={[styles.rangeText, r === range && styles.rangeTextOn]}>{r}개월</Text>
          </Pressable>
        ))}
        <View style={styles.legend}>
          <View style={[styles.dot, { backgroundColor: theme.colors.income }]} />
          <Text style={styles.legendText}>실수령</Text>
          <View style={[styles.dot, { backgroundColor: theme.colors.expense }]} />
          <Text style={styles.legendText}>세금</Text>
        </View>
      </View>
      <BarChart
        stackData={stackData}
        disableScroll
        onPress={(_item: unknown, index: number) => setPicked(trend[index]?.ym ?? null)}
        width={chartWidth}
        height={160}
        barWidth={barWidth}
        spacing={range === 12 ? 8 : 4}
        initialSpacing={4}
        noOfSections={4}
        yAxisLabelWidth={44}
        formatYLabel={(v: string) => shortWon(Number(v))}
        yAxisTextStyle={{ fontSize: 10, color: theme.colors.subText }}
        yAxisThickness={0}
        xAxisColor={theme.colors.border}
        rulesColor={theme.colors.border}
      />
      {pickedMonth ? (
        <Text style={styles.picked}>
          {pickedMonth.ym.slice(0, 4)}년 {Number(pickedMonth.ym.slice(5, 7))}월 · 실수령 {formatWon(pickedMonth.net)} · 세금{' '}
          {formatWon(pickedMonth.tax)}
        </Text>
      ) : null}

      <View style={styles.table}>
        <View style={[styles.tableRow, styles.tableHead]}>
          <Text style={[styles.cellYm, styles.headText]}>귀속 월</Text>
          <Text style={[styles.cell, styles.headText]}>지급</Text>
          <Text style={[styles.cell, styles.headText]}>공제</Text>
          <Text style={[styles.cell, styles.headText]}>실지급</Text>
        </View>
        {rows.map((p) => (
          <Pressable
            key={p.id}
            style={styles.tableRow}
            disabled={!p.attachmentId}
            onPress={() => p.attachmentId && router.push({ pathname: '/attachment/[id]', params: { id: String(p.attachmentId) } })}
            accessibilityRole="button"
          >
            <Text style={styles.cellYm}>{p.ym.replace('-', '.')}</Text>
            <Text style={styles.cell}>{formatNumber(p.gross)}</Text>
            <Text style={styles.cell}>{formatNumber(p.deductionTotal)}</Text>
            <Text style={[styles.cell, styles.cellNet]}>{formatNumber(p.net)}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    wrap: { marginTop: 12 },
    rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
    range: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: t.colors.surface },
    rangeOn: { backgroundColor: t.colors.primary },
    rangeText: { fontSize: 13, color: t.colors.text },
    rangeTextOn: { color: t.colors.onPrimary, fontWeight: '700' },
    legend: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4 },
    dot: { width: 10, height: 10, borderRadius: 5, marginLeft: 6 },
    legendText: { fontSize: 12, color: t.colors.subText },
    picked: { marginTop: 6, fontSize: 13, color: t.colors.text, textAlign: 'center' },
    table: { marginTop: 12, borderRadius: t.radius, borderWidth: 1, borderColor: t.colors.border, overflow: 'hidden' },
    tableRow: {
      flexDirection: 'row',
      paddingHorizontal: 10,
      paddingVertical: 9,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
    },
    tableHead: { borderTopWidth: 0, backgroundColor: t.colors.surface },
    headText: { fontSize: 12, color: t.colors.subText, fontWeight: '600' },
    cellYm: { width: 64, fontSize: 14, color: t.colors.text },
    cell: { flex: 1, textAlign: 'right', fontSize: 14, color: t.colors.text },
    cellNet: { fontWeight: '700', color: t.colors.income },
  });

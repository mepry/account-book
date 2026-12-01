/**
 * 달 이동 줄: ← YYYY년 M월 → (계획 탭의 예산·TODO 공용).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { type Theme } from '../theme';
import { useStyles } from '../lib/theme';

/**
 * YYYY-MM에 개월 수를 더한다.
 * @param ym YYYY-MM
 * @param delta 더할 개월 수
 */
export function shiftYm(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map((s) => parseInt(s, 10));
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** 'YYYY-MM' → 'YYYY년 M월' */
export const ymLabel = (ym: string): string => `${ym.slice(0, 4)}년 ${parseInt(ym.slice(5), 10)}월`;

/**
 * 달 이동 줄.
 * @param ym 보고 있는 달 YYYY-MM
 * @param onChange 이동할 달
 */
export function MonthNav({ ym, onChange }: { ym: string; onChange: (ym: string) => void }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.controls}>
      <Pressable style={[styles.pill, styles.arrow]} onPress={() => onChange(shiftYm(ym, -1))} accessibilityLabel="이전 달">
        <Text style={styles.pillText}>←</Text>
      </Pressable>
      <View style={[styles.pill, { flex: 3 }]}>
        <Text style={styles.pillText}>{ymLabel(ym)}</Text>
      </View>
      <Pressable style={[styles.pill, styles.arrow]} onPress={() => onChange(shiftYm(ym, 1))} accessibilityLabel="다음 달">
        <Text style={styles.pillText}>→</Text>
      </Pressable>
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    // 바로 위에 세그먼트가 있어 위 여백은 두지 않는다
    controls: { flexDirection: 'row', gap: 6, padding: 6, paddingTop: 0 },
    pill: { flex: 1, backgroundColor: t.colors.surface, borderRadius: t.radius, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
    arrow: { flex: 1 },
    pillText: { fontSize: 17, color: t.colors.text },
  });

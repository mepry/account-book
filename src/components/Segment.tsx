/**
 * 화면 위쪽 나란히 놓는 세그먼트 버튼 (통계 지출/수입, 계획 예산/TODO).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { type Theme } from '../theme';
import { useStyles } from '../lib/theme';

/**
 * 세그먼트 버튼 묶음.
 * @param options 값·글자 목록
 * @param value 선택된 값
 * @param onChange 누른 값
 */
export function Segments<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.segments}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            style={[styles.segment, active && styles.segmentActive]}
            onPress={() => onChange(o.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    segments: { flexDirection: 'row', padding: 6, paddingTop: 14, gap: 6 },
    segment: { flex: 1, paddingVertical: 10, borderRadius: t.radius, backgroundColor: t.colors.surface, alignItems: 'center' },
    segmentActive: { backgroundColor: t.colors.primary },
    segmentText: { fontSize: 15, color: t.colors.text },
    segmentTextActive: { color: t.colors.onPrimary, fontWeight: '700' },
  });

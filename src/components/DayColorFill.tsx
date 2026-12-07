/**
 * 날짜 색 채우기. 부모를 꽉 채우며 고른 색 개수에 따라 나눠 칠한다.
 * 1개 전체 / 2개 좌우 반반 / 3개 위 2칸 + 아래 1칸 / 4개 2×2 격자.
 */
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colorRows, parseColors } from '../lib/dayColors';
import { dayColorValue } from '../theme';

interface Props {
  /** day_colors.color 값 (쉼표로 이은 색 키) */
  value: string | null | undefined;
  style?: StyleProp<ViewStyle>;
}

/** 색 키들을 격자로 칠한다. 색이 없으면 아무것도 그리지 않는다. */
export function DayColorFill({ value, style }: Props) {
  const rows = colorRows(parseColors(value));
  if (rows.length === 0) return null;
  return (
    <View style={[StyleSheet.absoluteFill, style]} pointerEvents="none">
      {rows.map((row, r) => (
        <View key={r} style={styles.row}>
          {row.map((key) => (
            <View key={key} style={[styles.piece, { backgroundColor: dayColorValue(key) }]} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row' },
  piece: { flex: 1 },
});

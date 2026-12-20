/**
 * 할 일 목록 화면 (일정 화면 오른쪽 위 '완료 / 전체'를 누르면 열림): 달별 시간 없는 할 일.
 */
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MonthNav } from '../components/MonthNav';
import { TodoList } from '../components/TodoList';
import { today as todayFn } from '../lib/date';
import { useTheme } from '../lib/theme';

/**
 * 할 일 목록 화면.
 */
export default function TodosScreen() {
  const theme = useTheme();
  const { bottom } = useSafeAreaInsets();
  const params = useLocalSearchParams<{ ym?: string }>();
  const [ym, setYm] = useState(params.ym && /^\d{4}-\d{2}$/.test(params.ym) ? params.ym : todayFn().slice(0, 7));
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg, paddingBottom: bottom }}>
      <TodoList ym={ym} header={<MonthNav ym={ym} onChange={setYm} />} />
    </View>
  );
}

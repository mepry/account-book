/**
 * 하단 탭: 가계부(지출 → 수입 → 일자, 다시 누르면 전환) / 계획 / 통계.
 */
import { Tabs } from 'expo-router';
import { Text, type ColorValue } from 'react-native';
import { BottomTabBar } from '../../components/BottomTabBar';
import { LEDGER_MODE_ICON, LEDGER_MODE_LABEL, useLedgerMode } from '../../lib/ledgerMode';
import { useTheme } from '../../lib/theme';

/** 글자 하나로 된 탭 아이콘 */
const icon = (glyph: string) =>
  function TabIcon({ color }: { color: ColorValue }) {
    return <Text style={{ color, fontSize: 18 }}>{glyph}</Text>;
  };

export default function TabLayout() {
  const { colors } = useTheme();
  // 가계부 탭 이름·아이콘은 지금 모드를 보여 준다
  const mode = useLedgerMode();
  return (
    <Tabs
      // 직접 만든 탭 바: 내비 버튼과 겹치지 않고, 누르면 칸 전체에 사각형 물결
      tabBar={(props) => <BottomTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: LEDGER_MODE_LABEL[mode], tabBarIcon: icon(LEDGER_MODE_ICON[mode]) }} />
      <Tabs.Screen name="budget" options={{ title: '계획', tabBarIcon: icon('₩') }} />
      <Tabs.Screen name="stats" options={{ title: '통계', tabBarIcon: icon('◔') }} />
    </Tabs>
  );
}

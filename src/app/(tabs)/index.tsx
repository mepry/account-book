/**
 * 가계부 탭: 가계부 화면(지출 / 수입) 또는 일정 화면.
 * 두 화면을 늘 같이 띄워 두고 보이는 쪽만 바꿔서, 전환할 때 빈 화면이 번쩍이지 않고 바로 바뀐다.
 * 이 탭에 이미 있을 때 탭을 다시 누르면 지출 → 수입 → 일정 → 지출 순서로 바뀐다.
 */
import { useNavigation } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { LedgerScreen } from '../../components/LedgerScreen';
import { ScheduleScreen } from '../../components/ScheduleScreen';
import { cycleLedgerMode, useLedgerMode, useLedgerScreen } from '../../lib/ledgerMode';

export default function LedgerTab() {
  const mode = useLedgerMode();
  const screen = useLedgerScreen();
  const navigation = useNavigation();

  useEffect(() => {
    // tabPress는 탭 이동 전에 오므로, 이때 이미 포커스면 "같은 탭을 다시 누른 것"
    // (다른 탭에서 돌아올 때는 화면을 그대로 둔다)
    const unsubscribe = navigation.addListener('tabPress' as never, () => {
      if (navigation.isFocused()) cycleLedgerMode();
    });
    return unsubscribe;
  }, [navigation]);

  return (
    <View style={styles.root}>
      <Layer active={screen === 'ledger'}>
        <LedgerScreen mode={mode} />
      </Layer>
      <Layer active={screen === 'schedule'}>
        <ScheduleScreen />
      </Layer>
    </View>
  );
}

/**
 * 화면 한 겹. 두 화면을 늘 그려 두고 보이는 쪽만 바로 바꾼다 (지출 → 수입처럼 애니메이션 없이).
 * 안 보이는 쪽은 투명하고 터치·접근성에서 빠진다.
 * @param active 지금 보이는 화면인지
 * @param children 화면
 */
function Layer({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <View
      style={[StyleSheet.absoluteFill, { opacity: active ? 1 : 0, zIndex: active ? 1 : 0 }]}
      pointerEvents={active ? 'auto' : 'none'}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});

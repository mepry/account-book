/**
 * 가계부 탭: 가계부 화면(지출 ↔ 수입) 또는 일정 화면.
 * 두 화면을 늘 같이 띄워 두고 보이는 쪽만 바꿔서, 전환할 때 빈 화면이 번쩍이지 않고 살짝 페이드로 바뀐다.
 * 가계부 화면에 이미 있을 때 탭을 다시 누르면 지출 ↔ 수입이 바뀐다. 일정 화면에서는 탭바가 숨는다.
 */
import { useNavigation } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { LedgerScreen } from '../../components/LedgerScreen';
import { ScheduleScreen } from '../../components/ScheduleScreen';
import { cycleLedgerMode, useLedgerMode, useLedgerScreen } from '../../lib/ledgerMode';

/** 전환 페이드 시간(ms) */
const FADE_MS = 150;

export default function LedgerTab() {
  const mode = useLedgerMode();
  const screen = useLedgerScreen();
  const navigation = useNavigation();

  useEffect(() => {
    // tabPress는 탭 이동 전에 오므로, 이때 이미 포커스면 "같은 탭을 다시 누른 것"
    // (다른 탭에서 돌아올 때는 모드를 그대로 둔다)
    if (screen !== 'ledger') return;
    const unsubscribe = navigation.addListener('tabPress' as never, () => {
      if (navigation.isFocused()) cycleLedgerMode();
    });
    return unsubscribe;
  }, [navigation, screen]);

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
 * 화면 한 겹. 보이게 되면 투명 → 불투명으로 페이드, 안 보이면 투명하고 터치·접근성에서 빠진다.
 * @param active 지금 보이는 화면인지
 * @param children 화면
 */
function Layer({ active, children }: { active: boolean; children: ReactNode }) {
  const [opacity] = useState(() => new Animated.Value(active ? 1 : 0));
  const first = useRef(true);
  // 그려지기 전에 시작값을 넣어야 한 프레임 번쩍이지 않는다
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (active) {
      // 위에 올라온 새 화면이 서서히 나타난다
      opacity.setValue(0);
      Animated.timing(opacity, { toValue: 1, duration: FADE_MS, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    } else {
      // 나가는 화면은 새 화면이 다 덮을 때까지 아래에 그대로 두었다가 감춘다 (그 사이 배경이 비치지 않게)
      Animated.timing(opacity, { toValue: 0, duration: 0, delay: FADE_MS, useNativeDriver: true }).start();
    }
  }, [active, opacity]);
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { opacity, zIndex: active ? 1 : 0 }]}
      pointerEvents={active ? 'auto' : 'none'}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});

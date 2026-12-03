/** 가계부 탭: 이미 이 탭에 있을 때 탭을 다시 누르면 지출 → 수입 → 일자 순으로 바뀐다. */
import { useNavigation } from 'expo-router';
import { useEffect } from 'react';
import { LedgerScreen } from '../../components/LedgerScreen';
import { cycleLedgerMode, useLedgerMode } from '../../lib/ledgerMode';

export default function LedgerTab() {
  const mode = useLedgerMode();
  const navigation = useNavigation();

  useEffect(() => {
    // tabPress는 탭 이동 전에 오므로, 이때 이미 포커스면 "같은 탭을 다시 누른 것"
    // (다른 탭에서 돌아올 때는 모드를 그대로 둔다)
    const unsubscribe = navigation.addListener('tabPress' as never, () => {
      if (navigation.isFocused()) cycleLedgerMode();
    });
    return unsubscribe;
  }, [navigation]);

  return <LedgerScreen mode={mode} />;
}

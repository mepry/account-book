/**
 * 관리 탭: 위쪽 [예산 | 보관함] 전환. 마지막으로 본 화면은 app_settings에 기억한다.
 */
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { getSetting, setSetting } from '../db/queries';
import { useDb } from '../hooks/useDb';
import { today as todayFn } from '../lib/date';
import { log } from '../lib/logger';
import { useTheme } from '../lib/theme';
import { ArchiveAddModal } from './ArchiveAddModal';
import { ArchiveView } from './ArchiveView';
import { BudgetView } from './BudgetScreen';
import { MonthNav } from './MonthNav';
import { Segments } from './Segment';
import { TabScreen, TodayButton, TopBar } from './TopBar';

/** 관리 탭 화면 */
type ManageView = 'budget' | 'archive';
/** 마지막으로 본 화면 설정 키 */
const MANAGE_VIEW_KEY = 'manage_view';
const VIEWS = [
  { value: 'budget', label: '예산' },
  { value: 'archive', label: '보관함' },
] as const;

/**
 * 관리 탭 화면.
 */
export function PlanScreen() {
  const theme = useTheme();
  const db = useDb();
  const today = todayFn();
  const [ym, setYm] = useState(today.slice(0, 7));
  const [view, setView] = useState<ManageView>('budget');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    getSetting(db, MANAGE_VIEW_KEY)
      .then((v) => v === 'archive' && setView('archive'))
      .catch((e) => log.error('관리 탭 설정 조회 실패', e));
  }, [db]);

  /**
   * 화면을 바꾸고 기억한다.
   * @param v 예산 / 보관함
   */
  const changeView = (v: ManageView): void => {
    setView(v);
    setSetting(db, MANAGE_VIEW_KEY, v).catch((e) => log.error('관리 탭 설정 저장 실패', e));
  };

  const segments = <Segments options={VIEWS} value={view} onChange={changeView} />;

  return (
    <TabScreen>
      {view === 'budget' ? (
        <>
          <TopBar title="관리" titleAccessory={<TodayButton onPress={() => setYm(today.slice(0, 7))} />} />
          <BudgetView
            ym={ym}
            header={
              <>
                {segments}
                <MonthNav ym={ym} onChange={setYm} />
              </>
            }
          />
        </>
      ) : (
        <>
          <TopBar title="관리">
            <Pressable style={styles.iconButton} hitSlop={8} onPress={() => setAdding(true)} accessibilityLabel="이미지 추가">
              <Ionicons name="add" size={32} color={theme.colors.headerText} />
            </Pressable>
          </TopBar>
          <ArchiveView header={segments} />
          <ArchiveAddModal visible={adding} onClose={() => setAdding(false)} />
        </>
      )}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  iconButton: { marginLeft: 'auto' },
});

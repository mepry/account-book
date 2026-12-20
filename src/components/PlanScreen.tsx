/**
 * 계획 탭: 달별 예산 화면 (할 일은 가계부 탭 일정 화면으로 옮겼다).
 */
import { useState } from 'react';
import { today as todayFn } from '../lib/date';
import { BudgetView } from './BudgetScreen';
import { MonthNav } from './MonthNav';
import { TabScreen, TodayButton, TopBar } from './TopBar';

/**
 * 계획 탭 화면.
 */
export function PlanScreen() {
  const today = todayFn();
  const [ym, setYm] = useState(today.slice(0, 7));

  return (
    <TabScreen>
      <TopBar title="계획" titleAccessory={<TodayButton onPress={() => setYm(today.slice(0, 7))} />} />
      <BudgetView ym={ym} header={<MonthNav ym={ym} onChange={setYm} />} />
    </TabScreen>
  );
}

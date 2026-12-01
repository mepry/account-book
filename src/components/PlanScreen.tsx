/**
 * 계획 탭: 위쪽 세그먼트로 [예산 | TODO]를 고른다.
 * 예산은 기존 예산 화면 그대로, TODO는 달별 할 일 목록. 달 이동 줄은 둘이 같이 쓴다.
 */
import { useState } from 'react';
import { today as todayFn } from '../lib/date';
import { BudgetView } from './BudgetScreen';
import { MonthNav } from './MonthNav';
import { Segments } from './Segment';
import { TodoList } from './TodoList';
import { TabScreen, TodayButton, TopBar } from './TopBar';

type PlanTab = 'budget' | 'todo';

const TAB_OPTIONS = [
  { value: 'budget', label: '예산' },
  { value: 'todo', label: 'TODO' },
] as const;

/**
 * 계획 탭 화면.
 */
export function PlanScreen() {
  const today = todayFn();
  const [tab, setTab] = useState<PlanTab>('budget');
  // 예산과 TODO가 같은 달을 본다 (탭을 바꿔도 보던 달 유지)
  const [ym, setYm] = useState(today.slice(0, 7));

  const header = (
    <>
      <Segments options={TAB_OPTIONS} value={tab} onChange={setTab} />
      <MonthNav ym={ym} onChange={setYm} />
    </>
  );

  return (
    <TabScreen>
      <TopBar
        title="계획"
        titleAccessory={<TodayButton onPress={() => setYm(today.slice(0, 7))} />}
      />
      {/* 세그먼트는 통계 탭처럼 본문과 함께 스크롤된다 */}
      {tab === 'budget' ? <BudgetView ym={ym} header={header} /> : <TodoList ym={ym} header={header} />}
    </TabScreen>
  );
}

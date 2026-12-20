/**
 * 계획 탭 > 예산: 한 달의 할부금 / 고정지출 / 예산을 위에서 아래로 보여준다.
 * - 할부금: 지출에 입력한 할부의 이번 달 분할 건 (자동 연동). 막대는 회차 진행률.
 * - 고정지출·예산: 카테고리별 계획 금액. 막대는 그 달 실제 사용액 / 계획 금액.
 * 머리 줄을 누르면 아래로 펼쳐진다. 고정지출·예산이 둘 다 비어 있으면 맨 위 버튼으로 지난 설정을 한 번에 가져온다.
 * 고정지출·예산 항목을 누르면 수정, 길게 누르면 그 항목 사용액에 들어간 지출 목록.
 * 고정지출·예산 어디에도 잡히지 않은 지출은 예산 영역 아래에 대분류별 '예산 0원' 항목으로 보여 준다 (저장 안 함).
 * 누르면 그 카테고리로 예산 추가 창이 열린다.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  copyBudgetItems,
  findPreviousBudgetMonth,
  getBudgetItems,
  getBudgetItemTransactions,
  getUnbudgetedItems,
  UNCATEGORIZED_ID,
  type BudgetItem,
  type BudgetKind,
} from '../db/budget';
import {
  getCategories,
  getDailyTotals,
  getMonthInstallments,
  type Category,
  type CategoryItem,
  type InstallmentItem,
} from '../db/queries';
import { useConfirmDelete } from '../hooks/useConfirmDelete';
import { useDb } from '../hooks/useDb';
import { bumpDataVersion, useDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { formatWon } from '../lib/money';
import { type Theme } from '../theme';
import { useStyles, useTheme } from '../lib/theme';
import { BudgetItemModal, KIND_LABELS, type BudgetEditTarget } from './BudgetItemModal';
import { ymLabel } from './MonthNav';
import { TransactionForm, type FormTarget } from './TransactionForm';
import { TransactionListSheet } from './TransactionListSheet';

type SectionKey = 'installment' | BudgetKind;


/**
 * 가로 막대. ratio가 1을 넘으면 꽉 채우고 경고색.
 * @param ratio 채울 비율
 * @param color 채움 색 (넘치면 무시)
 */
function Bar({ ratio, color }: { ratio: number; color?: string }) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const over = ratio > 1;
  return (
    <View style={styles.barTrack}>
      <View
        style={[
          styles.barFill,
          { width: `${Math.min(1, Math.max(0, ratio)) * 100}%`, backgroundColor: over ? theme.colors.danger : (color ?? theme.colors.primary) },
        ]}
      />
    </View>
  );
}

/**
 * 예산 화면 본문 (상단바는 계획 탭이 그린다).
 * @param ym 보고 있는 달 YYYY-MM
 * @param header 스크롤 맨 위에 놓을 것 (계획 탭 세그먼트·달 이동)
 */
export function BudgetView({ ym, header }: { ym: string; header?: ReactNode }) {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const db = useDb();
  const version = useDataVersion();
  const [data, setData] = useState<{
    ym: string;
    installments: InstallmentItem[];
    items: BudgetItem[];
    /** 예산 없는 지출 (예산 0원 가상 항목) */
    unbudgeted: BudgetItem[];
    income: number;
  }>({
    ym,
    installments: [],
    items: [],
    unbudgeted: [],
    income: 0,
  });
  const [categories, setCategories] = useState<Category[]>([]);
  const [prevMonths, setPrevMonths] = useState<Record<BudgetKind, string | null>>({ fixed: null, budget: null });
  const [open, setOpen] = useState<Record<SectionKey, boolean>>({ installment: false, fixed: false, budget: false });
  const [edit, setEdit] = useState<BudgetEditTarget | null>(null);
  const [form, setForm] = useState<FormTarget | null>(null);
  const confirmDelete = useConfirmDelete();
  /** 길게 눌러 지출 목록을 보고 있는 예산 항목 */
  const [listItem, setListItem] = useState<BudgetItem | null>(null);
  /** 그 항목의 지출 목록 (어느 항목 것인지 같이 들고 있어 이전 목록이 잠깐 보이지 않게 한다) */
  const [listData, setListData] = useState<{ id: number; items: CategoryItem[] } | null>(null);

  // 지출 목록: 수정·삭제 후(version)에도 다시 불러온다
  useEffect(() => {
    if (!listItem) return;
    let alive = true;
    getBudgetItemTransactions(db, listItem)
      .then((items) => alive && setListData({ id: listItem.id, items }))
      .catch((e) => log.error('예산 지출 목록 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, listItem, version]);

  useEffect(() => {
    let alive = true;
    Promise.all([
      getMonthInstallments(db, 'expense', ym, true),
      getBudgetItems(db, ym),
      getCategories(db, 'expense'),
      findPreviousBudgetMonth(db, ym, 'fixed'),
      findPreviousBudgetMonth(db, ym, 'budget'),
      // 이번 달 수입 (지출·수입 탭 기본값과 같이 통계 제외 항목은 뺀다)
      getDailyTotals(db, 'income', ym, false),
      getUnbudgetedItems(db, ym),
    ])
      .then(([installments, items, cats, prevFixed, prevBudget, incomeByDay, unbudgeted]) => {
        if (!alive) return;
        const income = Object.values(incomeByDay).reduce((a, v) => a + v, 0);
        setData({ ym, installments, items, unbudgeted, income });
        setCategories(cats);
        setPrevMonths({ fixed: prevFixed, budget: prevBudget });
      })
      .catch((e) => log.error('예산 조회 실패', e));
    return () => {
      alive = false;
    };
  }, [db, ym, version]);

  const { installments, items, unbudgeted, income } = data;
  const fixed = items.filter((i) => i.kind === 'fixed');
  // 예산 영역: 저장한 예산 다음에 예산 없는 지출(0원 가상 항목)
  const budgets = [...items.filter((i) => i.kind === 'budget'), ...unbudgeted];
  const sum = (list: { amount: number }[]): number => list.reduce((s, i) => s + i.amount, 0);
  const spentOf = (list: BudgetItem[]): number => list.reduce((s, i) => s + i.spent, 0);
  const installmentTotal = sum(installments);
  const planTotal = installmentTotal + sum(fixed) + sum(budgets);
  const spentTotal = installmentTotal + spentOf(fixed) + spentOf(budgets);

  // 이번 달 고정지출·예산이 둘 다 비어 있고(이 달 데이터를 다 불러온 뒤) 가져올 지난 설정이 있을 때만 가져오기 버튼을 보인다
  const canCopy = data.ym === ym && items.length === 0 && (prevMonths.fixed !== null || prevMonths.budget !== null);
  // 두 종류가 같은 달에서 오면 그 달 이름을, 다르면 '지난 설정'으로 보여 준다
  // (둘 다 없을 수 있으니 ! 단언 없이 null을 그대로 처리한다)
  const sourceYm = prevMonths.fixed ?? prevMonths.budget;
  const copyFrom =
    prevMonths.fixed && prevMonths.budget && prevMonths.fixed !== prevMonths.budget
      ? '지난'
      : sourceYm
        ? ymLabel(sourceYm)
        : '';
  const [copying, setCopying] = useState(false);

  /** 고정지출·예산을 각각 가장 최근에 설정한 달에서 이 달로 한 번에 가져온다. */
  const copyPrevious = async (): Promise<void> => {
    if (copying) return;
    setCopying(true);
    try {
      for (const kind of ['fixed', 'budget'] as const) {
        const from = prevMonths[kind];
        if (from) await copyBudgetItems(db, from, ym, kind);
      }
      bumpDataVersion();
    } catch (e) {
      log.error('지난 달 설정 가져오기 실패', e);
    } finally {
      setCopying(false);
    }
  };

  const toggle = (key: SectionKey): void => setOpen((o) => ({ ...o, [key]: !o[key] }));

  /** 고정지출·예산 영역 */
  const renderPlanSection = (kind: BudgetKind, list: BudgetItem[]) => {
    const planned = sum(list);
    const spent = spentOf(list);
    const isOpen = open[kind];
    return (
      <View style={styles.section}>
        <Pressable style={styles.sectionHeader} onPress={() => toggle(kind)} accessibilityState={{ expanded: isOpen }}>
          <View style={styles.headerRow}>
            <Text style={styles.sectionTitle}>
              {KIND_LABELS[kind]} <Text style={styles.count}>{list.length}개</Text>
            </Text>
            <Text style={styles.sectionAmount}>
              {formatWon(planned)} {isOpen ? '▴' : '▾'}
            </Text>
          </View>
          {planned > 0 || spent > 0 ? (
            <>
              <Bar ratio={planned > 0 ? spent / planned : 2} />
              <Text style={[styles.caption, spent > planned && { color: theme.colors.danger }]}>
                사용 {formatWon(spent)} · {spent > planned ? `${formatWon(spent - planned)} 초과` : `남음 ${formatWon(planned - spent)}`}
              </Text>
            </>
          ) : null}
        </Pressable>
        {isOpen ? (
          <View>
            {list.map((item) => {
              const over = item.spent > item.amount;
              return (
                <Pressable
                  key={item.id}
                  style={styles.item}
                  // 가상 항목은 그 카테고리로 예산 추가 (미분류는 카테고리 없이)
                  onPress={() =>
                    setEdit(
                      item.virtual
                        ? {
                            mode: 'add',
                            kind: 'budget',
                            categoryId: item.category_id === UNCATEGORIZED_ID ? undefined : item.category_id,
                          }
                        : { mode: 'edit', item },
                    )
                  }
                  // 길게 누르면 이 항목 사용액에 들어간 지출 목록
                  onLongPress={() => setListItem(item)}
                >
                  <View style={styles.headerRow}>
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      › {item.category}
                    </Text>
                    <Text style={styles.itemAmount}>{formatWon(item.amount)}</Text>
                  </View>
                  <Bar ratio={item.amount > 0 ? item.spent / item.amount : item.spent > 0 ? 2 : 0} />
                  <Text style={[styles.caption, over && { color: theme.colors.danger }]}>
                    사용 {formatWon(item.spent)}
                    {item.amount > 0 ? ` (${Math.round((item.spent / item.amount) * 100)}%)` : ''}
                    {over ? ` · ${formatWon(item.spent - item.amount)} 초과` : ''}
                  </Text>
                </Pressable>
              );
            })}
            <View style={styles.actions}>
              <Pressable style={styles.actionButton} onPress={() => setEdit({ mode: 'add', kind })}>
                <Text style={styles.actionText}>+ {KIND_LABELS[kind]} 추가</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <>
      <ScrollView style={{ backgroundColor: theme.colors.bg }} contentContainerStyle={styles.content}>
        {header}

        {canCopy ? (
          <Pressable
            style={[styles.copyButton, copying && styles.copyButtonBusy]}
            onPress={() => void copyPrevious()}
            disabled={copying}
            accessibilityRole="button"
          >
            <Text style={styles.copyTitle}>{copyFrom} 설정 가져오기</Text>
            <Text style={styles.copySub}>
              {[prevMonths.fixed && `고정지출 (${ymLabel(prevMonths.fixed)})`, prevMonths.budget && `예산 (${ymLabel(prevMonths.budget)})`]
                .filter(Boolean)
                .join(' · ')}
              을 이번 달로 복사해요
            </Text>
          </Pressable>
        ) : null}

        <View style={styles.summary}>
          <View style={styles.headerRow}>
            <Text style={styles.summaryLabel}>이번 달 수입</Text>
            <Text style={[styles.summaryAmount, { color: theme.colors.income }]}>{formatWon(income)}</Text>
          </View>
          <View style={styles.headerRow}>
            <Text style={styles.summaryLabel}>이번 달 계획</Text>
            <Text style={styles.summaryAmount}>{formatWon(planTotal)}</Text>
          </View>
          {planTotal > 0 ? <Bar ratio={spentTotal / planTotal} /> : null}
          <Text style={styles.caption}>할부금 + 고정지출·예산 사용액 {formatWon(spentTotal)}</Text>
          <View style={[styles.headerRow, styles.divider]}>
            <Text style={styles.summaryLabel}>수입 − 계획</Text>
            <Text style={[styles.leftover, { color: income - planTotal < 0 ? theme.colors.expense : theme.colors.income }]}>
              {income - planTotal < 0 ? '-' : ''}
              {formatWon(Math.abs(income - planTotal))}
            </Text>
          </View>
        </View>

        {/* 할부금 (지출에 입력한 할부 자동 연동) */}
        <View style={styles.section}>
          <Pressable style={styles.sectionHeader} onPress={() => toggle('installment')} accessibilityState={{ expanded: open.installment }}>
            <View style={styles.headerRow}>
              <Text style={styles.sectionTitle}>
                할부금 <Text style={styles.count}>{installments.length}건</Text>
              </Text>
              <Text style={styles.sectionAmount}>
                {formatWon(installmentTotal)} {open.installment ? '▴' : '▾'}
              </Text>
            </View>
          </Pressable>
          {open.installment ? (
            installments.length ? (
              installments.map((i) => (
                <Pressable key={i.id} style={styles.item} onPress={() => setForm({ mode: 'edit', id: i.edit_id })}>
                  <View style={styles.headerRow}>
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      › {i.title || '(내역 없음)'}
                    </Text>
                    <Text style={styles.itemAmount}>{formatWon(i.amount)}</Text>
                  </View>
                  <Bar ratio={i.installment_seq / i.installment_months} color={theme.colors.saturday} />
                  <Text style={styles.caption}>
                    {i.installment_seq}/{i.installment_months}회차 · 남은 {formatWon(i.remaining_amount)} · 총 {formatWon(i.total)}
                  </Text>
                </Pressable>
              ))
            ) : (
              <Text style={styles.empty}>이번 달 할부금이 없습니다</Text>
            )
          ) : null}
        </View>

        {renderPlanSection('fixed', fixed)}
        {renderPlanSection('budget', budgets)}
      </ScrollView>

      <BudgetItemModal
        target={edit}
        ym={ym}
        categories={categories}
        usedCategoryIds={items.map((i) => i.category_id)}
        onClose={() => setEdit(null)}
      />
      <TransactionListSheet
        // 수정 폼이 열려 있는 동안은 내려 두어 두 모달이 겹치지 않게 한다
        visible={listItem !== null && form === null}
        title={listItem?.category ?? ''}
        sub={listItem ? `${ymLabel(listItem.ym)} 사용 · 계획 ${formatWon(listItem.amount)}` : undefined}
        items={listItem && listData?.id === listItem.id ? listData.items : null}
        onClose={() => setListItem(null)}
        onPressItem={(id) => setForm({ mode: 'edit', id })}
        onLongPressItem={(it) => confirmDelete(it.edit_id, it.installment_seq !== null)}
      />
      <TransactionForm type="expense" target={form} onClose={() => setForm(null)} />
    </>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    content: { paddingBottom: 24 },
    summary: { marginHorizontal: 6, marginTop: 6, padding: 14, borderRadius: t.radius, borderWidth: 1, borderColor: t.colors.border, gap: 6 },
    summaryLabel: { fontSize: 15, color: t.colors.subText },
    summaryAmount: { fontSize: 20, fontWeight: '700', color: t.colors.text },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.colors.border, paddingTop: 8, marginTop: 2 },
    leftover: { fontSize: 17, fontWeight: '700' },
    section: { marginHorizontal: 6, marginTop: 10, backgroundColor: t.colors.surface, borderRadius: t.radius, overflow: 'hidden' },
    sectionHeader: { paddingVertical: 12, paddingHorizontal: 14, gap: 6 },
    headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    sectionTitle: { fontSize: 16, fontWeight: '700', color: t.colors.text },
    count: { fontSize: 13, fontWeight: '400', color: t.colors.subText },
    sectionAmount: { fontSize: 16, fontWeight: '700', color: t.colors.expense },
    item: {
      paddingVertical: 10,
      paddingHorizontal: 14,
      gap: 5,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
      backgroundColor: t.colors.bg,
    },
    itemTitle: { flex: 1, fontSize: 15, color: t.colors.text },
    itemAmount: { fontSize: 15, fontWeight: '600', color: t.colors.text },
    caption: { fontSize: 12, color: t.colors.subText },
    barTrack: { height: 8, borderRadius: 4, backgroundColor: t.colors.border, overflow: 'hidden' },
    barFill: { height: 8, borderRadius: 4 },
    empty: { padding: 14, fontSize: 13, color: t.colors.subText, backgroundColor: t.colors.bg },
    actions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      padding: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
      backgroundColor: t.colors.bg,
    },
    copyButton: { marginHorizontal: 6, marginTop: 6, paddingVertical: 14, paddingHorizontal: 16, borderRadius: t.radius, backgroundColor: t.colors.primary, gap: 4 },
    copyButtonBusy: { opacity: 0.5 },
    copyTitle: { textAlign: 'center', fontSize: 17, fontWeight: '700', color: t.colors.onPrimary },
    copySub: { textAlign: 'center', fontSize: 12, color: t.colors.onPrimary, opacity: 0.85 },
    actionButton: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: t.radius, borderWidth: 1, borderColor: t.colors.border },
    actionText: { fontSize: 14, color: t.colors.text },
  });

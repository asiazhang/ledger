import { computed, onMounted, reactive, ref, type Ref } from "vue";
import { api } from "@ledger/api";
import { useLoadable } from "@ledger/loadable";
import { formatLocalDateISO, toLocalDateISO } from "@ledger/utils/date";
import type {
  BalanceSheetReport,
  BudgetAnnualSummary,
  DashboardOverview,
  FinancialFreedomOverview,
  MonthlySummary,
  NetWorthTrendReport,
} from "@ledger/types";
import { usePortfolioOverview } from "@/investment/usePortfolioOverview";
import { monthRangeOffset } from "./monthRange";
import { fetchScheduledSummary, type ScheduledSummary } from "./scheduledSummary";

export interface SavingsGoalAggregate {
  activeCount: number;
  savedCents: number;
  targetCents: number;
  nativeCurrency: string;
}

export interface DashboardSlot<T> {
  readonly data: T | null;
  readonly loading: boolean;
  readonly error: string | null;
  refresh: () => Promise<void>;
}

const TREND_MONTHS_BACK = 11;

function recentTrendRange(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth() - TREND_MONTHS_BACK, 1);
  return {
    from: formatLocalDateISO(from.getFullYear(), from.getMonth(), 1),
    to: toLocalDateISO(now),
  };
}

function createSlot<T>(
  task: () => Promise<T>,
  options: { silent?: boolean; preserveOnError?: boolean } = {},
): DashboardSlot<T> {
  const preserveOnError = options.preserveOnError ?? true;
  const data = ref<T | null>(null) as Ref<T | null>;
  const { loading, error, run } = useLoadable(task, { silent: options.silent });

  async function refresh(): Promise<void> {
    const result = await run();
    if (result !== null) {
      data.value = result;
    } else if (!preserveOnError && error.value !== null) {
      data.value = null;
    }
  }

  return reactive({ data, loading, error, refresh }) as DashboardSlot<T>;
}

async function fetchSavingsGoalAggregate(): Promise<SavingsGoalAggregate> {
  const rows = await api.savingsGoalProgress();
  const active = rows.filter((row) => row.goal.status === "active");
  return {
    activeCount: active.length,
    savedCents: active.reduce((sum, row) => sum + row.saved_cents, 0),
    targetCents: active.reduce((sum, row) => sum + row.goal.target_amount_cents, 0),
    nativeCurrency: active[0]?.currency_code ?? rows[0]?.currency_code ?? "",
  };
}

export function useDashboardData() {
  const currentMonthRange = computed(() => monthRangeOffset(0));
  const prevMonthRange = computed(() => monthRangeOffset(-1));

  const overview = createSlot<DashboardOverview>(() => api.dashboardOverview());
  const budget = createSlot<BudgetAnnualSummary>(() => api.budgetAnnualSummary());
  const freedom = createSlot<FinancialFreedomOverview>(() => api.financialFreedom());
  const scheduled = createSlot<ScheduledSummary>(fetchScheduledSummary);
  const savings = createSlot<SavingsGoalAggregate>(fetchSavingsGoalAggregate);
  const sheet = createSlot<BalanceSheetReport>(() => api.balanceSheet(), {
    silent: true,
    preserveOnError: false,
  });
  const trend = createSlot<NetWorthTrendReport>(() => api.netWorthTrend(recentTrendRange()), {
    silent: true,
  });

  const monthlySlot = createSlot<{ month: MonthlySummary | null }>(async () => {
    const { monthKey, from, to } = currentMonthRange.value;
    const rows = await api.monthlySummary({ from, to });
    return { month: rows.find((m) => m.month === monthKey) ?? null };
  });
  const monthly = reactive({
    data: computed(() => monthlySlot.data?.month ?? null),
    loaded: computed(() => monthlySlot.data !== null),
    loading: computed(() => monthlySlot.loading),
    error: computed(() => monthlySlot.error),
    refresh: monthlySlot.refresh,
  });

  const prevMonthSlot = createSlot<{ month: MonthlySummary | null }>(
    async () => {
      const range = prevMonthRange.value;
      const rows = await api.monthlySummary({ from: range.from, to: range.to });
      return { month: rows.find((m) => m.month === range.monthKey) ?? null };
    },
    { silent: true, preserveOnError: false },
  );
  const prevMonthData = computed(() => prevMonthSlot.data?.month ?? null);
  const prevMonth = reactive({
    data: prevMonthData,
    hasData: computed(() => {
      const prev = prevMonthData.value;
      return (
        prev !== null &&
        (prev.income_cents !== 0 || prev.expense_cents !== 0 || prev.refund_cents !== 0)
      );
    }),
    loading: computed(() => prevMonthSlot.loading),
    error: computed(() => prevMonthSlot.error),
    refresh: prevMonthSlot.refresh,
  });

  const isEmptyLedger = ref(false);
  const emptyLedgerResolved = ref(false);
  const emptyLedgerLoader = useLoadable(
    async () => {
      const [accounts, range] = await Promise.all([api.listAccounts(), api.reportDateRange()]);
      return (accounts?.length ?? 0) === 0 && range?.min_date == null;
    },
    { silent: true },
  );

  async function refreshEmptyLedger(): Promise<void> {
    const result = await emptyLedgerLoader.run();
    if (result !== null) {
      isEmptyLedger.value = result;
      emptyLedgerResolved.value = true;
    } else if (emptyLedgerLoader.error.value !== null && !emptyLedgerLoader.loading.value) {
      isEmptyLedger.value = false;
      emptyLedgerResolved.value = true;
    }
  }

  const emptyLedger = reactive({
    isEmpty: isEmptyLedger,
    resolved: emptyLedgerResolved,
    refresh: refreshEmptyLedger,
  });

  const portfolio = reactive(usePortfolioOverview());

  async function refreshAll(): Promise<void> {
    await Promise.all([
      overview.refresh(),
      monthly.refresh(),
      prevMonth.refresh(),
      sheet.refresh(),
      trend.refresh(),
      budget.refresh(),
      freedom.refresh(),
      portfolio.refresh(),
      scheduled.refresh(),
      savings.refresh(),
      emptyLedger.refresh(),
    ]);
  }

  onMounted(() => {
    void overview.refresh();
    void monthly.refresh();
    void prevMonth.refresh();
    void sheet.refresh();
    void trend.refresh();
    void budget.refresh();
    void freedom.refresh();
    void scheduled.refresh();
    void savings.refresh();
    void emptyLedger.refresh();
  });

  return {
    currentMonthRange,
    overview,
    monthly,
    prevMonth,
    sheet,
    trend,
    budget,
    freedom,
    scheduled,
    savings,
    emptyLedger,
    portfolio,
    refreshAll,
  };
}

import { signal } from "nsh";
import {
  LedgerAccounts,
  LedgerBudget,
  LedgerFinancialFreedom,
  LedgerInvestment,
  LedgerReports,
  LedgerSavingsGoal,
  LedgerScheduled,
  createLatestWins,
  normalizeNativeError,
} from "../../api";
import type {
  Account,
  BalanceSheetReport,
  BudgetAnnualSummary,
  BudgetProgress,
  CumulativePnlNativeTotal,
  DashboardNetWorthSnapshot,
  DashboardOverview,
  FinancialFreedomOverview,
  Holding,
  MonthlySummary,
  NetWorthTrendReport,
  ReportDateRange,
  SavingsGoalProgress,
  ScheduledTransactionWithExt,
  SubscriptionSpendOverview,
} from "../../types";
import { activeBookId, onBookReset, onBookSwitched } from "../../state/bookStore";
import { onGateLeaveReady } from "../../state/encryptionGate";
import { subscribeLedgerChanged } from "../../state/referenceStore";
import {
  computeBudgetHighlightAggregate,
  computeSavingsGoalAggregate,
  monthRangeOffset,
  recentTrendRange,
  rowStatCardValues,
  summarizeScheduled,
  toPortfolioRows,
  type BudgetHighlightAggregate,
  type PortfolioRow,
  type SavingsGoalAggregate,
  type ScheduledSummary,
  type StatCardValue,
} from "./dashboardHelpers";

export interface DashboardSlot<T> {
  data: () => T | null;
  loading: () => boolean;
  error: () => string | null;
  refresh: () => Promise<void>;
}

interface PortfolioSnapshot {
  rows: PortfolioRow[];
  cumulative: { cents: number; currencyCode: string } | null;
}

interface DashboardSlotMap {
  overview: DashboardOverview | null;
  sheet: BalanceSheetReport | null;
  trend: NetWorthTrendReport | null;
  monthly: { month: MonthlySummary | null } | null;
  prevMonth: { month: MonthlySummary | null } | null;
  budget: BudgetAnnualSummary | null;
  budgetItems: BudgetHighlightAggregate | null;
  freedom: FinancialFreedomOverview | null;
  scheduled: ScheduledSummary | null;
  savings: SavingsGoalAggregate | null;
}

interface DashboardSnapshot extends DashboardSlotMap {
  bookId: string | null;
  emptyLedgerResolved: boolean;
  emptyLedgerIsEmpty: boolean;
  emptyLedgerConfirmedNonEmpty: boolean;
  portfolio: PortfolioSnapshot;
}

function createEmptySnapshot(bookId: string | null): DashboardSnapshot {
  return {
    bookId,
    emptyLedgerResolved: false,
    emptyLedgerIsEmpty: false,
    emptyLedgerConfirmedNonEmpty: false,
    overview: null,
    sheet: null,
    trend: null,
    monthly: null,
    prevMonth: null,
    budget: null,
    budgetItems: null,
    freedom: null,
    scheduled: null,
    savings: null,
    portfolio: {
      rows: [],
      cumulative: null,
    },
  };
}

let cachedSnapshot: DashboardSnapshot | null = null;
let snapshotEpoch = 0;

export function resetDashboardSnapshot(): void {
  cachedSnapshot = null;
  snapshotEpoch += 1;
}

onBookReset(resetDashboardSnapshot);
onGateLeaveReady(resetDashboardSnapshot);

function ensureSnapshotForCurrentBook(createIfMissing: boolean): DashboardSnapshot | null {
  const currentBookId = activeBookId();
  if (
    cachedSnapshot !== null &&
    cachedSnapshot.bookId !== null &&
    currentBookId !== null &&
    cachedSnapshot.bookId !== currentBookId
  ) {
    resetDashboardSnapshot();
  }
  if (cachedSnapshot === null) {
    if (!createIfMissing) return null;
    cachedSnapshot = createEmptySnapshot(currentBookId);
    return cachedSnapshot;
  }
  if (cachedSnapshot.bookId === null && currentBookId !== null) {
    cachedSnapshot.bookId = currentBookId;
  }
  return cachedSnapshot;
}

function writeSnapshot(epoch: number, patch: Partial<Omit<DashboardSnapshot, "bookId">>): void {
  if (epoch !== snapshotEpoch) return;
  const target = ensureSnapshotForCurrentBook(true);
  if (target === null) return;
  Object.assign(target, patch);
}

function writePortfolioSnapshot(epoch: number, patch: Partial<PortfolioSnapshot>): void {
  if (epoch !== snapshotEpoch) return;
  const target = ensureSnapshotForCurrentBook(true);
  if (target === null) return;
  Object.assign(target.portfolio, patch);
}

interface InternalSlot<T> extends DashboardSlot<T> {
  reset: () => void;
}
function createSlot<T>(
  task: () => Promise<T>,
  options: {
    preserveOnError?: boolean;
    initialData?: T | null;
    onResolved?: (value: T | null, epoch: number) => void;
  } = {},
): InternalSlot<T> {
  const preserveOnError = options.preserveOnError ?? true;
  const data = signal<T | null>(options.initialData ?? null);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const latestWins = createLatestWins();

  async function refresh(): Promise<void> {
    const epoch = snapshotEpoch;
    loading.set(true);
    error.set(null);
    try {
      const outcome = await latestWins.run(task);
      if (outcome.stale || epoch !== snapshotEpoch) return;
      data.set(outcome.value);
      options.onResolved?.(outcome.value, epoch);
    } catch (err) {
      if (epoch !== snapshotEpoch) return;
      error.set(normalizeNativeError(err).message);
      if (!preserveOnError) {
        data.set(null);
        options.onResolved?.(null, epoch);
      }
    } finally {
      if (epoch === snapshotEpoch) {
        loading.set(false);
      }
    }
  }

  function reset(): void {
    latestWins.cancel();
    data.set(null);
    loading.set(false);
    error.set(null);
  }

  return { data, loading, error, refresh, reset };
}

export interface PortfolioState {
  rows: () => PortfolioRow[];
  loading: () => boolean;
  error: () => string | null;
  marketValue: () => StatCardValue;
  unrealizedPnl: () => StatCardValue;
  cumulativePnl: () => StatCardValue;
  nativeCurrency: () => string | null;
  refresh: () => Promise<void>;
}

interface InternalPortfolioState extends PortfolioState {
  reset: () => void;
}

function createPortfolioState(initial?: PortfolioSnapshot): InternalPortfolioState {
  const rows = signal<PortfolioRow[]>(initial?.rows ?? []);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const cumulativeData = signal<{ cents: number; currencyCode: string } | null>(
    initial?.cumulative ?? null,
  );
  const cumulativeError = signal<string | null>(null);
  const rowsLatest = createLatestWins();
  const cumLatest = createLatestWins();

  async function refreshRows(): Promise<void> {
    const epoch = snapshotEpoch;
    loading.set(true);
    error.set(null);
    try {
      const outcome = await rowsLatest.run(async () => {
        const holdings = (await LedgerInvestment.listHoldings()) as Holding[];
        return toPortfolioRows(holdings);
      });
      if (outcome.stale || epoch !== snapshotEpoch) return;
      rows.set(outcome.value);
      writePortfolioSnapshot(epoch, { rows: outcome.value });
    } catch (err) {
      if (epoch !== snapshotEpoch) return;
      error.set(normalizeNativeError(err).message);
    } finally {
      if (epoch === snapshotEpoch) {
        loading.set(false);
      }
    }
  }

  async function refreshCumulative(): Promise<void> {
    const epoch = snapshotEpoch;
    cumulativeError.set(null);
    try {
      const outcome = await cumLatest.run(
        () => LedgerInvestment.cumulativePnlNativeTotal() as Promise<CumulativePnlNativeTotal>,
      );
      if (outcome.stale || epoch !== snapshotEpoch) return;
      const value = {
        cents: outcome.value.total_cents,
        currencyCode: outcome.value.native_currency,
      };
      cumulativeData.set(value);
      writePortfolioSnapshot(epoch, { cumulative: value });
    } catch (err) {
      if (epoch !== snapshotEpoch) return;
      cumulativeError.set(normalizeNativeError(err).message);
    }
  }

  async function refresh(): Promise<void> {
    await Promise.all([refreshRows(), refreshCumulative()]);
  }

  function reset(): void {
    rowsLatest.cancel();
    cumLatest.cancel();
    rows.set([]);
    loading.set(false);
    error.set(null);
    cumulativeData.set(null);
    cumulativeError.set(null);
  }

  return {
    rows,
    loading,
    error,
    marketValue: () => rowStatCardValues(rows()).marketValue,
    unrealizedPnl: () => rowStatCardValues(rows()).unrealizedPnl,
    cumulativePnl: () => ({
      cents: cumulativeData()?.cents ?? null,
      missingPriceCount: 0,
      rateMissingCount: 0,
      error: cumulativeError(),
    }),
    nativeCurrency: () => cumulativeData()?.currencyCode ?? null,
    refresh,
    reset,
  };
}

export interface DashboardController {
  currentMonthRange: () => ReturnType<typeof monthRangeOffset>;
  overview: DashboardSlot<DashboardOverview>;
  sheet: DashboardSlot<BalanceSheetReport>;
  trend: DashboardSlot<NetWorthTrendReport>;
  monthly: DashboardSlot<{ month: MonthlySummary | null }>;
  prevMonth: DashboardSlot<{ month: MonthlySummary | null }>;
  budget: DashboardSlot<BudgetAnnualSummary>;
  budgetItems: DashboardSlot<BudgetHighlightAggregate>;
  freedom: DashboardSlot<FinancialFreedomOverview>;
  scheduled: DashboardSlot<ScheduledSummary>;
  savings: DashboardSlot<SavingsGoalAggregate>;
  portfolio: PortfolioState;
  emptyLedgerResolved: () => boolean;
  emptyLedgerIsEmpty: () => boolean;
  refreshAll: () => Promise<void>;
  start: () => () => void;
}

export function createDashboardController(): DashboardController {
  const currentMonthRange = () => monthRangeOffset(0);
  const prevMonthRange = () => monthRangeOffset(-1);

  const snapshot = ensureSnapshotForCurrentBook(false);
  const initial = snapshot?.emptyLedgerResolved ? snapshot : null;

  function createSnapshotSlot<K extends keyof DashboardSlotMap>(
    key: K,
    task: () => Promise<NonNullable<DashboardSlotMap[K]>>,
    options?: { preserveOnError?: boolean },
  ): InternalSlot<NonNullable<DashboardSlotMap[K]>> {
    return createSlot<NonNullable<DashboardSlotMap[K]>>(task, {
      preserveOnError: options?.preserveOnError,
      initialData: (initial?.[key] ?? null) as NonNullable<DashboardSlotMap[K]> | null,
      onResolved: (value, epoch) => {
        writeSnapshot(epoch, { [key]: value } as Partial<DashboardSlotMap>);
      },
    });
  }

  const overviewData = signal<DashboardOverview | null>(initial?.overview ?? null);
  const sheetData = signal<BalanceSheetReport | null>(initial?.sheet ?? null);
  const trendData = signal<NetWorthTrendReport | null>(initial?.trend ?? null);
  const snapshotLoading = signal(false);
  const snapshotError = signal<string | null>(null);
  let snapshotVersion = 0;

  async function refreshNetWorthSnapshot(): Promise<void> {
    const epoch = snapshotEpoch;
    snapshotVersion += 1;
    const ticket = snapshotVersion;
    snapshotLoading.set(true);
    snapshotError.set(null);
    try {
      const range = recentTrendRange();
      const payload = (await LedgerReports.dashboardNetWorthSnapshot(
        range.from,
        range.to,
      )) as DashboardNetWorthSnapshot;
      if (ticket !== snapshotVersion || epoch !== snapshotEpoch) return;
      overviewData.set(payload.overview);
      sheetData.set(payload.balance_sheet);
      trendData.set(payload.net_worth_trend);
      writeSnapshot(epoch, {
        overview: payload.overview,
        sheet: payload.balance_sheet,
        trend: payload.net_worth_trend,
      });
    } catch (err) {
      if (ticket !== snapshotVersion || epoch !== snapshotEpoch) return;
      snapshotError.set(normalizeNativeError(err).message);
    } finally {
      if (ticket === snapshotVersion && epoch === snapshotEpoch) {
        snapshotLoading.set(false);
      }
    }
  }

  function resetNetWorthSnapshot(): void {
    snapshotVersion += 1;
    overviewData.set(null);
    sheetData.set(null);
    trendData.set(null);
    snapshotLoading.set(false);
    snapshotError.set(null);
  }

  const overview: InternalSlot<DashboardOverview> = {
    data: overviewData,
    loading: snapshotLoading,
    error: snapshotError,
    refresh: refreshNetWorthSnapshot,
    reset: resetNetWorthSnapshot,
  };
  const sheet: InternalSlot<BalanceSheetReport> = {
    data: sheetData,
    loading: snapshotLoading,
    error: snapshotError,
    refresh: refreshNetWorthSnapshot,
    reset: resetNetWorthSnapshot,
  };
  const trend: InternalSlot<NetWorthTrendReport> = {
    data: trendData,
    loading: snapshotLoading,
    error: snapshotError,
    refresh: refreshNetWorthSnapshot,
    reset: resetNetWorthSnapshot,
  };
  const monthly = createSnapshotSlot("monthly", async () => {
    const range = currentMonthRange();
    const rows = (await LedgerReports.monthlySummary(
      range.year,
      range.from,
      range.to,
    )) as MonthlySummary[];
    return { month: rows.find((m) => m.month === range.monthKey) ?? null };
  });
  const prevMonth = createSnapshotSlot(
    "prevMonth",
    async () => {
      const range = prevMonthRange();
      const rows = (await LedgerReports.monthlySummary(
        range.year,
        range.from,
        range.to,
      )) as MonthlySummary[];
      return { month: rows.find((m) => m.month === range.monthKey) ?? null };
    },
    { preserveOnError: false },
  );
  const budget = createSnapshotSlot(
    "budget",
    () => LedgerBudget.budgetAnnualSummary(null) as Promise<BudgetAnnualSummary>,
  );
  const budgetItems = createSnapshotSlot("budgetItems", async () => {
    const rows = (await LedgerBudget.budgetProgress(null)) as BudgetProgress[];
    return computeBudgetHighlightAggregate(rows);
  });
  const freedom = createSnapshotSlot(
    "freedom",
    () => LedgerFinancialFreedom.financialFreedom() as Promise<FinancialFreedomOverview>,
  );
  const scheduled = createSnapshotSlot("scheduled", async () => {
    const [plans, spent] = await Promise.all([
      LedgerScheduled.listScheduledTransactions() as Promise<ScheduledTransactionWithExt[]>,
      LedgerScheduled.subscriptionSpendOverview(null) as Promise<SubscriptionSpendOverview>,
    ]);
    return summarizeScheduled(plans, spent);
  });
  const savings = createSnapshotSlot("savings", async () => {
    const rows = (await LedgerSavingsGoal.savingsGoalProgress()) as SavingsGoalProgress[];
    return computeSavingsGoalAggregate(rows);
  });
  const portfolio = createPortfolioState(initial?.portfolio);

  const emptyLedgerResolved = signal(initial?.emptyLedgerResolved ?? false);
  const emptyLedgerIsEmpty = signal(initial?.emptyLedgerIsEmpty ?? false);
  let emptyLedgerConfirmedNonEmpty = initial?.emptyLedgerConfirmedNonEmpty ?? false;
  const emptyLatest = createLatestWins();

  function resetAllSlots(): void {
    emptyLatest.cancel();
    emptyLedgerResolved.set(false);
    emptyLedgerIsEmpty.set(false);
    emptyLedgerConfirmedNonEmpty = false;
    overview.reset();
    sheet.reset();
    trend.reset();
    monthly.reset();
    prevMonth.reset();
    budget.reset();
    budgetItems.reset();
    freedom.reset();
    scheduled.reset();
    savings.reset();
    portfolio.reset();
  }

  async function refreshEmptyLedger(): Promise<void> {
    const epoch = snapshotEpoch;
    try {
      const outcome = await emptyLatest.run(async () => {
        const [accounts, range] = await Promise.all([
          LedgerAccounts.listAccounts() as Promise<Account[]>,
          LedgerReports.reportDateRange() as Promise<ReportDateRange>,
        ]);
        return (accounts?.length ?? 0) === 0 && range?.min_date == null;
      });
      if (outcome.stale || epoch !== snapshotEpoch) return;
      emptyLedgerConfirmedNonEmpty = !outcome.value;
      emptyLedgerIsEmpty.set(outcome.value);
      emptyLedgerResolved.set(true);
      writeSnapshot(epoch, {
        emptyLedgerResolved: true,
        emptyLedgerIsEmpty: outcome.value,
        emptyLedgerConfirmedNonEmpty: !outcome.value,
      });
    } catch {
      if (epoch !== snapshotEpoch) return;
      emptyLedgerConfirmedNonEmpty = false;
      emptyLedgerIsEmpty.set(false);
      emptyLedgerResolved.set(true);
    }
  }

  async function refreshAll(options?: { forceEmptyCheck?: boolean }): Promise<void> {
    const shouldCheckEmpty = options?.forceEmptyCheck === true || !emptyLedgerConfirmedNonEmpty;
    await Promise.all([
      shouldCheckEmpty ? refreshEmptyLedger() : Promise.resolve(),
      refreshNetWorthSnapshot(),
      monthly.refresh(),
      prevMonth.refresh(),
      budget.refresh(),
      budgetItems.refresh(),
      freedom.refresh(),
      portfolio.refresh(),
      scheduled.refresh(),
      savings.refresh(),
    ]);
  }

  function start(): () => void {
    void refreshAll();
    const unsubEvents = subscribeLedgerChanged(
      () => {
        void refreshAll();
      },
      {
        scopes: [
          "accounts",
          "transactions",
          "budgets",
          "scheduled",
          "savings_goals",
          "holdings",
          "instruments",
          "physical_assets",
          "loans",
          "prices",
          "currencies",
          "settings",
        ],
      },
    );
    const unsubReset = onBookReset(() => {
      unsubEvents.cancel();
      resetAllSlots();
    });
    const unsubSwitched = onBookSwitched(() => {
      unsubEvents.cancel();
      void refreshAll({ forceEmptyCheck: true });
    });
    return () => {
      unsubEvents.unsubscribe();
      unsubReset();
      unsubSwitched();
    };
  }

  return {
    currentMonthRange,
    overview,
    sheet,
    trend,
    monthly,
    prevMonth,
    budget,
    budgetItems,
    freedom,
    scheduled,
    savings,
    portfolio,
    emptyLedgerResolved,
    emptyLedgerIsEmpty,
    refreshAll,
    start,
  };
}

import { cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Button, Progress, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerReports, LedgerScheduled } from "../../api";
import {
  ActionIcon,
  AppDialog,
  ModalCard,
  ScrollableDataTable,
  stepPeriodValue,
  UnifiedPeriodPicker,
  compareNullableNumber,
  compareNullableText,
  sortRows,
} from "../../components";
import { amountPrivacyEnabled, formatAmount } from "../../money";
import {
  currentPeriodValue,
  periodToDateRange,
  todayIsoDate,
  type PeriodUnit,
} from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import {
  accountById,
  categoryPath,
  currencyByCode,
  merchantById,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { isMobileTier, isTouchUi, showShortcutHints } from "../../state/responsive";
import { currentRoute, isViewRouteActive, setRouteQuery, type RouteName } from "../../state/router";
import { bindViewShortcuts, GUIDE_SHORTCUT, GUIDE_SHORTCUT_HINT } from "../../state/shortcuts";
import type {
  ReportDateRange,
  ScheduledKind,
  ScheduledTransactionWithExt,
  SubscriptionSpendOverview,
  SubscriptionSpendRow,
} from "../../types";
import { t } from "nsh/i18n";
import { AutoExecStatusIcon } from "./AutoExecStatusIcon";
import { PlanDetailModal } from "./PlanDetailModal";
import {
  KIND_TO_TAB,
  canTogglePauseResume,
  computeDueRelative,
  cycleBadgeClass,
  cycleBadgeTextClass,
  formatNextCharge,
  isZeroExecutionActive,
  planNameTextClass,
  recurrenceLabel,
  resolveEarliestSubscriptionYear,
  statusBadgeClass,
  statusBadgeTextClass,
  statusLabel,
} from "./scheduledHelpers";
import { ScheduledPlanModal } from "./ScheduledPlanModal";
import { SubscriptionGuideModal } from "./SubscriptionGuideModal";
import { SubscriptionSpendPanel } from "./SubscriptionSpendPanel";

interface PlanTableRow {
  id: string;
  label: string;
  account: string;
  to_account: string;
  amount: string;
  this_year_spent: string;
  total_amount: string;
  total_interest: string;
  progress: string;
  cycle: string;
  next_charge: string;
  status: string;
  actions: string;
}

export function ScheduledView(props: { kind: ScheduledKind }) {
  const currentYear = Number(todayIsoDate().slice(0, 4));
  const selectedYear = signal(currentYear);
  const reportDateRange = signal<ReportDateRange | null>(null);
  const plans = signal<ScheduledTransactionWithExt[]>([]);
  const spendOverview = signal<SubscriptionSpendOverview | null>(null);
  const loading = signal(false);
  const loadError = signal<string | null>(null);
  const plansLoaded = signal(false);
  const refreshTick = signal(0);
  const sortByTab = signal<Record<string, DataTableSort | null>>({
    subscriptions: null,
    installments: null,
    transfers: null,
  });
  const activeSort = () => sortByTab()[activeTab()] ?? null;
  const setActiveSort = (next: DataTableSort | null) => {
    sortByTab.set({ ...sortByTab(), [activeTab()]: next });
  };

  const isPastYear = () => selectedYear() < currentYear;
  const earliestYear = () =>
    resolveEarliestSubscriptionYear(
      [
        reportDateRange()?.min_date,
        ...plans()
          .filter((p) => p.core.kind === "subscription")
          .map((p) => p.core.start_date),
      ],
      currentYear,
    );
  const canStepPrevYear = () => selectedYear() > earliestYear();
  const canStepNextYear = () => selectedYear() < currentYear;
  const selectYear = (year: number) => {
    const clamped = Math.min(currentYear, Math.max(earliestYear(), year));
    if (clamped !== selectedYear()) selectedYear.set(clamped);
  };

  const isOnScheduledTabRoute = (kind: ScheduledKind, routeName: RouteName, tab: string) => {
    if (activeKind() !== kind) return false;
    return isViewRouteActive(routeName, tab);
  };
  const isOnSubscriptionsRoute = () =>
    isOnScheduledTabRoute("subscription", "subscriptions", "subscriptions");
  const isOnInstallmentsRoute = () =>
    isOnScheduledTabRoute("installment", "installments", "installments");
  const setInstallmentGranularity = (g: "month" | "quarter" | "year") => {
    if (!isOnInstallmentsRoute()) return;
    installmentUnit.set(g);
    installmentPeriod.set(currentPeriodValue(g));
  };
  const stepActivePeriod = (dir: -1 | 1) => {
    if (isOnSubscriptionsRoute()) {
      selectYear(selectedYear() + dir);
      return;
    }
    if (isOnInstallmentsRoute()) {
      const unit = installmentUnit();
      const cur = installmentPeriod() ?? currentPeriodValue(unit);
      installmentPeriod.set(stepPeriodValue(unit, cur, dir));
    }
  };
  const unbindShortcuts = bindViewShortcuts({
    n: () => {
      editingPlan.set(null);
      modalOpen.set(true);
    },
    m: () => setInstallmentGranularity("month"),
    q: () => setInstallmentGranularity("quarter"),
    y: () => setInstallmentGranularity("year"),
    ",": () => stepActivePeriod(-1),
    ".": () => stepActivePeriod(1),
    [GUIDE_SHORTCUT]: () => subGuideOpen.set(true),
    escape: () => {
      if (isOnSubscriptionsRoute() && isPastYear()) {
        selectYear(currentYear);
        return;
      }
      if (isOnInstallmentsRoute() && installmentPeriod() !== null) {
        installmentPeriod.set(null);
      }
    },
  });
  cleanup(() => {
    unbindShortcuts();
  });

  const modalOpen = signal(false);
  const editingPlan = signal<ScheduledTransactionWithExt | null>(null);
  const detailPlanId = signal<string | null>(null);
  const actionPlan = signal<ScheduledTransactionWithExt | null>(null);
  const subGuideOpen = signal(false);
  const installmentUnit = signal<PeriodUnit>("month");
  const installmentPeriod = signal<string | null>(null);

  let mounted = true;

  const activeKind = (): ScheduledKind => props.kind;
  const activeTab = () => KIND_TO_TAB[activeKind()];

  const loadPlans = async () => {
    loading.set(true);
    loadError.set(null);
    try {
      const list =
        (await LedgerScheduled.listScheduledTransactions()) as ScheduledTransactionWithExt[];
      if (!mounted) return;
      plans.set(list);
      plansLoaded.set(true);
      refreshTick.set(refreshTick() + 1);
    } catch (err) {
      if (!mounted) return;
      loadError.set(reportAppError(err));
    } finally {
      if (mounted) loading.set(false);
    }
  };

  const loadDateRange = async () => {
    try {
      const range = (await LedgerReports.reportDateRange()) as ReportDateRange;
      if (mounted) reportDateRange.set(range);
    } catch {
      if (mounted) reportDateRange.set(null);
    }
  };

  void loadPlans();
  if (activeKind() === "subscription") {
    void loadDateRange();
  }

  effect(() => {
    const focusId = currentRoute().query?.focus;
    if (!focusId || !plansLoaded()) return;
    if (!isOnScheduledTabRoute(activeKind(), activeTab(), activeTab())) return;
    const matched = plans().find((p) => p.core.id === focusId && p.core.kind === activeKind());
    queueMicrotask(() => {
      if (!mounted) return;
      if (currentRoute().query?.focus !== focusId) return;
      if (matched) {
        detailPlanId.set(matched.core.id);
      }
      setRouteQuery({ focus: undefined });
    });
  });

  const ledgerSub = subscribeLedgerChanged(
    () => {
      void loadPlans();
    },
    {
      scopes: ["scheduled", "transactions", "accounts", "categories", "currencies"],
      includeScheduledCatchUp: true,
    },
  );
  const reloadPlansAfterWrite = () => {
    ledgerSub.markRefreshed();
    return loadPlans();
  };
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
  });

  const guideLabel = () => {
    const tab = activeTab();
    if (tab === "installments") return t("scheduled.installmentGuide.button");
    if (tab === "transfers") return t("scheduled.transferGuide.button");
    return t("scheduled.guide.button");
  };
  const guideBtnTestId = () => {
    const tab = activeTab();
    if (tab === "installments") return "installment-guide-btn";
    if (tab === "transfers") return "transfer-guide-btn";
    return "subscription-guide-btn";
  };
  const createLabel = () => {
    const tab = activeTab();
    if (tab === "installments") return t("scheduled.create.installmentTitle");
    if (tab === "transfers") return t("scheduled.create.transferTitle");
    return t("scheduled.create.subscriptionTitle");
  };
  const filteredPlans = computed(() => {
    const base = plans().filter((p) => p.core.kind === activeKind());
    if (activeKind() !== "installment" || !installmentPeriod()) return base;
    const { from, to } = periodToDateRange(installmentUnit(), installmentPeriod());
    if (!from && !to) return base;
    return base.filter((p) => {
      const refDate = p.next_pending_occurrence?.scheduled_date ?? p.core.start_date;
      if (from && refDate < from) return false;
      if (to && refDate > to) return false;
      return true;
    });
  });

  const spendRowMap = computed(() => {
    const map = new Map<string, SubscriptionSpendRow>();
    for (const row of spendOverview()?.rows ?? []) {
      map.set(row.plan_id, row);
    }
    return map;
  });

  const installmentProgressText = (p: ScheduledTransactionWithExt): string => {
    if (p.total_occurrences === null) return "—";
    const cur = currencyByCode(p.core.currency_code);
    return t("scheduled.progress.executed", {
      paid: formatAmount(p.completed_amount_cents, cur),
      total: formatAmount(p.total_amount_cents ?? 0, cur),
      count: p.completed_occurrences,
      occurrences: p.total_occurrences,
    });
  };

  const spendRowByPlanId = (planId: string): SubscriptionSpendRow | undefined =>
    spendRowMap().get(planId);

  const planSortComparators = {
    label: (a: ScheduledTransactionWithExt, b: ScheduledTransactionWithExt, dir: number) =>
      compareNullableText(planLabel(a), planLabel(b), dir),
    account: (a: ScheduledTransactionWithExt, b: ScheduledTransactionWithExt, dir: number) =>
      compareNullableText(
        accountById(a.core.account_id)?.name ?? a.core.account_id,
        accountById(b.core.account_id)?.name ?? b.core.account_id,
        dir,
      ),
    to_account: (a: ScheduledTransactionWithExt, b: ScheduledTransactionWithExt, dir: number) =>
      compareNullableText(
        a.to_account_id ? (accountById(a.to_account_id)?.name ?? a.to_account_id) : null,
        b.to_account_id ? (accountById(b.to_account_id)?.name ?? b.to_account_id) : null,
        dir,
      ),
    amount: (a: ScheduledTransactionWithExt, b: ScheduledTransactionWithExt, dir: number) =>
      compareNullableNumber(a.core.amount_cents, b.core.amount_cents, dir),
    total_amount: (a: ScheduledTransactionWithExt, b: ScheduledTransactionWithExt, dir: number) =>
      compareNullableNumber(a.total_amount_cents, b.total_amount_cents, dir),
    this_year_spent: (
      a: ScheduledTransactionWithExt,
      b: ScheduledTransactionWithExt,
      dir: number,
    ) => {
      if (activeTab() === "transfers") {
        return compareNullableNumber(a.completed_amount_cents, b.completed_amount_cents, dir);
      }
      return compareNullableNumber(
        spendRowByPlanId(a.core.id)?.this_year_native_cents ?? null,
        spendRowByPlanId(b.core.id)?.this_year_native_cents ?? null,
        dir,
      );
    },
    next_charge: (a: ScheduledTransactionWithExt, b: ScheduledTransactionWithExt, dir: number) =>
      compareNullableText(
        a.next_pending_occurrence?.scheduled_date ?? null,
        b.next_pending_occurrence?.scheduled_date ?? null,
        dir,
      ),
    status: (a: ScheduledTransactionWithExt, b: ScheduledTransactionWithExt, dir: number) =>
      compareNullableText(statusLabel(a.core.status), statusLabel(b.core.status), dir),
  };

  const sortedPlans = computed(() => sortRows(filteredPlans(), activeSort(), planSortComparators));

  const tableRows = (): PlanTableRow[] =>
    sortedPlans().map((p) => {
      const cur = currencyByCode(p.core.currency_code);
      const nativeCur = spendOverview()?.native_currency
        ? currencyByCode(spendOverview()!.native_currency)
        : cur;
      const spendRow = spendRowByPlanId(p.core.id);
      const merchant = p.merchant_id ? merchantById(p.merchant_id)?.name : null;
      const label = p.core.note ?? merchant ?? accountById(p.core.account_id)?.name ?? p.core.id;
      const fromAcc = accountById(p.core.account_id)?.name ?? p.core.account_id;
      const toAcc = p.to_account_id
        ? (accountById(p.to_account_id)?.name ?? p.to_account_id)
        : null;
      const baseCycle = recurrenceLabel(p.core.recurrence_type, p.core.recurrence_interval);
      const cycle =
        p.core.kind === "scheduled_transfer" && p.total_occurrences !== null
          ? `${baseCycle} ${t("scheduled.column.occurrencesSuffix", { n: p.total_occurrences })}`
          : baseCycle;
      const interestCents = p.total_interest_cents ?? 0;
      return {
        id: p.core.id,
        label,
        account: fromAcc,
        to_account: toAcc ?? "—",
        amount: formatAmount(p.core.amount_cents, cur),
        this_year_spent: spendRow ? formatAmount(spendRow.this_year_native_cents, nativeCur) : "—",
        total_amount: p.total_amount_cents !== null ? formatAmount(p.total_amount_cents, cur) : "—",
        total_interest: interestCents > 0 ? formatAmount(interestCents, cur) : "—",
        progress: installmentProgressText(p),
        cycle,
        next_charge: formatNextCharge(p),
        status: statusLabel(p.core.status),
        actions: "",
      };
    });

  const installmentProgressPercent = (p: ScheduledTransactionWithExt): number => {
    const totalAmt = p.total_amount_cents ?? 0;
    if (totalAmt > 0) {
      return Math.max(0, Math.min(100, Math.round((p.completed_amount_cents / totalAmt) * 100)));
    }
    const totalCount = p.total_occurrences ?? 0;
    if (totalCount > 0) {
      return Math.max(0, Math.min(100, Math.round((p.completed_occurrences / totalCount) * 100)));
    }
    return 0;
  };

  const installmentSummary = computed(() => {
    if (activeKind() !== "installment") return null;
    const active = filteredPlans().filter((p) => p.core.status === "active");
    if (active.length === 0) return null;
    const codes = new Set(active.map((p) => p.core.currency_code));
    const singleCur = codes.size === 1 ? currencyByCode(active[0].core.currency_code) : null;
    const allHaveTotal = active.every((p) => p.total_amount_cents !== null);
    const remainingCents =
      singleCur && allHaveTotal
        ? active.reduce(
            (sum, p) => sum + Math.max(0, (p.total_amount_cents ?? 0) - p.completed_amount_cents),
            0,
          )
        : null;
    const perPeriodCents = singleCur
      ? active.reduce((sum, p) => sum + p.core.amount_cents, 0)
      : null;
    return {
      activeCount: active.length,
      currency: singleCur,
      remainingCents,
      perPeriodCents,
    };
  });

  const renderInstallmentNameProgressCell = (cell: { row: number }) => {
    const raw = sortedPlans()[cell.row];
    if (!raw) return <View />;
    const text = installmentProgressText(raw);
    const catLabel = categoryPath(raw.core.category_id);
    const hasTotal = raw.total_occurrences !== null;
    const pct = installmentProgressPercent(raw);
    const masked = amountPrivacyEnabled();
    const barPct = masked ? 0 : pct;
    const isDone = !masked && (raw.core.status === "completed" || pct >= 100);
    return (
      <View class="flex-1 h-full justify-center py-2 pr-4 min-w-0">
        <View class="w-full max-w-[520px] flex-row items-center gap-3 min-w-0">
          <View class="flex-1 gap-1.5 min-w-0">
            <View class="flex-row items-center gap-1.5 min-w-0">
              <Text
                class={`text-[13px] font-medium truncate min-w-0 ${planNameTextClass(raw.core.status)}`}
              >
                {planLabel(raw)}
              </Text>
              <If when={catLabel.length > 0}>
                <View
                  testID={`scheduled-installment-category-${raw.core.id}`}
                  class="rounded-[4px] bg-muted/75 border border-border/50 px-1.5 h-[18px] justify-center shrink-0 max-w-[180px]"
                >
                  <Text class="text-[10px] text-muted-foreground truncate">{catLabel}</Text>
                </View>
              </If>
            </View>
            <If
              when={hasTotal}
              else={
                <Text
                  testID={`scheduled-installment-progress-${raw.core.id}`}
                  class="text-[11px] text-muted-foreground"
                >
                  {text}
                </Text>
              }
            >
              <View class="flex-row items-center gap-2.5 min-w-0">
                <Progress
                  value={barPct}
                  accessibilityLabel={t("scheduled.column.progress")}
                  class="w-[180px] shrink-0"
                  trackClass="h-1.5 rounded-full bg-secondary overflow-hidden"
                  indicatorClass={`h-full rounded-full ${isDone ? "bg-success" : "bg-primary"}`}
                />
                <Text
                  testID={`scheduled-installment-progress-${raw.core.id}`}
                  class="text-[11px] tabular-nums text-muted-foreground truncate min-w-0 flex-1"
                >
                  {text}
                </Text>
              </View>
            </If>
          </View>
          <If when={hasTotal && !masked}>
            <Text
              testID={`scheduled-installment-percent-${raw.core.id}`}
              class={`w-[38px] text-right text-[12px] font-semibold tabular-nums shrink-0 ${
                isDone ? "text-success" : "text-primary"
              }`}
            >
              {`${pct}%`}
            </Text>
          </If>
        </View>
      </View>
    );
  };

  const renderInstallmentTotalCell = (cell: { row: number }) => {
    const raw = sortedPlans()[cell.row];
    if (!raw) return <View />;
    if (raw.total_amount_cents === null) {
      return (
        <View class="flex-1 items-end justify-center">
          <Text class="text-[12px] text-muted-foreground">—</Text>
        </View>
      );
    }
    const cur = currencyByCode(raw.core.currency_code);
    const interestCents = raw.total_interest_cents ?? 0;
    return (
      <View class="flex-1 h-full items-end justify-center gap-0.5 pr-3 min-w-0">
        <Text class="text-[12px] leading-[18px] font-medium tabular-nums text-foreground whitespace-nowrap">
          {formatAmount(raw.total_amount_cents, cur)}
        </Text>
        <Text class="text-[10px] tabular-nums text-muted-foreground whitespace-nowrap">
          {interestCents > 0
            ? t("scheduled.installmentSummary.interestLabel", {
                amount: formatAmount(interestCents, cur),
              })
            : t("scheduled.installmentSummary.interestFree")}
        </Text>
      </View>
    );
  };

  const renderInstallmentNextDateCell = (cell: { row: number }) => {
    const raw = sortedPlans()[cell.row];
    if (!raw) return <View />;
    const nextDate = raw.next_pending_occurrence?.scheduled_date;
    if (!nextDate) {
      return (
        <View class="flex-1 justify-center">
          <Text class="text-[12px] text-muted-foreground">—</Text>
        </View>
      );
    }
    const rel = computeDueRelative(nextDate);
    return (
      <View class="flex-1 h-full justify-center gap-0.5 pl-2 min-w-0">
        <Text class="text-[12px] leading-[18px] tabular-nums text-foreground whitespace-nowrap">
          {nextDate}
        </Text>
        <If when={rel !== null}>
          <Text
            class={`text-[10px] whitespace-nowrap ${
              rel!.isOverdue
                ? "text-destructive font-medium"
                : rel!.days === 0
                  ? "text-primary font-medium"
                  : "text-muted-foreground"
            }`}
          >
            {rel!.days === 0
              ? t("scheduled.list.dueToday")
              : rel!.isOverdue
                ? t("scheduled.list.overdueDays", { n: Math.abs(rel!.days) })
                : t("scheduled.list.dueInDays", { n: rel!.days })}
          </Text>
        </If>
      </View>
    );
  };

  const toggleStatus = async (row: ScheduledTransactionWithExt) => {
    try {
      const next = row.core.status === "active" ? "paused" : "active";
      await LedgerScheduled.updateScheduledTransactionStatus({
        id: row.core.id,
        new_status: next,
      });
      await reloadPlansAfterWrite();
    } catch (err) {
      reportAppError(err);
    }
  };

  const rowHeight = () => (isTouchUi() ? 62 : 56);
  const transferSummary = computed(() => {
    if (activeKind() !== "scheduled_transfer") return null;
    const active = filteredPlans().filter((p) => p.core.status === "active");
    if (active.length === 0) return null;
    const codes = new Set(active.map((p) => p.core.currency_code));
    const singleCur = codes.size === 1 ? currencyByCode(active[0].core.currency_code) : null;
    const cycles = new Set(
      active.map((p) => `${p.core.recurrence_type}:${p.core.recurrence_interval}`),
    );
    const singleCycleTotal =
      singleCur && cycles.size === 1
        ? active.reduce((sum, p) => sum + p.core.amount_cents, 0)
        : null;
    return {
      activeCount: active.length,
      currency: singleCur,
      singleCycleTotal,
    };
  });

  const renderTransferNameCell = (cell: { row: number }) => {
    const raw = sortedPlans()[cell.row];
    if (!raw) return <View />;
    const label = planLabel(raw);
    const isFixed = raw.total_occurrences !== null;
    const pct = isFixed
      ? Math.max(
          0,
          Math.min(100, Math.round((raw.completed_occurrences / raw.total_occurrences!) * 100)),
        )
      : 0;
    const masked = amountPrivacyEnabled();
    const isDone = !masked && isFixed && (raw.core.status === "completed" || pct >= 100);
    return (
      <View class="flex-1 h-full justify-center py-2 pr-4 min-w-0">
        <View class="w-full max-w-[420px] flex-row items-center gap-3 min-w-0">
          <View class="flex-1 gap-1.5 min-w-0">
            <View class="flex-row items-center gap-1.5 min-w-0">
              <Text
                class={`text-[13px] font-medium truncate min-w-0 ${planNameTextClass(raw.core.status)}`}
              >
                {label}
              </Text>
              <View class="rounded-[4px] bg-muted/75 border border-border/50 px-1.5 h-[18px] justify-center shrink-0">
                <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                  {isFixed
                    ? t("scheduled.transferMeta.fixedOccurrences", { n: raw.total_occurrences! })
                    : t("scheduled.transferGuide.cycleInfinite")}
                </Text>
              </View>
            </View>
            <If
              when={isFixed}
              else={
                <Text class="text-[11px] tabular-nums text-muted-foreground truncate">
                  {t("scheduled.transferMeta.since", { date: raw.core.start_date })}
                </Text>
              }
            >
              <View class="flex-row items-center gap-2.5 min-w-0">
                <Progress
                  value={masked ? 0 : pct}
                  accessibilityLabel={t("scheduled.column.progress")}
                  class="w-[160px] shrink-0"
                  trackClass="h-1.5 rounded-full bg-secondary overflow-hidden"
                  indicatorClass={`h-full rounded-full ${isDone ? "bg-success" : "bg-primary"}`}
                />
                <Text class="text-[11px] tabular-nums text-muted-foreground truncate min-w-0 flex-1">
                  {t("scheduled.transferMeta.since", { date: raw.core.start_date })}
                </Text>
              </View>
            </If>
          </View>
          <If when={isFixed && !masked}>
            <Text
              class={`w-[38px] text-right text-[12px] font-semibold tabular-nums shrink-0 ${
                isDone ? "text-success" : "text-primary"
              }`}
            >
              {`${pct}%`}
            </Text>
          </If>
        </View>
      </View>
    );
  };

  const renderTransferExecutedCell = (cell: { row: number }) => {
    const raw = sortedPlans()[cell.row];
    if (!raw) return <View />;
    const cur = currencyByCode(raw.core.currency_code);
    const periodText =
      raw.total_occurrences !== null
        ? t("scheduled.transferMeta.fixedPeriodCount", {
            count: raw.completed_occurrences,
            total: raw.total_occurrences,
          })
        : t("scheduled.transferMeta.periodCount", { count: raw.completed_occurrences });
    return (
      <View
        testID={`scheduled-transfer-executed-${raw.core.id}`}
        class="flex-1 h-full items-end justify-center gap-0.5 pr-3 min-w-0"
      >
        <Text class="text-[13px] font-semibold tabular-nums text-foreground whitespace-nowrap">
          {periodText}
        </Text>
        <Text class="text-[10px] tabular-nums text-muted-foreground whitespace-nowrap">
          {formatAmount(raw.completed_amount_cents, cur)}
        </Text>
      </View>
    );
  };

  const renderTransferAmountCell = (cell: { row: number }) => {
    const raw = sortedPlans()[cell.row];
    if (!raw) return <View />;
    const cur = currencyByCode(raw.core.currency_code);
    const cycleText = recurrenceLabel(raw.core.recurrence_type, raw.core.recurrence_interval);
    return (
      <View class="flex-1 h-full items-end justify-center gap-0.5 pr-3 min-w-0">
        <Text class="text-[13px] font-semibold tabular-nums text-foreground whitespace-nowrap">
          {formatAmount(raw.core.amount_cents, cur)}
        </Text>
        <View
          class={`rounded-[4px] px-1.5 h-[17px] items-center justify-center shrink-0 ${cycleBadgeClass(
            raw.core.recurrence_type,
            raw.core.recurrence_interval,
          )}`}
        >
          <Text
            class={`text-[10px] font-medium whitespace-nowrap ${cycleBadgeTextClass(
              raw.core.recurrence_type,
              raw.core.recurrence_interval,
            )}`}
          >
            {cycleText}
          </Text>
        </View>
      </View>
    );
  };

  const rowActionBtnClass = () =>
    isTouchUi()
      ? "h-8 px-2 rounded-[6px] active:bg-accent items-center justify-center"
      : "h-7 px-2 rounded-[5px] hover:bg-accent items-center justify-center";

  const columns = (): DataTableColumn[] => {
    const tab = activeTab();
    const actionsCol: DataTableColumn = {
      key: "actions",
      title: t("scheduled.column.actions"),
      width: isTouchUi() ? 156 : 138,
      renderCell: (cell) => {
        const raw = sortedPlans()[cell.row];
        if (!raw) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-0.5">
            <Button
              testID={`scheduled-detail-btn-${raw.core.id}`}
              class={rowActionBtnClass()}
              onPress={() => detailPlanId.set(raw.core.id)}
            >
              <Text class="text-[12px] font-medium text-primary">
                {t("scheduled.action.detail")}
              </Text>
            </Button>
            <Button
              class={rowActionBtnClass()}
              onPress={() => {
                editingPlan.set(raw);
                modalOpen.set(true);
              }}
            >
              <Text class="text-[12px] text-foreground">{t("scheduled.action.edit")}</Text>
            </Button>
            <If when={canTogglePauseResume(raw.core.status)}>
              <Button
                class={rowActionBtnClass()}
                onPress={() => {
                  void toggleStatus(raw);
                }}
              >
                <Text class="text-[12px] text-muted-foreground">
                  {raw.core.status === "active"
                    ? t("scheduled.action.pause")
                    : t("scheduled.action.resume")}
                </Text>
              </Button>
            </If>
          </View>
        );
      },
    };

    if (tab === "installments") {
      const installmentStatusCol: DataTableColumn = {
        key: "status",
        title: t("scheduled.column.status"),
        width: 92,
        sortable: true,
        renderCell: (cell) => {
          const raw = sortedPlans()[cell.row];
          if (!raw) return <View />;
          return (
            <View class="flex-1 justify-center items-start gap-1 min-w-0">
              <View
                class={`rounded-[5px] px-1.5 py-0.5 shrink-0 ${statusBadgeClass(raw.core.status)}`}
              >
                <Text
                  class={`text-[11px] whitespace-nowrap ${statusBadgeTextClass(raw.core.status)}`}
                >
                  {statusLabel(raw.core.status)}
                </Text>
              </View>
              <If when={raw.failed_occurrences > 0}>
                <View class="rounded-[5px] bg-destructive/15 px-1.5 py-0.5 shrink-0">
                  <Text class="text-[10px] text-destructive whitespace-nowrap">
                    {t("scheduled.failedCount", { count: raw.failed_occurrences })}
                  </Text>
                </View>
              </If>
            </View>
          );
        },
      };
      return [
        {
          key: "label",
          title: t("scheduled.column.installmentProgress"),
          width: 280,
          grow: 1,
          sortable: true,
          renderCell: renderInstallmentNameProgressCell,
        },
        { key: "account", title: t("scheduled.column.account"), width: 136, sortable: true },
        {
          key: "amount",
          title: t("scheduled.form.perPeriod"),
          width: 116,
          align: "end",
          sortable: true,
          renderCell: (cell) => (
            <View class="flex-1 h-full flex-row items-center justify-end pr-2">
              <Text class="text-[13px] font-semibold tabular-nums text-foreground whitespace-nowrap">
                {cell.text}
              </Text>
            </View>
          ),
        },
        {
          key: "total_amount",
          title: t("scheduled.column.totalAmount"),
          width: 132,
          align: "end",
          sortable: true,
          renderCell: renderInstallmentTotalCell,
        },
        {
          key: "next_charge",
          title: t("scheduled.column.nextCharge"),
          width: 128,
          sortable: true,
          renderCell: renderInstallmentNextDateCell,
        },
        installmentStatusCol,
        actionsCol,
      ];
    }

    if (tab === "transfers") {
      const transferStatusCol: DataTableColumn = {
        key: "status",
        title: t("scheduled.column.status"),
        width: 96,
        sortable: true,
        renderCell: (cell) => {
          const raw = sortedPlans()[cell.row];
          if (!raw) return <View />;
          return (
            <View class="flex-1 h-full justify-center items-start gap-1 min-w-0">
              <View
                class={`rounded-[5px] px-1.5 py-0.5 shrink-0 ${statusBadgeClass(raw.core.status)}`}
              >
                <Text
                  class={`text-[11px] whitespace-nowrap ${statusBadgeTextClass(raw.core.status)}`}
                >
                  {statusLabel(raw.core.status)}
                </Text>
              </View>
              <If when={raw.failed_occurrences > 0}>
                <View class="rounded-[5px] bg-destructive/15 px-1.5 py-0.5 shrink-0">
                  <Text class="text-[10px] text-destructive whitespace-nowrap">
                    {t("scheduled.failedCount", { count: raw.failed_occurrences })}
                  </Text>
                </View>
              </If>
            </View>
          );
        },
      };
      return [
        {
          key: "label",
          title: t("scheduled.tab.transfers"),
          width: 240,
          grow: 1,
          sortable: true,
          renderCell: renderTransferNameCell,
        },
        {
          key: "account",
          title: t("scheduled.column.fromAccount"),
          width: 152,
          sortable: true,
          renderCell: (cell) => (
            <View class="flex-1 h-full flex-row items-center justify-between gap-2 min-w-0">
              <Text class="text-[12px] leading-[18px] text-foreground truncate min-w-0 flex-1">
                {cell.text}
              </Text>
              <Text class="text-[12px] text-muted-foreground shrink-0">→</Text>
            </View>
          ),
        },
        {
          key: "to_account",
          title: t("scheduled.column.toAccount"),
          width: 140,
          sortable: true,
          renderCell: (cell) => (
            <View class="flex-1 h-full flex-row items-center min-w-0">
              <Text class="text-[12px] leading-[18px] text-foreground truncate min-w-0">
                {cell.text}
              </Text>
            </View>
          ),
        },
        {
          key: "amount",
          title: t("scheduled.column.amount"),
          width: 108,
          align: "end",
          sortable: true,
          renderCell: renderTransferAmountCell,
        },
        {
          key: "this_year_spent",
          title: t("scheduled.column.transferred"),
          width: 112,
          align: "end",
          sortable: true,
          renderCell: renderTransferExecutedCell,
        },
        {
          key: "next_charge",
          title: t("scheduled.column.nextTransfer"),
          width: 124,
          sortable: true,
          renderCell: renderInstallmentNextDateCell,
        },
        transferStatusCol,
        actionsCol,
      ];
    }

    const subscriptionStatusCol: DataTableColumn = {
      key: "status",
      title: t("scheduled.column.status"),
      width: 112,
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedPlans()[cell.row];
        if (!raw) return <View />;
        const spendRow = spendRowByPlanId(raw.core.id);
        const zeroExec =
          !isPastYear() &&
          spendRow !== undefined &&
          isZeroExecutionActive(spendRow.status, spendRow.this_year_native_cents);
        return (
          <View class="flex-1 h-full justify-center items-start gap-1 min-w-0">
            <View
              class={`rounded-[5px] px-1.5 py-0.5 shrink-0 ${statusBadgeClass(raw.core.status)}`}
            >
              <Text
                class={`text-[11px] whitespace-nowrap ${statusBadgeTextClass(raw.core.status)}`}
              >
                {statusLabel(raw.core.status)}
              </Text>
            </View>
            <If when={raw.failed_occurrences > 0}>
              <View class="rounded-[5px] bg-destructive/15 px-1.5 py-0.5 shrink-0">
                <Text class="text-[10px] text-destructive whitespace-nowrap">
                  {t("scheduled.failedCount", { count: raw.failed_occurrences })}
                </Text>
              </View>
            </If>
            <If when={zeroExec}>
              <View class="rounded-[5px] bg-muted px-1.5 py-0.5 shrink-0">
                <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                  {t("scheduled.spend.noExecutionThisYear")}
                </Text>
              </View>
            </If>
          </View>
        );
      },
    };
    return [
      {
        key: "label",
        title: t("scheduled.column.subscription"),
        width: 220,
        grow: 1,
        sortable: true,
        renderCell: (cell) => {
          const raw = sortedPlans()[cell.row];
          if (!raw) return <View />;
          const label = planLabel(raw);
          const catLabel = categoryPath(raw.core.category_id);
          const merchant = raw.merchant_id ? merchantById(raw.merchant_id)?.name : null;
          const cur = currencyByCode(raw.core.currency_code);
          const historyText =
            raw.completed_occurrences > 0
              ? t("scheduled.subscriptionMeta.history", {
                  count: raw.completed_occurrences,
                  amount: formatAmount(raw.completed_amount_cents, cur),
                })
              : t("scheduled.subscriptionMeta.since", { date: raw.core.start_date });
          const subText =
            merchant && merchant !== label ? `${merchant} · ${historyText}` : historyText;
          return (
            <View class="flex-1 h-full justify-center gap-1 py-2 pr-4 min-w-0">
              <View class="flex-row items-center gap-1.5 min-w-0">
                <Text
                  class={`text-[13px] font-medium truncate min-w-0 ${planNameTextClass(raw.core.status)}`}
                >
                  {label}
                </Text>
                <If when={catLabel.length > 0}>
                  <View
                    testID={`scheduled-subscription-category-${raw.core.id}`}
                    class="rounded-[4px] bg-muted/75 border border-border/50 px-1.5 h-[18px] justify-center shrink-0 max-w-[180px]"
                  >
                    <Text class="text-[10px] text-muted-foreground truncate">{catLabel}</Text>
                  </View>
                </If>
              </View>
              <Text class="text-[11px] tabular-nums text-muted-foreground truncate">{subText}</Text>
            </View>
          );
        },
      },
      { key: "account", title: t("scheduled.column.account"), width: 132, sortable: true },
      {
        key: "amount",
        title: t("scheduled.column.amount"),
        width: 112,
        align: "end",
        sortable: true,
        renderCell: (cell) => {
          const raw = sortedPlans()[cell.row];
          if (!raw) return <View />;
          const cur = currencyByCode(raw.core.currency_code);
          const cycleText = recurrenceLabel(raw.core.recurrence_type, raw.core.recurrence_interval);
          return (
            <View class="flex-1 h-full items-end justify-center gap-0.5 pr-2 min-w-0">
              <Text class="text-[13px] font-semibold tabular-nums text-foreground whitespace-nowrap">
                {formatAmount(raw.core.amount_cents, cur)}
              </Text>
              <View
                class={`rounded-[4px] px-1.5 h-[17px] items-center justify-center shrink-0 ${cycleBadgeClass(
                  raw.core.recurrence_type,
                  raw.core.recurrence_interval,
                )}`}
              >
                <Text
                  class={`text-[10px] font-medium whitespace-nowrap ${cycleBadgeTextClass(
                    raw.core.recurrence_type,
                    raw.core.recurrence_interval,
                  )}`}
                >
                  {cycleText}
                </Text>
              </View>
            </View>
          );
        },
      },
      {
        key: "this_year_spent",
        title: isPastYear()
          ? t("scheduled.spend.yearPaidColumn", { year: String(selectedYear()) })
          : t("scheduled.spend.thisYearShort"),
        width: 108,
        align: "end",
        sortable: true,
        renderCell: (cell) => (
          <View class="flex-1 h-full flex-row items-center justify-end pr-3">
            <Text class="text-[12px] leading-[18px] font-medium tabular-nums text-foreground whitespace-nowrap">
              {cell.text}
            </Text>
          </View>
        ),
      },
      {
        key: "next_charge",
        title: t("scheduled.column.nextCharge"),
        width: 128,
        sortable: true,
        renderCell: renderInstallmentNextDateCell,
      },
      subscriptionStatusCol,
      actionsCol,
    ];
  };

  const planLabel = (p: ScheduledTransactionWithExt): string => {
    const merchant = p.merchant_id ? merchantById(p.merchant_id)?.name : null;
    return p.core.note ?? merchant ?? accountById(p.core.account_id)?.name ?? p.core.id;
  };

  const planCycleText = (p: ScheduledTransactionWithExt): string => {
    const baseCycle = recurrenceLabel(p.core.recurrence_type, p.core.recurrence_interval);
    return p.core.kind === "scheduled_transfer" && p.total_occurrences !== null
      ? `${baseCycle} ${t("scheduled.column.occurrencesSuffix", { n: p.total_occurrences })}`
      : baseCycle;
  };

  const planAccountText = (p: ScheduledTransactionWithExt): string => {
    const fromAcc = accountById(p.core.account_id)?.name ?? p.core.account_id;
    if (p.core.kind === "scheduled_transfer" && p.to_account_id) {
      const toAcc = accountById(p.to_account_id)?.name ?? p.to_account_id;
      return `${fromAcc} → ${toAcc}`;
    }
    return fromAcc;
  };

  const planNextText = (p: ScheduledTransactionWithExt): string | null => {
    const nextDate = p.next_pending_occurrence?.scheduled_date;
    if (!nextDate) return null;
    const rel = computeDueRelative(nextDate);
    if (!rel) return nextDate;
    const relText =
      rel.days === 0
        ? t("scheduled.list.dueToday")
        : rel.isOverdue
          ? t("scheduled.list.overdueDays", { n: Math.abs(rel.days) })
          : t("scheduled.list.dueInDays", { n: rel.days });
    return `${nextDate} (${relText})`;
  };

  const renderInstallmentPeriodBar = () => (
    <View
      testID="installment-period-bar"
      class="rounded-[12px] border border-border bg-card px-3.5 py-3 flex-row flex-wrap items-center justify-between gap-2.5 min-w-0"
    >
      <View class="flex-row flex-wrap items-center gap-2 min-w-0">
        <View class="shrink-0 h-8 flex-row items-center rounded-[6px] border border-border/80 bg-background p-0.5">
          {(
            [
              { id: "month", label: "月", shortcut: "m" },
              { id: "quarter", label: "季", shortcut: "q" },
              { id: "year", label: "年", shortcut: "y" },
            ] as { id: PeriodUnit; label: string; shortcut: string }[]
          ).map((u) => (
            <Button
              testID={`installment-unit-${u.id}`}
              class={`rounded-[4px] px-2.5 h-[26px] flex-row items-center justify-center gap-1 ${
                installmentUnit() === u.id ? "bg-primary" : "hover:bg-accent"
              }`}
              onPress={() => {
                installmentUnit.set(u.id);
                installmentPeriod.set(currentPeriodValue(u.id));
              }}
            >
              <View class="flex-row items-baseline gap-1">
                <Text
                  class={`text-[12px] whitespace-nowrap ${
                    installmentUnit() === u.id
                      ? "text-primary-foreground font-medium"
                      : "text-foreground"
                  }`}
                >
                  {u.label}
                </Text>
                <If when={showShortcutHints()}>
                  <Text
                    class={`text-[10px] whitespace-nowrap ${
                      installmentUnit() === u.id
                        ? "text-primary-foreground/75"
                        : "text-muted-foreground"
                    }`}
                  >
                    {u.shortcut}
                  </Text>
                </If>
              </View>
            </Button>
          ))}
        </View>

        <View class={isMobileTier() ? "flex-1 min-w-0" : "w-[208px]"}>
          <UnifiedPeriodPicker
            mode={installmentUnit()}
            name="installment-list-period"
            value={installmentPeriod}
            onChange={(v) => {
              installmentPeriod.set(v);
            }}
            showStepper
            stepShortcutHints={showShortcutHints() ? [",", "."] : undefined}
            inputTestID="installment-period-input"
          />
        </View>

        <If when={installmentPeriod() !== null}>
          <Button
            testID="installment-period-clear"
            class="h-8 px-3 rounded-[6px] border border-border bg-background hover:bg-accent active:bg-accent flex-row items-center justify-center gap-1"
            onPress={() => {
              installmentPeriod.set(null);
            }}
          >
            <View class="flex-row items-baseline gap-1">
              <Text class="text-[12px] text-foreground whitespace-nowrap">全部</Text>
              <If when={showShortcutHints()}>
                <Text class="text-[10px] text-muted-foreground">Esc</Text>
              </If>
            </View>
          </Button>
        </If>
      </View>

      <If when={installmentSummary() !== null}>
        <View
          testID="installment-summary-inline"
          class="flex-row flex-wrap items-center gap-x-4 gap-y-1 shrink-0"
        >
          <View class="rounded-full bg-success/12 border border-success/25 px-2 h-5 justify-center">
            <Text class="text-[11px] font-medium text-success whitespace-nowrap">
              {t("scheduled.installmentSummary.activeCount", {
                count: installmentSummary()!.activeCount,
              })}
            </Text>
          </View>
          <If when={installmentSummary()!.perPeriodCents !== null}>
            <View class="flex-row items-baseline gap-1.5">
              <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                {t("scheduled.installmentSummary.perPeriodTotal")}
              </Text>
              <Text class="text-[13px] font-semibold tabular-nums text-foreground whitespace-nowrap">
                {formatAmount(
                  installmentSummary()!.perPeriodCents!,
                  installmentSummary()!.currency!,
                )}
              </Text>
            </View>
          </If>
          <If when={installmentSummary()!.remainingCents !== null}>
            <View class="flex-row items-baseline gap-1.5">
              <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                {t("scheduled.installmentSummary.remaining")}
              </Text>
              <Text class="text-[13px] font-semibold tabular-nums text-foreground whitespace-nowrap">
                {formatAmount(
                  installmentSummary()!.remainingCents!,
                  installmentSummary()!.currency!,
                )}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );

  const renderMobilePlanRows = () => (
    <View class="rounded-[12px] border border-border bg-card px-3.5 py-2">
      <If
        when={filteredPlans().length > 0}
        else={
          <View class="py-8 items-center justify-center">
            <Text class="text-[12px] text-muted-foreground">
              {loading() ? t("common.startup.loading") : t("scheduled.empty")}
            </Text>
          </View>
        }
      >
        <View testID="scheduled-mobile-list">
          <Each of={filteredPlans()} key={(p) => p.core.id}>
            {(p) => {
              const cur = () => currencyByCode(p().core.currency_code);
              const nextInfo = () => planNextText(p());
              const nextOverdue = () => {
                const d = p().next_pending_occurrence?.scheduled_date;
                return d ? Boolean(computeDueRelative(d)?.isOverdue) : false;
              };
              return (
                <Button
                  testID={`scheduled-mobile-row-${p().core.id}`}
                  class="w-full min-h-12 py-2.5 px-0.5 border-b border-border/50 flex-col items-stretch justify-center gap-1 active:bg-accent/50"
                  onPress={() => actionPlan.set(p())}
                >
                  <View class="flex-row items-center justify-between gap-2 min-w-0">
                    <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                      <Text
                        class={`text-[13px] font-medium truncate ${planNameTextClass(p().core.status)}`}
                      >
                        {planLabel(p())}
                      </Text>
                      <If
                        when={
                          p().core.kind !== "scheduled_transfer" &&
                          categoryPath(p().core.category_id).length > 0
                        }
                      >
                        <View
                          testID={`scheduled-${p().core.kind}-category-${p().core.id}`}
                          class="rounded-[4px] bg-muted/75 border border-border/50 px-1.5 h-[16px] justify-center shrink-0 max-w-[120px]"
                        >
                          <Text class="text-[10px] text-muted-foreground truncate">
                            {categoryPath(p().core.category_id)}
                          </Text>
                        </View>
                      </If>
                      <If when={p().core.status !== "active"}>
                        <View
                          class={`rounded-[4px] px-1.5 py-0.5 shrink-0 ${statusBadgeClass(p().core.status)}`}
                        >
                          <Text class={`text-[10px] ${statusBadgeTextClass(p().core.status)}`}>
                            {statusLabel(p().core.status)}
                          </Text>
                        </View>
                      </If>
                      <If when={p().failed_occurrences > 0}>
                        <Text class="text-[10px] text-destructive shrink-0">
                          {t("scheduled.failedCount", { count: p().failed_occurrences })}
                        </Text>
                      </If>
                    </View>
                    <View class="flex-row items-center gap-1.5 shrink-0">
                      <Text class="text-[13px] font-semibold tabular-nums text-foreground">
                        {formatAmount(p().core.amount_cents, cur())}
                      </Text>
                      <If
                        when={p().core.kind === "subscription"}
                        else={
                          <Text class="text-[10px] text-muted-foreground">
                            {planCycleText(p())}
                          </Text>
                        }
                      >
                        <View
                          class={`rounded-[4px] px-1.5 py-0.5 shrink-0 items-center justify-center ${cycleBadgeClass(
                            p().core.recurrence_type,
                            p().core.recurrence_interval,
                          )}`}
                        >
                          <Text
                            class={`text-[10px] font-medium whitespace-nowrap ${cycleBadgeTextClass(
                              p().core.recurrence_type,
                              p().core.recurrence_interval,
                            )}`}
                          >
                            {planCycleText(p())}
                          </Text>
                        </View>
                      </If>
                    </View>
                  </View>
                  <View class="flex-row items-center justify-between gap-2 min-w-0">
                    <Text class="text-[11px] text-muted-foreground truncate flex-1">
                      {p().core.kind === "installment" && p().total_occurrences !== null
                        ? `${planAccountText(p())} · ${installmentProgressText(p())}`
                        : p().core.kind === "scheduled_transfer"
                          ? `${planAccountText(p())} · ${
                              p().total_occurrences !== null
                                ? t("scheduled.transferMeta.fixedPeriodCount", {
                                    count: p().completed_occurrences,
                                    total: p().total_occurrences!,
                                  })
                                : t("scheduled.transferMeta.periodCount", {
                                    count: p().completed_occurrences,
                                  })
                            }`
                          : planAccountText(p())}
                    </Text>
                    <If when={p().next_pending_occurrence?.scheduled_date !== undefined}>
                      <View class="flex-row items-center gap-1 shrink-0">
                        <Text
                          class={`text-[11px] tabular-nums ${
                            nextOverdue() ? "text-destructive" : "text-muted-foreground"
                          }`}
                        >
                          {p().next_pending_occurrence?.scheduled_date ?? ""}
                        </Text>
                        <If when={nextInfo() !== null}>
                          <Text
                            class={`text-[10px] ${
                              nextOverdue() ? "text-destructive" : "text-muted-foreground"
                            }`}
                          >
                            {(() => {
                              const d = p().next_pending_occurrence?.scheduled_date;
                              const rel = d ? computeDueRelative(d) : null;
                              if (!rel) return "";
                              return rel.days === 0
                                ? `(${t("scheduled.list.dueToday")})`
                                : rel.isOverdue
                                  ? `(${t("scheduled.list.overdueDays", { n: Math.abs(rel.days) })})`
                                  : `(${t("scheduled.list.dueInDays", { n: rel.days })})`;
                            })()}
                          </Text>
                        </If>
                      </View>
                    </If>
                  </View>
                  <If when={p().core.kind === "installment" && p().total_occurrences !== null}>
                    <View class="flex-row items-center gap-2 pt-0.5 min-w-0">
                      <Progress
                        value={amountPrivacyEnabled() ? 0 : installmentProgressPercent(p())}
                        accessibilityLabel={t("scheduled.column.progress")}
                        class="flex-1 min-w-0"
                        trackClass="h-1.5 rounded-full bg-secondary overflow-hidden"
                        indicatorClass={`h-full rounded-full ${
                          p().core.status === "completed" || installmentProgressPercent(p()) >= 100
                            ? "bg-success"
                            : "bg-primary"
                        }`}
                      />
                      <Text
                        testID={`scheduled-installment-percent-${p().core.id}`}
                        class="text-[10px] tabular-nums text-muted-foreground w-[32px] text-right shrink-0"
                      >
                        {amountPrivacyEnabled() ? "" : `${installmentProgressPercent(p())}%`}
                      </Text>
                    </View>
                  </If>
                </Button>
              );
            }}
          </Each>
        </View>
      </If>
    </View>
  );

  const renderYearStepper = () => (
    <View testID="scheduled-year-bar" class="flex-row flex-wrap items-center gap-1.5 min-w-0">
      <Button
        testID="scheduled-year-prev"
        disabled={!canStepPrevYear()}
        class={`${
          showShortcutHints() ? "px-2" : "w-8"
        } h-8 rounded-[6px] border border-border bg-card flex-row items-center justify-center gap-1 hover:bg-accent disabled:opacity-40 shrink-0`}
        onPress={() => selectYear(selectedYear() - 1)}
      >
        <Text class="text-[13px] text-foreground">‹</Text>
        <If when={showShortcutHints()}>
          <Text class="text-[10px] text-muted-foreground">,</Text>
        </If>
      </Button>
      <Text
        testID="scheduled-year-label"
        class="min-w-[68px] text-center text-[13px] font-semibold tabular-nums text-foreground shrink-0"
      >
        {t("scheduled.review.yearLabel", { year: String(selectedYear()) })}
      </Text>
      <Button
        testID="scheduled-year-next"
        disabled={!canStepNextYear()}
        class={`${
          showShortcutHints() ? "px-2" : "w-8"
        } h-8 rounded-[6px] border border-border bg-card flex-row items-center justify-center gap-1 hover:bg-accent disabled:opacity-40 shrink-0`}
        onPress={() => selectYear(selectedYear() + 1)}
      >
        <If when={showShortcutHints()}>
          <Text class="text-[10px] text-muted-foreground">.</Text>
        </If>
        <Text class="text-[13px] text-foreground">›</Text>
      </Button>
      <If when={isPastYear()}>
        <Button
          testID="scheduled-year-current"
          class="h-8 px-2.5 rounded-[6px] hover:bg-accent flex-row items-center justify-center gap-1 shrink-0"
          onPress={() => selectYear(currentYear)}
        >
          <View class="flex-row items-baseline gap-1">
            <Text class="text-[12px] text-primary font-medium whitespace-nowrap">
              {t("scheduled.review.backToCurrent")}
            </Text>
            <If when={showShortcutHints()}>
              <Text class="text-[10px] text-muted-foreground">Esc</Text>
            </If>
          </View>
        </Button>
      </If>
      <If when={!isMobileTier() && isPastYear()}>
        <View
          testID="scheduled-past-banner"
          class="h-8 rounded-[6px] border border-info/35 bg-info/10 px-2.5 flex-row items-center min-w-0 shrink"
        >
          <Text class="text-[11px] text-info truncate">
            {t("scheduled.review.pastBanner", { year: String(selectedYear()) })}
          </Text>
        </View>
      </If>
    </View>
  );

  const renderPastYearBanner = () => (
    <View
      testID="scheduled-past-banner"
      class="rounded-[10px] border border-info/35 bg-info/10 px-3.5 py-2"
    >
      <Text class="text-[12px] text-info">
        {t("scheduled.review.pastBanner", { year: String(selectedYear()) })}
      </Text>
    </View>
  );

  const modals = (
    <>
      <AppDialog
        name="scheduled-row-actions"
        testID="scheduled-row-actions-dialog"
        open={() => actionPlan() !== null}
        onOpenChange={(next) => {
          if (!next) actionPlan.set(null);
        }}
      >
        <ModalCard testID="scheduled-row-actions-card" width={360} contentClass="p-4 gap-3">
          <If when={actionPlan() !== null}>
            <View class="gap-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[15px] font-semibold text-card-foreground truncate flex-1">
                  {planLabel(actionPlan()!)}
                </Text>
                <View
                  class={`rounded-[5px] px-2 py-0.5 shrink-0 ${statusBadgeClass(actionPlan()!.core.status)}`}
                >
                  <Text class={`text-[11px] ${statusBadgeTextClass(actionPlan()!.core.status)}`}>
                    {statusLabel(actionPlan()!.core.status)}
                  </Text>
                </View>
              </View>
              <Text class="text-[12px] text-muted-foreground tabular-nums">
                {`${formatAmount(
                  actionPlan()!.core.amount_cents,
                  currencyByCode(actionPlan()!.core.currency_code),
                )} · ${planCycleText(actionPlan()!)} · ${planAccountText(actionPlan()!)}`}
              </Text>
              <If when={actionPlan()!.core.kind === "installment"}>
                <View class="gap-1.5">
                  <Text
                    testID={`scheduled-installment-progress-${actionPlan()!.core.id}`}
                    class="text-[12px] text-muted-foreground tabular-nums"
                  >
                    {installmentProgressText(actionPlan()!)}
                  </Text>
                  <If when={actionPlan()!.total_occurrences !== null}>
                    <View class="flex-row items-center gap-2 min-w-0">
                      <Progress
                        value={
                          amountPrivacyEnabled() ? 0 : installmentProgressPercent(actionPlan()!)
                        }
                        accessibilityLabel={t("scheduled.column.progress")}
                        class="flex-1 min-w-0"
                        trackClass="h-1.5 rounded-full bg-secondary overflow-hidden"
                        indicatorClass={`h-full rounded-full ${
                          actionPlan()!.core.status === "completed" ||
                          installmentProgressPercent(actionPlan()!) >= 100
                            ? "bg-success"
                            : "bg-primary"
                        }`}
                      />
                      <Text class="text-[11px] tabular-nums text-muted-foreground w-[34px] text-right shrink-0">
                        {amountPrivacyEnabled()
                          ? ""
                          : `${installmentProgressPercent(actionPlan()!)}%`}
                      </Text>
                    </View>
                  </If>
                </View>
              </If>
              <If when={planNextText(actionPlan()!) !== null}>
                <Text class="text-[12px] text-muted-foreground tabular-nums">
                  {`${
                    actionPlan()!.core.kind === "scheduled_transfer"
                      ? t("scheduled.column.nextTransfer")
                      : t("scheduled.column.nextCharge")
                  }：${planNextText(actionPlan()!)}`}
                </Text>
              </If>
            </View>
            <View class="gap-1.5 pt-1 border-t border-border/60">
              <Button
                testID={`scheduled-detail-btn-${actionPlan()!.core.id}`}
                class="min-h-12 py-1 w-full px-3 rounded-[8px] border border-border bg-card active:bg-accent items-center justify-center"
                onPress={() => {
                  const raw = actionPlan()!;
                  actionPlan.set(null);
                  detailPlanId.set(raw.core.id);
                }}
              >
                <Text class="text-[13px] font-medium text-primary">
                  {t("scheduled.action.detail")}
                </Text>
              </Button>
              <Button
                class="min-h-12 py-1 w-full px-3 rounded-[8px] border border-border bg-card active:bg-accent items-center justify-center"
                onPress={() => {
                  const raw = actionPlan()!;
                  actionPlan.set(null);
                  editingPlan.set(raw);
                  modalOpen.set(true);
                }}
              >
                <Text class="text-[13px] text-foreground">{t("scheduled.action.edit")}</Text>
              </Button>
              <If when={canTogglePauseResume(actionPlan()!.core.status)}>
                <Button
                  class="min-h-12 py-1 w-full px-3 rounded-[8px] border border-border bg-card active:bg-accent items-center justify-center"
                  onPress={() => {
                    const raw = actionPlan()!;
                    actionPlan.set(null);
                    void toggleStatus(raw);
                  }}
                >
                  <Text class="text-[13px] text-foreground">
                    {actionPlan()!.core.status === "active"
                      ? t("scheduled.action.pause")
                      : t("scheduled.action.resume")}
                  </Text>
                </Button>
              </If>
              <Button
                class="min-h-12 py-1 w-full px-3 rounded-[8px] bg-secondary active:bg-accent items-center justify-center"
                onPress={() => actionPlan.set(null)}
              >
                <Text class="text-[13px] text-secondary-foreground">
                  {t("scheduled.action.cancel")}
                </Text>
              </Button>
            </View>
          </If>
        </ModalCard>
      </AppDialog>

      <ScheduledPlanModal
        open={modalOpen}
        kind={activeKind}
        editing={editingPlan}
        onClose={() => modalOpen.set(false)}
        onSaved={() => {
          void reloadPlansAfterWrite();
        }}
      />

      <PlanDetailModal
        open={() => detailPlanId() !== null}
        planId={detailPlanId}
        onClose={() => detailPlanId.set(null)}
        onChanged={() => {
          void reloadPlansAfterWrite();
        }}
      />

      <SubscriptionGuideModal
        open={subGuideOpen}
        kind={activeKind}
        onClose={() => subGuideOpen.set(false)}
      />
    </>
  );

  return (
    <If
      when={isMobileTier()}
      else={
        <View testID={`scheduled-view-${activeTab()}`} class="flex-1 min-h-0 gap-3 pb-4">
          <View class="flex-row flex-wrap items-center justify-between gap-2 min-w-0">
            <View class="flex-row flex-wrap items-center content-center gap-3 flex-1 min-w-0">
              <Text class="text-[16px] font-semibold text-foreground shrink-0">
                {t(`scheduled.tab.${activeTab()}`)}
              </Text>
              <If when={activeTab() === "subscriptions"}>{renderYearStepper()}</If>
              <If when={activeTab() === "transfers" && transferSummary() !== null}>
                <View
                  testID="transfer-summary-inline"
                  class="flex-row items-center gap-x-3 shrink-0"
                >
                  <View class="rounded-full bg-success/12 border border-success/25 px-2 h-5 justify-center">
                    <Text class="text-[11px] font-medium text-success whitespace-nowrap">
                      {t("scheduled.installmentSummary.activeCount", {
                        count: transferSummary()!.activeCount,
                      })}
                    </Text>
                  </View>
                  <If when={transferSummary()!.singleCycleTotal !== null}>
                    <View class="flex-row items-baseline gap-1.5">
                      <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                        {t("scheduled.transferMeta.perCycleTotal")}
                      </Text>
                      <Text class="text-[13px] font-semibold tabular-nums text-foreground whitespace-nowrap">
                        {formatAmount(
                          transferSummary()!.singleCycleTotal!,
                          transferSummary()!.currency!,
                        )}
                      </Text>
                    </View>
                  </If>
                </View>
              </If>
            </View>
            <View class="flex-row items-center gap-2 shrink-0">
              <AutoExecStatusIcon />
              <Button
                testID={guideBtnTestId()}
                class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
                onPress={() => subGuideOpen.set(true)}
              >
                <ActionIcon name="help" tone="muted" size={13} />
                <View class="flex-row items-baseline gap-1">
                  <Text class="text-[12px] text-foreground whitespace-nowrap">{guideLabel()}</Text>
                  <If when={showShortcutHints()}>
                    <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                      {GUIDE_SHORTCUT_HINT}
                    </Text>
                  </If>
                </View>
              </Button>
              <Button
                testID="scheduled-create-btn"
                class="h-8 px-3 rounded-[6px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1.5"
                onPress={() => {
                  editingPlan.set(null);
                  modalOpen.set(true);
                }}
              >
                <ActionIcon name="plus" tone="onPrimary" size={13} />
                <View class="flex-row items-baseline gap-1.5">
                  <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                    {createLabel()}
                  </Text>
                  <If when={showShortcutHints()}>
                    <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">n</Text>
                  </If>
                </View>
              </Button>
            </View>
          </View>

          <If when={loadError() !== null}>
            <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-[12px] text-warning flex-1 min-w-[140px]">{loadError()}</Text>
              <Button
                class="h-7 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                onPress={() => {
                  void loadPlans();
                }}
              >
                <Text class="text-[12px] text-foreground">{t("common.retry")}</Text>
              </Button>
            </View>
          </If>

          <If when={activeTab() === "subscriptions"}>
            <SubscriptionSpendPanel
              refreshTick={refreshTick}
              year={() => selectedYear()}
              isPastYear={isPastYear}
              onOverview={(res) => spendOverview.set(res)}
            />
          </If>

          <If when={activeTab() === "installments"}>{renderInstallmentPeriodBar()}</If>

          <View class="flex-1 min-h-[220px] rounded-[12px] border border-border bg-card overflow-hidden">
            <ScrollableDataTable
              testID="scheduled-data-table"
              columns={columns()}
              data={tableRows()}
              sort={activeSort()}
              onSortChange={(e) => setActiveSort(e.sort)}
              rowHeight={rowHeight()}
              headerHeight={32}
              stripe
              loading={loading()}
              class="flex-1 min-h-0 h-full w-full"
              classes={{
                header: "bg-muted/60 border-b border-border/80",
                headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                row: "border-b border-border/40",
                rowOdd: "bg-muted/25",
                rowHover: "bg-accent/50",
                cell: "text-[12px] text-foreground px-2.5",
              }}
              empty={
                <View class="py-10 items-center justify-center">
                  <Text class="text-[13px] text-muted-foreground">{t("scheduled.empty")}</Text>
                </View>
              }
            />
          </View>

          {modals}
        </View>
      }
    >
      <Scroll class="flex-1 min-h-0">
        <View testID={`scheduled-view-${activeTab()}`} class="gap-3 pb-6">
          <View class="flex-row items-center justify-between gap-2 min-w-0">
            <View class="flex-row items-center gap-2 shrink-0">
              <AutoExecStatusIcon />
              <Button
                testID={guideBtnTestId()}
                class="h-8 px-3 rounded-[6px] border border-border bg-card active:bg-accent flex-row items-center justify-center gap-1.5"
                onPress={() => subGuideOpen.set(true)}
              >
                <ActionIcon name="help" tone="muted" size={13} />
                <Text class="text-[12px] text-foreground whitespace-nowrap">{guideLabel()}</Text>
              </Button>
            </View>
            <Button
              testID="scheduled-create-btn"
              class="h-8 px-3 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5 shrink-0"
              onPress={() => {
                editingPlan.set(null);
                modalOpen.set(true);
              }}
            >
              <ActionIcon name="plus" tone="onPrimary" size={13} />
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {createLabel()}
              </Text>
            </Button>
          </View>

          <If when={loadError() !== null}>
            <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-[12px] text-warning flex-1 min-w-[140px]">{loadError()}</Text>
              <Button
                class="h-7 px-3 rounded-[6px] border border-border bg-card active:bg-accent items-center justify-center"
                onPress={() => {
                  void loadPlans();
                }}
              >
                <Text class="text-[12px] text-foreground">{t("common.retry")}</Text>
              </Button>
            </View>
          </If>

          <If when={activeTab() === "subscriptions"}>{renderYearStepper()}</If>
          <If when={activeTab() === "subscriptions" && isPastYear()}>{renderPastYearBanner()}</If>
          <If when={activeTab() === "subscriptions"}>
            <SubscriptionSpendPanel
              refreshTick={refreshTick}
              year={() => selectedYear()}
              isPastYear={isPastYear}
            />
          </If>

          <If when={activeTab() === "installments"}>{renderInstallmentPeriodBar()}</If>

          {renderMobilePlanRows()}
          {modals}
        </View>
      </Scroll>
    </If>
  );
}

import {
  dayDiff,
  dayOffsetStr,
  formatLocalDateISO,
  todayStr,
  toLocalDateISO,
} from "../../dateUtils";
import type {
  BudgetAnnualSummary,
  BudgetPeriod,
  BudgetProgress,
  FinancialFreedomOverview,
  Holding,
  InstrumentPriceChannel,
  InstrumentType,
  MonthlySummary,
  NetWorthTrendPoint,
  SavingsGoalProgress,
  ScheduledKind,
  ScheduledTransactionWithExt,
  SubscriptionSpendOverview,
} from "../../types";

export interface MonthRange {
  year: number;
  monthKey: string;
  from: string;
  to: string;
  dateFrom: string;
  dateTo: string;
}

export function monthRangeFor(date: Date): MonthRange {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  const lastDay = new Date(year, month, 0).getDate();
  const from = `${monthKey}-01`;
  const to = `${monthKey}-${String(lastDay).padStart(2, "0")}`;
  return { year, monthKey, from, to, dateFrom: from, dateTo: to };
}

export function monthRangeOffset(offsetMonths: number, now: Date = new Date()): MonthRange {
  return monthRangeFor(new Date(now.getFullYear(), now.getMonth() + offsetMonths, 1));
}

export const TREND_MONTHS_BACK = 11;

export function recentTrendRange(now: Date = new Date()): { from: string; to: string } {
  const from = new Date(now.getFullYear(), now.getMonth() - TREND_MONTHS_BACK, 1);
  return {
    from: formatLocalDateISO(from.getFullYear(), from.getMonth(), 1),
    to: toLocalDateISO(now),
  };
}

export interface MonthlyMetrics {
  incomeCents: number;
  netExpenseCents: number;
  balanceCents: number;
  incomeDeltaCents: number;
  netExpenseDeltaCents: number;
  balanceDeltaCents: number;
  hasPrevData: boolean;
}

export function computeMonthlyMetrics(
  current: MonthlySummary | null,
  prev: MonthlySummary | null,
): MonthlyMetrics {
  const incomeCents = current?.income_cents ?? 0;
  const netExpenseCents = (current?.expense_cents ?? 0) - (current?.refund_cents ?? 0);
  const balanceCents = incomeCents - netExpenseCents;

  const prevIncome = prev?.income_cents ?? 0;
  const prevNetExpense = (prev?.expense_cents ?? 0) - (prev?.refund_cents ?? 0);
  const prevBalance = prevIncome - prevNetExpense;
  const hasPrevData =
    prev !== null &&
    (prev.income_cents !== 0 || prev.expense_cents !== 0 || prev.refund_cents !== 0);

  return {
    incomeCents,
    netExpenseCents,
    balanceCents,
    incomeDeltaCents: incomeCents - prevIncome,
    netExpenseDeltaCents: netExpenseCents - prevNetExpense,
    balanceDeltaCents: balanceCents - prevBalance,
    hasPrevData,
  };
}

export interface BudgetMetrics {
  rawPercentage: number;
  barPercentage: number;
  isZero: boolean;
  remainingCents: number;
  overByCents: number;
}

export function computeBudgetMetrics(
  summary: BudgetAnnualSummary | null,
  privacyEnabled: boolean,
): BudgetMetrics {
  if (summary === null) {
    return { rawPercentage: 0, barPercentage: 0, isZero: false, remainingCents: 0, overByCents: 0 };
  }
  const isZero = summary.annual_budget_total_cents === 0;
  const rawPercentage =
    summary.annual_budget_total_cents > 0
      ? Math.round((summary.spent_cents / summary.annual_budget_total_cents) * 100)
      : 0;
  const remainingCents = summary.annual_budget_total_cents - summary.spent_cents;
  return {
    rawPercentage,
    barPercentage: privacyEnabled ? 0 : Math.max(0, Math.min(100, rawPercentage)),
    isZero,
    remainingCents,
    overByCents: Math.abs(remainingCents),
  };
}

export type BudgetRowTone = "over" | "warning" | "normal";

export interface BudgetHighlightItem {
  id: string;
  categoryId: string;
  categoryName: string;
  period: BudgetPeriod;
  spentCents: number;
  targetCents: number;
  remainingCents: number;
  overByCents: number;
  percent: number;
  overBudget: boolean;
  tone: BudgetRowTone;
}

export interface BudgetHighlightAggregate {
  totalCount: number;
  overCount: number;
  warningCount: number;
  items: BudgetHighlightItem[];
}

const BUDGET_TONE_RANK: Record<BudgetRowTone, number> = {
  over: 0,
  warning: 1,
  normal: 2,
};

export function computeBudgetHighlightAggregate(rows: BudgetProgress[]): BudgetHighlightAggregate {
  const items: BudgetHighlightItem[] = rows.map((row) => {
    const target = row.target_cents;
    const spent = row.spent_cents;
    const rawPercent = target > 0 ? Math.round((spent / target) * 100) : 0;
    const diff = target - spent;
    const overBudget = row.over_budget || spent > target;
    const tone: BudgetRowTone = overBudget ? "over" : rawPercent >= 80 ? "warning" : "normal";
    return {
      id: row.budget.id,
      categoryId: row.budget.category_id,
      categoryName: row.category_name,
      period: row.budget.period,
      spentCents: spent,
      targetCents: target,
      remainingCents: Math.max(0, diff),
      overByCents: Math.max(0, -diff),
      percent: rawPercent,
      overBudget,
      tone,
    };
  });

  items.sort((a, b) => {
    const rankDiff = BUDGET_TONE_RANK[a.tone] - BUDGET_TONE_RANK[b.tone];
    if (rankDiff !== 0) return rankDiff;
    if (b.percent !== a.percent) return b.percent - a.percent;
    return a.categoryName.localeCompare(b.categoryName);
  });

  return {
    totalCount: items.length,
    overCount: items.filter((item) => item.tone === "over").length,
    warningCount: items.filter((item) => item.tone === "warning").length,
    items,
  };
}

export type FreedomStageTone = "success" | "info" | "neutral";

export interface FreedomStage {
  labelKey: string;
  tone: FreedomStageTone;
}

export interface FreedomNextMilestone {
  targetRatio: 30 | 100;
  labelKey: string;
  gapAssetsCents: number;
}

export interface FreedomBreakdownMetrics {
  targetAssetsCents: number;
  passiveMonthlyCents: number;
  budgetMonthlyCents: number;
  monthlyGapCents: number;
  surplusAssetsCents: number;
}

export function computeFreedomStage(data: FinancialFreedomOverview | null): FreedomStage | null {
  if (!data) return null;
  if (data.ratio >= 100) return { labelKey: "dashboard.freedom.stageFree", tone: "success" };
  if (data.ratio >= 30) return { labelKey: "dashboard.freedom.stageApproaching", tone: "info" };
  return { labelKey: "dashboard.freedom.stageAccumulation", tone: "neutral" };
}

export function computeFreedomNextMilestone(
  data: FinancialFreedomOverview | null,
): FreedomNextMilestone | null {
  if (!data || data.denominator_cents <= 0 || data.ratio >= 100) return null;
  const targetRatio: 30 | 100 = data.ratio < 30 ? 30 : 100;
  const labelKey =
    targetRatio === 30 ? "dashboard.freedom.stageApproaching" : "dashboard.freedom.stageFree";
  const requiredAssetsCents = Math.ceil((data.denominator_cents * targetRatio) / 3);
  const gapAssetsCents = Math.max(0, requiredAssetsCents - data.numerator_cents);
  return { targetRatio, labelKey, gapAssetsCents };
}

export function computeFreedomBreakdown(
  data: FinancialFreedomOverview | null,
): FreedomBreakdownMetrics | null {
  if (!data || data.denominator_cents <= 0) return null;
  const targetAssetsCents = Math.ceil((data.denominator_cents * 100) / 3);
  const passiveMonthlyCents = Math.round(data.numerator_cents / 400);
  const budgetMonthlyCents = Math.round(data.denominator_cents / 12);
  const monthlyGapCents = Math.max(0, budgetMonthlyCents - passiveMonthlyCents);
  const surplusAssetsCents = Math.max(0, data.numerator_cents - targetAssetsCents);
  return {
    targetAssetsCents,
    passiveMonthlyCents,
    budgetMonthlyCents,
    monthlyGapCents,
    surplusAssetsCents,
  };
}

export function computeFreedomProgress(
  data: FinancialFreedomOverview | null,
  privacyEnabled: boolean,
): number {
  if (!data || privacyEnabled) return 0;
  return Math.max(0, Math.min(100, data.ratio));
}

export type SavingsGoalRowTone = "achieved" | "overdue" | "behind" | "onTrack";

export interface SavingsGoalSummaryItem {
  id: string;
  name: string;
  savedCents: number;
  targetCents: number;
  remainingCents: number;
  currencyCode: string;
  percent: number;
  achieved: boolean;
  deadline: string | null;
  etaMonth: string | null;
  paceDeltaCents: number | null;
  tone: SavingsGoalRowTone;
  unpricedHoldingsCount: number;
}

export interface SavingsGoalAggregate {
  activeCount: number;
  achievedCount: number;
  attentionCount: number;
  savedCents: number;
  targetCents: number;
  remainingCents: number;
  nativeCurrency: string;
  percent: number;
  goals: SavingsGoalSummaryItem[];
}

const SAVINGS_TONE_RANK: Record<SavingsGoalRowTone, number> = {
  overdue: 0,
  behind: 1,
  onTrack: 2,
  achieved: 3,
};

export function computeSavingsGoalAggregate(
  rows: SavingsGoalProgress[],
  today: string = todayStr(),
): SavingsGoalAggregate {
  const active = rows.filter((row) => row.goal.status === "active");
  const savedCents = active.reduce((sum, row) => sum + row.saved_cents, 0);
  const targetCents = active.reduce((sum, row) => sum + row.goal.target_amount_cents, 0);
  const remainingCents = active.reduce((sum, row) => sum + Math.max(0, row.remaining_cents), 0);
  const percent = targetCents > 0 ? Math.round((savedCents / targetCents) * 1000) / 10 : 0;

  const goals: SavingsGoalSummaryItem[] = active.map((row) => {
    const target = row.goal.target_amount_cents;
    const itemPercent = target > 0 ? Math.round((row.saved_cents / target) * 1000) / 10 : 0;
    const deadline = row.goal.deadline ?? null;
    const overdue = !row.achieved && deadline !== null && deadline < today;
    const behind =
      !row.achieved && !overdue && row.pace_delta_cents !== null && row.pace_delta_cents < 0;
    const tone: SavingsGoalRowTone = row.achieved
      ? "achieved"
      : overdue
        ? "overdue"
        : behind
          ? "behind"
          : "onTrack";
    return {
      id: row.goal.id,
      name: row.goal.name,
      savedCents: row.saved_cents,
      targetCents: target,
      remainingCents: Math.max(0, row.remaining_cents),
      currencyCode: row.currency_code,
      percent: itemPercent,
      achieved: row.achieved,
      deadline,
      etaMonth: row.eta_month ?? null,
      paceDeltaCents: row.pace_delta_cents ?? null,
      tone,
      unpricedHoldingsCount: row.unpriced_holdings_count ?? 0,
    };
  });

  goals.sort((a, b) => {
    const rankDiff = SAVINGS_TONE_RANK[a.tone] - SAVINGS_TONE_RANK[b.tone];
    if (rankDiff !== 0) return rankDiff;
    if (a.deadline !== null && b.deadline !== null) {
      const d = a.deadline.localeCompare(b.deadline);
      if (d !== 0) return d;
    } else if (a.deadline !== null) {
      return -1;
    } else if (b.deadline !== null) {
      return 1;
    }
    if (b.percent !== a.percent) return b.percent - a.percent;
    return a.name.localeCompare(b.name);
  });

  const achievedCount = goals.filter((g) => g.achieved).length;
  const attentionCount = goals.filter((g) => g.tone === "overdue" || g.tone === "behind").length;

  return {
    activeCount: active.length,
    achievedCount,
    attentionCount,
    savedCents,
    targetCents,
    remainingCents,
    nativeCurrency: active[0]?.currency_code ?? rows[0]?.currency_code ?? "",
    percent,
    goals,
  };
}

export interface ScheduledKindCount {
  kind: ScheduledKind;
  count: number;
}

export interface NetWorthTrendDelta {
  deltaCents: number;
  percent: number | null;
}

export function computeNetWorthTrendDelta(points: NetWorthTrendPoint[]): NetWorthTrendDelta | null {
  if (points.length < 2) return null;
  const first = points[0].net_worth_cents;
  const last = points[points.length - 1].net_worth_cents;
  const deltaCents = last - first;
  const percent = first > 0 ? Math.round((deltaCents / first) * 1000) / 10 : null;
  return { deltaCents, percent };
}

export function computeYearTimeProgress(today: string = todayStr()): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today.trim());
  const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  const year = date.getFullYear();
  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  const elapsedDays = Math.floor((date.getTime() - start) / 86_400_000) + 1;
  const totalDays = Math.round((end - start) / 86_400_000);
  if (totalDays <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((elapsedDays / totalDays) * 100)));
}

export interface ScheduledUpcomingOccurrence {
  planId: string;
  date: string;
  kind: ScheduledKind;
  note: string | null;
  amountCents: number;
  currencyCode: string;
  overdueDays: number;
  daysUntil: number;
  failedCount: number;
}

export interface ScheduledFailedPlanRef {
  planId: string;
  kind: ScheduledKind;
  note: string | null;
  count: number;
}

export function shortMonthDay(isoDate: string): string {
  const m = /^\d{4}-(\d{2}-\d{2})$/.exec(isoDate.trim());
  return m ? m[1] : isoDate;
}

export interface ScheduledSummary {
  activeCount: number;
  failedCount: number;
  firstFailedPlan: ScheduledFailedPlanRef | null;
  defaultTab: "subscriptions" | "installments" | "transfers";
  breakdown: ScheduledKindCount[];
  thisMonthCents: number;
  projectedMonthCents: number;
  nativeCurrency: string;
  upcoming: ScheduledUpcomingOccurrence[];
  hasActiveSubscriptions: boolean;
}

export const UPCOMING_WINDOW_DAYS = 30;
const KIND_ORDER: ScheduledKind[] = ["subscription", "installment", "scheduled_transfer"];

export function scheduledTabByKind(
  kind: ScheduledKind,
): "subscriptions" | "installments" | "transfers" {
  if (kind === "installment") return "installments";
  if (kind === "scheduled_transfer") return "transfers";
  return "subscriptions";
}

export function scheduledKindLabelKey(kind: ScheduledKind): string {
  if (kind === "installment") return "dashboard.scheduledReminders.kindInstallment";
  if (kind === "scheduled_transfer") return "dashboard.scheduledReminders.kindScheduledTransfer";
  return "dashboard.scheduledReminders.kindSubscription";
}

export function summarizeScheduled(
  plans: ScheduledTransactionWithExt[],
  overview: SubscriptionSpendOverview,
  today: string = todayStr(),
): ScheduledSummary {
  const active = plans.filter((plan) => plan.core.status === "active" && !plan.core.is_deleted);
  const failedCount = active.reduce((sum, plan) => sum + (plan.failed_occurrences ?? 0), 0);
  const failedPlan = active.find((plan) => (plan.failed_occurrences ?? 0) > 0) ?? null;
  const firstFailedPlan: ScheduledFailedPlanRef | null = failedPlan
    ? {
        planId: failedPlan.core.id,
        kind: failedPlan.core.kind,
        note: failedPlan.core.note,
        count: failedPlan.failed_occurrences ?? 0,
      }
    : null;
  const breakdown = KIND_ORDER.map((kind) => ({
    kind,
    count: active.filter((plan) => plan.core.kind === kind).length,
  })).filter((entry) => entry.count > 0);
  const defaultTab = breakdown.length > 0 ? scheduledTabByKind(breakdown[0].kind) : "subscriptions";
  const windowEnd = dayOffsetStr(today, UPCOMING_WINDOW_DAYS) ?? today;
  const upcoming: ScheduledUpcomingOccurrence[] = [];
  for (const plan of active) {
    const next = plan.next_pending_occurrence;
    if (!next || next.scheduled_date > windowEnd) continue;
    const diff = dayDiff(next.scheduled_date, today) ?? 0;
    upcoming.push({
      planId: plan.core.id,
      date: next.scheduled_date,
      kind: plan.core.kind,
      note: plan.core.note,
      amountCents: next.amount_cents,
      currencyCode: plan.core.currency_code,
      overdueDays: diff < 0 ? -diff : 0,
      daysUntil: diff,
      failedCount: plan.failed_occurrences ?? 0,
    });
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date));
  return {
    activeCount: active.length,
    failedCount,
    firstFailedPlan,
    defaultTab,
    breakdown,
    thisMonthCents: overview.this_month_native_cents,
    projectedMonthCents: overview.projected_month_native_cents,
    nativeCurrency: overview.native_currency,
    upcoming,
    hasActiveSubscriptions: breakdown.some((entry) => entry.kind === "subscription"),
  };
}

export interface StatCardValue {
  cents: number | null;
  missingPriceCount: number;
  rateMissingCount: number;
  error: string | null;
}

export interface PortfolioRow {
  holdingId: string;
  accountId: string;
  instrumentId: string;
  symbol: string | null;
  instrumentName: string | null;
  marketValueCents: number | null;
  unrealizedPnlCents: number | null;
  nativeMarketValueCents: number | null;
  nativeUnrealizedPnlCents: number | null;
  priceChannel: InstrumentPriceChannel | null;
  instrumentType: InstrumentType | null;
}

function nativeRowTotal(rows: { cents: number | null; nativeCents: number | null }[]): {
  cents: number | null;
  missingPriceCount: number;
  rateMissingCount: number;
} {
  let cents: number | null = null;
  let missingPriceCount = 0;
  let rateMissingCount = 0;
  for (const row of rows) {
    if (row.cents === null) missingPriceCount += 1;
    else if (row.nativeCents === null) rateMissingCount += 1;
    else cents = (cents ?? 0) + row.nativeCents;
  }
  if (rateMissingCount > 0) cents = null;
  return { cents, missingPriceCount, rateMissingCount };
}

export function rowStatCardValues(rows: PortfolioRow[]): {
  marketValue: StatCardValue;
  unrealizedPnl: StatCardValue;
} {
  return {
    marketValue: {
      ...nativeRowTotal(
        rows.map((row) => ({
          cents: row.marketValueCents,
          nativeCents: row.nativeMarketValueCents,
        })),
      ),
      error: null,
    },
    unrealizedPnl: {
      ...nativeRowTotal(
        rows.map((row) => ({
          cents: row.unrealizedPnlCents,
          nativeCents: row.nativeUnrealizedPnlCents,
        })),
      ),
      error: null,
    },
  };
}

export function toPortfolioRows(holdings: Holding[]): PortfolioRow[] {
  return holdings.map((h) => ({
    holdingId: h.id,
    accountId: h.account_id,
    instrumentId: h.instrument_id,
    symbol: null,
    instrumentName: null,
    marketValueCents: h.market_value_cents,
    unrealizedPnlCents: h.unrealized_pnl_cents,
    nativeMarketValueCents: h.native_market_value_cents,
    nativeUnrealizedPnlCents: h.native_unrealized_pnl_cents,
    priceChannel: null,
    instrumentType: null,
  }));
}

export function signedLinearDomain(values: number[], padRatio = 0.14): [number, number] {
  if (values.length === 0) return [0, 100];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) {
    const pad = Math.max(100, Math.abs(min) * 0.1);
    return [min < 0 ? min - pad : Math.max(0, min - pad), max + pad];
  }
  const span = Math.max(1, max - min);
  const pad = span * padRatio;
  const loRaw = min < 0 ? min - pad : Math.max(0, min - pad);
  const hiRaw = max + pad;
  const roughStep = Math.max(100, (hiRaw - loRaw) / 4);
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  const niceStep =
    (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 3 ? 3 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(loRaw / niceStep) * niceStep;
  const hi = Math.ceil(hiRaw / niceStep) * niceStep;
  return [lo, hi];
}

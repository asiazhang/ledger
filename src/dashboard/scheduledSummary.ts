import { api } from "@ledger/api";
import { dayDiff, dayOffsetStr, todayStr } from "@ledger/utils/date";
import type { ScheduledKind, ScheduledTransactionWithExt } from "@ledger/types";

export interface ScheduledKindCount {
  kind: ScheduledKind;
  count: number;
}

export interface ScheduledUpcomingOccurrence {
  planId: string;
  date: string;
  kind: ScheduledKind;
  note: string | null;
  amountCents: number;
  currencyCode: string;
  overdueDays: number;
}

export interface ScheduledSummary {
  activeCount: number;
  failedCount: number;
  breakdown: ScheduledKindCount[];
  thisMonthCents: number;
  projectedMonthCents: number;
  nativeCurrency: string;
  upcoming: ScheduledUpcomingOccurrence[];
}

export const UPCOMING_WINDOW_DAYS = 30;

const KIND_ORDER: ScheduledKind[] = ["subscription", "installment", "scheduled_transfer"];

function collectUpcoming(active: ScheduledTransactionWithExt[]): ScheduledUpcomingOccurrence[] {
  const today = todayStr();
  const windowEnd = dayOffsetStr(today, UPCOMING_WINDOW_DAYS) ?? today;
  const rows: ScheduledUpcomingOccurrence[] = [];
  for (const plan of active) {
    const next = plan.next_pending_occurrence;
    if (!next || next.scheduled_date > windowEnd) continue;
    const diff = dayDiff(next.scheduled_date, today) ?? 0;
    rows.push({
      planId: plan.core.id,
      date: next.scheduled_date,
      kind: plan.core.kind,
      note: plan.core.note,
      amountCents: next.amount_cents,
      currencyCode: plan.core.currency_code,
      overdueDays: diff < 0 ? -diff : 0,
    });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchScheduledSummary(): Promise<ScheduledSummary> {
  const [plans, overview] = await Promise.all([
    api.listScheduledTransactions(),
    api.subscriptionSpendOverview(),
  ]);
  const active = plans.filter((plan) => plan.core.status === "active" && !plan.core.is_deleted);
  const failedCount = active.reduce((sum, plan) => sum + (plan.failed_occurrences ?? 0), 0);
  const breakdown = KIND_ORDER.map((kind) => ({
    kind,
    count: active.filter((plan) => plan.core.kind === kind).length,
  })).filter((entry) => entry.count > 0);
  const upcoming = collectUpcoming(active);
  return {
    activeCount: active.length,
    failedCount,
    breakdown,
    thisMonthCents: overview.this_month_native_cents,
    projectedMonthCents: overview.projected_month_native_cents,
    nativeCurrency: overview.native_currency,
    upcoming,
  };
}

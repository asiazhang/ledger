import { onMounted, ref } from "vue";
import { api } from "@ledger/api";
import { useLoadable } from "@ledger/loadable";
import { dayDiff, dayOffsetStr, todayStr } from "@ledger/utils/date";
import type { ScheduledKind } from "@ledger/types";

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

export const UPCOMING_OCCURRENCE_LIMIT = 30;
export const UPCOMING_WINDOW_DAYS = 30;

async function fetchUpcoming(
  active: {
    core: { id: string; kind: ScheduledKind; note: string | null; currency_code: string };
  }[],
): Promise<ScheduledUpcomingOccurrence[]> {
  const today = todayStr();
  const windowEnd = dayOffsetStr(today, UPCOMING_WINDOW_DAYS) ?? today;
  const results = await Promise.all(
    active.slice(0, UPCOMING_OCCURRENCE_LIMIT).map(async (plan) => {
      try {
        const detail = await api.getScheduledTransactionDetail(plan.core.id);
        const inWindow = detail.pending_occurrences
          .filter((occ) => occ.scheduled_date <= windowEnd)
          .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));
        const nearest = inWindow[0];
        if (!nearest) return null;
        const diff = dayDiff(nearest.scheduled_date, today) ?? 0;
        return {
          planId: plan.core.id,
          date: nearest.scheduled_date,
          kind: plan.core.kind,
          note: plan.core.note,
          amountCents: nearest.amount_cents,
          currencyCode: detail.core.currency_code,
          overdueDays: diff < 0 ? -diff : 0,
        } satisfies ScheduledUpcomingOccurrence;
      } catch {
        return null;
      }
    }),
  );
  return results
    .filter((row): row is ScheduledUpcomingOccurrence => row !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
}

const KIND_ORDER: ScheduledKind[] = ["subscription", "installment", "scheduled_transfer"];

export function useScheduledSummary() {
  const data = ref<ScheduledSummary | null>(null);

  const { loading, error, run } = useLoadable(async (): Promise<ScheduledSummary> => {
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
    const upcoming = await fetchUpcoming(active);
    return {
      activeCount: active.length,
      failedCount,
      breakdown,
      thisMonthCents: overview.this_month_native_cents,
      projectedMonthCents: overview.projected_month_native_cents,
      nativeCurrency: overview.native_currency,
      upcoming,
    };
  });

  async function refresh() {
    const result = await run();
    if (result !== null) data.value = result;
  }

  onMounted(() => {
    void refresh();
  });

  return { data, loading, error, refresh };
}

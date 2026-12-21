import { onMounted, ref } from "vue";
import { api } from "@ledger/api";
import { useLoadable } from "@ledger/loadable";
import type { ScheduledKind } from "@ledger/types";

export interface ScheduledKindCount {
  kind: ScheduledKind;
  count: number;
}

export interface ScheduledSummary {
  activeCount: number;
  breakdown: ScheduledKindCount[];
  thisMonthCents: number;
  projectedMonthCents: number;
  nativeCurrency: string;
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
    const breakdown = KIND_ORDER.map((kind) => ({
      kind,
      count: active.filter((plan) => plan.core.kind === kind).length,
    })).filter((entry) => entry.count > 0);
    return {
      activeCount: active.length,
      breakdown,
      thisMonthCents: overview.this_month_native_cents,
      projectedMonthCents: overview.projected_month_native_cents,
      nativeCurrency: overview.native_currency,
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

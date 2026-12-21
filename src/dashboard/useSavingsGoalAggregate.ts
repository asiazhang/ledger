import { onMounted, ref } from "vue";
import { api } from "@ledger/api";
import { useLoadable } from "@ledger/loadable";

export interface SavingsGoalAggregate {
  activeCount: number;
  savedCents: number;
  targetCents: number;
  nativeCurrency: string;
}

export function useSavingsGoalAggregate() {
  const data = ref<SavingsGoalAggregate | null>(null);

  const { loading, error, run } = useLoadable(async (): Promise<SavingsGoalAggregate> => {
    const rows = await api.savingsGoalProgress();
    const active = rows.filter((row) => row.goal.status === "active");
    return {
      activeCount: active.length,
      savedCents: active.reduce((sum, row) => sum + row.saved_cents, 0),
      targetCents: active.reduce((sum, row) => sum + row.goal.target_amount_cents, 0),
      nativeCurrency: active[0]?.currency_code ?? rows[0]?.currency_code ?? "",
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

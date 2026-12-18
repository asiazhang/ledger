import { onMounted, ref } from "vue";
import { api } from "@ledger/api";
import { useLoadable } from "@ledger/loadable";
import type { FinancialFreedomOverview } from "@ledger/types";

export function useFinancialFreedom() {
  const data = ref<FinancialFreedomOverview | null>(null);

  const { loading, error, run } = useLoadable(() => api.financialFreedom());

  async function refresh() {
    const result = await run();
    if (result !== null) data.value = result;
  }

  onMounted(() => {
    void refresh();
  });

  return { data, loading, error, refresh };
}

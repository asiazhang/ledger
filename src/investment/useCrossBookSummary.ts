import { onMounted, ref } from "vue";
import { api } from "@ledger/api";
import { useLoadable } from "@ledger/loadable";
import type { CrossBookInvestmentSummary } from "@ledger/types";

export function useCrossBookSummary() {
  const summary = ref<CrossBookInvestmentSummary | null>(null);

  const { loading, error, run } = useLoadable(() => api.crossBookInvestmentSummary());

  async function refresh() {
    const result = await run();
    if (result !== null) summary.value = result;
  }

  onMounted(() => {
    void refresh();
  });

  return { summary, loading, error, refresh };
}

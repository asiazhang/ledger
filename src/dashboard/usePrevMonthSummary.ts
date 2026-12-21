import { computed, ref } from "vue";
import { api } from "@ledger/api";
import { useLoadable } from "@ledger/loadable";
import type { MonthlySummary } from "@ledger/types";

export interface PrevMonthRange {
  monthKey: string;
  from: string;
  to: string;
}

export function usePrevMonthSummary(prevRange: () => PrevMonthRange) {
  const prevMonth = ref<MonthlySummary | null>(null);

  const { loading, error, run } = useLoadable(
    async () => {
      const range = prevRange();
      const rows = await api.monthlySummary({ from: range.from, to: range.to });
      return rows.find((m) => m.month === range.monthKey) ?? null;
    },
    { silent: true },
  );

  async function refresh() {
    prevMonth.value = await run();
  }

  const hasPrevData = computed(() => {
    const prev = prevMonth.value;
    return (
      prev !== null &&
      (prev.income_cents !== 0 || prev.expense_cents !== 0 || prev.refund_cents !== 0)
    );
  });

  return { prevMonth, hasPrevData, loading, error, refresh };
}

import { onMounted, ref } from "vue";
import { api } from "@ledger/api";
import { useLoadable } from "@ledger/loadable";
import { formatLocalDateISO, toLocalDateISO } from "@ledger/utils/date";
import type { BalanceSheetReport, NetWorthTrendReport } from "@ledger/types";

const TREND_MONTHS_BACK = 11;

function recentTrendRange(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth() - TREND_MONTHS_BACK, 1);
  return {
    from: formatLocalDateISO(from.getFullYear(), from.getMonth(), 1),
    to: toLocalDateISO(now),
  };
}

export function useNetWorthComposition() {
  const sheet = ref<BalanceSheetReport | null>(null);
  const trend = ref<NetWorthTrendReport | null>(null);

  const {
    loading: sheetLoading,
    error: sheetError,
    run: runSheet,
  } = useLoadable(() => api.balanceSheet(), { silent: true });

  const {
    loading: trendLoading,
    error: trendError,
    run: runTrend,
  } = useLoadable(() => api.netWorthTrend(recentTrendRange()), { silent: true });

  async function refreshSheet() {
    sheet.value = await runSheet();
  }

  async function refreshTrend() {
    const result = await runTrend();
    if (result !== null) trend.value = result;
  }

  onMounted(() => {
    void refreshSheet();
    void refreshTrend();
  });

  return {
    sheet,
    trend,
    sheetLoading,
    trendLoading,
    sheetError,
    trendError,
    refreshSheet,
    refreshTrend,
  };
}

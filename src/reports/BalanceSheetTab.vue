<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { NSpace } from "naive-ui";
import { api } from "@ledger/api";
import { useLoadable } from "@ledger/loadable";
import type { BalanceSheetReport, NetWorthTrendReport } from "@ledger/types";
import type { NullableDateRange } from "@ledger/utils/time-period";
import { useReportsSessionStore } from "@/reports/reports-session";
import BalanceSheetPanel from "@/reports/BalanceSheetPanel.vue";
import NetWorthTrendPanel from "@/reports/NetWorthTrendPanel.vue";

const session = useReportsSessionStore();

const balanceSheetReport = ref<BalanceSheetReport | null>(null);
const trendReport = ref<NetWorthTrendReport | null>(null);

const {
  loading: sheetLoading,
  error: sheetError,
  run: runBalanceSheet,
} = useLoadable(() => api.balanceSheet(), { silent: true });

async function fetchBalanceSheet() {
  const result = await runBalanceSheet();
  if (result !== null) {
    balanceSheetReport.value = result;
  } else {
    balanceSheetReport.value = null;
  }
}

const { loading: trendLoading, run: runTrend } = useLoadable(() =>
  api.netWorthTrend({ from: session.netWorthPeriod.from, to: session.netWorthPeriod.to }),
);

async function fetchTrend() {
  const result = await runTrend();
  if (result !== null) trendReport.value = result;
}

const trendRange = computed<NullableDateRange>({
  get: () => ({ from: session.netWorthPeriod.from, to: session.netWorthPeriod.to }),
  set: (range) => {
    if (range.from !== null && range.to !== null) {
      session.setNetWorthPeriod({ from: range.from, to: range.to });
    }
  },
});

watch(
  () => [session.netWorthPeriod.from, session.netWorthPeriod.to] as const,
  () => {
    void fetchTrend();
  },
);

onMounted(() => {
  void fetchBalanceSheet();
  void fetchTrend();
});
</script>

<template>
  <NSpace vertical :size="16" data-testid="balance-sheet-tab">
    <BalanceSheetPanel
      :report="balanceSheetReport"
      :loading="sheetLoading"
      :error="sheetError"
      @retry="fetchBalanceSheet"
    />
    <NetWorthTrendPanel
      :report="trendReport"
      :period="trendRange"
      :loading="trendLoading"
      @update:period="trendRange = $event"
    />
  </NSpace>
</template>

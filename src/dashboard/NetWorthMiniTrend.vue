<script setup lang="ts">
import { computed } from "vue";
import { NAlert, NButton, NSkeleton, NSpace, NText } from "naive-ui";
import { Line } from "vue-chartjs";
import type { ChartData, ChartOptions, TooltipItem } from "chart.js";
import "@ledger/utils/chart-registration";
import { t } from "@ledger/i18n";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled, formatAmount } from "@ledger/money";
import { accentColor } from "@ledger/theme/overrides";
import { SOFT_TOOLTIP, softChartColors } from "@ledger/theme/chart-style";
import { formatAxisAmount } from "@ledger/utils/category-chart";
import type { NetWorthTrendReport } from "@ledger/types";

const props = defineProps<{
  report: NetWorthTrendReport | null;
  loading: boolean;
  error: string | null;
}>();

const emit = defineEmits<{
  (e: "retry"): void;
}>();

const app = useAppStore();
const reference = useReferenceStore();

const points = computed(() => props.report?.points ?? []);
const showMissing = computed(
  () =>
    props.report !== null &&
    (props.report.missing_price_total > 0 || props.report.missing_fx_total > 0),
);

const chartData = computed<ChartData<"line">>(() => {
  const accent = accentColor(app.theme).base;
  return {
    labels: points.value.map((p) => p.date),
    datasets: [
      {
        label: t("reports.netWorthTrend.netWorth"),
        data: points.value.map((p) => p.net_worth_cents),
        borderColor: accent,
        backgroundColor: accent,
        borderWidth: 2.5,
        tension: 0.2,
        pointRadius: points.value.map((p) => (p.is_current_anchor ? 5 : 2)),
      },
    ],
  };
});

const chartOptions = computed<ChartOptions<"line">>(() => {
  const soft = softChartColors(app.theme);
  const currency = props.report ? reference.getCurrency(props.report.native_currency) : undefined;
  return {
    color: soft.ticks,
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...SOFT_TOOLTIP,
        callbacks: {
          title: (items: TooltipItem<"line">[]) => {
            const point = points.value[items[0]?.dataIndex ?? -1];
            if (!point) return "";
            return point.is_current_anchor
              ? `${point.date}（${t("reports.netWorthTrend.currentAnchor")}）`
              : point.date;
          },
          label: (context: TooltipItem<"line">) =>
            `${context.dataset.label}: ${formatAmount(context.raw as number, currency)}`,
          afterBody: (items: TooltipItem<"line">[]) => {
            const point = points.value[items[0]?.dataIndex ?? -1];
            if (!point || (point.missing_price_count === 0 && point.missing_fx_count === 0)) {
              return "";
            }
            return t("reports.netWorthTrend.missingPointTag", {
              prices: point.missing_price_count,
              fx: point.missing_fx_count,
            });
          },
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: { autoSkip: true, maxTicksLimit: 6, color: soft.ticks },
      },
      y: {
        grid: { color: soft.grid },
        border: { display: false },
        ticks: {
          color: soft.ticks,
          callback: (value: number | string) => formatAxisAmount(Number(value)),
        },
      },
    },
  };
});
</script>

<template>
  <div data-testid="net-worth-trend">
    <NAlert v-if="error && !report" type="warning" :bordered="false">
      <NSpace align="center" :size="8">
        <span>{{ error }}</span>
        <NButton
          size="tiny"
          quaternary
          type="warning"
          data-testid="net-worth-trend-retry"
          @click="emit('retry')"
        >
          {{ t("common.retry") }}
        </NButton>
      </NSpace>
    </NAlert>
    <div
      v-else-if="loading && !report"
      style="height: 120px"
      data-testid="net-worth-trend-skeleton"
    >
      <NSkeleton text :repeat="4" />
    </div>
    <template v-else-if="report">
      <div
        v-if="amountPrivacyEnabled"
        data-testid="net-worth-trend-masked"
        style="height: 120px; display: flex; align-items: center; justify-content: center"
      >
        <NText depth="3" class="tabular-nums" style="font-size: 20px">
          {{ AMOUNT_PRIVACY_MASK }}
        </NText>
      </div>
      <NText
        v-else-if="points.length === 0"
        depth="3"
        style="font-size: 12px; display: block"
        data-testid="net-worth-trend-empty"
      >
        {{ t("dashboard.netWorthCard.trendEmpty") }}
      </NText>
      <div
        v-else
        style="height: 120px; position: relative; min-width: 0"
        role="img"
        data-testid="net-worth-trend-chart"
        :aria-label="t('dashboard.netWorthCard.trendAria', { count: points.length })"
      >
        <Line :data="chartData" :options="chartOptions" />
      </div>
      <NText
        v-if="showMissing && report && !amountPrivacyEnabled"
        depth="3"
        style="font-size: 12px; display: block; margin-top: 4px"
        data-testid="net-worth-trend-missing"
      >
        {{
          t("dashboard.netWorthCard.trendMissing", {
            prices: report.missing_price_total,
            fx: report.missing_fx_total,
          })
        }}
      </NText>
    </template>
  </div>
</template>

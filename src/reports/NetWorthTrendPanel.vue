<script setup lang="ts">
import { computed } from "vue";
import { NAlert, NCard, NEmpty, NSpin, NTag, NText } from "naive-ui";
import { Line } from "vue-chartjs";
import type { ChartData, ChartOptions, TooltipItem } from "chart.js";
import "@ledger/utils/chart-registration";
import QuickTimeRange from "@/components/QuickTimeRange.vue";
import { t } from "@ledger/i18n";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { amountPrivacyEnabled, formatAmount } from "@ledger/money";
import { accentColor } from "@ledger/theme/overrides";
import { kindSemanticColor } from "@ledger/theme/semantic-colors";
import { SOFT_LEGEND_LABELS, SOFT_TOOLTIP, softChartColors } from "@ledger/theme/chart-style";
import { formatAxisAmount } from "@ledger/utils/category-chart";
import { DATED_TIME_PERIOD_PRESETS, type NullableDateRange } from "@ledger/utils/time-period";
import type { NetWorthTrendReport } from "@ledger/types";
import { nwChartWrap, nwControls, nwHeader, nwNotices } from "./NetWorthTrendPanel.css";

const props = defineProps<{
  report: NetWorthTrendReport | null;
  period: NullableDateRange;
  loading: boolean;
}>();

const emit = defineEmits<{
  (e: "update:period", value: NullableDateRange): void;
}>();

const app = useAppStore();
const reference = useReferenceStore();

const rangeModel = computed<NullableDateRange>({
  get: () => props.period,
  set: (value) => emit("update:period", value),
});

const points = computed(() => props.report?.points ?? []);

const chartData = computed<ChartData<"line">>(() => {
  const accent = accentColor(app.theme).base;
  const accountsColor = kindSemanticColor("income", app.theme);
  const holdingsColor = kindSemanticColor("transfer", app.theme);
  const physicalColor = kindSemanticColor("expense", app.theme);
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
        pointRadius: points.value.map((p) => (p.is_current_anchor ? 5 : 3)),
      },
      {
        label: t("reports.netWorthTrend.accounts"),
        data: points.value.map((p) => p.accounts_balance_cents),
        borderColor: accountsColor,
        backgroundColor: accountsColor,
        borderWidth: 1.5,
        borderDash: [4, 4],
        tension: 0.2,
        pointRadius: 2,
      },
      {
        label: t("reports.netWorthTrend.holdings"),
        data: points.value.map((p) => p.holdings_market_value_cents),
        borderColor: holdingsColor,
        backgroundColor: holdingsColor,
        borderWidth: 1.5,
        borderDash: [4, 4],
        tension: 0.2,
        pointRadius: 2,
      },
      {
        label: t("reports.netWorthTrend.physicalAssets"),
        data: points.value.map((p) => p.physical_assets_value_cents),
        borderColor: physicalColor,
        backgroundColor: physicalColor,
        borderWidth: 1.5,
        borderDash: [4, 4],
        tension: 0.2,
        pointRadius: 2,
      },
    ],
  };
});

const chartOptions = computed<ChartOptions<"line">>(() => {
  void amountPrivacyEnabled.value;
  const soft = softChartColors(app.theme);
  const currency = props.report ? reference.getCurrency(props.report.native_currency) : undefined;
  return {
    color: soft.ticks,
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { position: "top", labels: { ...SOFT_LEGEND_LABELS } },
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
        ticks: { autoSkip: true, maxTicksLimit: 12, color: soft.ticks },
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
  <NCard size="small" data-testid="net-worth-trend-card">
    <template #header>
      <div :class="nwHeader">
        <span>{{ t("reports.netWorthTrend.title") }}</span>
        <NTag v-if="report" size="tiny" :bordered="false" data-testid="net-worth-trend-granularity">
          {{ t(`reports.netWorthTrend.granularity.${report.granularity}`) }}
        </NTag>
      </div>
    </template>

    <div :class="nwControls" data-testid="net-worth-trend-range">
      <QuickTimeRange v-model="rangeModel" :presets="DATED_TIME_PERIOD_PRESETS" />
    </div>

    <NText depth="3" style="font-size: 12px; display: block; margin-bottom: 8px">
      {{ t("reports.netWorthTrend.note") }}
    </NText>

    <div
      v-if="report && (report.missing_price_total > 0 || report.missing_fx_total > 0)"
      :class="nwNotices"
    >
      <NAlert
        v-if="report.missing_price_total > 0"
        type="warning"
        :show-icon="true"
        data-testid="net-worth-trend-missing-price"
      >
        {{ t("reports.netWorthTrend.missingPriceNotice", { count: report.missing_price_total }) }}
      </NAlert>
      <NAlert
        v-if="report.missing_fx_total > 0"
        type="warning"
        :show-icon="true"
        data-testid="net-worth-trend-missing-fx"
      >
        {{ t("reports.netWorthTrend.missingFxNotice", { count: report.missing_fx_total }) }}
      </NAlert>
    </div>

    <NSpin :show="loading">
      <NEmpty
        v-if="points.length === 0"
        :description="t('reports.netWorthTrend.empty')"
        data-testid="net-worth-trend-empty"
      />
      <div
        v-else
        :class="nwChartWrap"
        role="img"
        data-testid="net-worth-trend-chart"
        :aria-label="t('reports.netWorthTrend.chartAria', { count: points.length })"
      >
        <Line :data="chartData" :options="chartOptions" />
      </div>
    </NSpin>
  </NCard>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { NCard, NEmpty, NText } from "naive-ui";
import { Bar } from "vue-chartjs";
import type { ChartData, ChartOptions, TooltipItem } from "chart.js";
import "@ledger/utils/chart-registration";
import { t } from "@ledger/i18n";
import { useAppStore } from "@/stores/app";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled, formatAmount } from "@ledger/money";
import { kindSemanticColor } from "@ledger/theme/semantic-colors";
import { accentColor } from "@ledger/theme/overrides";
import {
  SOFT_BAR_PERCENTAGE,
  SOFT_BAR_RADIUS,
  SOFT_CATEGORY_PERCENTAGE,
  SOFT_LEGEND_LABELS,
  SOFT_TOOLTIP,
  softBarFillPlugin,
  softChartColors,
} from "@ledger/theme/chart-style";
import { formatAxisAmount, monthTickLabel } from "@ledger/utils/category-chart";
import type { MonthlySummary } from "@ledger/types";
import {
  buildSavingsSeries,
  computeOverallSavings,
  formatSavingsRate,
} from "@/reports/report-trends";

const props = defineProps<{ rows: MonthlySummary[] }>();

const app = useAppStore();

const series = computed(() => buildSavingsSeries(props.rows));
const overall = computed(() => computeOverallSavings(props.rows));
const overallRateText = computed(() =>
  amountPrivacyEnabled.value
    ? AMOUNT_PRIVACY_MASK
    : formatSavingsRate(overall.value.savings_rate_pct, t("reports.savings.noRate")),
);

const chartData = computed<ChartData<"bar" | "line">>(() => {
  const incomeColor = kindSemanticColor("income", app.theme);
  const expenseColor = kindSemanticColor("expense", app.theme);
  const lineColor = accentColor(app.theme).base;
  return {
    labels: series.value.map((p) => p.period),
    datasets: [
      {
        type: "bar",
        label: t("reports.savings.netSurplus"),
        data: series.value.map((p) => p.net_surplus_cents),
        backgroundColor: series.value.map((p) =>
          p.net_surplus_cents >= 0 ? incomeColor : expenseColor,
        ),
        borderRadius: SOFT_BAR_RADIUS,
        barPercentage: SOFT_BAR_PERCENTAGE,
        categoryPercentage: SOFT_CATEGORY_PERCENTAGE,
        yAxisID: "yAmount",
      },
      {
        type: "line",
        label: t("reports.savings.savingsRate"),
        data: series.value.map((p) => p.savings_rate_pct),
        borderColor: lineColor,
        backgroundColor: lineColor,
        tension: 0.25,
        spanGaps: false,
        pointRadius: 3,
        yAxisID: "yRate",
      },
    ],
  };
});

const chartOptions = computed<ChartOptions<"bar" | "line">>(() => {
  void amountPrivacyEnabled.value;
  const soft = softChartColors(app.theme);
  return {
    color: soft.ticks,
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { position: "top", labels: { ...SOFT_LEGEND_LABELS } },
      tooltip: {
        ...SOFT_TOOLTIP,
        callbacks: {
          label: (context: TooltipItem<"bar" | "line">) => {
            const point = series.value[context.dataIndex];
            if (context.datasetIndex === 1) {
              const rate = formatSavingsRate(
                point?.savings_rate_pct ?? null,
                t("reports.savings.noRate"),
              );
              return `${context.dataset.label}: ${amountPrivacyEnabled.value ? AMOUNT_PRIVACY_MASK : rate}`;
            }
            return `${context.dataset.label}: ${formatAmount(context.raw as number)}`;
          },
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: {
          autoSkip: true,
          color: soft.ticks,
          callback: (value: number | string, index: number) =>
            monthTickLabel(series.value[index]?.period ?? value),
        },
      },
      yAmount: {
        type: "linear",
        position: "left",
        grid: { color: soft.grid },
        border: { display: false },
        ticks: {
          color: soft.ticks,
          callback: (value: number | string) => formatAxisAmount(Number(value)),
        },
      },
      yRate: {
        type: "linear",
        position: "right",
        grid: { drawOnChartArea: false },
        border: { display: false },
        ticks: {
          color: soft.ticks,
          callback: (value: number | string) =>
            amountPrivacyEnabled.value ? AMOUNT_PRIVACY_MASK : `${Number(value).toFixed(0)}%`,
        },
      },
    },
  };
});
</script>

<template>
  <NCard size="small" :title="t('reports.savings.title')" data-testid="savings-rate-card">
    <NText depth="3" style="font-size: 12px; display: block; margin-bottom: 8px">
      {{ t("reports.savings.note") }}
    </NText>
    <NText
      v-if="series.length > 0"
      style="font-size: 12px; display: block; margin-bottom: 8px"
      data-testid="savings-rate-summary"
    >
      {{ t("reports.savings.totalSurplus", { amount: formatAmount(overall.net_surplus_cents) }) }}
      ·
      {{ t("reports.savings.overallRate", { rate: overallRateText }) }}
    </NText>
    <NEmpty
      v-if="series.length === 0"
      :description="t('reports.savings.empty')"
      data-testid="savings-rate-empty"
    />
    <div
      v-else
      style="height: 280px"
      role="img"
      data-testid="savings-rate-chart"
      :aria-label="t('reports.savings.chartAria', { count: series.length })"
    >
      <Bar
        :data="chartData as ChartData<'bar'>"
        :options="chartOptions as ChartOptions<'bar'>"
        :plugins="[softBarFillPlugin]"
      />
    </div>
  </NCard>
</template>

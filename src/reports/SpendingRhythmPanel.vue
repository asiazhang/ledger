<script setup lang="ts">
import { computed, h } from "vue";
import {
  NButton,
  NCard,
  NDataTable,
  NEmpty,
  NGrid,
  NGridItem,
  NRadioButton,
  NRadioGroup,
  NSpace,
  NText,
} from "naive-ui";
import type { DataTableColumns } from "naive-ui";
import { Bar } from "vue-chartjs";
import type { ChartOptions, TooltipItem } from "chart.js";
import "@ledger/utils/chart-registration";
import { t } from "@ledger/i18n";
import { useAppStore } from "@/stores/app";
import { useInputMode } from "@/composables/useInputMode";
import { useIsPhoneTier, useWindowTier } from "@ledger/window-tier";
import { amountPrivacyEnabled, formatAmount } from "@ledger/money";
import { kindSemanticColor } from "@ledger/theme/semantic-colors";
import {
  SOFT_BAR_PERCENTAGE,
  SOFT_BAR_RADIUS,
  SOFT_CATEGORY_PERCENTAGE,
  SOFT_TOOLTIP,
  softBarFillPlugin,
  softChartColors,
} from "@ledger/theme/chart-style";
import { formatAxisAmount } from "@ledger/utils/category-chart";
import type { SpendingRhythmReport, TopExpenseRow } from "@ledger/types";
import { RHYTHM_TOP_N_OPTIONS, type RhythmWeekdayMode } from "@/reports/reports-session";
import {
  rhythmMobileCell,
  rhythmMobileSub,
  rhythmMobileTitle,
  rhythmSectionHeader,
} from "./SpendingRhythmPanel.css";

const props = defineProps<{
  report: SpendingRhythmReport;
  topN: number;
  weekdayMode: RhythmWeekdayMode;
}>();

const emit = defineEmits<{
  (e: "update:topN", value: number): void;
  (e: "update:weekdayMode", value: RhythmWeekdayMode): void;
  (e: "drilldown", row: TopExpenseRow): void;
}>();

const app = useAppStore();
const inputMode = useInputMode();
const windowTier = useWindowTier();
const isPhoneTier = useIsPhoneTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const isTouch = computed(() => inputMode.value === "touch");
const TOUCH_TARGET_STYLE = { minHeight: "48px" };

const weekdayChartData = computed(() => {
  const values = props.report.weekday_rows.map((r) =>
    props.weekdayMode === "avg"
      ? Math.round(r.amount_cents / Math.max(1, r.day_count))
      : r.amount_cents,
  );
  return {
    labels: props.report.weekday_rows.map((r) => t(`reports.rhythm.weekdays.${r.weekday}`)),
    datasets: [
      {
        label:
          props.weekdayMode === "avg" ? t("reports.rhythm.modeAvg") : t("reports.rhythm.modeTotal"),
        data: values,
        backgroundColor: kindSemanticColor("expense", app.theme),
        borderRadius: SOFT_BAR_RADIUS,
        barPercentage: SOFT_BAR_PERCENTAGE,
        categoryPercentage: SOFT_CATEGORY_PERCENTAGE,
      },
    ],
  };
});

const weekdayChartOptions = computed<ChartOptions<"bar">>(() => {
  void amountPrivacyEnabled.value;
  const soft = softChartColors(app.theme);
  return {
    color: soft.ticks,
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        ...SOFT_TOOLTIP,
        callbacks: {
          label: (context: TooltipItem<"bar">) =>
            `${context.dataset.label}: ${formatAmount(context.raw as number)}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: { color: soft.ticks },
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

const columns = computed<DataTableColumns<TopExpenseRow>>(() => {
  if (isMobileTier.value) {
    return [
      {
        title: t("reports.rhythm.columns.category"),
        key: "summary",
        render: (row) =>
          h("div", { class: rhythmMobileCell }, [
            h("span", { class: rhythmMobileTitle }, row.merchant_name ?? row.category_name),
            h("span", { class: rhythmMobileSub }, [row.date, row.note].filter(Boolean).join(" · ")),
          ]),
      },
      {
        title: t("reports.rhythm.columns.amount"),
        key: "amount",
        align: "right",
        render: (row) =>
          h(
            "span",
            { class: "tabular-nums", "data-testid": "top-expense-amount" },
            formatAmount(row.net_amount_cents),
          ),
      },
    ];
  }
  return [
    { title: t("reports.rhythm.columns.date"), key: "date", width: 112 },
    { title: t("reports.rhythm.columns.category"), key: "category_name", width: 140 },
    {
      title: t("reports.rhythm.columns.merchant"),
      key: "merchant_name",
      render: (row) => row.merchant_name ?? "—",
    },
    {
      title: t("reports.rhythm.columns.note"),
      key: "note",
      ellipsis: { tooltip: true },
      render: (row) => row.note ?? "—",
    },
    {
      title: t("reports.rhythm.columns.amount"),
      key: "net_amount_cents",
      align: "right",
      render: (row) =>
        h(
          "span",
          { class: "tabular-nums", "data-testid": "top-expense-amount" },
          formatAmount(row.net_amount_cents),
        ),
    },
  ];
});

function rowProps(row: TopExpenseRow) {
  return {
    style: "cursor: pointer;",
    "data-testid": "top-expense-row",
    onClick: () => emit("drilldown", row),
  };
}
</script>

<template>
  <NCard size="small" :title="t('reports.rhythm.title')" data-testid="spending-rhythm-card">
    <NText depth="3" style="font-size: 12px; display: block; margin-bottom: 12px">
      {{ t("reports.rhythm.note") }}
    </NText>
    <NEmpty
      v-if="report.total_net_expense_cents === 0 && report.top_expenses.length === 0"
      :description="t('reports.rhythm.empty')"
      data-testid="spending-rhythm-empty"
    />
    <NSpace v-else vertical :size="16">
      <NGrid :cols="isPhoneTier ? 1 : 3" :x-gap="16" :y-gap="12">
        <NGridItem>
          <NSpace vertical :size="2">
            <NText depth="3" style="font-size: 12px">{{ t("reports.rhythm.dailyAvg") }}</NText>
            <NText
              strong
              class="tabular-nums"
              style="font-size: 20px"
              data-testid="rhythm-daily-avg"
            >
              {{ formatAmount(report.daily_avg_cents) }}
            </NText>
          </NSpace>
        </NGridItem>
        <NGridItem>
          <NSpace vertical :size="2">
            <NText depth="3" style="font-size: 12px">{{ t("reports.rhythm.monthlyAvg") }}</NText>
            <NText
              strong
              class="tabular-nums"
              style="font-size: 20px"
              data-testid="rhythm-monthly-avg"
            >
              {{ formatAmount(report.monthly_avg_cents) }}
            </NText>
          </NSpace>
        </NGridItem>
        <NGridItem>
          <NSpace vertical :size="2">
            <NText depth="3" style="font-size: 12px">{{ t("reports.rhythm.peakDay") }}</NText>
            <NText
              strong
              class="tabular-nums"
              style="font-size: 20px"
              data-testid="rhythm-peak-amount"
            >
              {{ report.peak_date ? formatAmount(report.peak_amount_cents) : "—" }}
            </NText>
            <NText v-if="report.peak_date" depth="3" style="font-size: 12px">
              {{ report.peak_date }}
            </NText>
          </NSpace>
        </NGridItem>
      </NGrid>

      <div>
        <div :class="rhythmSectionHeader">
          <NText strong>{{ t("reports.rhythm.weekdayTitle") }}</NText>
          <NSpace :size="4">
            <NButton
              size="tiny"
              quaternary
              data-testid="rhythm-weekday-total"
              :type="weekdayMode === 'total' ? 'primary' : 'default'"
              :aria-pressed="weekdayMode === 'total'"
              class="touch-hit-area"
              @click="emit('update:weekdayMode', 'total')"
            >
              {{ t("reports.rhythm.modeTotal") }}
            </NButton>
            <NButton
              size="tiny"
              quaternary
              data-testid="rhythm-weekday-avg"
              :type="weekdayMode === 'avg' ? 'primary' : 'default'"
              :aria-pressed="weekdayMode === 'avg'"
              class="touch-hit-area"
              @click="emit('update:weekdayMode', 'avg')"
            >
              {{ t("reports.rhythm.modeAvg") }}
            </NButton>
          </NSpace>
        </div>
        <div
          style="height: 220px"
          role="img"
          data-testid="rhythm-weekday-chart"
          :aria-label="t('reports.rhythm.chartAria')"
        >
          <Bar
            :data="weekdayChartData"
            :options="weekdayChartOptions"
            :plugins="[softBarFillPlugin]"
          />
        </div>
      </div>

      <div>
        <div :class="rhythmSectionHeader">
          <NText strong>{{ t("reports.rhythm.topTitle") }}</NText>
          <NRadioGroup
            :value="topN"
            size="small"
            data-testid="rhythm-topn"
            @update:value="(v: number) => emit('update:topN', v)"
          >
            <NRadioButton
              v-for="n in RHYTHM_TOP_N_OPTIONS"
              :key="n"
              :value="n"
              :style="isTouch ? TOUCH_TARGET_STYLE : undefined"
              :data-testid="`rhythm-topn-${n}`"
            >
              {{ t("reports.rhythm.topOption", { n }) }}
            </NRadioButton>
          </NRadioGroup>
        </div>
        <div :style="isMobileTier ? undefined : { maxHeight: '320px', overflowY: 'auto' }">
          <NDataTable
            data-testid="top-expense-table"
            :columns="columns"
            :data="report.top_expenses"
            :bordered="false"
            size="small"
            :row-key="(row: TopExpenseRow) => row.transaction_id"
            :row-props="rowProps"
          />
        </div>
      </div>
    </NSpace>
  </NCard>
</template>

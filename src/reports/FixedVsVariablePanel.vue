<script setup lang="ts">
import { computed, h } from "vue";
import { NCard, NDataTable, NEmpty, NGrid, NGridItem, NSpace, NTag, NText } from "naive-ui";
import type { DataTableColumns } from "naive-ui";
import { Bar } from "vue-chartjs";
import type { ChartOptions, TooltipItem } from "chart.js";
import "@ledger/utils/chart-registration";
import { t } from "@ledger/i18n";
import { useAppStore } from "@/stores/app";
import { useIsPhoneTier, useWindowTier } from "@ledger/window-tier";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled, formatAmount } from "@ledger/money";
import { accentColor } from "@ledger/theme/overrides";
import { kindSemanticColor } from "@ledger/theme/semantic-colors";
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
import type { FixedExpenseSourceRow, FixedVsVariableReport } from "@ledger/types";
import {
  fixedMobileCell,
  fixedMobileSub,
  fixedSectionTitle,
  fixedSourceName,
} from "./FixedVsVariablePanel.css";

const props = defineProps<{ report: FixedVsVariableReport }>();
const emit = defineEmits<{ (e: "drilldown", row: FixedExpenseSourceRow): void }>();

const app = useAppStore();
const windowTier = useWindowTier();
const isPhoneTier = useIsPhoneTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const isEmpty = computed(
  () =>
    props.report.months.length === 0 &&
    props.report.fixed_total_cents === 0 &&
    props.report.variable_total_cents === 0,
);

const fixedRatioText = computed(() => {
  if (amountPrivacyEnabled.value) return AMOUNT_PRIVACY_MASK;
  if (props.report.total_net_expense_cents <= 0) return t("reports.fixedVsVariable.noShare");
  const pct = (props.report.fixed_total_cents / props.report.total_net_expense_cents) * 100;
  return `${pct.toFixed(1)}%`;
});

const chartData = computed(() => ({
  labels: props.report.months.map((m) => m.month),
  datasets: [
    {
      label: t("reports.fixedVsVariable.fixed"),
      data: props.report.months.map((m) => m.fixed_cents),
      backgroundColor: accentColor(app.theme).base,
      borderRadius: SOFT_BAR_RADIUS,
      barPercentage: SOFT_BAR_PERCENTAGE,
      categoryPercentage: SOFT_CATEGORY_PERCENTAGE,
      stack: "expense",
    },
    {
      label: t("reports.fixedVsVariable.variable"),
      data: props.report.months.map((m) => m.variable_cents),
      backgroundColor: kindSemanticColor("expense", app.theme),
      borderRadius: SOFT_BAR_RADIUS,
      barPercentage: SOFT_BAR_PERCENTAGE,
      categoryPercentage: SOFT_CATEGORY_PERCENTAGE,
      stack: "expense",
    },
  ],
}));

const chartOptions = computed<ChartOptions<"bar">>(() => {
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
          label: (context: TooltipItem<"bar">) =>
            `${context.dataset.label}: ${formatAmount(context.raw as number)}`,
          afterBody: (items: TooltipItem<"bar">[]) => {
            const row = props.report.months[items[0]?.dataIndex ?? -1];
            if (!row) return "";
            return `${t("reports.fixedVsVariable.total")}: ${formatAmount(row.total_cents)}`;
          },
        },
      },
    },
    scales: {
      x: {
        stacked: true,
        grid: { display: false },
        border: { display: false },
        ticks: {
          autoSkip: true,
          color: soft.ticks,
          callback: (value: number | string, index: number) =>
            monthTickLabel(props.report.months[index]?.month ?? value),
        },
      },
      y: {
        stacked: true,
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

function sourceTagType(kind: FixedExpenseSourceRow["source_kind"]): "info" | "success" | "warning" {
  switch (kind) {
    case "policy":
      return "info";
    case "subscription":
      return "success";
    case "installment":
      return "warning";
  }
}

const renderSourceName = (row: FixedExpenseSourceRow) =>
  h("span", { class: fixedSourceName, "data-testid": "fixed-source-name" }, [
    h(
      NTag,
      { size: "tiny", bordered: false, type: sourceTagType(row.source_kind) },
      { default: () => t(`reports.fixedVsVariable.sourceKinds.${row.source_kind}`) },
    ),
    h("span", row.source_name),
  ]);

const columns = computed<DataTableColumns<FixedExpenseSourceRow>>(() => {
  if (isMobileTier.value) {
    return [
      {
        title: t("reports.fixedVsVariable.columns.source"),
        key: "source_name",
        render: (row) =>
          h("div", { class: fixedMobileCell }, [
            renderSourceName(row),
            h(
              "span",
              { class: fixedMobileSub },
              `${row.category_name} · ${t("reports.fixedVsVariable.columns.count")} ${row.transaction_count}`,
            ),
          ]),
      },
      {
        title: t("reports.fixedVsVariable.columns.net"),
        key: "net_expense_cents",
        align: "right",
        render: (row) =>
          h(
            "span",
            { class: "tabular-nums", "data-testid": "fixed-source-net" },
            formatAmount(row.net_expense_cents),
          ),
      },
    ];
  }
  return [
    {
      title: t("reports.fixedVsVariable.columns.source"),
      key: "source_name",
      render: renderSourceName,
    },
    {
      title: t("reports.fixedVsVariable.columns.category"),
      key: "category_name",
      width: 120,
    },
    {
      title: t("reports.fixedVsVariable.columns.gross"),
      key: "gross_expense_cents",
      align: "right",
      render: (row) => h("span", { class: "tabular-nums" }, formatAmount(row.gross_expense_cents)),
    },
    {
      title: t("reports.fixedVsVariable.columns.refund"),
      key: "refund_cents",
      align: "right",
      render: (row) =>
        h(
          "span",
          { class: "tabular-nums" },
          row.refund_cents > 0 ? `-${formatAmount(row.refund_cents)}` : "—",
        ),
    },
    {
      title: t("reports.fixedVsVariable.columns.net"),
      key: "net_expense_cents",
      align: "right",
      render: (row) =>
        h(
          "span",
          { class: "tabular-nums", "data-testid": "fixed-source-net" },
          formatAmount(row.net_expense_cents),
        ),
    },
    {
      title: t("reports.fixedVsVariable.columns.count"),
      key: "transaction_count",
      align: "right",
      width: 72,
      render: (row) => h("span", { class: "tabular-nums" }, String(row.transaction_count)),
    },
  ];
});

function rowProps(row: FixedExpenseSourceRow) {
  return {
    style: "cursor: pointer;",
    "data-testid": "fixed-source-row",
    onClick: () => emit("drilldown", row),
  };
}
</script>

<template>
  <NCard
    size="small"
    :title="t('reports.fixedVsVariable.title')"
    data-testid="fixed-vs-variable-card"
  >
    <NText depth="3" style="font-size: 12px; display: block; margin-bottom: 12px">
      {{ t("reports.fixedVsVariable.note") }}
    </NText>
    <NEmpty
      v-if="isEmpty"
      :description="t('reports.fixedVsVariable.empty')"
      data-testid="fixed-vs-variable-empty"
    />
    <NSpace v-else vertical :size="16">
      <NGrid :cols="isPhoneTier ? 2 : 4" :x-gap="16" :y-gap="12">
        <NGridItem>
          <NSpace vertical :size="2">
            <NText depth="3" style="font-size: 12px">
              {{ t("reports.fixedVsVariable.fixed") }}
            </NText>
            <NText
              strong
              class="tabular-nums"
              style="font-size: 18px"
              data-testid="fixed-total-amount"
            >
              {{ formatAmount(report.fixed_total_cents) }}
            </NText>
          </NSpace>
        </NGridItem>
        <NGridItem>
          <NSpace vertical :size="2">
            <NText depth="3" style="font-size: 12px">
              {{ t("reports.fixedVsVariable.variable") }}
            </NText>
            <NText
              strong
              class="tabular-nums"
              style="font-size: 18px"
              data-testid="variable-total-amount"
            >
              {{ formatAmount(report.variable_total_cents) }}
            </NText>
          </NSpace>
        </NGridItem>
        <NGridItem>
          <NSpace vertical :size="2">
            <NText depth="3" style="font-size: 12px">
              {{ t("reports.fixedVsVariable.total") }}
            </NText>
            <NText
              strong
              class="tabular-nums"
              style="font-size: 18px"
              data-testid="fixed-variable-sum"
            >
              {{ formatAmount(report.total_net_expense_cents) }}
            </NText>
          </NSpace>
        </NGridItem>
        <NGridItem>
          <NSpace vertical :size="2">
            <NText depth="3" style="font-size: 12px">
              {{ t("reports.fixedVsVariable.fixedShare") }}
            </NText>
            <NText
              strong
              class="tabular-nums"
              style="font-size: 18px"
              data-testid="fixed-share-ratio"
            >
              {{ fixedRatioText }}
            </NText>
          </NSpace>
        </NGridItem>
      </NGrid>

      <div
        style="height: 260px"
        role="img"
        data-testid="fixed-vs-variable-chart"
        :aria-label="t('reports.fixedVsVariable.chartAria', { count: report.months.length })"
      >
        <Bar :data="chartData" :options="chartOptions" :plugins="[softBarFillPlugin]" />
      </div>

      <div>
        <div :class="fixedSectionTitle">
          <NText strong>{{ t("reports.fixedVsVariable.sourcesTitle") }}</NText>
        </div>
        <NEmpty
          v-if="report.sources.length === 0"
          :description="t('reports.fixedVsVariable.sourcesEmpty')"
          data-testid="fixed-sources-empty"
        />
        <div v-else :style="isMobileTier ? undefined : { maxHeight: '300px', overflowY: 'auto' }">
          <NDataTable
            data-testid="fixed-sources-table"
            :columns="columns"
            :data="report.sources"
            :bordered="false"
            size="small"
            :row-key="(row: FixedExpenseSourceRow) => `${row.source_kind}:${row.source_id}`"
            :row-props="rowProps"
          />
        </div>
      </div>
    </NSpace>
  </NCard>
</template>

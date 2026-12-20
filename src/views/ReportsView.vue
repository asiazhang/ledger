<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useWindowTier } from "@ledger/window-tier";
import { useRoute, useRouter } from "vue-router";
import {
  NButton,
  NCard,
  NSpace,
  NEmpty,
  NSpin,
  NTabPane,
  NTabs,
  NText,
  NBreadcrumb,
  NBreadcrumbItem,
} from "naive-ui";
import QuickTimeRange from "@/components/QuickTimeRange.vue";
import { useInputMode } from "@/composables/useInputMode";
import { useLoadable } from "@ledger/loadable";
import { Bar } from "vue-chartjs";
import type { ActiveElement, ChartOptions, TooltipItem } from "chart.js";
import "@ledger/utils/chart-registration";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { useReferenceStore } from "@/stores/reference";
import { useAppStore } from "@/stores/app";
import {
  MERCHANT_TOP_N_OPTIONS,
  useReportsSessionStore,
  type ReportsTab,
} from "@/reports/reports-session";
import { registerViewReset } from "@/composables/viewResetRegistry";
import { kindSemanticColor } from "@ledger/theme/semantic-colors";
import {
  SOFT_BAR_PERCENTAGE,
  SOFT_BAR_RADIUS,
  SOFT_CATEGORY_PERCENTAGE,
  SOFT_LEGEND_LABELS,
  SOFT_TOOLTIP,
  barEndAmountPlugin,
  softBarFillPlugin,
  softChartColors,
} from "@ledger/theme/chart-style";
import { formatAmount, amountPrivacyEnabled } from "@ledger/money";
import type {
  AccountFlowReport,
  CashFlowSankeyReport,
  CategoryShare,
  FixedExpenseSourceRow,
  FixedVsVariableReport,
  MerchantSharesReport,
  MonthlySummary,
  SankeyNode,
  SpendingRhythmReport,
  TopExpenseRow,
} from "@ledger/types";
import {
  barTooltipLabel,
  categoryBarTotal,
  categoryBars,
  categoryDrilldownBars,
  formatAxisAmount,
  monthTickLabel,
} from "@ledger/utils/category-chart";
import { categoryRoot } from "@ledger/utils/category-tree";
import {
  UNCATEGORIZED_ONLY,
  CATEGORY_DRILLDOWN_KINDS,
  MERCHANT_DRILLDOWN_KINDS,
} from "@/transaction/useTransactionFilter";
import { DATED_TIME_PERIOD_PRESETS, type NullableDateRange } from "@ledger/utils/time-period";
import MerchantRankingPanel from "@/reports/MerchantRankingPanel.vue";
import SavingsRatePanel from "@/reports/SavingsRatePanel.vue";
import CashFlowSankeyPanel from "@/reports/CashFlowSankeyPanel.vue";
import FixedVsVariablePanel from "@/reports/FixedVsVariablePanel.vue";
import SpendingRhythmPanel from "@/reports/SpendingRhythmPanel.vue";
import AccountFlowPanel from "@/reports/AccountFlowPanel.vue";
import {
  aggregateMonthlyByYear,
  formatPeriodChange,
  lookupMonthly,
  lookupYear,
  monthBeforeRange,
  periodChange,
  previousMonthKey,
  previousYearKey,
  resolveMonthlyGranularity,
  sameMonthLastYearKey,
  shiftRangeByYears,
  type MonthlyDataset,
} from "@/reports/report-trends";

const reference = useReferenceStore();
const router = useRouter();
const route = useRoute();
const session = useReportsSessionStore();

const REPORT_QUERY_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function queryText(value: unknown): string | null {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === "string" && text !== "" ? text : null;
}

const initialFrom = queryText(route.query.from);
const initialTo = queryText(route.query.to);
if (
  initialFrom !== null &&
  initialTo !== null &&
  REPORT_QUERY_DATE_PATTERN.test(initialFrom) &&
  REPORT_QUERY_DATE_PATTERN.test(initialTo) &&
  initialFrom <= initialTo
) {
  session.setPeriod({ from: initialFrom, to: initialTo });
}
const initialTopN = queryText(route.query.topN);
if (initialTopN !== null) {
  const parsedTopN = Number(initialTopN);
  if ((MERCHANT_TOP_N_OPTIONS as readonly number[]).includes(parsedTopN)) {
    session.setMerchantTopN(parsedTopN);
  }
}

watch(
  () => [session.period.from, session.period.to, session.merchantTopN] as const,
  () => {
    const topN = String(session.merchantTopN);
    if (
      queryText(route.query.from) === session.period.from &&
      queryText(route.query.to) === session.period.to &&
      queryText(route.query.topN) === topN
    ) {
      return;
    }
    void router.replace({
      query: { from: session.period.from, to: session.period.to, topN },
    });
  },
);

registerViewReset(session.resetToDefault);
const app = useAppStore();

const REPORT_PRESETS = DATED_TIME_PERIOD_PRESETS;

const quickRange = computed<NullableDateRange>({
  get: () => ({ from: session.period.from, to: session.period.to }),
  set: (range) => {
    if (range.from !== null && range.to !== null) {
      session.setPeriod({ from: range.from, to: range.to });
    }
  },
});

const monthly = ref<MonthlySummary[]>([]);
const shares = ref<CategoryShare[]>([]);
const priorShares = ref<CategoryShare[]>([]);
const trendDatasets = ref<MonthlyDataset[]>([]);
const merchantReport = ref<MerchantSharesReport>({ rows: [], total_cents: 0 });
const rhythmReport = ref<SpendingRhythmReport>({
  days_in_period: 1,
  active_month_count: 1,
  total_net_expense_cents: 0,
  daily_avg_cents: 0,
  monthly_avg_cents: 0,
  peak_date: null,
  peak_amount_cents: 0,
  weekday_rows: [],
  top_expenses: [],
});
const accountFlowReport = ref<AccountFlowReport>({
  rows: [],
  total_income_cents: 0,
  total_expense_cents: 0,
});
const sankeyReport = ref<CashFlowSankeyReport>({
  inflows: [],
  outflows: [],
  pool_total_cents: 0,
  total_income_cents: 0,
  total_expense_cents: 0,
  surplus_cents: 0,
  deficit_cents: 0,
});
const fixedVsVariableReport = ref<FixedVsVariableReport>({
  months: [],
  fixed_total_cents: 0,
  variable_total_cents: 0,
  total_net_expense_cents: 0,
  sources: [],
});

const { loading, run: runMainRefresh } = useLoadable(async () => {
  const period = { from: session.period.from, to: session.period.to };
  const prevMonthPeriod = monthBeforeRange(period);
  const priorYearPeriod = shiftRangeByYears(period, -1);
  const kind = session.categoryKind;
  const [monthlySummary, prevMonthRows, priorYearRows, categoryShares, priorCategoryShares] =
    await Promise.all([
      api.monthlySummary(period),
      api.monthlySummary(prevMonthPeriod),
      api.monthlySummary(priorYearPeriod),
      api.categoryShares(kind, period),
      api.categoryShares(kind, priorYearPeriod),
    ]);
  return {
    monthlySummary,
    categoryShares,
    priorCategoryShares,
    trendDatasets: [
      { rows: monthlySummary, range: period },
      { rows: prevMonthRows, range: prevMonthPeriod },
      { rows: priorYearRows, range: priorYearPeriod },
    ] as MonthlyDataset[],
  };
});

async function refresh() {
  const result = await runMainRefresh();
  if (result === null) return;
  monthly.value = result.monthlySummary;
  shares.value = result.categoryShares;
  priorShares.value = result.priorCategoryShares;
  trendDatasets.value = result.trendDatasets;
}

const { run: runCategoryRefresh } = useLoadable(async () => {
  const period = { from: session.period.from, to: session.period.to };
  const priorYearPeriod = shiftRangeByYears(period, -1);
  const kind = session.categoryKind;
  const [categoryShares, priorCategoryShares] = await Promise.all([
    api.categoryShares(kind, period),
    api.categoryShares(kind, priorYearPeriod),
  ]);
  return { categoryShares, priorCategoryShares };
});

async function refreshCategory() {
  const result = await runCategoryRefresh();
  if (result === null) return;
  shares.value = result.categoryShares;
  priorShares.value = result.priorCategoryShares;
}

watch(
  () => session.categoryKind,
  () => {
    void refreshCategory();
  },
);

const { run: runMerchantRefresh } = useLoadable(() =>
  api.merchantShares({ from: session.period.from, to: session.period.to }, session.merchantTopN),
);

async function fetchMerchantReport() {
  const report = await runMerchantRefresh();
  if (report !== null) merchantReport.value = report;
}

watch(
  () => session.merchantTopN,
  () => {
    void fetchMerchantReport();
  },
);

const { run: runRhythmRefresh } = useLoadable(() =>
  api.spendingRhythm({ from: session.period.from, to: session.period.to }, session.rhythmTopN),
);

async function fetchRhythmReport() {
  const report = await runRhythmRefresh();
  if (report !== null) rhythmReport.value = report;
}

const { run: runAccountFlowRefresh } = useLoadable(() =>
  api.accountFlowSummary({ from: session.period.from, to: session.period.to }),
);

async function fetchAccountFlowReport() {
  const report = await runAccountFlowRefresh();
  if (report !== null) accountFlowReport.value = report;
}

const { run: runSankeyRefresh } = useLoadable(() =>
  api.cashFlowSankey({ from: session.period.from, to: session.period.to }),
);

async function fetchSankeyReport() {
  const report = await runSankeyRefresh();
  if (report !== null) sankeyReport.value = report;
}

const { run: runFixedVsVariableRefresh } = useLoadable(() =>
  api.fixedVsVariable({ from: session.period.from, to: session.period.to }),
);

async function fetchFixedVsVariableReport() {
  const report = await runFixedVsVariableRefresh();
  if (report !== null) fixedVsVariableReport.value = report;
}

watch(
  () => session.rhythmTopN,
  () => {
    void fetchRhythmReport();
  },
);

watch(
  () => [session.period.from, session.period.to] as const,
  () => {
    void refresh();
    void fetchMerchantReport();
    void fetchRhythmReport();
    void fetchAccountFlowReport();
    void fetchSankeyReport();
    void fetchFixedVsVariableReport();
  },
);

const effectiveGranularity = computed(() =>
  resolveMonthlyGranularity(monthly.value.length, session.monthlyGranularityOverride),
);

const displayRows = computed<MonthlySummary[]>(() =>
  effectiveGranularity.value === "year" ? aggregateMonthlyByYear(monthly.value) : monthly.value,
);

function trendText(
  current: number,
  baseline: number | null,
  kind: "mom" | "yoy" | "prevYear",
): string | null {
  const change = periodChange(current, baseline);
  if (change === null) return null;
  const formatted = formatPeriodChange(change);
  if (kind === "prevYear") return t("reports.monthly.vsPrevYear", { change: formatted });
  if (kind === "mom") return t("reports.monthly.mom", { change: formatted });
  return t("reports.monthly.yoy", { change: formatted });
}

function monthlyTrendLines(row: MonthlySummary): string[] {
  if (effectiveGranularity.value === "year") {
    const baseline = lookupYear(trendDatasets.value, previousYearKey(row.month));
    const lines = [
      trendText(row.income_cents, baseline?.income_cents ?? null, "prevYear"),
      trendText(row.expense_cents, baseline?.expense_cents ?? null, "prevYear"),
    ];
    const labels = [t("reports.monthly.income"), t("reports.monthly.expense")];
    return lines.flatMap((text, i) => (text === null ? [] : [`${labels[i]}: ${text}`]));
  }
  const prevMonth = lookupMonthly(trendDatasets.value, previousMonthKey(row.month));
  const lastYear = lookupMonthly(trendDatasets.value, sameMonthLastYearKey(row.month));
  const kinds: Array<"income" | "expense"> = ["income", "expense"];
  return kinds.flatMap((kind) => {
    const current = kind === "income" ? row.income_cents : row.expense_cents;
    const parts = [
      trendText(
        current,
        kind === "income" ? (prevMonth?.income_cents ?? null) : (prevMonth?.expense_cents ?? null),
        "mom",
      ),
      trendText(
        current,
        kind === "income" ? (lastYear?.income_cents ?? null) : (lastYear?.expense_cents ?? null),
        "yoy",
      ),
    ].filter((part): part is string => part !== null);
    if (parts.length === 0) return [];
    return [`${t(`reports.monthly.${kind}`)}: ${parts.join(" · ")}`];
  });
}
const monthlyTotals = computed(() => {
  let income = 0;
  let expense = 0;
  let refund = 0;
  for (const m of monthly.value) {
    income += m.income_cents;
    expense += m.expense_cents;
    refund += m.refund_cents;
  }
  return { income, expense, refund, net: income - expense + refund };
});

const barChartData = computed(() => ({
  labels: displayRows.value.map((m) => m.month),
  datasets: [
    {
      label: t("reports.monthly.income"),
      data: displayRows.value.map((m) => m.income_cents),
      backgroundColor: kindSemanticColor("income", app.theme),
      borderRadius: SOFT_BAR_RADIUS,
      barPercentage: SOFT_BAR_PERCENTAGE,
      categoryPercentage: SOFT_CATEGORY_PERCENTAGE,
    },
    {
      label: t("reports.monthly.expense"),
      data: displayRows.value.map((m) => m.expense_cents),
      backgroundColor: kindSemanticColor("expense", app.theme),
      borderRadius: SOFT_BAR_RADIUS,
      barPercentage: SOFT_BAR_PERCENTAGE,
      categoryPercentage: SOFT_CATEGORY_PERCENTAGE,
    },
    {
      label: t("reports.monthly.refund"),
      data: displayRows.value.map((m) => m.refund_cents),
      backgroundColor: kindSemanticColor("refund", app.theme),
      borderRadius: SOFT_BAR_RADIUS,
      barPercentage: SOFT_BAR_PERCENTAGE,
      categoryPercentage: SOFT_CATEGORY_PERCENTAGE,
    },
  ],
}));

const barChartOptions = computed<ChartOptions<"bar">>(() => {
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
            let income = 0;
            let expense = 0;
            let refund = 0;
            for (const item of items) {
              if (item.datasetIndex === 0) income = item.raw as number;
              if (item.datasetIndex === 1) expense = item.raw as number;
              if (item.datasetIndex === 2) refund = item.raw as number;
            }
            const net = income - expense + refund;
            const row = displayRows.value[items[0]?.dataIndex ?? -1];
            const trends = row ? monthlyTrendLines(row) : [];
            return [t("reports.monthly.net", { amount: formatAmount(net) }), ...trends].join("\n");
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
            monthTickLabel(monthly.value[index]?.month ?? value),
        },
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

const drilledRoot = computed(() =>
  session.drilledRootId
    ? (reference.categories.find((c) => c.id === session.drilledRootId) ?? null)
    : null,
);

const categoryBarsData = computed(() => {
  const root = drilledRoot.value;
  if (root) {
    return categoryDrilldownBars(
      shares.value,
      reference.categories,
      root.id,
      t("reports.category.direct", { name: root.name }),
    );
  }
  return categoryBars(shares.value, reference.categories);
});

function goCategoryTransactions(categoryId: string) {
  router.push({
    name: "transactions",
    query: {
      category: categoryId,
      dateFrom: session.period.from,
      dateTo: session.period.to,
      kinds: CATEGORY_DRILLDOWN_KINDS,
    },
  });
}

function handleCategoryBarClick(_event: unknown, elements: ActiveElement[]) {
  const bar = categoryBarsData.value[elements[0]?.index ?? -1];
  if (!bar) return;
  if (!drilledRoot.value) {
    if (!bar.id) {
      goCategoryTransactions(UNCATEGORIZED_ONLY);
      return;
    }
    if (!categoryRoot(reference.categories, bar.id)) return;
    session.setDrilldown(bar.id);
    return;
  }
  if (!bar.id) return;
  goCategoryTransactions(bar.id);
}

function goMerchantTransactions(merchantId: string) {
  router.push({
    name: "transactions",
    query: {
      merchant: merchantId,
      dateFrom: session.period.from,
      dateTo: session.period.to,
      kinds: MERCHANT_DRILLDOWN_KINDS,
    },
  });
}

function goTopExpenseTransactions(row: TopExpenseRow) {
  router.push({
    name: "transactions",
    query: {
      dateFrom: row.date,
      dateTo: row.date,
      kinds: CATEGORY_DRILLDOWN_KINDS,
      ...(row.category_id ? { category: row.category_id } : {}),
    },
  });
}

function goAccountFlowTransactions(accountId: string) {
  router.push({
    name: "transactions",
    query: {
      account: accountId,
      dateFrom: session.period.from,
      dateTo: session.period.to,
      kinds: "income,expense,refund",
    },
  });
}

function goSankeyDrilldown(node: SankeyNode) {
  if (node.node_type === "dividend") {
    router.push({ name: "investments" });
    return;
  }
  const kinds = node.side === "inflow" ? "income" : CATEGORY_DRILLDOWN_KINDS;
  const category = node.category_id ?? UNCATEGORIZED_ONLY;
  router.push({
    name: "transactions",
    query: {
      category,
      dateFrom: session.period.from,
      dateTo: session.period.to,
      kinds,
    },
  });
}

function goFixedSourceDrilldown(row: FixedExpenseSourceRow) {
  router.push({
    name: "transactions",
    query: {
      dateFrom: session.period.from,
      dateTo: session.period.to,
      kinds: CATEGORY_DRILLDOWN_KINDS,
      ...(row.category_id ? { category: row.category_id } : {}),
      ...(row.merchant_id ? { merchant: row.merchant_id } : {}),
    },
  });
}

function onActiveTabChange(tab: string) {
  session.setActiveTab(tab as ReportsTab);
}

const priorCategoryBarsData = computed(() => {
  const root = drilledRoot.value;
  if (root) {
    return categoryDrilldownBars(
      priorShares.value,
      reference.categories,
      root.id,
      t("reports.category.direct", { name: root.name }),
    );
  }
  return categoryBars(priorShares.value, reference.categories);
});

const categoryChartData = computed(() => {
  const priorById = new Map<string | null, number>();
  for (const bar of priorCategoryBarsData.value) priorById.set(bar.id, bar.value);
  const currentLabel =
    session.categoryKind === "income" ? t("reports.monthly.income") : t("reports.monthly.expense");
  return {
    labels: categoryBarsData.value.map((b) => b.name),
    datasets: [
      {
        label: currentLabel,
        data: categoryBarsData.value.map((b) => b.value),
        backgroundColor: categoryBarsData.value.map((b) => b.color),
        borderRadius: SOFT_BAR_RADIUS,
      },
      {
        label: t("reports.category.priorYear"),
        data: categoryBarsData.value.map((b) => priorById.get(b.id) ?? 0),
        backgroundColor: categoryBarsData.value.map((b) => `${b.color}59`),
        borderRadius: SOFT_BAR_RADIUS,
      },
    ],
  };
});

const CATEGORY_ROW_HEIGHT = 32;
const CATEGORY_MIN_ROWS = 6;
const categoryChartHeight = computed(() => {
  const rows = Math.max(CATEGORY_MIN_ROWS, categoryBarsData.value.length);
  return rows * CATEGORY_ROW_HEIGHT;
});

const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const showPercent = computed({
  get: () => session.showPercent,
  set: (value) => session.setShowPercent(value),
});
const categoryBarEndLabels = computed(() =>
  isTouch.value && showPercent.value
    ? categoryBarsData.value.map((b) =>
        barTooltipLabel(b.value, categoryBarTotal(categoryBarsData.value)),
      )
    : undefined,
);

const categoryChartOptions = computed<ChartOptions<"bar">>(() => {
  void amountPrivacyEnabled.value;
  const soft = softChartColors(app.theme);
  return {
    indexAxis: "y",
    color: soft.ticks,
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { left: 4, right: 8 } },
    onClick: handleCategoryBarClick,
    plugins: {
      legend: { position: "top", labels: { ...SOFT_LEGEND_LABELS } },
      barEndAmounts: { labels: categoryBarEndLabels.value },
      tooltip: {
        ...SOFT_TOOLTIP,
        callbacks: {
          label: (context: TooltipItem<"bar">) =>
            context.datasetIndex === 1
              ? `${context.dataset.label}: ${formatAmount(context.raw as number)}`
              : barTooltipLabel(context.raw as number, categoryBarTotal(categoryBarsData.value)),
        },
      },
    },
    scales: {
      x: {
        type: "linear",
        grace: "30%",
        grid: { color: soft.grid },
        border: { display: false },
        ticks: {
          color: soft.ticks,
          callback: (value: number | string) => formatAxisAmount(Number(value)),
        },
      },
      y: {
        grid: { display: false },
        border: { display: false },
        ticks: { autoSkip: false, color: soft.ticks },
      },
    },
  };
});

onMounted(() => {
  void refresh();
  void fetchMerchantReport();
  void fetchRhythmReport();
  void fetchAccountFlowReport();
  void fetchSankeyReport();
  void fetchFixedVsVariableReport();
});
</script>

<template>
  <NSpin :show="loading">
    <NSpace vertical :size="16">
      <QuickTimeRange
        v-if="session.activeTab !== 'balanceSheet'"
        v-model="quickRange"
        :presets="REPORT_PRESETS"
      />
      <NTabs
        :value="session.activeTab"
        type="line"
        data-testid="reports-tabs"
        @update:value="onActiveTabChange"
      >
        <NTabPane
          key="overview"
          name="overview"
          :tab="t('reports.tabs.overview')"
          display-directive="show"
        >
          <NSpace vertical :size="16">
            <NCard size="small">
              <template #header>
                <div class="category-card-header">
                  <span>{{ t("reports.monthly.title") }}</span>
                  <div style="display: flex; gap: 4px; margin-left: auto">
                    <NButton
                      size="tiny"
                      quaternary
                      data-testid="monthly-granularity-month"
                      :type="effectiveGranularity === 'month' ? 'primary' : 'default'"
                      :aria-pressed="effectiveGranularity === 'month'"
                      class="touch-hit-area"
                      @click="session.setMonthlyGranularityOverride('month')"
                    >
                      {{ t("reports.monthly.granularityMonth") }}
                    </NButton>
                    <NButton
                      size="tiny"
                      quaternary
                      data-testid="monthly-granularity-year"
                      :type="effectiveGranularity === 'year' ? 'primary' : 'default'"
                      :aria-pressed="effectiveGranularity === 'year'"
                      class="touch-hit-area"
                      @click="session.setMonthlyGranularityOverride('year')"
                    >
                      {{ t("reports.monthly.granularityYear") }}
                    </NButton>
                  </div>
                </div>
              </template>
              <NText depth="3" style="font-size: 12px; display: block; margin-bottom: 8px">
                {{ t("reports.monthly.note") }}
              </NText>
              <NText
                v-if="monthly.length > 0"
                style="font-size: 12px; display: block; margin-bottom: 8px"
                data-testid="reports-monthly-totals"
              >
                {{
                  t("reports.monthly.totals", {
                    income: formatAmount(monthlyTotals.income),
                    expense: formatAmount(monthlyTotals.expense),
                    refund: formatAmount(monthlyTotals.refund),
                    net: formatAmount(monthlyTotals.net),
                  })
                }}
              </NText>
              <NEmpty v-if="monthly.length === 0" :description="t('reports.monthly.empty')" />
              <div
                v-else
                style="height: 320px"
                role="img"
                data-testid="monthly-chart-summary"
                :aria-label="t('reports.monthly.chartAria', { count: monthly.length })"
              >
                <Bar
                  :data="barChartData"
                  :options="barChartOptions"
                  :plugins="[softBarFillPlugin]"
                />
              </div>
            </NCard>
            <SavingsRatePanel :rows="displayRows" />
            <CashFlowSankeyPanel :report="sankeyReport" @drilldown="goSankeyDrilldown" />
            <FixedVsVariablePanel
              :report="fixedVsVariableReport"
              @drilldown="goFixedSourceDrilldown"
            />
          </NSpace>
        </NTabPane>

        <NTabPane
          key="breakdown"
          name="breakdown"
          :tab="t('reports.tabs.breakdown')"
          display-directive="show"
        >
          <NSpace vertical :size="16">
            <NCard size="small">
              <template #header>
                <div class="category-card-header">
                  <span>{{
                    session.categoryKind === "income"
                      ? t("reports.category.titleIncome")
                      : t("reports.category.title")
                  }}</span>
                  <div style="display: flex; gap: 4px; margin-left: auto">
                    <NButton
                      size="tiny"
                      quaternary
                      data-testid="category-kind-expense"
                      :type="session.categoryKind === 'expense' ? 'primary' : 'default'"
                      :aria-pressed="session.categoryKind === 'expense'"
                      class="touch-hit-area"
                      @click="session.setCategoryKind('expense')"
                    >
                      {{ t("reports.monthly.expense") }}
                    </NButton>
                    <NButton
                      size="tiny"
                      quaternary
                      data-testid="category-kind-income"
                      :type="session.categoryKind === 'income' ? 'primary' : 'default'"
                      :aria-pressed="session.categoryKind === 'income'"
                      class="touch-hit-area"
                      @click="session.setCategoryKind('income')"
                    >
                      {{ t("reports.monthly.income") }}
                    </NButton>
                  </div>
                  <NBreadcrumb v-if="drilledRoot" data-testid="category-breadcrumb" separator="›">
                    <NBreadcrumbItem @click="session.setDrilldown(null)">
                      <button
                        type="button"
                        class="breadcrumb-root-button underline-link"
                        data-testid="breadcrumb-root"
                      >
                        {{ t("reports.category.all") }}
                      </button>
                    </NBreadcrumbItem>
                    <NBreadcrumbItem>
                      <span data-testid="breadcrumb-current">{{ drilledRoot.name }}</span>
                    </NBreadcrumbItem>
                  </NBreadcrumb>
                  <NButton
                    v-if="isTouch"
                    size="tiny"
                    quaternary
                    data-testid="category-percent-toggle"
                    :type="showPercent ? 'primary' : 'default'"
                    :aria-pressed="showPercent"
                    class="touch-hit-area"
                    @click="showPercent = !showPercent"
                  >
                    {{ t("reports.category.showPercent") }}
                  </NButton>
                </div>
              </template>
              <NText depth="3" style="font-size: 12px; display: block">
                {{
                  session.categoryKind === "income"
                    ? t("reports.category.noteIncome")
                    : t("reports.category.note")
                }}
              </NText>
              <NText depth="3" style="font-size: 12px; display: block; margin-bottom: 8px">
                {{ t("reports.category.drillHint") }}
              </NText>
              <NEmpty
                v-if="categoryBarsData.length === 0"
                :description="
                  session.categoryKind === 'income'
                    ? t('reports.category.emptyIncome')
                    : t('reports.category.empty')
                "
              />
              <div
                v-else
                data-testid="category-chart-scroll"
                :style="isMobileTier ? undefined : { maxHeight: '320px', overflowY: 'auto' }"
              >
                <div
                  data-testid="category-chart-canvas"
                  role="img"
                  :aria-label="t('reports.category.chartAria', { count: categoryBarsData.length })"
                  :style="{ height: `${categoryChartHeight}px`, position: 'relative' }"
                >
                  <Bar
                    class="category-chart"
                    :data="categoryChartData"
                    :options="categoryChartOptions"
                    :plugins="[barEndAmountPlugin, softBarFillPlugin]"
                  />
                </div>
              </div>
            </NCard>
            <MerchantRankingPanel
              :report="merchantReport"
              :top-n="session.merchantTopN"
              @update:top-n="session.setMerchantTopN"
              @drilldown="goMerchantTransactions"
            />
            <AccountFlowPanel :report="accountFlowReport" @drilldown="goAccountFlowTransactions" />
            <SpendingRhythmPanel
              :report="rhythmReport"
              :top-n="session.rhythmTopN"
              :weekday-mode="session.rhythmWeekdayMode"
              @update:top-n="session.setRhythmTopN"
              @update:weekday-mode="session.setRhythmWeekdayMode"
              @drilldown="goTopExpenseTransactions"
            />
          </NSpace>
        </NTabPane>

        <NTabPane key="balanceSheet" name="balanceSheet" :tab="t('reports.tabs.balanceSheet')">
          <NCard
            size="small"
            :title="t('reports.balanceSheet.placeholderTitle')"
            data-testid="balance-sheet-placeholder"
          >
            <NEmpty :description="t('reports.balanceSheet.placeholderDesc')" />
          </NCard>
        </NTabPane>
      </NTabs>
    </NSpace>
  </NSpin>
</template>

<style scoped>
.category-card-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
.breadcrumb-root-button {
  color: inherit;
}
.breadcrumb-root-button:hover {
  color: inherit;
  background: none;
}
.category-card-header :deep(.n-button) {
  margin-left: auto;
  --touch-hit-inset: -12px -14px;
}
</style>

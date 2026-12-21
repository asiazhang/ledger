<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
import { computed, h, onMounted, ref } from "vue";
import {
  NButton,
  NCard,
  NDataTable,
  NEmpty,
  NSpace,
  NSpin,
  NTag,
  NText,
  useMessage,
  type DataTableColumns,
} from "naive-ui";
import { Bar } from "vue-chartjs";
import type { ChartOptions, TooltipItem } from "chart.js";
import "@ledger/utils/chart-registration";
import { api } from "@ledger/api";
import { formatAmount, amountPrivacyEnabled } from "@ledger/money";
import { t } from "@ledger/i18n";
import { useReferenceStore } from "@/stores/reference";
import ScheduledStatusTag from "@/scheduled/ScheduledStatusTag.vue";
import type { SubscriptionSpendOverview, SubscriptionSpendRow } from "@ledger/types";
import { INFO_COLOR_FALLBACK, withAlpha } from "@ledger/theme/design-tokens";
import { SOFT_BAR_RADIUS, SOFT_TOOLTIP, softChartColors } from "@ledger/theme/chart-style";
import { useAppStore } from "@/stores/app";
import { useInputMode } from "@/composables/useInputMode";

const appStore = useAppStore();
const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");

const reference = useReferenceStore();
const message = useMessage();

const overview = ref<SubscriptionSpendOverview | null>(null);
const loading = ref(false);
const loadFailed = ref(false);

async function reload() {
  loading.value = true;
  loadFailed.value = false;
  try {
    overview.value = await api.subscriptionSpendOverview();
  } catch (e) {
    loadFailed.value = true;
    message.error(t("scheduled.spend.loadError", { message: errorMessage(e) }));
  } finally {
    loading.value = false;
  }
}
defineExpose({ reload });
onMounted(reload);

const currency = computed(() =>
  overview.value ? reference.getCurrency(overview.value.native_currency) : undefined,
);

const chartData = computed(() => ({
  labels: overview.value?.months.map((m) => m.month) ?? [],
  datasets: [
    {
      label: t("scheduled.spend.title"),
      data: overview.value?.months.map((m) => m.native_cents) ?? [],
      backgroundColor: withAlpha(INFO_COLOR_FALLBACK, 0.55),
      borderRadius: SOFT_BAR_RADIUS,
    },
  ],
}));

const chartOptions = computed<ChartOptions<"bar">>(() => {
  void amountPrivacyEnabled.value;
  void currency.value;
  const soft = softChartColors(appStore.theme);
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
            formatAmount(context.raw as number, currency.value),
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 12, color: soft.ticks },
      },
      y: {
        grid: { color: soft.grid },
        ticks: {
          color: soft.ticks,
          callback: (value: number | string) => formatAmount(Number(value), currency.value),
        },
      },
    },
  };
});

const rows = computed(() => overview.value?.rows ?? []);

const rowColumns = computed<DataTableColumns<SubscriptionSpendRow>>(() => [
  {
    title: t("scheduled.column.subscription"),
    key: "note",
    render: (row) => row.note ?? row.merchant_name ?? "—",
  },
  {
    title: t("scheduled.column.status"),
    key: "status",
    render: (row) =>
      row.status === "active" && row.this_year_native_cents === 0
        ? h(NSpace, { size: "small", align: "center", wrap: false }, () => [
            h(ScheduledStatusTag, { status: row.status }),
            h(NTag, { size: "small", bordered: false }, () =>
              t("scheduled.spend.noExecutionThisYear"),
            ),
          ])
        : h(ScheduledStatusTag, { status: row.status }),
  },
  {
    title: t("scheduled.spend.thisMonth"),
    key: "this_month",
    align: "right",
    render: (row) =>
      h(
        "span",
        { class: "tabular-nums" },
        formatAmount(row.this_month_native_cents, currency.value),
      ),
  },
  {
    title: t("scheduled.spend.thisYear"),
    key: "this_year",
    align: "right",
    render: (row) =>
      h(
        "span",
        { class: "tabular-nums" },
        formatAmount(row.this_year_native_cents, currency.value),
      ),
  },
]);
</script>

<template>
  <NCard :title="t('scheduled.spend.title')" size="small">
    <template #header-extra>
      <span class="spend-caption">
        {{
          overview ? t("scheduled.spend.unitCaption", { currency: overview.native_currency }) : ""
        }}
      </span>
    </template>
    <NSpin :show="loading">
      <NEmpty
        v-if="loadFailed"
        :description="t('scheduled.spend.loadFailed')"
        data-testid="spend-failed"
      >
        <NButton
          size="small"
          :class="isTouch ? 'touch-hit-area' : undefined"
          data-testid="spend-retry"
          @click="reload"
        >
          {{ t("common.retry") }}
        </NButton>
      </NEmpty>
      <NSpace v-else-if="overview" vertical :size="12">
        <NSpace :size="48" align="center">
          <div class="spend-stat">
            <div class="spend-stat-label">{{ t("scheduled.spend.thisMonth") }}</div>
            <div class="spend-stat-value tabular-nums" data-testid="spend-this-month">
              {{ formatAmount(overview.this_month_native_cents, currency) }}
            </div>
          </div>
          <div class="spend-stat">
            <div class="spend-stat-label">{{ t("scheduled.spend.thisYear") }}</div>
            <div class="spend-stat-value tabular-nums" data-testid="spend-this-year">
              {{ formatAmount(overview.this_year_native_cents, currency) }}
            </div>
          </div>
        </NSpace>
        <NSpace :size="48" align="center">
          <div class="spend-stat">
            <div class="spend-stat-label">{{ t("scheduled.spend.projectedMonth") }}</div>
            <div
              class="spend-stat-value tabular-nums spend-stat-value--projected"
              data-testid="spend-projected-month"
            >
              {{ formatAmount(overview.projected_month_native_cents, currency) }}
            </div>
          </div>
          <div class="spend-stat">
            <div class="spend-stat-label">{{ t("scheduled.spend.projectedYear") }}</div>
            <div
              class="spend-stat-value tabular-nums spend-stat-value--projected"
              data-testid="spend-projected-year"
            >
              {{ formatAmount(overview.projected_year_native_cents, currency) }}
            </div>
          </div>
        </NSpace>
        <NText depth="3" style="font-size: 12px" data-testid="spend-projected-note">
          {{ t("scheduled.spend.projectedNote") }}
        </NText>
        <!-- 测试锚点：趋势图数据经桩组件序列化断言（jsdom 无 canvas），桩根节点 data-testid="bar-chart" -->
        <div
          class="spend-chart-box"
          role="img"
          data-testid="spend-chart-summary"
          :aria-label="t('scheduled.spend.chartAria', { count: overview?.months.length ?? 0 })"
        >
          <Bar :data="chartData" :options="chartOptions" />
        </div>
        <NDataTable
          :columns="rowColumns"
          :data="rows"
          size="small"
          :bordered="false"
          :row-key="(row: SubscriptionSpendRow) => row.plan_id"
          data-testid="spend-rows"
        />
      </NSpace>
    </NSpin>
  </NCard>
</template>

<style scoped>
.spend-caption {
  font-size: 12px;
  color: var(--n-text-color-3, #999);
}
.spend-stat-label {
  font-size: 12px;
  color: var(--n-text-color-3, #999);
}
.spend-stat-value {
  font-size: 20px;
  font-weight: 600;
}
.spend-stat-value--projected {
  color: var(--n-text-color-3, #999);
  font-weight: 400;
}
.spend-chart-box {
  height: 220px;
}
</style>

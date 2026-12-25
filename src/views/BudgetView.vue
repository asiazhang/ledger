<script setup lang="ts">
import { h, computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  NAlert,
  NCard,
  NButton,
  NDataTable,
  NForm,
  NFormItem,
  NIcon,
  NInputNumber,
  NRadioButton,
  NRadioGroup,
  NSpace,
  NProgress,
  NTag,
  NSpin,
  NText,
  useMessage,
  type DataTableColumns,
} from "naive-ui";
import { ChevronBack, ChevronForward } from "@vicons/ionicons5";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { createLatestWins } from "@ledger/latest-wins";
import { useLoadable } from "@ledger/loadable";
import { useModalIntent } from "@ledger/modal-intent";
import { useWindowTier } from "@ledger/window-tier";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import {
  MOBILE_CELL_STYLE,
  MOBILE_SUB_STYLE,
  MOBILE_TOUCH_TARGET_STYLE,
} from "@/components/mobile-cells";
import { useReferenceStore } from "@/stores/reference";
import { useAppStore } from "@/stores/app";
import { accentColor } from "@ledger/theme/overrides";
import { errorMessage } from "@ledger/utils/errors";
import { yuanToCents, formatAmount, centsToYuan } from "@ledger/money";
import { todayStr } from "@ledger/utils/date";
import { budgetPeriodProgress } from "@ledger/utils/time-period";
import { CATEGORY_DRILLDOWN_KINDS } from "@/transaction/useTransactionFilter";
import { withInfoTipTitle } from "@/components/info-tip-title";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import {
  BUDGET_PERIODS,
  type BudgetAnnualSummary,
  type BudgetInput,
  type BudgetPeriod,
  type BudgetProgress,
  type ReportDateRange,
} from "@ledger/types";

const reference = useReferenceStore();
const appStore = useAppStore();
const summaryBarColor = computed(() => accentColor(appStore.theme).base);
const route = useRoute();
const router = useRouter();
const message = useMessage();

const currentYear = computed(() => Number(todayStr().slice(0, 4)));

function parseYearQuery(raw: unknown): { year: number; valid: boolean } | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string" || !/^\d{4}$/.test(raw)) {
    return { year: currentYear.value, valid: false };
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > currentYear.value) {
    return { year: currentYear.value, valid: false };
  }
  return { year: parsed, valid: true };
}

const initialYearQuery = parseYearQuery(route.query.year);
const selectedYear = ref<number>(initialYearQuery?.year ?? currentYear.value);
const isPastYear = computed(() => selectedYear.value < currentYear.value);

const dateRange = ref<ReportDateRange | null>(null);
const { run: runDateRange } = useLoadable(() => api.reportDateRange(), { silent: true });

const earliestYear = computed(() => {
  const minDate = dateRange.value?.min_date;
  if (!minDate || !/^\d{4}/.test(minDate)) return currentYear.value;
  const parsed = Number(minDate.slice(0, 4));
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= currentYear.value
    ? parsed
    : currentYear.value;
});

const canStepPrev = computed(() => selectedYear.value > earliestYear.value);
const canStepNext = computed(() => selectedYear.value < currentYear.value);

const list = ref<BudgetProgress[]>([]);
const { loading, run: runList } = useLoadable(() =>
  api.budgetProgress(isPastYear.value ? selectedYear.value : undefined),
);

const summary = ref<BudgetAnnualSummary | null>(null);
const { run: runSummary } = useLoadable(() =>
  api.budgetAnnualSummary(isPastYear.value ? selectedYear.value : undefined),
);

const refreshGuard = createLatestWins();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const MOBILE_HEAD_STYLE = "display: flex; align-items: center; gap: 6px; min-width: 0;";

const createModalOpen = ref(false);
const categoryId = ref<string | null>(null);
const amount = ref<number | null>(null);
const createPeriod = ref<BudgetPeriod>("monthly");
const periodHintText = (period: BudgetPeriod) =>
  period === "yearly" ? t("budget.create.periodYearlyHint") : t("budget.create.periodMonthlyHint");

interface BudgetEditIntent {
  progress: BudgetProgress;
}

const {
  intent: editIntent,
  seq: editSeq,
  open: openEditIntent,
  close: closeEdit,
} = useModalIntent<BudgetEditIntent>();

const editAmount = ref<number | null>(null);
const editPeriod = ref<BudgetPeriod>("monthly");

const categoryOptions = () =>
  reference.treeCategoryOptions("expense").flatMap((root) => [
    { label: reference.categoryDisplayName(root.key, root.category.name), value: root.key },
    ...(root.children ?? []).map((child) => ({
      label: reference.categoryDisplayName(child.key, child.category.name),
      value: child.key,
    })),
  ]);

const displayCategoryName = (row: BudgetProgress) =>
  reference.categoryDisplayName(row.budget.category_id, row.category_name);

const isDeletedCategory = (row: BudgetProgress) =>
  reference.categoryMap.get(row.budget.category_id)?.is_deleted === true;

const editingCategoryDeleted = computed(() =>
  editIntent.value ? isDeletedCategory(editIntent.value.progress) : false,
);

function elapsedDaysText(row: BudgetProgress): string {
  const progress = budgetPeriodProgress(row.budget.period, todayStr());
  return progress
    ? t("budget.list.elapsedDays", {
        elapsed: String(progress.elapsedDays),
        total: String(progress.totalDays),
      })
    : "";
}

function pastPeriodLabel(row: BudgetProgress): string {
  return row.budget.period === "monthly"
    ? t("budget.list.periodAnnualized")
    : t("budget.list.periodFullYear");
}

function periodSubText(row: BudgetProgress): string {
  const periodLabel = t(`budget.period.${row.budget.period}`);
  if (isPastYear.value) {
    return pastPeriodLabel(row);
  }
  const elapsed = elapsedDaysText(row);
  return elapsed ? `${periodLabel} · ${elapsed}` : periodLabel;
}

function goCategoryTransactions(row: BudgetProgress) {
  const range = isPastYear.value
    ? { from: `${selectedYear.value}-01-01`, to: `${selectedYear.value}-12-31` }
    : budgetPeriodProgress(row.budget.period, todayStr())?.range;
  if (!range) return;
  router.push({
    name: "transactions",
    query: {
      category: row.budget.category_id,
      dateFrom: range.from,
      dateTo: range.to,
      kinds: CATEGORY_DRILLDOWN_KINDS,
    },
  });
}

const deletedCategoryTag = () =>
  h(NTag, { type: "warning", size: "small" }, () => t("budget.list.categoryDeleted"));

const editingCategoryName = computed(() =>
  editIntent.value
    ? reference.categoryDisplayName(
        editIntent.value.progress.budget.category_id,
        editIntent.value.progress.category_name,
      )
    : "",
);

async function refresh() {
  const token = refreshGuard.begin();
  const [progress, annual] = await Promise.all([runList(), runSummary()]);
  if (token.isStale()) return;
  if (progress !== null) list.value = progress;
  if (annual !== null) summary.value = annual;
}

async function selectYear(year: number) {
  const clamped = Math.max(earliestYear.value, Math.min(currentYear.value, year));
  if (clamped === selectedYear.value) return;
  selectedYear.value = clamped;
  if (clamped < currentYear.value) {
    await router.replace({ name: "budget", query: { year: String(clamped) } });
  } else {
    await router.replace({ name: "budget", query: {} });
  }
}

watch(
  () => route.query.year,
  (raw) => {
    const parsed = parseYearQuery(raw);
    if (parsed !== null && !parsed.valid) {
      selectedYear.value = currentYear.value;
      void router.replace({ name: "budget", query: {} });
      return;
    }
    const nextYear = parsed?.year ?? currentYear.value;
    if (nextYear !== selectedYear.value) {
      selectedYear.value = nextYear;
    }
  },
);

watch(selectedYear, () => {
  list.value = [];
  summary.value = null;
  if (isPastYear.value) {
    closeEdit();
    createModalOpen.value = false;
  }
  void refresh();
});

async function create() {
  if (!categoryId.value || amount.value == null) {
    message.warning(t("budget.message.required"));
    return;
  }
  if (amount.value <= 0) {
    message.warning(t("budget.message.positive"));
    return;
  }
  const input: BudgetInput = {
    category_id: categoryId.value,
    period: createPeriod.value,
    amount_cents: yuanToCents(amount.value, reference.getCurrency(appStore.defaultCurrency)) ?? 0,
    start_date: todayStr(),
  };
  try {
    await api.createBudget(input);
    message.success(t("budget.message.created"));
    createModalOpen.value = false;
    categoryId.value = null;
    amount.value = null;
    createPeriod.value = "monthly";
    await refresh();
  } catch (e) {
    message.error(t("budget.message.createFailed", { message: errorMessage(e) }));
  }
}

function openEdit(row: BudgetProgress) {
  editAmount.value = centsToYuan(
    row.budget.amount_cents,
    reference.getCurrency(appStore.defaultCurrency),
  );
  editPeriod.value = row.budget.period;
  openEditIntent({ progress: row });
}

async function saveEdit() {
  const target = editIntent.value;
  if (!target) return;
  if (editAmount.value == null || editAmount.value <= 0) {
    message.warning(t("budget.message.positive"));
    return;
  }
  try {
    await api.updateBudget(target.progress.budget.id, {
      amount_cents:
        yuanToCents(editAmount.value, reference.getCurrency(appStore.defaultCurrency)) ?? 0,
      period: editPeriod.value,
    });
    message.success(t("budget.message.updated"));
    closeEdit();
    await refresh();
  } catch (e) {
    message.error(t("budget.message.updateFailed", { message: errorMessage(e) }));
  }
}

async function remove(id: string) {
  try {
    await api.deleteBudget(id);
    message.success(t("budget.message.deleted"));
    await refresh();
  } catch (e) {
    message.error(t("budget.message.deleteFailed", { message: errorMessage(e) }));
  }
}

function progressPercentage(row: BudgetProgress): number {
  return row.target_cents > 0
    ? Math.min(100, Math.round((row.spent_cents / row.target_cents) * 100))
    : 0;
}

function actualPercentage(row: BudgetProgress): number {
  return row.target_cents > 0 ? Math.round((row.spent_cents / row.target_cents) * 100) : 0;
}

const summaryRemainingCents = computed(() => {
  const s = summary.value;
  return s === null ? 0 : s.annual_budget_total_cents - s.spent_cents;
});

const periodChanged = computed(
  () => editIntent.value !== null && editPeriod.value !== editIntent.value.progress.budget.period,
);

const summaryPercentage = computed(() => {
  const s = summary.value;
  if (s === null || s.annual_budget_total_cents <= 0) return 0;
  return Math.min(100, Math.round((s.spent_cents / s.annual_budget_total_cents) * 100));
});

const summaryStatsStyle = computed(() => ({
  display: "flex",
  alignItems: "flex-end",
  gap: isMobileTier.value ? "16px" : "32px",
  flexWrap: "wrap" as const,
}));
const summaryPrimaryStyle = computed(() => ({ fontSize: isMobileTier.value ? "19px" : "26px" }));
const summarySecondaryStyle = computed(() => ({
  fontSize: isMobileTier.value ? "17px" : "21px",
}));
const SUMMARY_STAT_LABEL_STYLE = "font-size: 12px;";

function progressStatus(row: BudgetProgress): "error" | "success" {
  return row.over_budget ? "error" : "success";
}

const columns = computed<DataTableColumns<BudgetProgress>>(() => {
  if (isMobileTier.value) {
    const mobileColumns: DataTableColumns<BudgetProgress> = [
      {
        title: t("budget.list.colCategory"),
        key: "category_name",
        minWidth: 130,
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            h("div", { style: MOBILE_HEAD_STYLE }, [
              h("span", displayCategoryName(row)),
              isDeletedCategory(row) ? deletedCategoryTag() : null,
              row.over_budget
                ? h(NTag, { type: "error" }, () => t("budget.status.over"))
                : h(NTag, { type: "success" }, () => t("budget.status.normal")),
            ]),
            h("span", { style: MOBILE_SUB_STYLE }, periodSubText(row)),
          ]),
      },
      {
        title: t("budget.list.colProgress"),
        key: "progress",
        minWidth: 150,
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            h(NProgress, {
              type: "line",
              percentage: progressPercentage(row),
              status: progressStatus(row),
            }),
            h(
              NButton,
              {
                text: true,
                type: "primary",
                size: "tiny",
                onClick: () => goCategoryTransactions(row),
              },
              () =>
                `${t("budget.list.spentOfBudget", {
                  spent: formatAmount(row.spent_cents),
                  total: formatAmount(row.target_cents),
                })} · ${actualPercentage(row)}%`,
            ),
          ]),
      },
    ];
    if (!isPastYear.value) {
      mobileColumns.push({
        title: t("budget.list.colActions"),
        key: "actions",
        width: 110,
        render: (row) =>
          h(NSpace, { size: 4, wrap: false }, () => [
            h(
              NButton,
              {
                size: "tiny",
                type: "primary",
                quaternary: true,
                style: MOBILE_TOUCH_TARGET_STYLE,
                onClick: () => openEdit(row),
              },
              () => t("budget.actions.edit"),
            ),
            h(
              AppPopconfirm,
              { onPositiveClick: () => remove(row.budget.id) },
              {
                default: () => t("budget.actions.confirmDelete"),
                trigger: () =>
                  h(
                    NButton,
                    {
                      size: "tiny",
                      type: "error",
                      quaternary: true,
                      style: MOBILE_TOUCH_TARGET_STYLE,
                    },
                    () => t("budget.actions.delete"),
                  ),
              },
            ),
          ]),
      });
    }
    return mobileColumns;
  }
  const desktopColumns: DataTableColumns<BudgetProgress> = [
    {
      title: t("budget.list.colCategory"),
      key: "category_name",
      minWidth: 150,
      render: (row) =>
        h("div", { style: MOBILE_HEAD_STYLE }, [
          h("span", displayCategoryName(row)),
          isDeletedCategory(row) ? deletedCategoryTag() : null,
        ]),
    },
    {
      title: t("budget.list.colPeriod"),
      key: "budget.period",
      width: 130,
      render: (row) => {
        if (isPastYear.value) {
          return h("div", { style: MOBILE_CELL_STYLE }, [
            h("span", t(`budget.period.${row.budget.period}`)),
            h("span", { style: MOBILE_SUB_STYLE }, pastPeriodLabel(row)),
          ]);
        }
        const elapsed = elapsedDaysText(row);
        return h("div", { style: MOBILE_CELL_STYLE }, [
          h("span", t(`budget.period.${row.budget.period}`)),
          elapsed ? h("span", { style: MOBILE_SUB_STYLE }, elapsed) : null,
        ]);
      },
    },
    {
      title: t("budget.list.colAmount"),
      key: "target_cents",
      width: 110,
      render: (row) => formatAmount(row.target_cents),
    },
    {
      title: () =>
        withInfoTipTitle(t("budget.list.colSpent"), {
          text: isPastYear.value ? t("budget.list.spentTipPast") : t("budget.list.spentTip"),
          ariaLabel: t("budget.list.spentTipAria"),
          testId: "budget-spent",
        }),
      key: "spent_cents",
      width: 110,
      render: (row) =>
        h(
          NButton,
          { text: true, type: "primary", onClick: () => goCategoryTransactions(row) },
          () => formatAmount(row.spent_cents),
        ),
    },
    {
      title: t("budget.list.colProgress"),
      key: "progress",
      minWidth: 160,
      render: (row) =>
        h("div", { style: MOBILE_CELL_STYLE }, [
          h(NProgress, {
            type: "line",
            percentage: progressPercentage(row),
            status: progressStatus(row),
          }),
          h(
            NText,
            {
              depth: 3,
              type: row.over_budget ? "error" : undefined,
              style: "font-size: 12px",
              "data-testid": "budget-progress-percent",
            },
            () => `${actualPercentage(row)}%`,
          ),
        ]),
    },
    {
      title: t("budget.list.colStatus"),
      key: "over_budget",
      width: 90,
      render: (row) =>
        row.over_budget
          ? h(NTag, { type: "error" }, () => t("budget.status.over"))
          : h(NTag, { type: "success" }, () => t("budget.status.normal")),
    },
  ];
  if (!isPastYear.value) {
    desktopColumns.push({
      title: t("budget.list.colActions"),
      key: "actions",
      width: 130,
      render: (row) =>
        h(NSpace, { size: 4, wrap: false }, () => [
          h(
            NButton,
            { size: "tiny", type: "primary", quaternary: true, onClick: () => openEdit(row) },
            () => t("budget.actions.edit"),
          ),
          h(
            AppPopconfirm,
            { onPositiveClick: () => remove(row.budget.id) },
            {
              default: () => t("budget.actions.confirmDelete"),
              trigger: () =>
                h(NButton, { size: "tiny", type: "error", quaternary: true }, () =>
                  t("budget.actions.delete"),
                ),
            },
          ),
        ]),
    });
  }
  return desktopColumns;
});

const tableScrollX = computed(() => sumFixedColumnWidths(columns.value));

onMounted(() => {
  if (initialYearQuery !== null && !initialYearQuery.valid) {
    void router.replace({ name: "budget", query: {} });
  }
  void runDateRange().then((range) => {
    if (range !== null) dateRange.value = range;
  });
  void refresh();
});
</script>

<template>
  <NSpin :show="loading" class="viewport-table-spin">
    <div class="viewport-table-view viewport-gap-16">
      <NSpace align="center" justify="space-between" :size="8" data-testid="budget-year-bar">
        <NSpace align="center" :size="8">
          <NButton
            size="small"
            :disabled="!canStepPrev"
            :aria-label="t('budget.review.prevYear')"
            data-testid="budget-year-prev"
            @click="selectYear(selectedYear - 1)"
          >
            <template #icon>
              <NIcon><ChevronBack /></NIcon>
            </template>
          </NButton>
          <NText
            strong
            style="min-width: 72px; text-align: center; font-variant-numeric: tabular-nums"
            data-testid="budget-year-label"
          >
            {{ t("budget.review.yearLabel", { year: String(selectedYear) }) }}
          </NText>
          <NButton
            size="small"
            :disabled="!canStepNext"
            :aria-label="t('budget.review.nextYear')"
            data-testid="budget-year-next"
            @click="selectYear(selectedYear + 1)"
          >
            <template #icon>
              <NIcon><ChevronForward /></NIcon>
            </template>
          </NButton>
        </NSpace>
        <NButton
          v-if="isPastYear"
          size="small"
          quaternary
          type="primary"
          data-testid="budget-year-current"
          @click="selectYear(currentYear)"
        >
          {{ t("budget.review.backToCurrent") }}
        </NButton>
      </NSpace>
      <NAlert v-if="isPastYear" type="info" :show-icon="false" data-testid="budget-past-banner">
        {{ t("budget.review.pastBanner", { year: String(selectedYear) }) }}
      </NAlert>
      <NButton
        v-if="isMobileTier && !isPastYear"
        type="primary"
        data-testid="budget-create-open"
        @click="createModalOpen = true"
      >
        + {{ t("budget.create.title") }}
      </NButton>
      <component
        :is="isMobileTier ? AppModal : NCard"
        v-if="!isPastYear"
        :title="t('budget.create.title')"
        v-bind="
          isMobileTier
            ? {
                show: createModalOpen,
                preset: 'card',
                'card-size': 'sm',
                'display-directive': 'if',
                'onUpdate:show': (show: boolean) => (createModalOpen = show),
              }
            : { size: 'small' }
        "
      >
        <!-- 新增预算表单按窗口分级分档（issue #848）：桌面档行内横排（既有布局一字
             不动）；移动档纵排堆叠（标签上置 + 控件满宽，行内横排窄屏必溢出），
             行距取 ADR-0079 决策 4 的 12px 节奏值（同账户新增表单先例）。
             「添加」主操作热区扩至 ≥48px（视觉不变）。 -->
        <NForm
          :inline="!isMobileTier"
          :label-placement="isMobileTier ? 'top' : 'left'"
          :show-feedback="false"
          size="small"
          :style="
            isMobileTier ? { display: 'flex', flexDirection: 'column', gap: '12px' } : undefined
          "
        >
          <NFormItem :label="t('budget.create.category')">
            <PinyinSelect
              v-model:value="categoryId"
              :options="categoryOptions()"
              :placeholder="t('budget.create.categoryPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '160px' }"
            />
          </NFormItem>
          <NFormItem :label="t('budget.create.period')">
            <NRadioGroup v-model:value="createPeriod" size="small" name="create-period">
              <NRadioButton v-for="p in BUDGET_PERIODS" :key="p" :value="p">
                {{ t(`budget.period.${p}`) }}
              </NRadioButton>
            </NRadioGroup>
          </NFormItem>
          <NFormItem :label="t('budget.create.amount')">
            <NInputNumber
              v-model:value="amount"
              :precision="2"
              :style="isMobileTier ? { width: '100%' } : { width: '140px' }"
            />
          </NFormItem>
          <NButton
            type="primary"
            :class="isMobileTier ? 'touch-hit-area' : undefined"
            :style="isMobileTier ? { '--touch-hit-inset': '-10px -14px' } : undefined"
            @click="create"
            >{{ t("budget.create.add") }}</NButton
          >
        </NForm>
        <NText
          depth="3"
          style="font-size: 12px; display: block; margin-top: 8px"
          data-testid="budget-period-hint"
        >
          {{ periodHintText(createPeriod) }}
        </NText>
      </component>

      <!-- 取数失败（summary 仍为 null）时不渲染空卡：错误已由 Loadable 的默认 toast 呈现 -->
      <NCard
        v-if="summary !== null && summary.annual_budget_total_cents > 0"
        :title="
          isPastYear
            ? t('budget.summary.pastTitle', { year: String(selectedYear) })
            : t('budget.summary.title')
        "
        size="small"
        data-testid="budget-annual-summary"
      >
        <template #header-extra>
          <NTag v-if="summary" :type="summary.over_budget ? 'error' : 'success'" size="small">
            {{ summary.over_budget ? t("budget.summary.over") : t("budget.summary.normal") }}
          </NTag>
        </template>
        <template v-if="summary">
          <div :style="summaryStatsStyle">
            <NSpace vertical :size="0">
              <NText depth="2" :style="SUMMARY_STAT_LABEL_STYLE">
                {{ t("budget.summary.annualTotal") }}
              </NText>
              <NText strong :style="summaryPrimaryStyle">
                {{ formatAmount(summary.annual_budget_total_cents) }}
              </NText>
            </NSpace>
            <NSpace vertical :size="0">
              <NText depth="2" :style="SUMMARY_STAT_LABEL_STYLE">
                {{ isPastYear ? t("budget.summary.pastSpent") : t("budget.summary.spent") }}
              </NText>
              <NText strong :style="summarySecondaryStyle">
                {{ formatAmount(summary.spent_cents) }}
              </NText>
            </NSpace>
          </div>
          <NProgress
            type="line"
            :percentage="summaryPercentage"
            :color="summary.over_budget ? undefined : summaryBarColor"
            :status="summary.over_budget ? 'error' : undefined"
            :show-indicator="false"
            style="margin-top: 16px"
          />
          <NText
            depth="3"
            style="font-size: 12px; display: block; margin-top: 8px"
            data-testid="budget-summary-remaining"
          >
            {{
              summary.over_budget
                ? t("budget.summary.overBy", {
                    amount: formatAmount(Math.abs(summaryRemainingCents)),
                  })
                : t("budget.summary.remaining", {
                    amount: formatAmount(summaryRemainingCents),
                  })
            }}
          </NText>
          <NText depth="3" style="font-size: 12px; display: block; margin-top: 8px">
            {{ isPastYear ? t("budget.summary.pastNote") : t("budget.summary.note") }}
          </NText>
        </template>
      </NCard>

      <NCard :title="t('budget.list.title')" size="small" class="viewport-table-card">
        <NDataTable
          :columns="columns"
          :data="list"
          :bordered="false"
          size="small"
          :flex-height="!isMobileTier"
          :scroll-x="tableScrollX"
        >
          <template #empty>
            <span data-testid="budget-empty-guide">{{
              isPastYear ? t("budget.list.emptyGuidePast") : t("budget.list.emptyGuide")
            }}</span>
          </template>
        </NDataTable>
      </NCard>
    </div>

    <!-- 编辑弹窗（issue #184 金额 / issue #1946 放开周期）：金额与周期可改，
         分类只读。显示由「意图非空」派生（无独立 show 布尔），关闭统一经工厂
         清回 null 终态；序号作 key 强制重建（ADR-0072）。 -->
    <AppModal
      :key="editSeq"
      :show="editIntent !== null"
      :title="t('budget.edit.title')"
      preset="card"
      display-directive="if"
      card-size="sm"
      @update:show="(v: boolean) => (v ? undefined : closeEdit())"
    >
      <NForm label-placement="left" :show-feedback="false" size="small">
        <!-- 行距节奏容器：NFormItem 默认零行距，表单项与按钮行同包（ADR-0079 决策 4 / issue #804） -->
        <NSpace vertical :size="12">
          <NFormItem :label="t('budget.edit.category')">
            <NSpace align="center" :size="8">
              <NText>{{ editingCategoryName }}</NText>
              <NTag v-if="editingCategoryDeleted" type="warning" size="small">
                {{ t("budget.list.categoryDeleted") }}
              </NTag>
            </NSpace>
          </NFormItem>
          <NText
            v-if="editingCategoryDeleted"
            depth="3"
            style="font-size: 12px"
            data-testid="budget-edit-category-deleted-hint"
          >
            {{ t("budget.edit.categoryDeletedHint") }}
          </NText>
          <NFormItem :label="t('budget.edit.period')">
            <NRadioGroup v-model:value="editPeriod" size="small" name="edit-period">
              <NRadioButton v-for="p in BUDGET_PERIODS" :key="p" :value="p">
                {{ t(`budget.period.${p}`) }}
              </NRadioButton>
            </NRadioGroup>
          </NFormItem>
          <NText depth="3" style="font-size: 12px" data-testid="budget-period-hint-edit">
            {{ periodHintText(editPeriod) }}
          </NText>
          <NText
            v-if="periodChanged"
            depth="3"
            style="font-size: 12px"
            data-testid="budget-edit-period-change-hint"
          >
            {{ t("budget.edit.periodChangeHint") }}
          </NText>
          <NFormItem :label="t('budget.edit.amount')">
            <NInputNumber v-model:value="editAmount" :precision="2" style="width: 100%" />
          </NFormItem>
          <NSpace justify="end" :size="8">
            <NButton @click="closeEdit">{{ t("budget.edit.cancel") }}</NButton>
            <NButton type="primary" @click="saveEdit">{{ t("budget.edit.save") }}</NButton>
          </NSpace>
        </NSpace>
      </NForm>
    </AppModal>
  </NSpin>
</template>

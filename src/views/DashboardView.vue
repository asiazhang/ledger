<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import {
  NAlert,
  NButton,
  NButtonGroup,
  NCard,
  NEmpty,
  NGrid,
  NGridItem,
  NProgress,
  NSkeleton,
  NSpace,
  NSpin,
  NTag,
  NText,
  type DropdownOption,
} from "naive-ui";
import { ChevronDown, InformationCircleOutline } from "@vicons/ionicons5";
import { NIcon } from "naive-ui";
import { useRouter } from "vue-router";
import { api } from "@ledger/api";
import { currentLocale, t } from "@ledger/i18n";
import { useDashboardOverview } from "@/dashboard/useDashboardOverview";
import { useFinancialFreedom } from "@/dashboard/useFinancialFreedom";
import { useBudgetAnnualSummary } from "@/dashboard/useBudgetAnnualSummary";
import { useNetWorthComposition } from "@/dashboard/useNetWorthComposition";
import { usePrevMonthSummary } from "@/dashboard/usePrevMonthSummary";
import NetWorthMiniTrend from "@/dashboard/NetWorthMiniTrend.vue";
import { useScheduledSummary } from "@/dashboard/useScheduledSummary";
import { monthRangeOffset } from "@/dashboard/monthRange";
import { useInputMode } from "@/composables/useInputMode";
import { useSavingsGoalAggregate } from "@/dashboard/useSavingsGoalAggregate";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import { useIsPhoneTier, useWindowTier } from "@ledger/window-tier";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { accentColor } from "@ledger/theme/overrides";
import InfoTip from "@/components/InfoTip.vue";
import {
  formatAmount,
  formatPercentValue,
  amountPrivacyEnabled,
  AMOUNT_PRIVACY_MASK,
} from "@ledger/money";
import type { MonthlySummary } from "@ledger/types";
import { useLoadable } from "@ledger/loadable";
import { usePortfolioOverview } from "@/investment/usePortfolioOverview";
import PortfolioStatsCards from "@/investment/PortfolioStatsCards.vue";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDropdown from "@ledger/ui-kit/AppDropdown.vue";
import TransactionForm from "@/transaction/TransactionForm.vue";
import { useTransactionModalState } from "@ledger/transaction-modal-state";
import { availableCreateKinds } from "@ledger/utils/create-entry-kinds";
import { isLendingEntryKind } from "@/transaction/lending";
import { LENDING_CREATE_DIRECTIONS, type CreateFormKind } from "@ledger/types";

const reference = useReferenceStore();
const appStore = useAppStore();
const freedomBarColor = computed(() => accentColor(appStore.theme).base);

const {
  data: budgetSummary,
  loading: budgetLoading,
  error: budgetError,
  refresh: refreshBudget,
} = useBudgetAnnualSummary();

const budgetPercentageRaw = computed(() => {
  const s = budgetSummary.value;
  if (s === null || s.annual_budget_total_cents <= 0) return 0;
  return Math.round((s.spent_cents / s.annual_budget_total_cents) * 100);
});
const budgetPercentage = computed(() =>
  amountPrivacyEnabled.value ? 0 : Math.min(100, budgetPercentageRaw.value),
);
const budgetIsZero = computed(
  () => budgetSummary.value !== null && budgetSummary.value.annual_budget_total_cents === 0,
);
const budgetRemainingCents = computed(() =>
  budgetSummary.value
    ? budgetSummary.value.annual_budget_total_cents - budgetSummary.value.spent_cents
    : 0,
);
const currentMonthRange = computed(() => monthRangeOffset(0));
const prevMonthRange = computed(() => monthRangeOffset(-1));
const monthlyTitle = computed(() =>
  t("dashboard.titles.monthlyWithMonth", {
    month: new Intl.DateTimeFormat(currentLocale.value, { month: "short" }).format(new Date()),
  }),
);
const budgetTitle = computed(() =>
  t("dashboard.titles.budgetWithYear", { year: currentMonthRange.value.year }),
);
const currentMonth = ref<MonthlySummary | null>(null);

const { overview, loading, error, refresh: refreshOverview } = useDashboardOverview();

const netIncomeCents = computed(() => currentMonth.value?.income_cents ?? 0);
const netExpenseCents = computed(
  () => (currentMonth.value?.expense_cents ?? 0) - (currentMonth.value?.refund_cents ?? 0),
);
const balanceCents = computed(() => netIncomeCents.value - netExpenseCents.value);

const {
  prevMonth: prevMonthSummary,
  hasPrevData: hasPrevMonthData,
  refresh: refreshPrevMonth,
} = usePrevMonthSummary(() => prevMonthRange.value);

const prevNetExpenseCents = computed(
  () => (prevMonthSummary.value?.expense_cents ?? 0) - (prevMonthSummary.value?.refund_cents ?? 0),
);
const incomeDeltaCents = computed(
  () => netIncomeCents.value - (prevMonthSummary.value?.income_cents ?? 0),
);
const netExpenseDeltaCents = computed(() => netExpenseCents.value - prevNetExpenseCents.value);
const balanceDeltaCents = computed(
  () =>
    balanceCents.value - ((prevMonthSummary.value?.income_cents ?? 0) - prevNetExpenseCents.value),
);
const showMonthlyPrev = computed(
  () => monthlyLoaded.value && hasPrevMonthData.value && !amountPrivacyEnabled.value,
);

const {
  sheet,
  trend,
  sheetLoading,
  trendLoading,
  sheetError,
  trendError,
  refreshSheet,
  refreshTrend,
} = useNetWorthComposition();

const {
  rows: holdingRows,
  loading: portfolioLoading,
  error: portfolioError,
  statCards,
  cumulativePnl,
  nativeCurrency,
  instrumentMappingTruncated,
  refresh: refreshPortfolio,
} = usePortfolioOverview();

const router = useRouter();
const {
  data: freedom,
  loading: freedomLoading,
  error: freedomError,
  refresh: refreshFreedom,
} = useFinancialFreedom();

const freedomCurrency = computed(() =>
  freedom.value ? reference.getCurrency(freedom.value.native_currency) : undefined,
);

const amountCurrency = computed(() =>
  reference.getCurrency(
    overview.value?.native_currency ?? freedom.value?.native_currency ?? appStore.defaultCurrency,
  ),
);

const inputMode = useInputMode();
const isTouchInput = computed(() => inputMode.value === "touch");
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const isPhoneTier = useIsPhoneTier();

const FREEDOM_INFO_KEYS = [
  "formula",
  "numeratorBreakdown",
  "denominatorBreakdown",
  "extractionRate",
] as const;

const freedomInfoLines = computed(() =>
  FREEDOM_INFO_KEYS.map((key) => t(`dashboard.freedom.${key}`)),
);

const freedomStage = computed(() => {
  if (!freedom.value) return null;
  if (freedom.value.ratio >= 100)
    return { label: t("dashboard.freedom.stageFree"), type: "success" as const };
  if (freedom.value.ratio >= 30)
    return { label: t("dashboard.freedom.stageApproaching"), type: "info" as const };
  return { label: t("dashboard.freedom.stageAccumulation"), type: "default" as const };
});

const freedomCoverageYears = computed(() =>
  amountPrivacyEnabled.value ? AMOUNT_PRIVACY_MASK : (freedom.value?.coverage_years ?? ""),
);

const freedomProgress = computed(() => {
  if (!freedom.value || amountPrivacyEnabled.value) return { percentage: 0, success: false };
  return {
    percentage: Math.min(100, freedom.value.ratio),
    success: freedom.value.ratio >= 100,
  };
});

function goBudget() {
  void router.push({ name: "budget" });
}

function goAccounts() {
  void router.push({ name: "accounts" });
}

function goTransactions() {
  void router.push({ name: "transactions" });
}

const {
  data: scheduledSummary,
  loading: scheduledLoading,
  error: scheduledError,
  refresh: refreshScheduled,
} = useScheduledSummary();

const {
  data: savingsAggregate,
  loading: savingsLoading,
  error: savingsError,
  refresh: refreshSavings,
} = useSavingsGoalAggregate();

const featureToggleStore = useFeatureToggleStore();
const savingsCardVisible = computed(() => !featureToggleStore.isFeatureClosed("savingsGoals"));

const scheduledCurrency = computed(() =>
  scheduledSummary.value ? reference.getCurrency(scheduledSummary.value.nativeCurrency) : undefined,
);

const scheduledKindLabel = computed(() => ({
  subscription: t("dashboard.scheduledReminders.kindSubscription"),
  installment: t("dashboard.scheduledReminders.kindInstallment"),
  scheduled_transfer: t("dashboard.scheduledReminders.kindScheduledTransfer"),
}));

const savingsCurrency = computed(() =>
  savingsAggregate.value?.nativeCurrency
    ? reference.getCurrency(savingsAggregate.value.nativeCurrency)
    : amountCurrency.value,
);

const savingsPercent = computed(() => {
  const aggregate = savingsAggregate.value;
  if (!aggregate || aggregate.targetCents <= 0) return 0;
  return Math.round((aggregate.savedCents / aggregate.targetCents) * 1000) / 10;
});

const savingsProgressPercentage = computed(() =>
  amountPrivacyEnabled.value ? 0 : Math.max(0, Math.min(100, savingsPercent.value)),
);

function goScheduled() {
  void router.push({ name: "scheduled" });
}

const scheduledTabByKind: Record<string, string> = {
  subscription: "subscriptions",
  installment: "installments",
  scheduled_transfer: "transfers",
};

function goScheduledPlan(planId: string, kind: string) {
  void router.push({
    name: "scheduled",
    query: { focus: planId, tab: scheduledTabByKind[kind] ?? "subscriptions" },
  });
}

const hasActiveSubscriptions = computed(
  () => scheduledSummary.value?.breakdown.some((entry) => entry.kind === "subscription") ?? false,
);

function goSavingsGoals() {
  void router.push({ name: "savingsGoals" });
}

function goMonthlyTransactions() {
  void router.push({
    name: "transactions",
    query: { dateFrom: currentMonthRange.value.dateFrom, dateTo: currentMonthRange.value.dateTo },
  });
}

function goInvestments() {
  void router.push({ name: "investments" });
}

const isEmptyLedger = ref(false);
const emptyLedgerResolved = ref(false);
const showDashboardContent = computed(() => emptyLedgerResolved.value && !isEmptyLedger.value);

async function refreshEmptyLedger(): Promise<void> {
  try {
    const [accounts, range] = await Promise.all([api.listAccounts(), api.reportDateRange()]);
    isEmptyLedger.value = (accounts?.length ?? 0) === 0 && range?.min_date == null;
  } catch {
    isEmptyLedger.value = false;
  } finally {
    emptyLedgerResolved.value = true;
  }
}

const monthlyRunner = useLoadable(async () => {
  const { monthKey, from, to } = currentMonthRange.value;
  const monthly = await api.monthlySummary({ from, to });
  return { month: monthly.find((m) => m.month === monthKey) ?? null };
});

const monthlyLoaded = ref(false);

async function refreshMonthly() {
  const result = await monthlyRunner.run();
  if (result !== null) {
    currentMonth.value = result.month;
    monthlyLoaded.value = true;
  }
}

const { intent, seq, open: openModal, close: closeModal } = useTransactionModalState();

const createKinds = computed(() => availableCreateKinds());

function createKindLabel(kind: CreateFormKind): string {
  return isLendingEntryKind(kind)
    ? t(`transactions.lending.${kind}`)
    : t(`transactions.kind.${kind}`);
}

const createKindOptions = computed<DropdownOption[]>(() => [
  ...createKinds.value.map((k) => ({ label: createKindLabel(k), key: k })),
  { type: "divider", key: "quick-entry-lending-divider" },
  ...LENDING_CREATE_DIRECTIONS.map((d) => ({ label: createKindLabel(d), key: d })),
]);

const createTitle = computed(() => {
  const current = intent.value;
  return current?.type === "create"
    ? t("transactions.create.titleWithKind", { kind: createKindLabel(current.kind) })
    : t("transactions.create.title");
});

const createPreset = computed(() =>
  intent.value?.type === "create" ? (intent.value.preset ?? null) : null,
);

function openCreate(k: CreateFormKind) {
  void openModal({ type: "create", kind: k });
}

async function refreshAllDashboardData() {
  await Promise.all([
    refreshOverview(),
    refreshMonthly(),
    refreshPrevMonth(),
    refreshSheet(),
    refreshTrend(),
    refreshBudget(),
    refreshFreedom(),
    refreshPortfolio(),
    refreshScheduled(),
    refreshSavings(),
    refreshEmptyLedger(),
  ]);
}

async function onQuickEntryCreated() {
  closeModal();
  await refreshAllDashboardData();
}

onMounted(() => {
  void refreshMonthly();
  void refreshPrevMonth();
  void refreshEmptyLedger();
});
</script>

<template>
  <NSpace vertical :size="16" style="max-width: 1200px">
    <NSkeleton
      v-if="!emptyLedgerResolved"
      text
      :repeat="3"
      data-testid="dashboard-empty-ledger-skeleton"
    />
    <NCard
      v-if="emptyLedgerResolved && isEmptyLedger"
      size="small"
      data-testid="empty-ledger-guide"
    >
      <NSpace vertical :size="12">
        <NText strong>{{ t("dashboard.emptyGuide.title") }}</NText>
        <NText depth="3">{{ t("dashboard.emptyGuide.hint") }}</NText>
        <NSpace :size="12">
          <NButton type="primary" data-testid="empty-guide-create-account" @click="goAccounts">
            {{ t("dashboard.emptyGuide.createAccount") }}
          </NButton>
          <NButton data-testid="empty-guide-create-transaction" @click="goTransactions">
            {{ t("dashboard.emptyGuide.createTransaction") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NCard>
    <NSpace v-if="showDashboardContent" justify="end">
      <NButtonGroup>
        <NButton
          type="primary"
          style="min-height: 48px"
          data-testid="dashboard-quick-entry"
          @click="openCreate('expense')"
        >
          {{ t("dashboard.quickEntry.label") }}
        </NButton>
        <AppDropdown
          trigger="click"
          :options="createKindOptions"
          @select="(k: string | number) => openCreate(k as CreateFormKind)"
        >
          <NButton
            type="primary"
            style="min-height: 48px"
            :aria-label="t('transactions.create.moreTypes')"
            data-testid="dashboard-quick-entry-more"
          >
            <NIcon><ChevronDown /></NIcon>
          </NButton>
        </AppDropdown>
      </NButtonGroup>
    </NSpace>
    <!-- 总览两卡同排（桌面档与平板竖屏 2 列、手机档单列）：两张都是「一句话数字」卡，
         全幅铺满 1150px 时数字之间空出大片死白；同排后读出顺序不变
         （净资产 → 本月收支 → 投资 → 自由度），且两卡同底边。 -->
    <NGrid v-if="showDashboardContent" :cols="isPhoneTier ? 1 : 2" :x-gap="16" :y-gap="16">
      <NGridItem>
        <NCard size="small" style="height: 100%" data-testid="net-worth-card">
          <template #header>
            <NSpace align="center" :size="4" :wrap="false">
              <NText depth="3" style="font-size: 12px">{{ t("dashboard.netWorth.label") }}</NText>
              <InfoTip :text="t('dashboard.netWorth.tooltip')">
                <template #default="{ isTouch }">
                  <NButton
                    text
                    :class="isTouch ? 'touch-hit-area' : undefined"
                    :style="isTouch ? { '--touch-hit-inset': '-10px -10px' } : undefined"
                    :aria-label="t('dashboard.netWorth.tooltipAria')"
                    data-testid="net-worth-info"
                  >
                    <NIcon :size="14" color="var(--n-title-text-color, #999)">
                      <InformationCircleOutline />
                    </NIcon>
                  </NButton>
                </template>
              </InfoTip>
            </NSpace>
          </template>
          <template #header-extra>
            <NButton
              size="small"
              text
              type="primary"
              :class="isTouchInput ? 'touch-hit-area' : undefined"
              :style="isTouchInput ? { '--touch-hit-inset': '-10px -10px' } : undefined"
              data-testid="net-worth-view-accounts"
              @click="goAccounts"
            >
              {{ t("dashboard.drill.viewAccounts") }}
            </NButton>
          </template>
          <NSpin :show="loading || sheetLoading">
            <NSkeleton
              v-if="loading && !overview"
              text
              :repeat="2"
              data-testid="net-worth-skeleton"
            />
            <NSpace vertical :size="8">
              <template v-if="overview">
                <NText strong class="tabular-nums" style="font-size: 28px">
                  {{
                    formatAmount(
                      overview.net_worth_cents,
                      reference.getCurrency(overview.native_currency),
                    )
                  }}
                </NText>
              </template>
              <div
                v-if="sheet"
                data-testid="net-worth-composition"
                :style="{ display: 'flex', gap: '32px', flexWrap: 'wrap' }"
              >
                <NSpace vertical :size="0">
                  <NText depth="3" style="font-size: 12px">{{
                    t("dashboard.netWorthCard.totalAssets")
                  }}</NText>
                  <NText
                    strong
                    class="tabular-nums"
                    style="font-size: 20px"
                    data-testid="net-worth-total-assets"
                  >
                    {{
                      formatAmount(
                        sheet.total_assets_cents,
                        reference.getCurrency(sheet.native_currency),
                      )
                    }}
                  </NText>
                </NSpace>
                <NSpace vertical :size="0">
                  <NText depth="3" style="font-size: 12px">{{
                    t("dashboard.netWorthCard.totalLiabilities")
                  }}</NText>
                  <NText
                    strong
                    class="tabular-nums"
                    style="font-size: 20px"
                    data-testid="net-worth-total-liabilities"
                  >
                    {{
                      formatAmount(
                        sheet.total_liabilities_cents,
                        reference.getCurrency(sheet.native_currency),
                      )
                    }}
                  </NText>
                </NSpace>
              </div>
              <NAlert v-if="sheetError" type="warning" :bordered="false">
                <NSpace align="center" :size="8">
                  <span>{{ sheetError }}</span>
                  <NButton
                    size="tiny"
                    quaternary
                    type="warning"
                    data-testid="net-worth-sheet-retry"
                    @click="refreshSheet"
                  >
                    {{ t("common.retry") }}
                  </NButton>
                </NSpace>
              </NAlert>
              <NetWorthMiniTrend
                v-if="!sheetError"
                :report="trend"
                :loading="trendLoading"
                :error="trendError"
                @retry="refreshTrend"
              />

              <NAlert v-if="error" type="warning" :bordered="false">
                <NSpace align="center" :size="8">
                  <span>{{ error }}</span>
                  <NButton size="tiny" quaternary type="warning" @click="refreshOverview">
                    {{ t("common.retry") }}
                  </NButton>
                </NSpace>
              </NAlert>
            </NSpace>
          </NSpin>
        </NCard>
      </NGridItem>

      <NGridItem>
        <!-- 本月收支卡（issue #144）：紧随净资产之后，先看本月现金流再看投资/预算。
         栅格按窗口分级分档（issue #847）：移动档单列（三格纵排，窄屏不横向挤压），
         桌面档保持三列；断点口径接窗口分级 composable，naive 自带断点不用
         （responsive="screen" 在纯数字 cols 下本就惰性，已随本次移除）。 -->
        <NCard size="small" style="height: 100%">
          <template #header>
            <NSpace align="center" :size="4" :wrap="false">
              <span>{{ monthlyTitle }}</span>
              <InfoTip
                :text="t('dashboard.monthly.noteTip')"
                :aria-label="t('dashboard.monthly.noteTipAria')"
                test-id="monthly"
              />
            </NSpace>
          </template>
          <template #header-extra>
            <NButton
              size="small"
              text
              type="primary"
              :class="isTouchInput ? 'touch-hit-area' : undefined"
              :style="isTouchInput ? { '--touch-hit-inset': '-10px -10px' } : undefined"
              data-testid="monthly-view-transactions"
              @click="goMonthlyTransactions"
            >
              {{ t("dashboard.drill.viewTransactions") }}
            </NButton>
          </template>
          <NSpin :show="monthlyRunner.loading.value">
            <NSkeleton
              v-if="monthlyRunner.loading.value && !monthlyLoaded"
              text
              :repeat="3"
              data-testid="monthly-skeleton"
            />
            <NAlert
              v-if="monthlyRunner.error.value"
              type="warning"
              :bordered="false"
              style="margin-bottom: 12px"
            >
              <NSpace align="center" :size="8">
                <span>{{ monthlyRunner.error.value }}</span>
                <NButton size="tiny" quaternary type="warning" @click="refreshMonthly">
                  {{ t("common.retry") }}
                </NButton>
              </NSpace>
            </NAlert>
            <NGrid :cols="isMobileTier ? 1 : 3" :x-gap="16" :y-gap="12">
              <NGridItem>
                <NSpace vertical :size="4">
                  <NText depth="3" style="font-size: 12px">{{
                    t("dashboard.monthly.income")
                  }}</NText>
                  <NText
                    strong
                    class="tabular-nums"
                    style="font-size: 20px"
                    data-testid="monthly-income-value"
                  >
                    {{ monthlyLoaded ? formatAmount(netIncomeCents, amountCurrency) : "—" }}
                  </NText>
                  <NText
                    v-if="showMonthlyPrev"
                    depth="3"
                    class="tabular-nums"
                    style="font-size: 12px"
                    data-testid="monthly-income-vs-prev"
                  >
                    {{
                      t("dashboard.monthlyPrev.vsPrevMonth", {
                        amount: formatAmount(incomeDeltaCents, amountCurrency),
                      })
                    }}
                  </NText>
                </NSpace>
              </NGridItem>
              <NGridItem>
                <NSpace vertical :size="4">
                  <NText depth="3" style="font-size: 12px">{{
                    t("dashboard.monthly.netExpense")
                  }}</NText>
                  <NText
                    strong
                    class="tabular-nums"
                    style="font-size: 20px"
                    data-testid="monthly-net-expense-value"
                  >
                    {{ monthlyLoaded ? formatAmount(netExpenseCents, amountCurrency) : "—" }}
                  </NText>
                  <NText
                    v-if="showMonthlyPrev"
                    depth="3"
                    class="tabular-nums"
                    style="font-size: 12px"
                    data-testid="monthly-net-expense-vs-prev"
                  >
                    {{
                      t("dashboard.monthlyPrev.vsPrevMonth", {
                        amount: formatAmount(netExpenseDeltaCents, amountCurrency),
                      })
                    }}
                  </NText>
                </NSpace>
              </NGridItem>
              <NGridItem>
                <NSpace vertical :size="4">
                  <NText depth="3" style="font-size: 12px">{{ t("dashboard.monthly.net") }}</NText>
                  <NText
                    strong
                    class="tabular-nums"
                    style="font-size: 20px; font-weight: 700"
                    data-testid="monthly-net-value"
                  >
                    {{ monthlyLoaded ? formatAmount(balanceCents, amountCurrency) : "—" }}
                  </NText>
                  <NText
                    v-if="showMonthlyPrev"
                    depth="3"
                    class="tabular-nums"
                    style="font-size: 12px"
                    data-testid="monthly-net-vs-prev"
                  >
                    {{
                      t("dashboard.monthlyPrev.vsPrevMonth", {
                        amount: formatAmount(balanceDeltaCents, amountCurrency),
                      })
                    }}
                  </NText>
                </NSpace>
              </NGridItem>
            </NGrid>
          </NSpin>
        </NCard>
      </NGridItem>
    </NGrid>

    <!-- 投资概览卡（issue #145）：始终展示，无持仓时空态占位 -->
    <NCard v-if="showDashboardContent" size="small" data-testid="investment-overview-card">
      <template #header>
        <span>{{ t("dashboard.investment.title") }}</span>
      </template>
      <template #header-extra>
        <NButton
          size="small"
          text
          type="primary"
          :class="isTouchInput ? 'touch-hit-area' : undefined"
          :style="isTouchInput ? { '--touch-hit-inset': '-10px -10px' } : undefined"
          data-testid="investment-view-investments"
          @click="goInvestments"
        >
          {{ t("dashboard.drill.viewInvestments") }}
        </NButton>
      </template>
      <!-- 投资概览卡栅格按窗口分级分档（issue #847，#2390 平板竖屏恢复三列）：手机档单列，桌面档保持既有
           三列；累计收益卡（issue #1077）与前两格同排。列数用纯数字——NGrid 默认
           responsive="self" 只认数字前缀，具名断点（s:）永不命中会静默退成 1 列
           （三格竖排），断点口径统一接窗口分级常量、不自立断点。 -->
      <!-- 三卡形态与口径归 PortfolioStatsCards（与持仓页签合计区同一组件，issue #902/#1077） -->
      <NSpin :show="portfolioLoading">
        <NSkeleton
          v-if="portfolioLoading && holdingRows.length === 0"
          text
          :repeat="3"
          data-testid="investment-skeleton"
        />
        <NAlert v-if="portfolioError" type="warning" :bordered="false" style="margin-bottom: 12px">
          <NSpace align="center" :size="8">
            <span>{{ portfolioError }}</span>
            <NButton size="tiny" quaternary type="warning" @click="refreshPortfolio">
              {{ t("common.retry") }}
            </NButton>
          </NSpace>
        </NAlert>
        <NText
          v-if="instrumentMappingTruncated"
          depth="3"
          style="font-size: 12px; display: block; margin-bottom: 8px"
          data-testid="dashboard-investment-mapping-truncated"
        >
          {{ t("dashboard.investment.mappingTruncated") }}
        </NText>
        <PortfolioStatsCards
          v-if="holdingRows.length > 0"
          test-id-prefix="dashboard-total-"
          scope="wholeLedger"
          :market-value="statCards.marketValue"
          :unrealized-pnl="statCards.unrealizedPnl"
          :cumulative-pnl="cumulativePnl"
          :native-currency="nativeCurrency"
          :retry="refreshPortfolio"
        />
        <NEmpty
          v-else-if="!portfolioLoading && !portfolioError"
          :description="t('dashboard.investment.empty')"
        />
      </NSpin>
    </NCard>

    <!-- 本年度预算卡（issue #1948 的年度汇总口径在首页的聚合入口）：回答「今年预算还够不够」。
         文本与口径直接用预算页年度汇总卡的同一组词条（budget.summary.*，同一命令、同一年化口径），
         数字必然与预算页一致；首页只做一眼可见，不重算。
         与 #1950「概览只呈现聚合全貌」的边界：这里展示的是全账本年度总量（年度预算总额 + 本年已支），
         不是逐分类预算明细，不把明细聚合搬回首屏。 -->
    <NGrid v-if="showDashboardContent" :cols="isPhoneTier ? 1 : 2" :x-gap="16" :y-gap="16">
      <NGridItem>
        <NCard size="small" style="height: 100%" data-testid="dashboard-budget-card">
          <template #header>
            <span>{{ budgetTitle }}</span>
          </template>
          <template #header-extra>
            <NSpace align="center" :size="8">
              <NTag
                v-if="
                  budgetSummary &&
                  budgetSummary.annual_budget_total_cents > 0 &&
                  !amountPrivacyEnabled
                "
                :type="budgetSummary.over_budget ? 'error' : 'success'"
                size="small"
                data-testid="dashboard-budget-stage"
              >
                {{
                  budgetSummary.over_budget ? t("budget.summary.over") : t("budget.summary.normal")
                }}
              </NTag>
              <NButton
                size="small"
                text
                type="primary"
                :class="isTouchInput ? 'touch-hit-area' : undefined"
                :style="isTouchInput ? { '--touch-hit-inset': '-10px -10px' } : undefined"
                data-testid="dashboard-budget-link"
                @click="goBudget"
              >
                {{ t("dashboard.drill.viewBudget") }}
              </NButton>
            </NSpace>
          </template>
          <NSpin :show="budgetLoading">
            <NSkeleton
              v-if="budgetLoading && !budgetSummary"
              text
              :repeat="3"
              data-testid="dashboard-budget-skeleton"
            />
            <!-- 取数失败：卡内警告 + 重试（财务自由度卡同款兜底），不给半截数字 -->
            <NAlert v-if="budgetError" type="warning" :bordered="false">
              <NSpace align="center" :size="8">
                <span>{{ budgetError }}</span>
                <NButton size="tiny" quaternary type="warning" @click="refreshBudget">
                  {{ t("common.retry") }}
                </NButton>
              </NSpace>
            </NAlert>
            <NEmpty
              v-if="budgetIsZero && !budgetLoading"
              :description="t('dashboard.budgetGuide.hint')"
              data-testid="dashboard-budget-empty"
            >
              <template #extra>
                <NButton
                  size="small"
                  type="primary"
                  data-testid="dashboard-budget-empty-setup"
                  @click="goBudget"
                >
                  {{ t("dashboard.freedom.goSetupBudget") }}
                </NButton>
              </template>
            </NEmpty>
            <template v-else-if="budgetSummary">
              <div
                data-testid="dashboard-budget-numbers"
                :style="{
                  display: 'flex',
                  alignItems: 'flex-end',
                  justifyContent: 'flex-start',
                  gap: '32px',
                  flexWrap: 'wrap',
                }"
              >
                <NSpace vertical :size="0">
                  <NText depth="3" style="font-size: 12px">{{
                    t("budget.summary.annualTotal")
                  }}</NText>
                  <NText
                    strong
                    class="tabular-nums"
                    style="font-size: 20px"
                    data-testid="dashboard-budget-total"
                  >
                    {{ formatAmount(budgetSummary.annual_budget_total_cents, amountCurrency) }}
                  </NText>
                </NSpace>
                <NSpace vertical :size="0">
                  <NText depth="3" style="font-size: 12px">{{ t("budget.summary.spent") }}</NText>
                  <NText
                    strong
                    class="tabular-nums"
                    style="font-size: 20px"
                    data-testid="dashboard-budget-spent"
                  >
                    {{ formatAmount(budgetSummary.spent_cents, amountCurrency) }}
                  </NText>
                </NSpace>
              </div>
              <!-- 条体色与自由度卡同一取舍：正常态用强调色（数据），超标才交给错误色 -->
              <div
                :style="{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  marginTop: '16px',
                }"
              >
                <NProgress
                  type="line"
                  :percentage="budgetPercentage"
                  :color="budgetSummary.over_budget ? undefined : freedomBarColor"
                  :status="budgetSummary.over_budget ? 'error' : undefined"
                  :show-indicator="false"
                  style="flex: 1"
                />
                <NText
                  depth="3"
                  class="tabular-nums"
                  style="font-size: 12px"
                  data-testid="dashboard-budget-percentage"
                >
                  {{ formatPercentValue(budgetPercentageRaw) }}
                </NText>
              </div>
              <NText
                v-if="!amountPrivacyEnabled"
                depth="3"
                style="font-size: 12px; display: block; margin-top: 8px"
                data-testid="dashboard-budget-remaining"
              >
                {{
                  budgetSummary.over_budget
                    ? t("budget.summary.overBy", {
                        amount: formatAmount(Math.abs(budgetRemainingCents), amountCurrency),
                      })
                    : t("budget.summary.remaining", {
                        amount: formatAmount(budgetRemainingCents, amountCurrency),
                      })
                }}
              </NText>
              <NText depth="3" style="font-size: 12px; display: block; margin-top: 8px">
                {{ t("budget.summary.note") }}
              </NText>
            </template>
          </NSpin>
        </NCard>
      </NGridItem>
      <NGridItem>
        <NCard size="small" style="height: 100%" data-testid="financial-freedom-card">
          <template #header>
            <NSpace align="center" :size="4" :wrap="false">
              <span>{{ t("dashboard.freedom.title") }}</span>
              <InfoTip
                :lines="freedomInfoLines"
                :aria-label="t('dashboard.freedom.tooltipAria')"
                test-id="financial-freedom"
              />
            </NSpace>
          </template>
          <template #header-extra>
            <NTag
              v-if="
                freedom && freedom.denominator_cents !== 0 && freedomStage && !amountPrivacyEnabled
              "
              :type="freedomStage.type"
              size="small"
              data-testid="financial-freedom-stage"
            >
              {{ freedomStage.label }}
            </NTag>
          </template>
          <NSpin :show="freedomLoading">
            <NSkeleton
              v-if="freedomLoading && !freedom"
              text
              :repeat="3"
              data-testid="financial-freedom-skeleton"
            />
            <NText
              v-if="freedom && freedom.denominator_cents === 0"
              depth="3"
              style="font-size: 12px; display: block"
              data-testid="financial-freedom-zero-hint"
            >
              {{ t("dashboard.freedom.zeroDenominator") }}
            </NText>
            <!-- 缺汇率等报错：卡内警告（沿物品使用成本卡的警告先例）+ 重试
         （重试为本卡按验收新增，先例仅警告无重试；重试即 refresh） -->
            <NAlert
              v-if="freedomError"
              type="warning"
              :bordered="false"
              style="margin-bottom: 12px"
            >
              <NSpace align="center" :size="8">
                <span>{{ freedomError }}</span>
                <NButton size="tiny" quaternary type="warning" @click="refreshFreedom">
                  {{ t("common.retry") }}
                </NButton>
              </NSpace>
            </NAlert>
            <NSpace
              v-if="freedom && freedom.denominator_cents !== 0 && freedomStage"
              vertical
              :size="4"
            >
              <NText
                strong
                class="tabular-nums"
                style="font-size: 28px"
                data-testid="financial-freedom-ratio"
              >
                {{ formatPercentValue(freedom.ratio) }}
              </NText>
              <!-- 进度条用强调色（不挂 status="success"）：达成比例本身就是本卡的数据，
           强调色只落数据；原 success 档是组件库出厂的薄荷绿，与琥珀品牌色
           并存成两个强调色相。达成时刻的确认由右侧阶段标签负责。 -->
              <NProgress
                type="line"
                :percentage="freedomProgress.percentage"
                :color="freedomBarColor"
                :show-indicator="false"
              />
              <NText depth="3" style="font-size: 12px">
                {{
                  t("dashboard.freedom.numeratorLabel", {
                    amount: formatAmount(freedom.numerator_cents, freedomCurrency),
                  })
                }}
                ·
                {{
                  t("dashboard.freedom.denominatorLabel", {
                    amount: formatAmount(freedom.denominator_cents, freedomCurrency),
                  })
                }}
              </NText>
              <NText depth="3" style="font-size: 12px">
                {{ t("dashboard.freedom.coverageYears", { years: freedomCoverageYears }) }}
              </NText>
            </NSpace>
          </NSpin>
        </NCard>
      </NGridItem>
    </NGrid>
    <AppModal
      :show="intent?.type === 'create'"
      :title="createTitle"
      preset="card"
      display-directive="if"
      card-size="md"
      @update:show="
        (show: boolean) => {
          if (!show) closeModal();
        }
      "
    >
      <TransactionForm
        v-if="intent?.type === 'create'"
        :key="seq"
        :kind="intent.kind"
        :preset="createPreset"
        @created="onQuickEntryCreated"
      />
    </AppModal>

    <NGrid v-if="showDashboardContent" :cols="isPhoneTier ? 1 : 2" :x-gap="16" :y-gap="16">
      <NGridItem>
        <NCard size="small" style="height: 100%" data-testid="dashboard-scheduled-card">
          <template #header>
            <span>{{ t("dashboard.scheduledReminders.title") }}</span>
          </template>
          <template #header-extra>
            <NButton
              size="small"
              text
              type="primary"
              :class="isTouchInput ? 'touch-hit-area' : undefined"
              :style="isTouchInput ? { '--touch-hit-inset': '-10px -10px' } : undefined"
              data-testid="dashboard-scheduled-link"
              @click="goScheduled"
            >
              {{ t("dashboard.scheduledReminders.viewPlans") }}
            </NButton>
          </template>
          <NSpin :show="scheduledLoading">
            <NSkeleton
              v-if="scheduledLoading && !scheduledSummary"
              text
              :repeat="3"
              data-testid="dashboard-scheduled-skeleton"
            />
            <NAlert v-if="scheduledError" type="warning" :bordered="false">
              <NSpace align="center" :size="8">
                <span>{{ scheduledError }}</span>
                <NButton size="tiny" quaternary type="warning" @click="refreshScheduled">
                  {{ t("common.retry") }}
                </NButton>
              </NSpace>
            </NAlert>
            <NSpace
              v-else-if="scheduledSummary && scheduledSummary.activeCount > 0"
              vertical
              :size="4"
              style="min-height: 96px"
            >
              <NSpace align="center" :size="8">
                <NText depth="3" style="font-size: 12px">
                  {{
                    t("dashboard.scheduledReminders.activeCount", {
                      count: scheduledSummary.activeCount,
                    })
                  }}
                </NText>
                <NTag
                  v-if="scheduledSummary.failedCount > 0"
                  type="error"
                  size="small"
                  :bordered="false"
                  data-testid="dashboard-scheduled-failed-badge"
                >
                  {{
                    t("dashboard.scheduledReminders.failedCount", {
                      count: scheduledSummary.failedCount,
                    })
                  }}
                </NTag>
              </NSpace>
              <template v-if="hasActiveSubscriptions">
                <NText depth="3" style="font-size: 12px">
                  {{ t("dashboard.scheduledReminders.projectedMonth") }}
                </NText>
                <NText
                  strong
                  class="tabular-nums"
                  style="font-size: 20px"
                  data-testid="dashboard-scheduled-projected"
                >
                  {{ formatAmount(scheduledSummary.projectedMonthCents, scheduledCurrency) }}
                </NText>
              </template>
              <NText depth="3" class="tabular-nums" style="font-size: 12px">
                <span data-testid="dashboard-scheduled-this-month">
                  {{ t("dashboard.scheduledReminders.thisMonth") }}
                  {{ formatAmount(scheduledSummary.thisMonthCents, scheduledCurrency) }}
                </span>
                <template v-if="scheduledSummary.breakdown.length > 0">
                  ·
                  <template v-for="(entry, idx) in scheduledSummary.breakdown" :key="entry.kind">
                    <template v-if="idx > 0"> · </template>
                    <span data-testid="dashboard-scheduled-breakdown">
                      {{ scheduledKindLabel[entry.kind] }} {{ entry.count }}
                    </span>
                  </template>
                </template>
              </NText>
              <NText depth="3" style="font-size: 12px">
                {{ t("dashboard.scheduledReminders.upcomingTitle") }}
              </NText>
              <template v-if="scheduledSummary.upcoming.length > 0">
                <button
                  v-for="occ in scheduledSummary.upcoming.slice(0, 3)"
                  :key="`${occ.planId}-${occ.date}`"
                  type="button"
                  class="underline-link tabular-nums scheduled-upcoming-item"
                  :style="{ fontSize: '12px', display: 'block', textAlign: 'start' }"
                  :data-overdue="occ.overdueDays > 0 ? 'true' : undefined"
                  data-testid="dashboard-scheduled-upcoming"
                  @click="goScheduledPlan(occ.planId, occ.kind)"
                >
                  <NText
                    :type="occ.overdueDays > 0 ? 'error' : undefined"
                    :depth="occ.overdueDays > 0 ? undefined : 3"
                    style="font-size: 12px"
                  >
                    {{ occ.date }} · {{ occ.note ?? scheduledKindLabel[occ.kind] }}
                    {{ formatAmount(occ.amountCents, reference.getCurrency(occ.currencyCode)) }}
                    <template v-if="occ.overdueDays > 0">
                      · {{ t("scheduled.list.overdueDays", { n: occ.overdueDays }) }}
                    </template>
                  </NText>
                </button>
              </template>
              <NText
                v-else
                depth="3"
                style="font-size: 12px; display: block"
                data-testid="dashboard-scheduled-upcoming-empty"
              >
                {{ t("dashboard.scheduledReminders.upcomingEmpty") }}
              </NText>
            </NSpace>
            <NEmpty
              v-else-if="!scheduledLoading && !scheduledError"
              :description="t('dashboard.scheduledReminders.empty')"
            />
          </NSpin>
        </NCard>
      </NGridItem>
      <NGridItem v-if="savingsCardVisible">
        <NCard size="small" style="height: 100%" data-testid="dashboard-savings-goals-card">
          <template #header>
            <span>{{ t("dashboard.savingsSummary.title") }}</span>
          </template>
          <template #header-extra>
            <NButton
              size="small"
              text
              type="primary"
              :class="isTouchInput ? 'touch-hit-area' : undefined"
              :style="isTouchInput ? { '--touch-hit-inset': '-10px -10px' } : undefined"
              data-testid="dashboard-savings-goals-link"
              @click="goSavingsGoals"
            >
              {{ t("dashboard.savingsSummary.viewGoals") }}
            </NButton>
          </template>
          <NSpin :show="savingsLoading">
            <NSkeleton
              v-if="savingsLoading && !savingsAggregate"
              text
              :repeat="3"
              data-testid="dashboard-savings-goals-skeleton"
            />
            <NAlert v-if="savingsError" type="warning" :bordered="false">
              <NSpace align="center" :size="8">
                <span>{{ savingsError }}</span>
                <NButton size="tiny" quaternary type="warning" @click="refreshSavings">
                  {{ t("common.retry") }}
                </NButton>
              </NSpace>
            </NAlert>
            <NSpace
              v-else-if="savingsAggregate && savingsAggregate.activeCount > 0"
              vertical
              :size="4"
              style="min-height: 96px"
            >
              <NText depth="3" style="font-size: 12px">
                {{
                  t("dashboard.savingsSummary.activeCount", {
                    count: savingsAggregate.activeCount,
                  })
                }}
              </NText>
              <NText
                strong
                class="tabular-nums"
                style="font-size: 20px"
                data-testid="dashboard-savings-percent"
              >
                {{ formatPercentValue(savingsPercent) }}
              </NText>
              <NProgress
                type="line"
                :percentage="savingsProgressPercentage"
                :color="freedomBarColor"
                :show-indicator="false"
              />
              <NText depth="3" class="tabular-nums" style="font-size: 12px">
                <span data-testid="dashboard-savings-saved">
                  {{ t("dashboard.savingsSummary.saved") }}
                  {{ formatAmount(savingsAggregate.savedCents, savingsCurrency) }}
                </span>
                ·
                <span data-testid="dashboard-savings-target">
                  {{ t("dashboard.savingsSummary.target") }}
                  {{ formatAmount(savingsAggregate.targetCents, savingsCurrency) }}
                </span>
              </NText>
            </NSpace>
            <NEmpty
              v-else-if="!savingsLoading && !savingsError"
              :description="t('dashboard.savingsSummary.empty')"
            />
          </NSpin>
        </NCard>
      </NGridItem>
    </NGrid>
  </NSpace>
</template>

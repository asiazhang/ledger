<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { NAlert, NButton, NCard, NIcon, NProgress, NSpace, NSpin, NTag, NText } from "naive-ui";
import {
  CalculatorOutline,
  CalendarOutline,
  CheckmarkCircleOutline,
  GitBranchOutline,
  LinkOutline,
  ShieldCheckmarkOutline,
  SparklesOutline,
  SwapHorizontalOutline,
  WalletOutline,
} from "@vicons/ionicons5";
import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import { useWindowTier } from "@ledger/window-tier";
import { useLoansStore } from "@/loan/loans";
import { useReferenceStore } from "@/stores/reference";
import LoanCreateModal from "@/loan/LoanCreateModal.vue";
import LoanMethodologyModal from "@/loan/LoanMethodologyModal.vue";
import InfoTip from "@/components/InfoTip.vue";
import { useFocusParam } from "@/composables/useFocusParam";
import {
  formatRatePercent,
  loanCurrency,
  loanCurrencyCode,
  repaymentProgressPercent,
} from "@/loan/loan-format";
import {
  capabilityTagRow,
  emptyActions,
  emptyCard,
  emptyCardsDesktop,
  emptyCardsMobile,
  emptyCardTitle,
  emptyFooterNote,
  emptyGuideContainer,
  emptyHero,
  emptyItemHint,
  emptyItemList,
  emptyItemRow,
  emptyItemText,
  emptySubtitle,
  emptyTitle,
  noticeText,
} from "@/loan/loan-guide.css";
import type { LoanSummary } from "@ledger/types";
import {
  cardPrimaryRow,
  loanMeta,
  loanName,
  metricBlock,
  metricLabel,
  metricValue,
  pageTitle,
  progressBlock,
  progressHeader,
  sectionTitle,
  summaryGrid,
  summaryLabel,
  summaryValue,
} from "./LoansView.css.ts";

const store = useLoansStore();
const reference = useReferenceStore();
const route = useRoute();
const router = useRouter();
const windowTier = useWindowTier();
const isMobile = computed(() => windowTier.value === "mobile");

const showCreate = ref(false);
const showMethodology = ref(false);

const focusParam = useFocusParam({
  query: () => route?.query ?? {},
  onFocus: (entityId) => {
    void router?.replace({ name: "loanDetail", params: { id: entityId } });
  },
});

const activeLoans = computed(() => store.loans.filter((row) => row.loan.status === "active"));
const paidOffLoans = computed(() => store.loans.filter((row) => row.loan.status === "paid_off"));

const capabilityTags = computed(() => [
  t("loans.empty.capabilities.bankBasis"),
  t("loans.empty.capabilities.splitPrincipalInterest"),
  t("loans.empty.capabilities.rateAndPrepay"),
  t("loans.empty.capabilities.reconcileRepair"),
]);

const prepareItems = computed(() => [
  {
    title: t("loans.empty.prepare.principal"),
    hint: t("loans.empty.prepare.principalHint"),
    required: true,
    icon: WalletOutline,
  },
  {
    title: t("loans.empty.prepare.rateAndMethod"),
    hint: t("loans.empty.prepare.rateAndMethodHint"),
    required: true,
    icon: CalculatorOutline,
  },
  {
    title: t("loans.empty.prepare.schedule"),
    hint: t("loans.empty.prepare.scheduleHint"),
    required: true,
    icon: CalendarOutline,
  },
  {
    title: t("loans.empty.prepare.existingDebt"),
    hint: t("loans.empty.prepare.existingDebtHint"),
    required: false,
    icon: LinkOutline,
  },
]);

const autoItems = computed(() => [
  {
    key: "dualLeg",
    text: t("loans.empty.auto.dualLeg"),
    icon: SwapHorizontalOutline,
  },
  {
    key: "balanceTrack",
    text: t("loans.empty.auto.balanceTrack"),
    icon: CheckmarkCircleOutline,
  },
  {
    key: "futureOnly",
    text: t("loans.empty.auto.futureOnly"),
    icon: GitBranchOutline,
  },
  {
    key: "reconcile",
    text: t("loans.empty.auto.reconcile"),
    icon: ShieldCheckmarkOutline,
  },
]);

const activeCurrencies = computed(() => {
  const codes = new Set<string>();
  for (const row of activeLoans.value) {
    codes.add(loanCurrencyCode(reference, row.loan) ?? "");
  }
  return codes;
});

const isSingleActiveCurrency = computed(() => activeCurrencies.value.size <= 1);

const singleActiveCurrency = computed(() => {
  if (!isSingleActiveCurrency.value || activeLoans.value.length === 0) return undefined;
  return loanCurrency(reference, activeLoans.value[0].loan);
});

const totalRemainingCents = computed(() =>
  activeLoans.value.reduce((sum, row) => sum + row.remaining_principal_cents, 0),
);

const totalNextPaymentCents = computed(() =>
  activeLoans.value.reduce((sum, row) => sum + (row.next_planned_payment_cents ?? 0), 0),
);

function rowCurrency(row: LoanSummary) {
  return loanCurrency(reference, row.loan);
}

function methodLabel(row: LoanSummary): string {
  return t(`loans.method.${row.loan.repayment_method}`);
}

function progressPercent(row: LoanSummary): number {
  return repaymentProgressPercent(row.loan.initial_principal_cents, row.remaining_principal_cents);
}

function repaidPrincipalCents(row: LoanSummary): number {
  return Math.max(0, row.loan.initial_principal_cents - row.remaining_principal_cents);
}

function openDetail(row: LoanSummary): void {
  void router.push({ name: "loanDetail", params: { id: row.loan.id } });
}

function onCreated(loanId: string): void {
  void router.push({ name: "loanDetail", params: { id: loanId } });
}

onMounted(() => {
  void store.refresh().then(() => focusParam.consume());
});
</script>

<template>
  <NSpace vertical size="large">
    <NSpace align="center" justify="space-between" :wrap="true">
      <div :class="pageTitle">{{ t("loans.listTitle") }}</div>
      <NSpace v-if="store.loans.length > 0" :size="8" align="center">
        <NButton size="small" data-testid="loan-methodology-btn" @click="showMethodology = true">
          {{ t("loans.actions.howItWorks") }}
        </NButton>
        <NButton
          type="primary"
          size="small"
          data-testid="loan-create-open"
          @click="showCreate = true"
        >
          {{ t("loans.actions.create") }}
        </NButton>
      </NSpace>
    </NSpace>
    <NAlert v-if="store.error" type="error">{{ store.error }}</NAlert>
    <NSpin v-else-if="store.status === 'loading'" />
    <div
      v-else-if="store.loans.length === 0"
      :class="emptyGuideContainer"
      data-testid="loan-empty-guide"
    >
      <div :class="emptyHero">
        <div :class="emptyTitle">
          <NIcon :size="24"><SparklesOutline /></NIcon>
          <span>{{ t("loans.empty.title") }}</span>
        </div>
        <div :class="emptySubtitle">{{ t("loans.empty.subtitle") }}</div>
        <div :class="capabilityTagRow">
          <NTag v-for="tag in capabilityTags" :key="tag" size="small" :bordered="false">
            {{ tag }}
          </NTag>
        </div>
      </div>

      <div :class="isMobile ? emptyCardsMobile : emptyCardsDesktop">
        <div :class="emptyCard" data-testid="loan-empty-prepare">
          <div :class="emptyCardTitle">{{ t("loans.empty.prepareTitle") }}</div>
          <ul :class="emptyItemList">
            <li v-for="item in prepareItems" :key="item.title" :class="emptyItemRow">
              <NIcon :size="18"><component :is="item.icon" /></NIcon>
              <div :class="emptyItemText">
                <NText strong>{{ item.title }}</NText>
                <span v-if="item.hint" :class="emptyItemHint">{{ item.hint }}</span>
              </div>
              <NTag size="small" :bordered="false" :type="item.required ? 'info' : 'default'">
                {{
                  item.required
                    ? t("loans.empty.prepareRequired")
                    : t("loans.empty.prepareOptional")
                }}
              </NTag>
            </li>
          </ul>
          <NText depth="3">{{ t("loans.empty.whereToCheck") }}</NText>
          <div :class="noticeText">{{ t("loans.empty.estimateTip") }}</div>
        </div>

        <div :class="emptyCard" data-testid="loan-empty-auto">
          <div :class="emptyCardTitle">{{ t("loans.empty.autoTitle") }}</div>
          <ul :class="emptyItemList">
            <li v-for="item in autoItems" :key="item.key" :class="emptyItemRow">
              <NIcon :size="18"><component :is="item.icon" /></NIcon>
              <div :class="emptyItemText">
                <NText>{{ item.text }}</NText>
              </div>
            </li>
          </ul>
        </div>
      </div>

      <div :class="emptyActions">
        <NButton
          type="primary"
          :class="isMobile ? 'touch-hit-area' : undefined"
          data-testid="loan-create-open"
          @click="showCreate = true"
        >
          {{ t("loans.empty.startButton") }}
        </NButton>
        <NButton
          :class="isMobile ? 'touch-hit-area' : undefined"
          data-testid="loan-empty-methodology-btn"
          @click="showMethodology = true"
        >
          {{ t("loans.actions.howItWorks") }}
        </NButton>
      </div>

      <div :class="emptyFooterNote" data-testid="loan-empty-footer-note">
        <NText depth="3">{{ t("loans.empty.disclaimer") }}</NText>
        <NText depth="3">{{ t("loans.empty.comboNote") }}</NText>
      </div>
    </div>
    <template v-else>
      <div v-if="activeLoans.length > 0" :class="summaryGrid" data-testid="loan-summary-bar">
        <NCard size="small">
          <NText depth="3" :class="summaryLabel">{{ t("loans.summary.activeCount") }}</NText>
          <div :class="summaryValue">{{ activeLoans.length }}</div>
        </NCard>
        <NCard size="small">
          <NText depth="3" :class="summaryLabel">{{ t("loans.summary.totalRemaining") }}</NText>
          <div :class="summaryValue">
            <template v-if="isSingleActiveCurrency">
              {{ formatAmount(totalRemainingCents, singleActiveCurrency) }}
            </template>
            <NText v-else depth="3" style="font-size: 13px; font-weight: 400">
              {{ t("loans.summary.multiCurrencyHint") }}
            </NText>
          </div>
        </NCard>
        <NCard size="small">
          <NText depth="3" :class="summaryLabel">{{ t("loans.summary.nextPaymentTotal") }}</NText>
          <div :class="summaryValue">
            <template v-if="isSingleActiveCurrency">
              {{ formatAmount(totalNextPaymentCents, singleActiveCurrency) }}
            </template>
            <NText v-else depth="3" style="font-size: 13px; font-weight: 400">
              {{ t("loans.summary.multiCurrencyHint") }}
            </NText>
          </div>
        </NCard>
      </div>
      <NSpace
        v-if="activeLoans.length > 0"
        vertical
        size="medium"
        data-testid="loan-active-section"
      >
        <div :class="sectionTitle">{{ t("loans.activeSection") }}</div>
        <NCard v-for="row in activeLoans" :key="row.loan.id" :size="isMobile ? 'small' : 'medium'">
          <NSpace align="center" justify="space-between" :wrap="true">
            <NSpace align="center" :size="8" :wrap="true">
              <span :class="loanName">{{ row.loan.name }}</span>
              <NTag size="small" type="info" :bordered="false">
                {{ t(`loans.status.${row.loan.status}`) }}
              </NTag>
              <NTag size="small" :bordered="false">{{ methodLabel(row) }}</NTag>
              <NTag
                v-if="row.has_anomaly"
                type="error"
                size="small"
                data-testid="loan-anomaly-badge"
              >
                {{ t("loans.anomalyBadge") }}
              </NTag>
            </NSpace>
            <NButton size="small" @click="openDetail(row)">{{ t("loans.actions.detail") }}</NButton>
          </NSpace>
          <div :class="cardPrimaryRow">
            <div :class="metricBlock">
              <NText depth="3" :class="metricLabel">{{ t("loans.columns.remaining") }}</NText>
              <span :class="metricValue">
                {{ formatAmount(row.remaining_principal_cents, rowCurrency(row)) }}
              </span>
            </div>
            <div v-if="row.next_due_date" :class="metricBlock">
              <NText depth="3" :class="metricLabel">{{ t("loans.columns.nextDue") }}</NText>
              <span :class="metricValue">
                {{ row.next_due_date }}
                <template v-if="row.next_planned_payment_cents !== null">
                  <NText depth="3" style="font-size: 14px; font-weight: 400">
                    ({{ formatAmount(row.next_planned_payment_cents, rowCurrency(row)) }})
                  </NText>
                </template>
              </span>
            </div>
          </div>
          <div :class="progressBlock" data-testid="loan-progress">
            <div :class="progressHeader">
              <NSpace align="center" :size="4">
                <NText depth="3">{{ t("loans.progress.label") }}</NText>
                <InfoTip :text="t('loans.progress.basisHint')" />
              </NSpace>
              <NText depth="3">
                {{
                  t("loans.progress.principalDetail", {
                    paid: formatAmount(repaidPrincipalCents(row), rowCurrency(row)),
                    total: formatAmount(row.loan.initial_principal_cents, rowCurrency(row)),
                  })
                }}
                · {{ progressPercent(row) }}%
              </NText>
            </div>
            <NProgress
              type="line"
              :percentage="progressPercent(row)"
              :show-indicator="false"
              data-testid="loan-progress-bar"
            />
          </div>
          <NSpace :class="loanMeta" :size="16" :wrap="true">
            <NText depth="2">
              {{ t("loans.columns.rate") }}: {{ formatRatePercent(row.current_annual_rate_bps) }}
            </NText>
            <NText depth="2">
              {{ t("loans.columns.paidPrincipal") }}:
              {{ formatAmount(row.paid_principal_cents, rowCurrency(row)) }}
            </NText>
            <NText depth="2">
              {{ t("loans.columns.paidInterest") }}:
              {{ formatAmount(row.paid_interest_cents, rowCurrency(row)) }}
            </NText>
          </NSpace>
        </NCard>
      </NSpace>
      <NSpace
        v-if="paidOffLoans.length > 0"
        vertical
        size="medium"
        data-testid="loan-paid-off-section"
      >
        <div :class="sectionTitle">{{ t("loans.paidOffSection") }}</div>
        <NCard v-for="row in paidOffLoans" :key="row.loan.id" :size="isMobile ? 'small' : 'medium'">
          <NSpace align="center" justify="space-between" :wrap="true">
            <NSpace align="center" :size="8" :wrap="true">
              <span :class="loanName">{{ row.loan.name }}</span>
              <NTag size="small" type="success" :bordered="false">
                {{ t(`loans.status.${row.loan.status}`) }}
              </NTag>
              <NTag size="small" :bordered="false">{{ methodLabel(row) }}</NTag>
              <NTag
                v-if="row.has_anomaly"
                type="error"
                size="small"
                data-testid="loan-anomaly-badge"
              >
                {{ t("loans.anomalyBadge") }}
              </NTag>
            </NSpace>
            <NButton size="small" @click="openDetail(row)">{{ t("loans.actions.detail") }}</NButton>
          </NSpace>
          <div :class="progressBlock" data-testid="loan-progress">
            <div :class="progressHeader">
              <NText depth="3">{{ t("loans.progress.label") }}</NText>
              <NText depth="3">{{ progressPercent(row) }}%</NText>
            </div>
            <NProgress
              type="line"
              :percentage="progressPercent(row)"
              status="success"
              :show-indicator="false"
              data-testid="loan-progress-bar"
            />
          </div>
          <NSpace :class="loanMeta" :size="16" :wrap="true">
            <NText depth="2">
              {{ t("loans.columns.remaining") }}:
              {{ formatAmount(row.remaining_principal_cents, rowCurrency(row)) }}
            </NText>
            <NText depth="2">
              {{ t("loans.columns.paidPrincipal") }}:
              {{ formatAmount(row.paid_principal_cents, rowCurrency(row)) }}
            </NText>
            <NText depth="2">
              {{ t("loans.columns.paidInterest") }}:
              {{ formatAmount(row.paid_interest_cents, rowCurrency(row)) }}
            </NText>
          </NSpace>
        </NCard>
      </NSpace>
    </template>
    <LoanCreateModal v-model:show="showCreate" @created="onCreated" />
    <LoanMethodologyModal v-model:show="showMethodology" />
  </NSpace>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { NAlert, NButton, NCard, NEmpty, NSpace, NSpin, NTag } from "naive-ui";
import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import { useLoansStore } from "@/loan/loans";
import LoanCreateModal from "@/loan/LoanCreateModal.vue";
import { useFocusParam } from "@/composables/useFocusParam";
import type { LoanSummary } from "@ledger/types";
import { loanMeta, loanName, pageTitle, sectionTitle } from "./LoansView.css.ts";

const store = useLoansStore();
const route = useRoute();
const router = useRouter();

const showCreate = ref(false);

const focusParam = useFocusParam({
  query: () => route?.query ?? {},
  onFocus: (entityId) => {
    void router?.replace({ name: "loanDetail", params: { id: entityId } });
  },
});

const activeLoans = computed(() => store.loans.filter((row) => row.loan.status === "active"));
const paidOffLoans = computed(() => store.loans.filter((row) => row.loan.status === "paid_off"));

function methodLabel(row: LoanSummary): string {
  return t(`loans.method.${row.loan.repayment_method}`);
}

function rateLabel(row: LoanSummary): string {
  return `${(row.current_annual_rate_bps / 100).toFixed(2)}%`;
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
    <NSpace align="center" justify="space-between">
      <div :class="pageTitle">{{ t("loans.listTitle") }}</div>
      <NButton
        type="primary"
        size="small"
        data-testid="loan-create-open"
        @click="showCreate = true"
      >
        {{ t("loans.actions.create") }}
      </NButton>
    </NSpace>
    <NAlert v-if="store.error" type="error">{{ store.error }}</NAlert>
    <NSpin v-else-if="store.status === 'loading'" />
    <NEmpty v-else-if="store.loans.length === 0" :description="t('loans.emptyGuide')" />
    <template v-else>
      <NSpace
        v-if="activeLoans.length > 0"
        vertical
        size="medium"
        data-testid="loan-active-section"
      >
        <div :class="sectionTitle">{{ t("loans.activeSection") }}</div>
        <NCard v-for="row in activeLoans" :key="row.loan.id">
          <NSpace align="center" justify="space-between">
            <NSpace align="center">
              <span :class="loanName">{{ row.loan.name }}</span>
              <NTag size="small">{{ t(`loans.status.${row.loan.status}`) }}</NTag>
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
          <NSpace :class="loanMeta">
            <span>
              {{ t("loans.columns.remaining") }}:
              {{ formatAmount(row.remaining_principal_cents) }}
            </span>
            <span>{{ t("loans.columns.rate") }}: {{ rateLabel(row) }}</span>
            <span>{{ t("loans.columns.method") }}: {{ methodLabel(row) }}</span>
            <span v-if="row.next_due_date">
              {{ t("loans.columns.nextDue") }}: {{ row.next_due_date }}
              <template v-if="row.next_planned_payment_cents !== null">
                ({{ formatAmount(row.next_planned_payment_cents) }})
              </template>
            </span>
            <span>
              {{ t("loans.columns.paidPrincipal") }}: {{ formatAmount(row.paid_principal_cents) }}
            </span>
            <span>
              {{ t("loans.columns.paidInterest") }}: {{ formatAmount(row.paid_interest_cents) }}
            </span>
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
        <NCard v-for="row in paidOffLoans" :key="row.loan.id">
          <NSpace align="center" justify="space-between">
            <NSpace align="center">
              <span :class="loanName">{{ row.loan.name }}</span>
              <NTag size="small">{{ t(`loans.status.${row.loan.status}`) }}</NTag>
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
          <NSpace :class="loanMeta">
            <span>
              {{ t("loans.columns.remaining") }}:
              {{ formatAmount(row.remaining_principal_cents) }}
            </span>
            <span
              >{{ t("loans.columns.paidPrincipal") }}:
              {{ formatAmount(row.paid_principal_cents) }}</span
            >
            <span
              >{{ t("loans.columns.paidInterest") }}:
              {{ formatAmount(row.paid_interest_cents) }}</span
            >
          </NSpace>
        </NCard>
      </NSpace>
    </template>
    <LoanCreateModal v-model:show="showCreate" @created="onCreated" />
  </NSpace>
</template>

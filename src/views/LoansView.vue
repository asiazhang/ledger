<script setup lang="ts">
import { onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { NAlert, NButton, NCard, NEmpty, NSpace, NSpin, NTag } from "naive-ui";
import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import { useLoansStore } from "@/loan/loans";
import { useFocusParam } from "@/composables/useFocusParam";
import type { LoanSummary } from "@ledger/types";
import { loanMeta, loanName, pageTitle } from "./LoansView.css.ts";

const store = useLoansStore();
const route = useRoute();
const router = useRouter();

const focusParam = useFocusParam({
  query: () => route?.query ?? {},
  onFocus: (entityId) => {
    void router?.replace({ name: "loanDetail", params: { id: entityId } });
  },
});

function methodLabel(row: LoanSummary): string {
  return t(`loans.method.${row.loan.repayment_method}`);
}

function rateLabel(row: LoanSummary): string {
  return `${(row.loan.annual_rate_bps / 100).toFixed(2)}%`;
}

function openDetail(row: LoanSummary): void {
  void router.push({ name: "loanDetail", params: { id: row.loan.id } });
}

onMounted(() => {
  void store.refresh().then(() => focusParam.consume());
});
</script>

<template>
  <NSpace vertical size="large">
    <div :class="pageTitle">{{ t("loans.listTitle") }}</div>
    <NAlert v-if="store.error" type="error">{{ store.error }}</NAlert>
    <NSpin v-else-if="store.status === 'loading'" />
    <NEmpty v-else-if="store.loans.length === 0" :description="t('loans.emptyGuide')" />
    <NCard v-for="row in store.loans" :key="row.loan.id">
      <NSpace align="center" justify="space-between">
        <NSpace align="center">
          <span :class="loanName">{{ row.loan.name }}</span>
          <NTag size="small">{{ t(`loans.status.${row.loan.status}`) }}</NTag>
        </NSpace>
        <NButton size="small" @click="openDetail(row)">{{ t("loans.actions.detail") }}</NButton>
      </NSpace>
      <NSpace :class="loanMeta">
        <span
          >{{ t("loans.columns.remaining") }}:
          {{ formatAmount(row.remaining_principal_cents) }}</span
        >
        <span>{{ t("loans.columns.rate") }}: {{ rateLabel(row) }}</span>
        <span>{{ t("loans.columns.method") }}: {{ methodLabel(row) }}</span>
        <span v-if="row.next_due_date">
          {{ t("loans.columns.nextDue") }}: {{ row.next_due_date }}
          <template v-if="row.next_planned_payment_cents !== null">
            ({{ formatAmount(row.next_planned_payment_cents) }})
          </template>
        </span>
      </NSpace>
    </NCard>
  </NSpace>
</template>

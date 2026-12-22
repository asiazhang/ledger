<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { NAlert, NButton, NCard, NSpace, NSpin, NTag } from "naive-ui";
import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import { useLoansStore } from "@/loan/loans";
import type { LoanDetail } from "@ledger/types";
import { pageTitle } from "./LoanDetailView.css.ts";

const route = useRoute();
const router = useRouter();
const store = useLoansStore();

const loanId = computed(() => String(route.params.id ?? ""));
const detail = ref<LoanDetail | null>(null);
const loadError = ref<string | null>(null);
const loading = ref(true);

const hasAnomalies = computed(
  () =>
    !!detail.value &&
    (detail.value.reconciliation.anomalous_occurrences.length > 0 ||
      detail.value.reconciliation.anomalous_prepayments.length > 0),
);

onMounted(() => {
  void store
    .loadDetail(loanId.value)
    .then((loaded) => {
      detail.value = loaded;
    })
    .catch((err: unknown) => {
      loadError.value = err instanceof Error ? err.message : String(err);
    })
    .finally(() => {
      loading.value = false;
    });
});

function backToList(): void {
  void router.push({ name: "loans" });
}
</script>

<template>
  <NSpace vertical size="large">
    <NButton size="small" @click="backToList">{{ t("loans.actions.back") }}</NButton>
    <NAlert v-if="loadError" type="error">{{ loadError }}</NAlert>
    <NSpin v-else-if="loading" />
    <template v-else-if="detail">
      <NSpace align="center">
        <span :class="pageTitle">{{ detail.loan.name }}</span>
        <NTag size="small">{{ t(`loans.status.${detail.loan.status}`) }}</NTag>
        <NTag v-if="hasAnomalies" type="error" size="small">{{ t("loans.anomalyBadge") }}</NTag>
      </NSpace>
      <NSpace>
        <span>
          {{ t("loans.columns.remaining") }}:
          {{ formatAmount(detail.remaining_principal_cents) }}
        </span>
        <span
          >{{ t("loans.columns.rate") }}:
          {{ (detail.loan.annual_rate_bps / 100).toFixed(2) }}%</span
        >
        <span
          >{{ t("loans.columns.method") }}:
          {{ t(`loans.method.${detail.loan.repayment_method}`) }}</span
        >
      </NSpace>
      <NCard v-for="occ in detail.occurrences" :key="occ.id">
        <NSpace align="center" justify="space-between">
          <span>
            {{ t("loans.occurrenceColumns.period") }} {{ occ.period_number }} ·
            {{ t("loans.occurrenceColumns.dueDate") }} {{ occ.due_date }} ·
            {{ t("loans.occurrenceColumns.plannedPayment") }}
            {{ formatAmount(occ.planned_payment_cents) }} ·
            {{ t("loans.occurrenceColumns.plannedPrincipal") }}
            {{ formatAmount(occ.planned_principal_cents) }} ·
            {{ t("loans.occurrenceColumns.plannedInterest") }}
            {{ formatAmount(occ.planned_interest_cents) }}
          </span>
          <NTag size="small">{{ t(`loans.occurrenceStatus.${occ.status}`) }}</NTag>
        </NSpace>
      </NCard>
    </template>
  </NSpace>
</template>

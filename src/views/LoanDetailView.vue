<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { NAlert, NButton, NCard, NSpace, NSpin, NTag, useMessage } from "naive-ui";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppDangerConfirmModal from "@ledger/ui-kit/AppDangerConfirmModal.vue";
import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import { toastError } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { useLoansStore } from "@/loan/loans";
import LoanPayModal from "@/loan/LoanPayModal.vue";
import LoanPrepayModal from "@/loan/LoanPrepayModal.vue";
import LoanRateModal from "@/loan/LoanRateModal.vue";
import { useLoanOptions } from "@/loan/useLoanOptions";
import type { LoanDetail, LoanOccurrence, ReconcileLeg, RepairDriftMode } from "@ledger/types";
import { pageTitle, sectionTitle } from "./LoanDetailView.css.ts";

const route = useRoute();
const router = useRouter();
const message = useMessage();
const store = useLoansStore();
const { fundingAccountOptions } = useLoanOptions();

const loanId = computed(() => String(route.params.id ?? ""));
const detail = ref<LoanDetail | null>(null);
const loadError = ref<string | null>(null);
const loading = ref(true);

const showPay = ref(false);
const payOccurrenceTarget = ref<LoanOccurrence | null>(null);
const showPrepay = ref(false);
const prepaySettle = ref(false);
const showRate = ref(false);
const showDelete = ref(false);
const deleting = ref(false);
const newPaymentAccountId = ref<string | null>(null);

const hasAnomalies = computed(
  () =>
    !!detail.value &&
    (detail.value.reconciliation.anomalous_occurrences.length > 0 ||
      detail.value.reconciliation.anomalous_prepayments.length > 0 ||
      detail.value.reconciliation.balance_deviates),
);

const periodsLeft = computed(
  () => detail.value?.occurrences.filter((o) => o.status === "pending").length ?? 0,
);

const paidTotalCents = computed(() =>
  (detail.value?.occurrences ?? [])
    .filter((o) => o.status === "paid")
    .reduce((sum, o) => sum + (o.actual_payment_cents ?? o.planned_payment_cents), 0),
);

const pendingTotalCents = computed(() =>
  (detail.value?.occurrences ?? [])
    .filter((o) => o.status === "pending")
    .reduce((sum, o) => sum + o.planned_payment_cents, 0),
);

const expectedPayoffDate = computed(() => {
  const pending = (detail.value?.occurrences ?? []).filter((o) => o.status === "pending");
  return pending.length > 0 ? pending[pending.length - 1].due_date : null;
});

const anomalyByOccurrence = computed(() => {
  const map = new Map<string, string[]>();
  for (const entry of detail.value?.reconciliation.anomalous_occurrences ?? []) {
    map.set(entry.entity_id, entry.anomalies);
  }
  return map;
});

const anomalyByPrepayment = computed(() => {
  const map = new Map<string, string[]>();
  for (const entry of detail.value?.reconciliation.anomalous_prepayments ?? []) {
    map.set(entry.entity_id, entry.anomalies);
  }
  return map;
});

function hasMissingLeg(codes: string[] | undefined): boolean {
  return (codes ?? []).some(
    (c) => c === "missing_transfer" || c === "missing_interest" || c === "missing_fee",
  );
}

const isActive = computed(() => detail.value?.loan.status === "active");

async function reload(): Promise<void> {
  detail.value = await store.loadDetail(loanId.value);
  newPaymentAccountId.value = detail.value.loan.default_payment_account_id;
}

onMounted(() => {
  void reload()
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

function openPay(occ: LoanOccurrence): void {
  payOccurrenceTarget.value = occ;
  showPay.value = true;
}

async function cancelPaid(occ: LoanOccurrence): Promise<void> {
  try {
    await store.cancelPaidOccurrence(occ.id);
    message.success(t("loans.msg.cancelPaidDone"));
    await reload();
  } catch (e) {
    toastError(t("loans.msg.cancelPaidFailed", { msg: errorMessage(e) }));
  }
}

async function revokeRate(id: string): Promise<void> {
  try {
    await store.revokeRateChange(id);
    message.success(t("loans.msg.revokeDone"));
    await reload();
  } catch (e) {
    toastError(t("loans.msg.revokeFailed", { msg: errorMessage(e) }));
  }
}

async function revokePrepayment(id: string): Promise<void> {
  try {
    await store.revokePrepayment(id);
    message.success(t("loans.msg.revokeDone"));
    await reload();
  } catch (e) {
    toastError(t("loans.msg.revokeFailed", { msg: errorMessage(e) }));
  }
}

async function repairMissing(occId: string, leg: ReconcileLeg): Promise<void> {
  try {
    await store.repairMissingLeg(occId, leg);
    message.success(t("loans.msg.repairDone"));
    await reload();
  } catch (e) {
    toastError(t("loans.msg.repairFailed", { msg: errorMessage(e) }));
  }
}

async function revokeResidual(occId: string): Promise<void> {
  try {
    await store.revokeResidualLeg(occId);
    message.success(t("loans.msg.repairDone"));
    await reload();
  } catch (e) {
    toastError(t("loans.msg.repairFailed", { msg: errorMessage(e) }));
  }
}

async function repairPrepaymentMissing(preId: string, leg: ReconcileLeg): Promise<void> {
  try {
    await store.repairPrepaymentMissingLeg(preId, leg);
    message.success(t("loans.msg.repairDone"));
    await reload();
  } catch (e) {
    toastError(t("loans.msg.repairFailed", { msg: errorMessage(e) }));
  }
}

async function repairDrift(occId: string, mode: RepairDriftMode): Promise<void> {
  try {
    await store.repairAmountDrift(occId, mode);
    message.success(t("loans.msg.repairDone"));
    await reload();
  } catch (e) {
    toastError(t("loans.msg.repairFailed", { msg: errorMessage(e) }));
  }
}

async function applyPaymentAccount(): Promise<void> {
  if (!detail.value || !newPaymentAccountId.value) return;
  try {
    await store.changeDefaultPaymentAccount(detail.value.loan.id, newPaymentAccountId.value);
    message.success(t("loans.msg.accountChanged"));
    await reload();
  } catch (e) {
    toastError(t("loans.msg.operationFailed", { msg: errorMessage(e) }));
  }
}

async function confirmDelete(): Promise<void> {
  if (!detail.value) return;
  deleting.value = true;
  try {
    await store.remove(detail.value.loan.id);
    message.success(t("loans.msg.deleteDone"));
    showDelete.value = false;
    backToList();
  } catch (e) {
    toastError(t("loans.msg.operationFailed", { msg: errorMessage(e) }));
  } finally {
    deleting.value = false;
  }
}

async function onDialogDone(): Promise<void> {
  await reload().catch(() => {});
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
        <NTag v-if="hasAnomalies" type="error" size="small" data-testid="loan-detail-anomaly-badge">
          {{ t("loans.anomalyBadge") }}
        </NTag>
      </NSpace>
      <NAlert type="info" :show-icon="false" data-testid="loan-plain-detail">
        {{ t("loans.plainDetail") }}
      </NAlert>
      <NSpace align="center" :size="12">
        <span>
          {{ t("loans.overview.remaining") }}: {{ formatAmount(detail.remaining_principal_cents) }}
        </span>
        <span
          >{{ t("loans.columns.currentRate") }}:
          {{ (detail.current_annual_rate_bps / 100).toFixed(2) }}%</span
        >
        <span
          >{{ t("loans.columns.initialRate") }}:
          {{ (detail.loan.annual_rate_bps / 100).toFixed(2) }}%</span
        >
        <span
          >{{ t("loans.columns.method") }}:
          {{ t(`loans.method.${detail.loan.repayment_method}`) }}</span
        >
        <span>{{ t("loans.overview.periodsLeft") }}: {{ periodsLeft }}</span>
        <span>{{ t("loans.overview.paidTotal") }}: {{ formatAmount(paidTotalCents) }}</span>
        <span>{{ t("loans.overview.pendingTotal") }}: {{ formatAmount(pendingTotalCents) }}</span>
        <span v-if="expectedPayoffDate">
          {{ t("loans.overview.expectedPayoff") }}: {{ expectedPayoffDate }}
        </span>
      </NSpace>
      <NSpace v-if="isActive" :size="8">
        <NButton size="small" data-testid="loan-rate-open" @click="showRate = true">
          {{ t("loans.actions.rateChange") }}
        </NButton>
        <NButton
          size="small"
          data-testid="loan-prepay-open"
          @click="
            prepaySettle = false;
            showPrepay = true;
          "
        >
          {{ t("loans.actions.prepay") }}
        </NButton>
        <NButton
          size="small"
          data-testid="loan-settle-open"
          @click="
            prepaySettle = true;
            showPrepay = true;
          "
        >
          {{ t("loans.actions.settle") }}
        </NButton>
        <AppSelect
          v-model:value="newPaymentAccountId"
          :options="fundingAccountOptions"
          clearable
          style="width: 200px"
          data-testid="loan-change-account-select"
        />
        <NButton size="small" data-testid="loan-change-account-apply" @click="applyPaymentAccount">
          {{ t("loans.actions.changeAccount") }}
        </NButton>
        <NButton
          size="small"
          type="error"
          data-testid="loan-delete-open"
          @click="showDelete = true"
        >
          {{ t("loans.actions.delete") }}
        </NButton>
      </NSpace>
      <div :class="sectionTitle">{{ t("loans.detailSections.occurrences") }}</div>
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
            <template v-if="occ.actual_payment_cents !== null">
              · {{ t("loans.occurrenceColumns.actualPayment") }}
              {{ formatAmount(occ.actual_payment_cents) }}
            </template>
            <template v-if="occ.actual_interest_cents !== null">
              · {{ t("loans.occurrenceColumns.actualInterest") }}
              {{ formatAmount(occ.actual_interest_cents) }}
            </template>
          </span>
          <NSpace :size="8" align="center">
            <NTag
              v-for="code in anomalyByOccurrence.get(occ.id) ?? []"
              :key="code"
              type="error"
              size="small"
              data-testid="loan-occurrence-anomaly"
            >
              {{ t(`loans.anomaly.${code}`) }}
            </NTag>
            <NTag size="small">{{ t(`loans.occurrenceStatus.${occ.status}`) }}</NTag>
            <NButton
              v-if="occ.status === 'pending' && isActive"
              size="small"
              type="primary"
              data-testid="loan-occ-pay"
              @click="openPay(occ)"
            >
              {{ t("loans.actions.pay") }}
            </NButton>
            <NButton
              v-if="occ.status === 'paid'"
              size="small"
              data-testid="loan-occ-cancel-paid"
              @click="cancelPaid(occ)"
            >
              {{ t("loans.actions.cancelPaid") }}
            </NButton>
          </NSpace>
        </NSpace>
        <NSpace
          v-if="(anomalyByOccurrence.get(occ.id) ?? []).length > 0"
          :size="8"
          style="margin-top: 8px"
        >
          <NButton
            v-if="(anomalyByOccurrence.get(occ.id) ?? []).includes('missing_transfer')"
            size="small"
            data-testid="loan-repair-missing-transfer"
            @click="repairMissing(occ.id, 'payment')"
          >
            {{ t("loans.actions.repairMissing") }}（{{ t("loans.anomaly.missing_transfer") }}）
          </NButton>
          <NButton
            v-if="(anomalyByOccurrence.get(occ.id) ?? []).includes('missing_interest')"
            size="small"
            data-testid="loan-repair-missing-interest"
            @click="repairMissing(occ.id, 'interest')"
          >
            {{ t("loans.actions.repairMissing") }}（{{ t("loans.anomaly.missing_interest") }}）
          </NButton>
          <NButton
            v-if="hasMissingLeg(anomalyByOccurrence.get(occ.id))"
            size="small"
            data-testid="loan-revoke-residual"
            @click="revokeResidual(occ.id)"
          >
            {{ t("loans.actions.revokeResidual") }}（{{ t("loans.anomaly.missing_transfer") }}）
          </NButton>
          <template v-if="(anomalyByOccurrence.get(occ.id) ?? []).includes('amount_drift')">
            <NButton
              size="small"
              data-testid="loan-repair-drift-recalc"
              @click="repairDrift(occ.id, 'recalc_from_actuals')"
            >
              {{ t("loans.actions.repairDriftRecalc") }}
            </NButton>
            <NButton
              size="small"
              data-testid="loan-repair-drift-restore"
              @click="repairDrift(occ.id, 'restore_planned')"
            >
              {{ t("loans.actions.repairDriftRestore") }}
            </NButton>
          </template>
        </NSpace>
      </NCard>
      <div :class="sectionTitle">{{ t("loans.detailSections.rateChanges") }}</div>
      <NCard v-for="rc in detail.rate_changes" :key="rc.id">
        <NSpace align="center" justify="space-between">
          <span> {{ rc.effective_date }} · {{ (rc.annual_rate_bps / 100).toFixed(2) }}% </span>
          <NButton size="small" data-testid="loan-rate-revoke" @click="revokeRate(rc.id)">
            {{ t("loans.actions.revoke") }}
          </NButton>
        </NSpace>
      </NCard>
      <div :class="sectionTitle">{{ t("loans.detailSections.prepayments") }}</div>
      <NCard v-for="pre in detail.prepayments" :key="pre.id">
        <NSpace align="center" justify="space-between">
          <span>
            {{ pre.prepayment_date }} · {{ formatAmount(pre.principal_cents) }}
            <NTag v-if="pre.strategy" size="small">{{
              t(`loans.prepay.${pre.strategy === "shorten_term" ? "shortenTerm" : "reducePayment"}`)
            }}</NTag>
            <NTag
              v-for="code in anomalyByPrepayment.get(pre.id) ?? []"
              :key="code"
              type="error"
              size="small"
              data-testid="loan-prepayment-anomaly"
            >
              {{ t(`loans.anomaly.${code}`) }}
            </NTag>
          </span>
          <NButton size="small" data-testid="loan-prepay-revoke" @click="revokePrepayment(pre.id)">
            {{ t("loans.actions.revoke") }}
          </NButton>
        </NSpace>
        <NSpace
          v-if="(anomalyByPrepayment.get(pre.id) ?? []).length > 0"
          :size="8"
          style="margin-top: 8px"
        >
          <NButton
            v-if="(anomalyByPrepayment.get(pre.id) ?? []).includes('missing_transfer')"
            size="small"
            data-testid="loan-repair-prepay-missing-transfer"
            @click="repairPrepaymentMissing(pre.id, 'payment')"
          >
            {{ t("loans.actions.repairMissing") }}（{{ t("loans.anomaly.missing_transfer") }}）
          </NButton>
          <NButton
            v-if="(anomalyByPrepayment.get(pre.id) ?? []).includes('missing_interest')"
            size="small"
            data-testid="loan-repair-prepay-missing-interest"
            @click="repairPrepaymentMissing(pre.id, 'interest')"
          >
            {{ t("loans.actions.repairMissing") }}（{{ t("loans.anomaly.missing_interest") }}）
          </NButton>
          <NButton
            v-if="(anomalyByPrepayment.get(pre.id) ?? []).includes('missing_fee')"
            size="small"
            data-testid="loan-repair-prepay-missing-fee"
            @click="repairPrepaymentMissing(pre.id, 'fee')"
          >
            {{ t("loans.actions.repairMissing") }}（{{ t("loans.anomaly.missing_fee") }}）
          </NButton>
          <NButton
            v-if="(anomalyByPrepayment.get(pre.id) ?? []).includes('amount_drift')"
            size="small"
            data-testid="loan-repair-prepay-drift-revoke"
            @click="revokePrepayment(pre.id)"
          >
            {{ t("loans.actions.revoke") }}（{{ t("loans.anomaly.amount_drift") }}）
          </NButton>
        </NSpace>
      </NCard>
      <LoanPayModal v-model:show="showPay" :occurrence="payOccurrenceTarget" @done="onDialogDone" />
      <LoanPrepayModal
        v-model:show="showPrepay"
        :loan="detail.loan"
        :remaining-principal-cents="detail.remaining_principal_cents"
        :settle="prepaySettle"
        @done="onDialogDone"
      />
      <LoanRateModal v-model:show="showRate" :loan="detail.loan" @done="onDialogDone" />
      <AppDangerConfirmModal
        :show="showDelete"
        level="error"
        :title="t('loans.deleteConfirm.title')"
        :lead="t('loans.deleteConfirm.lead')"
        :confirm-text="t('loans.deleteConfirm.confirmText')"
        :cancel-text="t('loans.actions.cancel')"
        :submitting="deleting"
        :on-confirm="confirmDelete"
        :on-cancel="() => (showDelete = false)"
        @update:show="(v: boolean) => (showDelete = v)"
      />
    </template>
  </NSpace>
</template>

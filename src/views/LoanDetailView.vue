<script setup lang="ts">
import { computed, h, ref, watch, type VNode } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  NAlert,
  NButton,
  NCard,
  NDataTable,
  NDescriptions,
  NDescriptionsItem,
  NEmpty,
  NProgress,
  NRadioButton,
  NRadioGroup,
  NSpace,
  NSpin,
  NTag,
  NText,
  useMessage,
  type DataTableColumns,
} from "naive-ui";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import AppDangerConfirmModal from "@ledger/ui-kit/AppDangerConfirmModal.vue";
import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import { toastError } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { useWindowTier } from "@ledger/window-tier";
import { createLatestWins } from "@ledger/latest-wins";
import { useLoansStore } from "@/loan/loans";
import { useReferenceStore } from "@/stores/reference";
import AccountLink from "@/accounts/AccountLink.vue";
import InfoTip from "@/components/InfoTip.vue";
import LoanPayModal from "@/loan/LoanPayModal.vue";
import LoanPrepayModal from "@/loan/LoanPrepayModal.vue";
import LoanRateModal from "@/loan/LoanRateModal.vue";
import LoanMethodologyModal from "@/loan/LoanMethodologyModal.vue";
import { useLoanOptions } from "@/loan/useLoanOptions";
import { formatRatePercent, loanCurrency, repaymentProgressPercent } from "@/loan/loan-format";
import type { LoanDetail, LoanOccurrence, ReconcileLeg, RepairDriftMode } from "@ledger/types";
import {
  metricBlock,
  metricLabel,
  metricSub,
  metricValue,
  overviewGrid,
  pageTitle,
  progressBlock,
  progressHeader,
  sectionTitle,
  tableCellNum,
} from "./LoanDetailView.css.ts";

type OccurrenceFilter = "all" | "pending" | "paid" | "cancelled";

const PAGE_SIZE = 24;

const route = useRoute();
const router = useRouter();
const message = useMessage();
const store = useLoansStore();
const reference = useReferenceStore();
const { fundingAccountOptions } = useLoanOptions();
const windowTier = useWindowTier();
const isMobile = computed(() => windowTier.value === "mobile");

const loanId = computed(() => String(route.params.id ?? ""));
const detail = ref<LoanDetail | null>(null);
const loadError = ref<string | null>(null);
const loading = ref(true);

const occFilter = ref<OccurrenceFilter>("all");
const occPage = ref(1);

const showPay = ref(false);
const payOccurrenceTarget = ref<LoanOccurrence | null>(null);
const showPrepay = ref(false);
const prepaySettle = ref(false);
const showRate = ref(false);
const showMethodology = ref(false);
const showDelete = ref(false);
const deleting = ref(false);
const newPaymentAccountId = ref<string | null>(null);

const currency = computed(() => loanCurrency(reference, detail.value?.loan));

const hasAnomalies = computed(
  () =>
    !!detail.value &&
    (detail.value.reconciliation.anomalous_occurrences.length > 0 ||
      detail.value.reconciliation.anomalous_prepayments.length > 0 ||
      detail.value.reconciliation.balance_deviates),
);

const activeOccurrences = computed(() =>
  (detail.value?.occurrences ?? []).filter((o) => o.status !== "cancelled"),
);

const paidOccurrences = computed(() =>
  (detail.value?.occurrences ?? []).filter((o) => o.status === "paid"),
);

const pendingOccurrences = computed(() =>
  (detail.value?.occurrences ?? []).filter((o) => o.status === "pending"),
);

const periodsLeft = computed(() => pendingOccurrences.value.length);

const earliestPendingId = computed(() => pendingOccurrences.value[0]?.id ?? null);

const latestPaidId = computed(
  () => paidOccurrences.value[paidOccurrences.value.length - 1]?.id ?? null,
);

const filteredOccurrences = computed(() => {
  const list = detail.value?.occurrences ?? [];
  if (occFilter.value === "all") return list;
  return list.filter((o) => o.status === occFilter.value);
});

const paidTotalCents = computed(() =>
  paidOccurrences.value.reduce(
    (sum, o) => sum + (o.actual_payment_cents ?? o.planned_payment_cents),
    0,
  ),
);

const pendingTotalCents = computed(() =>
  pendingOccurrences.value.reduce((sum, o) => sum + o.planned_payment_cents, 0),
);

const expectedPayoffDate = computed(() => {
  const pending = pendingOccurrences.value;
  return pending.length > 0 ? pending[pending.length - 1].due_date : null;
});

const progressPercent = computed(() => {
  if (!detail.value) return 0;
  return repaymentProgressPercent(
    detail.value.loan.initial_principal_cents,
    detail.value.remaining_principal_cents,
  );
});

const repaidPrincipalCents = computed(() => {
  if (!detail.value) return 0;
  return Math.max(
    0,
    detail.value.loan.initial_principal_cents - detail.value.remaining_principal_cents,
  );
});

const rateChanged = computed(
  () =>
    !!detail.value && detail.value.current_annual_rate_bps !== detail.value.loan.annual_rate_bps,
);

const paymentAccountChanged = computed(
  () =>
    !!detail.value &&
    !!newPaymentAccountId.value &&
    newPaymentAccountId.value !== detail.value.loan.default_payment_account_id,
);

const paymentAccountName = computed(() => {
  const id = detail.value?.loan.default_payment_account_id;
  if (!id) return "—";
  return reference.accountMap.get(id)?.name ?? id;
});

const interestCategoryName = computed(() => {
  const id = detail.value?.loan.interest_category_id;
  if (!id) return "—";
  const cat = reference.categoryMap.get(id);
  return cat ? reference.categoryDisplayName(cat.id, cat.name) : id;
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

function missingLegCodes(codes: string[] | undefined): string[] {
  return (codes ?? []).filter(
    (c) => c === "missing_transfer" || c === "missing_interest" || c === "missing_fee",
  );
}

function hasMissingLeg(codes: string[] | undefined): boolean {
  return missingLegCodes(codes).length > 0;
}

function revokeResidualLabel(codes: string[] | undefined): string {
  const missing = missingLegCodes(codes).map((c) => t(`loans.anomaly.${c}`));
  if (missing.length === 0) return t("loans.actions.revokeResidual");
  return t("loans.reconciliation.revokeResidualFor", { reason: missing.join(" / ") });
}

function fmt(cents: number): string {
  return formatAmount(cents, currency.value);
}

const isActive = computed(() => detail.value?.loan.status === "active");

const loadLatest = createLatestWins();
async function reload(): Promise<void> {
  const token = loadLatest.begin();
  const targetId = loanId.value;
  const loaded = await store.loadDetail(targetId);
  if (token.isStale()) return;
  detail.value = loaded;
  newPaymentAccountId.value = loaded.loan.default_payment_account_id;
}

watch(
  loanId,
  (id) => {
    if (!id) return;
    loading.value = true;
    loadError.value = null;
    occFilter.value = "all";
    occPage.value = 1;
    void reload()
      .catch((err: unknown) => {
        loadError.value = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        loading.value = false;
      });
  },
  { immediate: true },
);

watch(occFilter, () => {
  occPage.value = 1;
});

function jumpToNextPending(): void {
  const list = detail.value?.occurrences ?? [];
  const idx = list.findIndex((o) => o.status === "pending");
  if (idx === -1) return;
  occFilter.value = "all";
  occPage.value = Math.floor(idx / PAGE_SIZE) + 1;
}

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
  if (!detail.value || !newPaymentAccountId.value || !paymentAccountChanged.value) return;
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

function statusTagType(status: LoanOccurrence["status"]): "default" | "success" | "warning" {
  if (status === "paid") return "success";
  if (status === "pending") return "warning";
  return "default";
}

function renderOccurrenceActions(occ: LoanOccurrence) {
  const codes = anomalyByOccurrence.value.get(occ.id) ?? [];
  const buttons: VNode[] = [];
  if (occ.status === "pending" && isActive.value) {
    const canPay = occ.id === earliestPendingId.value;
    buttons.push(
      h(
        NButton,
        {
          size: "tiny",
          type: canPay ? "primary" : "default",
          disabled: !canPay,
          title: canPay ? undefined : t("loans.occurrenceFilter.orderPayHint"),
          "data-testid": "loan-occ-pay",
          onClick: () => openPay(occ),
        },
        () => t("loans.actions.pay"),
      ),
    );
  }
  if (occ.status === "paid") {
    const canCancel = occ.id === latestPaidId.value;
    buttons.push(
      canCancel
        ? h(
            AppPopconfirm,
            {
              positiveText: t("loans.actions.confirm"),
              negativeText: t("loans.actions.cancel"),
              onPositiveClick: () => cancelPaid(occ),
            },
            {
              trigger: () =>
                h(
                  NButton,
                  {
                    size: "tiny",
                    "data-testid": "loan-occ-cancel-paid",
                  },
                  () => t("loans.actions.cancelPaid"),
                ),
              default: () => t("loans.confirm.cancelPaid", { n: occ.period_number }),
            },
          )
        : h(
            NButton,
            {
              size: "tiny",
              disabled: true,
              title: t("loans.occurrenceFilter.orderCancelHint"),
              "data-testid": "loan-occ-cancel-paid",
            },
            () => t("loans.actions.cancelPaid"),
          ),
    );
  }
  if (codes.includes("missing_transfer")) {
    buttons.push(
      h(
        NButton,
        {
          size: "tiny",
          "data-testid": "loan-repair-missing-transfer",
          onClick: () => repairMissing(occ.id, "payment"),
        },
        () => `${t("loans.actions.repairMissing")}（${t("loans.anomaly.missing_transfer")}）`,
      ),
    );
  }
  if (codes.includes("missing_interest")) {
    buttons.push(
      h(
        NButton,
        {
          size: "tiny",
          "data-testid": "loan-repair-missing-interest",
          onClick: () => repairMissing(occ.id, "interest"),
        },
        () => `${t("loans.actions.repairMissing")}（${t("loans.anomaly.missing_interest")}）`,
      ),
    );
  }
  if (hasMissingLeg(codes)) {
    buttons.push(
      h(
        AppPopconfirm,
        {
          positiveText: t("loans.actions.confirm"),
          negativeText: t("loans.actions.cancel"),
          onPositiveClick: () => revokeResidual(occ.id),
        },
        {
          trigger: () =>
            h(
              NButton,
              {
                size: "tiny",
                "data-testid": "loan-revoke-residual",
              },
              () => revokeResidualLabel(codes),
            ),
          default: () => t("loans.confirm.revokeResidual"),
        },
      ),
    );
  }
  if (codes.includes("amount_drift")) {
    buttons.push(
      h(
        NButton,
        {
          size: "tiny",
          "data-testid": "loan-repair-drift-recalc",
          onClick: () => repairDrift(occ.id, "recalc_from_actuals"),
        },
        () => t("loans.actions.repairDriftRecalc"),
      ),
      h(
        NButton,
        {
          size: "tiny",
          "data-testid": "loan-repair-drift-restore",
          onClick: () => repairDrift(occ.id, "restore_planned"),
        },
        () => t("loans.actions.repairDriftRestore"),
      ),
    );
  }
  return h(NSpace, { size: 6, wrap: true }, () => buttons);
}

const occurrenceColumns = computed<DataTableColumns<LoanOccurrence>>(() => [
  {
    title: () => t("loans.occurrenceColumns.period"),
    key: "period_number",
    width: 68,
    render: (occ) => h("span", { class: tableCellNum }, String(occ.period_number)),
  },
  {
    title: () => t("loans.occurrenceColumns.dueDate"),
    key: "due_date",
    width: 112,
    render: (occ) => h("span", { class: tableCellNum }, occ.due_date),
  },
  {
    title: () => t("loans.occurrenceColumns.plannedPayment"),
    key: "planned_payment_cents",
    align: "right",
    width: 116,
    render: (occ) => h("span", { class: tableCellNum }, fmt(occ.planned_payment_cents)),
  },
  {
    title: () => t("loans.occurrenceColumns.plannedPrincipal"),
    key: "planned_principal_cents",
    align: "right",
    width: 116,
    render: (occ) => h("span", { class: tableCellNum }, fmt(occ.planned_principal_cents)),
  },
  {
    title: () => t("loans.occurrenceColumns.plannedInterest"),
    key: "planned_interest_cents",
    align: "right",
    width: 112,
    render: (occ) => h("span", { class: tableCellNum }, fmt(occ.planned_interest_cents)),
  },
  {
    title: () => t("loans.occurrenceColumns.actualPayment"),
    key: "actual_payment_cents",
    align: "right",
    width: 116,
    render: (occ) =>
      h(
        "span",
        { class: tableCellNum },
        occ.actual_payment_cents !== null ? fmt(occ.actual_payment_cents) : "—",
      ),
  },
  {
    title: () => t("loans.occurrenceColumns.actualInterest"),
    key: "actual_interest_cents",
    align: "right",
    width: 112,
    render: (occ) =>
      h(
        "span",
        { class: tableCellNum },
        occ.actual_interest_cents !== null ? fmt(occ.actual_interest_cents) : "—",
      ),
  },
  {
    title: () => t("loans.occurrenceColumns.status"),
    key: "status",
    minWidth: 130,
    render: (occ) => {
      const codes = anomalyByOccurrence.value.get(occ.id) ?? [];
      return h(NSpace, { size: 4, align: "center", wrap: true }, () => [
        h(NTag, { size: "small", type: statusTagType(occ.status), bordered: false }, () =>
          t(`loans.occurrenceStatus.${occ.status}`),
        ),
        ...codes.map((code) =>
          h(
            NTag,
            {
              key: code,
              type: "error",
              size: "small",
              "data-testid": "loan-occurrence-anomaly",
            },
            () => t(`loans.anomaly.${code}`),
          ),
        ),
      ]);
    },
  },
  {
    title: () => t("loans.columns.actions"),
    key: "actions",
    minWidth: 180,
    render: (occ) => renderOccurrenceActions(occ),
  },
]);

const pagination = computed(() =>
  filteredOccurrences.value.length > PAGE_SIZE
    ? {
        page: occPage.value,
        pageSize: PAGE_SIZE,
        "onUpdate:page": (p: number) => {
          occPage.value = p;
        },
      }
    : false,
);
</script>

<template>
  <NSpace vertical size="large">
    <NSpace align="center" justify="space-between" :wrap="true">
      <NButton size="small" @click="backToList">{{ t("loans.actions.back") }}</NButton>
      <NButton
        size="small"
        data-testid="loan-detail-methodology-btn"
        @click="showMethodology = true"
      >
        {{ t("loans.actions.howItWorks") }}
      </NButton>
    </NSpace>
    <NAlert v-if="loadError" type="error">{{ loadError }}</NAlert>
    <NSpin v-else-if="loading" />
    <template v-else-if="detail">
      <NSpace align="center" :size="8" :wrap="true">
        <span :class="pageTitle">{{ detail.loan.name }}</span>
        <NTag size="small" :type="isActive ? 'info' : 'success'" :bordered="false">
          {{ t(`loans.status.${detail.loan.status}`) }}
        </NTag>
        <NTag v-if="hasAnomalies" type="error" size="small" data-testid="loan-detail-anomaly-badge">
          {{ t("loans.anomalyBadge") }}
        </NTag>
        <InfoTip
          :text="t('loans.plainDetail')"
          :aria-label="t('loans.overview.plainTipLabel')"
          test-id="loan-plain-detail"
        />
      </NSpace>

      <NAlert
        v-if="detail.reconciliation.balance_deviates"
        type="warning"
        :title="t('loans.reconciliation.balanceDeviatesTitle')"
        data-testid="loan-balance-deviation-alert"
      >
        {{
          t("loans.reconciliation.balanceDeviatesDesc", {
            debtBalance: fmt(-detail.reconciliation.debt_balance_cents),
            pendingPrincipal: fmt(detail.reconciliation.pending_principal_cents),
            deviation: fmt(detail.reconciliation.balance_deviation_cents),
          })
        }}
      </NAlert>

      <NCard :size="isMobile ? 'small' : 'medium'" data-testid="loan-overview-card">
        <div :class="overviewGrid">
          <div :class="metricBlock">
            <NText depth="3" :class="metricLabel">{{ t("loans.overview.remaining") }}</NText>
            <span :class="metricValue">{{ fmt(detail.remaining_principal_cents) }}</span>
          </div>
          <div :class="metricBlock">
            <NText depth="3" :class="metricLabel">{{ t("loans.columns.currentRate") }}</NText>
            <span :class="metricValue">
              {{ formatRatePercent(detail.current_annual_rate_bps) }}
            </span>
            <NText v-if="rateChanged" depth="3" :class="metricSub">
              {{ t("loans.columns.initialRate") }}:
              {{ formatRatePercent(detail.loan.annual_rate_bps) }}
            </NText>
          </div>
          <div :class="metricBlock">
            <NText depth="3" :class="metricLabel">{{ t("loans.overview.periodsLeft") }}</NText>
            <span :class="metricValue">{{ periodsLeft }}</span>
            <NText depth="3" :class="metricSub">
              {{
                t("loans.progress.periodDetail", {
                  paid: paidOccurrences.length,
                  total: activeOccurrences.length,
                })
              }}
            </NText>
          </div>
          <div v-if="expectedPayoffDate" :class="metricBlock">
            <NText depth="3" :class="metricLabel">{{ t("loans.overview.expectedPayoff") }}</NText>
            <span :class="metricValue">{{ expectedPayoffDate }}</span>
          </div>
        </div>

        <div :class="progressBlock" data-testid="loan-detail-progress">
          <div :class="progressHeader">
            <NSpace align="center" :size="4">
              <NText depth="3">{{ t("loans.progress.label") }}</NText>
              <InfoTip :text="t('loans.progress.basisHint')" />
            </NSpace>
            <NText depth="3">
              {{
                t("loans.progress.principalDetail", {
                  paid: fmt(repaidPrincipalCents),
                  total: fmt(detail.loan.initial_principal_cents),
                })
              }}
              · {{ progressPercent }}%
            </NText>
          </div>
          <NProgress
            type="line"
            :percentage="progressPercent"
            :status="isActive ? 'default' : 'success'"
            :show-indicator="false"
            data-testid="loan-detail-progress-bar"
          />
        </div>

        <NDescriptions
          :column="isMobile ? 1 : 3"
          size="small"
          label-placement="left"
          style="margin-top: 16px"
        >
          <NDescriptionsItem :label="t('loans.columns.method')">
            {{ t(`loans.method.${detail.loan.repayment_method}`) }}
          </NDescriptionsItem>
          <NDescriptionsItem :label="t('loans.overview.initialPrincipal')">
            {{ fmt(detail.loan.initial_principal_cents) }}
          </NDescriptionsItem>
          <NDescriptionsItem :label="t('loans.overview.repaymentDay')">
            {{ t("loans.overview.repaymentDayValue", { day: detail.loan.repayment_day }) }}
          </NDescriptionsItem>
          <NDescriptionsItem :label="t('loans.overview.paidTotal')">
            {{ fmt(paidTotalCents) }}
          </NDescriptionsItem>
          <NDescriptionsItem :label="t('loans.overview.pendingTotal')">
            {{ fmt(pendingTotalCents) }}
          </NDescriptionsItem>
          <NDescriptionsItem :label="t('loans.columns.initialRate')">
            {{ formatRatePercent(detail.loan.annual_rate_bps) }}
          </NDescriptionsItem>
          <NDescriptionsItem :label="t('loans.overview.debtAccount')">
            <AccountLink :account-id="detail.loan.debt_account_id" />
          </NDescriptionsItem>
          <NDescriptionsItem :label="t('loans.overview.paymentAccount')">
            {{ paymentAccountName }}
          </NDescriptionsItem>
          <NDescriptionsItem :label="t('loans.overview.interestCategory')">
            {{ interestCategoryName }}
          </NDescriptionsItem>
        </NDescriptions>
      </NCard>

      <NSpace v-if="isActive" :size="8" :wrap="true" align="center">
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
          filterable
          clearable
          style="width: 200px"
          data-testid="loan-change-account-select"
        />
        <NButton
          size="small"
          :disabled="!paymentAccountChanged"
          data-testid="loan-change-account-apply"
          @click="applyPaymentAccount"
        >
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

      <NSpace align="center" justify="space-between" :wrap="true">
        <div :class="sectionTitle">{{ t("loans.detailSections.occurrences") }}</div>
        <NSpace align="center" :size="8" :wrap="true">
          <NRadioGroup v-model:value="occFilter" size="small" data-testid="loan-occ-filter">
            <NRadioButton value="all">{{ t("loans.occurrenceFilter.all") }}</NRadioButton>
            <NRadioButton value="pending">
              {{ t("loans.occurrenceFilter.pending") }} ({{ pendingOccurrences.length }})
            </NRadioButton>
            <NRadioButton value="paid">
              {{ t("loans.occurrenceFilter.paid") }} ({{ paidOccurrences.length }})
            </NRadioButton>
            <NRadioButton value="cancelled">
              {{ t("loans.occurrenceFilter.cancelled") }}
            </NRadioButton>
          </NRadioGroup>
          <NButton
            v-if="pendingOccurrences.length > 0 && !isMobile"
            size="small"
            data-testid="loan-occ-jump-next"
            @click="jumpToNextPending"
          >
            {{ t("loans.occurrenceFilter.jumpToNext") }}
          </NButton>
        </NSpace>
      </NSpace>

      <NEmpty
        v-if="filteredOccurrences.length === 0"
        :description="t('loans.occurrenceFilter.empty')"
      />
      <NDataTable
        v-else-if="!isMobile"
        size="small"
        :columns="occurrenceColumns"
        :data="filteredOccurrences"
        :row-key="(occ: LoanOccurrence) => occ.id"
        :pagination="pagination"
        :scroll-x="960"
        data-testid="loan-occurrences-table"
      />
      <NSpace v-else vertical :size="8">
        <NCard v-for="occ in filteredOccurrences" :key="occ.id" size="small">
          <NSpace align="center" justify="space-between">
            <NText strong>
              {{ t("loans.occurrenceColumns.period") }} {{ occ.period_number }} · {{ occ.due_date }}
            </NText>
            <NSpace :size="4">
              <NTag
                v-for="code in anomalyByOccurrence.get(occ.id) ?? []"
                :key="code"
                type="error"
                size="small"
                data-testid="loan-occurrence-anomaly"
              >
                {{ t(`loans.anomaly.${code}`) }}
              </NTag>
              <NTag size="small" :type="statusTagType(occ.status)" :bordered="false">
                {{ t(`loans.occurrenceStatus.${occ.status}`) }}
              </NTag>
            </NSpace>
          </NSpace>
          <NSpace :size="12" style="margin-top: 6px; font-size: 13px" :wrap="true">
            <span>
              {{ t("loans.occurrenceColumns.plannedPayment") }}:
              {{ fmt(occ.planned_payment_cents) }}
            </span>
            <span>
              {{ t("loans.occurrenceColumns.plannedPrincipal") }}:
              {{ fmt(occ.planned_principal_cents) }}
            </span>
            <span>
              {{ t("loans.occurrenceColumns.plannedInterest") }}:
              {{ fmt(occ.planned_interest_cents) }}
            </span>
            <span v-if="occ.actual_payment_cents !== null">
              {{ t("loans.occurrenceColumns.actualPayment") }}:
              {{ fmt(occ.actual_payment_cents) }}
            </span>
            <span v-if="occ.actual_interest_cents !== null">
              {{ t("loans.occurrenceColumns.actualInterest") }}:
              {{ fmt(occ.actual_interest_cents) }}
            </span>
          </NSpace>
          <NSpace :size="6" :wrap="true" style="margin-top: 8px">
            <NButton
              v-if="occ.status === 'pending' && isActive"
              size="tiny"
              :type="occ.id === earliestPendingId ? 'primary' : 'default'"
              :disabled="occ.id !== earliestPendingId"
              :title="
                occ.id === earliestPendingId ? undefined : t('loans.occurrenceFilter.orderPayHint')
              "
              data-testid="loan-occ-pay"
              @click="openPay(occ)"
            >
              {{ t("loans.actions.pay") }}
            </NButton>
            <template v-if="occ.status === 'paid'">
              <AppPopconfirm
                v-if="occ.id === latestPaidId"
                :positive-text="t('loans.actions.confirm')"
                :negative-text="t('loans.actions.cancel')"
                @positive-click="cancelPaid(occ)"
              >
                <template #trigger>
                  <NButton size="tiny" data-testid="loan-occ-cancel-paid">
                    {{ t("loans.actions.cancelPaid") }}
                  </NButton>
                </template>
                {{ t("loans.confirm.cancelPaid", { n: occ.period_number }) }}
              </AppPopconfirm>
              <NButton
                v-else
                size="tiny"
                disabled
                :title="t('loans.occurrenceFilter.orderCancelHint')"
                data-testid="loan-occ-cancel-paid"
              >
                {{ t("loans.actions.cancelPaid") }}
              </NButton>
            </template>
            <NButton
              v-if="(anomalyByOccurrence.get(occ.id) ?? []).includes('missing_transfer')"
              size="tiny"
              data-testid="loan-repair-missing-transfer"
              @click="repairMissing(occ.id, 'payment')"
            >
              {{ t("loans.actions.repairMissing") }}（{{ t("loans.anomaly.missing_transfer") }}）
            </NButton>
            <NButton
              v-if="(anomalyByOccurrence.get(occ.id) ?? []).includes('missing_interest')"
              size="tiny"
              data-testid="loan-repair-missing-interest"
              @click="repairMissing(occ.id, 'interest')"
            >
              {{ t("loans.actions.repairMissing") }}（{{ t("loans.anomaly.missing_interest") }}）
            </NButton>
            <AppPopconfirm
              v-if="hasMissingLeg(anomalyByOccurrence.get(occ.id))"
              :positive-text="t('loans.actions.confirm')"
              :negative-text="t('loans.actions.cancel')"
              @positive-click="revokeResidual(occ.id)"
            >
              <template #trigger>
                <NButton size="tiny" data-testid="loan-revoke-residual">
                  {{ revokeResidualLabel(anomalyByOccurrence.get(occ.id)) }}
                </NButton>
              </template>
              {{ t("loans.confirm.revokeResidual") }}
            </AppPopconfirm>
            <template v-if="(anomalyByOccurrence.get(occ.id) ?? []).includes('amount_drift')">
              <NButton
                size="tiny"
                data-testid="loan-repair-drift-recalc"
                @click="repairDrift(occ.id, 'recalc_from_actuals')"
              >
                {{ t("loans.actions.repairDriftRecalc") }}
              </NButton>
              <NButton
                size="tiny"
                data-testid="loan-repair-drift-restore"
                @click="repairDrift(occ.id, 'restore_planned')"
              >
                {{ t("loans.actions.repairDriftRestore") }}
              </NButton>
            </template>
          </NSpace>
        </NCard>
      </NSpace>

      <div :class="sectionTitle">{{ t("loans.detailSections.rateChanges") }}</div>
      <NEmpty
        v-if="detail.rate_changes.length === 0"
        size="small"
        :description="t('loans.detailSections.emptyRateChanges')"
      />
      <NCard v-for="rc in detail.rate_changes" :key="rc.id" size="small">
        <NSpace align="center" justify="space-between" :wrap="true">
          <NSpace align="center" :size="8" :wrap="true">
            <span :class="tableCellNum">
              {{ rc.effective_date }} · {{ formatRatePercent(rc.annual_rate_bps) }}
            </span>
            <NText v-if="rc.note" depth="3" style="font-size: 13px">{{ rc.note }}</NText>
          </NSpace>
          <AppPopconfirm
            :positive-text="t('loans.actions.confirm')"
            :negative-text="t('loans.actions.cancel')"
            @positive-click="revokeRate(rc.id)"
          >
            <template #trigger>
              <NButton size="small" data-testid="loan-rate-revoke">
                {{ t("loans.actions.revoke") }}
              </NButton>
            </template>
            {{ t("loans.confirm.revokeRate") }}
          </AppPopconfirm>
        </NSpace>
      </NCard>

      <div :class="sectionTitle">{{ t("loans.detailSections.prepayments") }}</div>
      <NEmpty
        v-if="detail.prepayments.length === 0"
        size="small"
        :description="t('loans.detailSections.emptyPrepayments')"
      />
      <NCard v-for="pre in detail.prepayments" :key="pre.id" size="small">
        <NSpace align="center" justify="space-between" :wrap="true">
          <NSpace align="center" :size="8" :wrap="true">
            <span :class="tableCellNum">
              {{ pre.prepayment_date }} · {{ fmt(pre.principal_cents) }}
            </span>
            <NTag size="small" :bordered="false">
              {{
                pre.kind === "full_settlement"
                  ? t("loans.detailSections.prepayKindSettle")
                  : t("loans.detailSections.prepayKindPartial")
              }}
            </NTag>
            <NTag v-if="pre.strategy" size="small" :bordered="false">
              {{
                t(
                  `loans.prepay.${pre.strategy === "shorten_term" ? "shortenTerm" : "reducePayment"}`,
                )
              }}
            </NTag>
            <NText v-if="pre.accrued_interest_cents > 0" depth="3" style="font-size: 12px">
              {{ t("loans.detailSections.prepayAccrued") }}: {{ fmt(pre.accrued_interest_cents) }}
            </NText>
            <NText v-if="pre.fee_cents > 0" depth="3" style="font-size: 12px">
              {{ t("loans.detailSections.prepayFee") }}: {{ fmt(pre.fee_cents) }}
            </NText>
            <NTag
              v-for="code in anomalyByPrepayment.get(pre.id) ?? []"
              :key="code"
              type="error"
              size="small"
              data-testid="loan-prepayment-anomaly"
            >
              {{ t(`loans.anomaly.${code}`) }}
            </NTag>
          </NSpace>
          <AppPopconfirm
            :positive-text="t('loans.actions.confirm')"
            :negative-text="t('loans.actions.cancel')"
            @positive-click="revokePrepayment(pre.id)"
          >
            <template #trigger>
              <NButton size="small" data-testid="loan-prepay-revoke">
                {{ t("loans.actions.revoke") }}
              </NButton>
            </template>
            {{ t("loans.confirm.revokePrepay") }}
          </AppPopconfirm>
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
          <AppPopconfirm
            v-if="(anomalyByPrepayment.get(pre.id) ?? []).includes('amount_drift')"
            :positive-text="t('loans.actions.confirm')"
            :negative-text="t('loans.actions.cancel')"
            @positive-click="revokePrepayment(pre.id)"
          >
            <template #trigger>
              <NButton size="small" data-testid="loan-repair-prepay-drift-revoke">
                {{ t("loans.actions.revoke") }}（{{ t("loans.anomaly.amount_drift") }}）
              </NButton>
            </template>
            {{ t("loans.confirm.revokePrepay") }}
          </AppPopconfirm>
        </NSpace>
      </NCard>

      <LoanPayModal
        v-model:show="showPay"
        :loan-name="detail.loan.name"
        :currency="currency"
        :occurrence="payOccurrenceTarget"
        @done="onDialogDone"
      />
      <LoanPrepayModal
        v-model:show="showPrepay"
        :loan="detail.loan"
        :currency="currency"
        :remaining-principal-cents="detail.remaining_principal_cents"
        :settle="prepaySettle"
        @done="onDialogDone"
      />
      <LoanRateModal
        v-model:show="showRate"
        :loan="detail.loan"
        :current-annual-rate-bps="detail.current_annual_rate_bps"
        @done="onDialogDone"
      />
      <LoanMethodologyModal v-model:show="showMethodology" />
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

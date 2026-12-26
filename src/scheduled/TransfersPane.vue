<script setup lang="ts">
import { computed, h, ref } from "vue";
import { t } from "@ledger/i18n";
import {
  NFormItem,
  NInputNumber,
  NSpace,
  useMessage,
  useThemeVars,
  type DataTableColumns,
} from "naive-ui";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import { formatAmount } from "@ledger/money";
import type { ScheduledTransactionOccurrence, ScheduledTransactionWithExt } from "@ledger/types";
import { useReferenceStore } from "@/stores/reference";
import { useWindowTier } from "@ledger/window-tier";
import {
  earliestPendingOccurrence,
  useScheduledPlanList,
  type ScheduledPlanRow,
} from "@ledger/scheduled-plan-list";
import { MOBILE_CELL_STYLE, mobileSubLine } from "@/components/mobile-cells";
import ScheduledPlanPane from "@/scheduled/ScheduledPlanPane.vue";
import ScheduledPlanCreateModal from "@/scheduled/ScheduledPlanCreateModal.vue";
import type { ScheduledPlanForm, ScheduledPlanSubmitSpec } from "@/scheduled/useScheduledPlanForm";
import {
  accountDisplayName,
  planAccountColumn,
  planActionsColumn,
  planMobileActionsColumn,
  planMobileNoteColumn,
  planNextColumn,
  planNoteColumn,
  planRecurrenceColumn,
  planStartDateColumn,
  planStatusColumn,
  renderMobileNextChargeLine,
} from "@/scheduled/planColumns";

const props = defineProps<{ focusPlanId?: string | null }>();
const emit = defineEmits<{ (e: "focusConsumed"): void }>();

interface TransferExt {
  next: ScheduledTransactionOccurrence | null;
}
type TransferRow = ScheduledPlanRow<TransferExt>;

const reference = useReferenceStore();
const message = useMessage();
const themeVars = useThemeVars();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const paneRef = ref<{ openDetail: (planId: string) => void } | null>(null);
const createModalRef = ref<InstanceType<typeof ScheduledPlanCreateModal> | null>(null);
const toAccountId = ref<string | null>(null);
const totalOccurrences = ref<number | null>(null);

const list = useScheduledPlanList<TransferExt>({
  kind: "scheduled_transfer",
  expandDetail: (_plan, detail) => ({
    next: detail ? earliestPendingOccurrence(detail) : null,
  }),
  cancelConfirmText: () => t("scheduled.pane.transferCancelConfirm"),
  onOpenDetail: (row) => paneRef.value?.openDetail(row.plan.core.id),
  onDuplicate: (row) => createModalRef.value?.openDuplicate(row.plan),
});
const { loading, error: listError, statusFilter, statusFilterOptions, filteredRows } = list;

function toAccountOptionsFor(form: ScheduledPlanForm) {
  const fromId = form.draft.accountId.value;
  const from = fromId ? reference.accountMap.get(fromId) : undefined;
  const base = form.options.accountOptions.value;
  if (!from) return base;
  return base.filter((o) => {
    const acc = reference.accountMap.get(o.value);
    return acc && o.value !== from.id && acc.currency_code === from.currency_code;
  });
}

function onFromAccountChange(id: string | null) {
  const from = id ? reference.accountMap.get(id) : undefined;
  if (
    from &&
    toAccountId.value &&
    reference.accountMap.get(toAccountId.value)?.currency_code !== from.currency_code
  ) {
    toAccountId.value = null;
  }
}

function resolveSubmitSpec(form: ScheduledPlanForm): ScheduledPlanSubmitSpec | null {
  if (!toAccountId.value) {
    message.warning(t("scheduled.form.selectToAccount"));
    return null;
  }
  const cents = form.amount.cents.value;
  if (cents === null || cents <= 0) {
    message.warning(t("scheduled.form.amountPositive"));
    return null;
  }
  return {
    kind: "scheduled_transfer",
    amountCents: cents,
    specific: { to_account_id: toAccountId.value, total_occurrences: totalOccurrences.value },
  };
}

function onPrefill(plan: ScheduledTransactionWithExt) {
  toAccountId.value = plan.to_account_id;
  totalOccurrences.value = plan.total_occurrences;
}

function onReset() {
  toAccountId.value = null;
  totalOccurrences.value = null;
}

function toAccountName(row: TransferRow): string {
  const id = row.plan.to_account_id;
  return id ? (reference.accountMap.get(id)?.name ?? id) : "—";
}

function amountText(row: TransferRow): string {
  return `${formatAmount(row.plan.core.amount_cents, reference.getCurrency(row.plan.core.currency_code))}${row.plan.total_occurrences != null ? ` ${t("scheduled.column.occurrencesSuffix", { n: row.plan.total_occurrences })}` : ""}`;
}

const columns = computed<DataTableColumns<TransferRow>>(() => {
  if (isMobileTier.value) {
    return [
      planMobileNoteColumn<TransferExt>((row) =>
        mobileSubLine(
          accountDisplayName(reference, row.plan.core.account_id),
          "→",
          toAccountName(row),
        ),
      ),
      {
        title: t("scheduled.column.amount"),
        key: "amount",
        minWidth: 120,
        sorter: (a, b) => a.plan.core.amount_cents - b.plan.core.amount_cents,
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            h("span", { class: "tabular-nums" }, amountText(row)),
            renderMobileNextChargeLine(row, reference, themeVars.value.errorColor, "next-transfer"),
          ]),
      },
      planMobileActionsColumn<TransferExt>((row) => list.rowActions(row)),
    ];
  }
  return [
    planNoteColumn<TransferExt>(),
    planAccountColumn<TransferExt>(reference, {
      key: "from",
      title: t("scheduled.column.fromAccount"),
    }),
    {
      title: t("scheduled.column.toAccount"),
      key: "to",
      minWidth: 110,
      render: toAccountName,
    },
    {
      title: t("scheduled.column.amount"),
      key: "amount",
      width: 130,
      align: "right",
      sorter: (a, b) => a.plan.core.amount_cents - b.plan.core.amount_cents,
      render: (row) => h("span", { class: "tabular-nums" }, amountText(row)),
    },
    planRecurrenceColumn<TransferExt>(),
    planStartDateColumn<TransferExt>(),
    planStatusColumn<TransferExt>(),
    planNextColumn<TransferExt>({
      title: t("scheduled.column.nextTransfer"),
      reference,
      errorColor: themeVars.value.errorColor,
      testIdPrefix: "next-transfer",
    }),
    planActionsColumn<TransferExt>((row) => list.rowActions(row)),
  ];
});
</script>

<template>
  <ScheduledPlanPane
    ref="paneRef"
    :title="t('scheduled.pane.transferList')"
    :create-label="t('scheduled.pane.createTransfer')"
    test-id-prefix="transfer"
    layout="viewport"
    :loading="loading"
    :error="listError"
    :status-filter="statusFilter"
    :status-filter-options="statusFilterOptions"
    :rows="filteredRows"
    :columns="columns"
    :focus-plan-id="props.focusPlanId"
    @create="createModalRef?.openCreate()"
    @load="list.load()"
    @status-filter-change="list.setStatusFilter"
    @detail-changed="list.load()"
    @focus-consumed="emit('focusConsumed')"
  >
    <template #modals>
      <ScheduledPlanCreateModal
        ref="createModalRef"
        kind="scheduled_transfer"
        :title="t('scheduled.pane.createTransferModal')"
        :submit-label="t('scheduled.pane.createTransferSubmit')"
        test-id-prefix="transfer"
        :note-placeholder="t('scheduled.form.transferNotePlaceholder')"
        :account-label="t('scheduled.form.fromAccount')"
        :account-placeholder="t('scheduled.form.fromAccountPlaceholder')"
        :account-error-text="t('scheduled.form.selectFromAccount')"
        account-test-id="transfer-from-account"
        currency-test-id="transfer-currency"
        recurrence-test-id="transfer-recurrence"
        :show-category-and-merchant="false"
        :resolve-submit-spec="resolveSubmitSpec"
        :on-prefill="onPrefill"
        :on-reset="onReset"
        @account-change="onFromAccountChange"
        @created="list.load()"
      >
        <template #after-account="{ form, isMobileTier: modalMobile }">
          <NSpace vertical :size="12">
            <NFormItem :label="t('scheduled.form.toAccount')">
              <PinyinSelect
                v-model:value="toAccountId"
                :options="toAccountOptionsFor(form)"
                :placeholder="t('scheduled.form.toAccountPlaceholder')"
                :style="modalMobile ? { width: '100%' } : { width: '200px' }"
                data-testid="transfer-to-account"
              />
            </NFormItem>
          </NSpace>
        </template>
        <template #after-recurrence="{ isMobileTier: modalMobile }">
          <NSpace vertical :size="12">
            <NFormItem :label="t('scheduled.form.totalOccurrences')">
              <NInputNumber
                v-model:value="totalOccurrences"
                :min="1"
                :precision="0"
                :placeholder="t('scheduled.form.totalOccurrencesPlaceholder')"
                data-testid="transfer-total-occurrences"
                :style="modalMobile ? { width: '100%' } : { width: '200px' }"
              />
            </NFormItem>
          </NSpace>
        </template>
      </ScheduledPlanCreateModal>
    </template>
  </ScheduledPlanPane>
</template>

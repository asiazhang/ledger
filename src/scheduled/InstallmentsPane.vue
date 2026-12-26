<script setup lang="ts">
import { computed, h, ref } from "vue";
import { t } from "@ledger/i18n";
import {
  NFormItem,
  NInput,
  NInputNumber,
  NProgress,
  NSpace,
  NText,
  useMessage,
  useThemeVars,
  type DataTableColumns,
} from "naive-ui";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import { centsToYuan, formatAmount } from "@ledger/money";
import { installmentSchedule } from "@ledger/utils/installment";
import type { ScheduledTransactionOccurrence, ScheduledTransactionWithExt } from "@ledger/types";
import { useReferenceStore } from "@/stores/reference";
import { useAppStore } from "@/stores/app";
import { useWindowTier } from "@ledger/window-tier";
import { accentColor } from "@ledger/theme/overrides";
import {
  earliestPendingOccurrence,
  useScheduledPlanList,
  type ScheduledPlanRow,
} from "@ledger/scheduled-plan-list";
import { MOBILE_CELL_STYLE, MOBILE_SUB_STYLE, mobileSubLine } from "@/components/mobile-cells";
import { renderNextChargeCell } from "@/scheduled/nextChargeCell";
import ScheduledPlanPane from "@/scheduled/ScheduledPlanPane.vue";
import ScheduledPlanCreateModal from "@/scheduled/ScheduledPlanCreateModal.vue";
import type { ScheduledPlanForm, ScheduledPlanSubmitSpec } from "@/scheduled/useScheduledPlanForm";
import {
  accountDisplayName,
  buildNextChargeOptions,
  merchantDisplayName,
  planAccountColumn,
  planActionsColumn,
  planCategoryColumn,
  planMerchantColumn,
  planMobileActionsColumn,
  planMobileNoteColumn,
  planNoteColumn,
  planRecurrenceColumn,
  planStartDateColumn,
  planStatusColumn,
  renderMobileNextChargeLine,
} from "@/scheduled/planColumns";

const props = defineProps<{ focusPlanId?: string | null }>();
const emit = defineEmits<{ (e: "focusConsumed"): void }>();

interface InstallmentExt {
  completedCount: number;
  completedAmountCents: number;
  next: ScheduledTransactionOccurrence | null;
}
type InstallmentRow = ScheduledPlanRow<InstallmentExt>;

const reference = useReferenceStore();
const message = useMessage();
const themeVars = useThemeVars();
const appStore = useAppStore();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const paneRef = ref<{ openDetail: (planId: string) => void } | null>(null);
const createModalRef = ref<InstanceType<typeof ScheduledPlanCreateModal> | null>(null);
const periods = ref<number | null>(null);

const list = useScheduledPlanList<InstallmentExt>({
  kind: "installment",
  expandDetail: (_plan, detail) => ({
    completedCount: detail?.completed_occurrences ?? 0,
    completedAmountCents: detail?.completed_amount_cents ?? 0,
    next: detail ? earliestPendingOccurrence(detail) : null,
  }),
  cancelConfirmText: () => t("scheduled.pane.installmentCancelConfirm"),
  onOpenDetail: (row) => paneRef.value?.openDetail(row.plan.core.id),
  onDuplicate: (row) => createModalRef.value?.openDuplicate(row.plan),
});
const { loading, error: listError, statusFilter, statusFilterOptions, filteredRows } = list;

function previewText(form: ScheduledPlanForm): string {
  const totalCents = form.amount.cents.value;
  if (totalCents === null || periods.value === null || periods.value < 1) {
    return t("scheduled.preview.autoHint");
  }
  let s: ReturnType<typeof installmentSchedule>;
  try {
    s = installmentSchedule(totalCents, periods.value);
  } catch {
    return t("scheduled.preview.autoHint");
  }
  const currency = reference.getCurrency(form.draft.currencyCode.value);
  const per = formatAmount(s.perPeriodCents, currency);
  if (s.lastPeriodCents === s.perPeriodCents) {
    return t("scheduled.preview.perPeriod", { amount: per });
  }
  return t("scheduled.preview.withLast", {
    per,
    last: formatAmount(s.lastPeriodCents, currency),
  });
}

function resolveSubmitSpec(form: ScheduledPlanForm): ScheduledPlanSubmitSpec | null {
  const totalCents = form.amount.cents.value;
  if (totalCents === null || totalCents <= 0) {
    message.warning(t("scheduled.form.totalPositive"));
    return null;
  }
  const totalOccurrences = periods.value;
  if (totalOccurrences === null || totalOccurrences < 1) {
    message.warning(t("scheduled.form.periodsMin"));
    return null;
  }
  if (totalCents < totalOccurrences) {
    message.warning(t("scheduled.form.totalBelowPeriods"));
    return null;
  }
  const s = installmentSchedule(totalCents, totalOccurrences);
  return {
    kind: "installment",
    amountCents: s.perPeriodCents,
    specific: { total_amount_cents: totalCents, total_occurrences: totalOccurrences },
  };
}

function onPrefill(plan: ScheduledTransactionWithExt, form: ScheduledPlanForm) {
  form.amount.text.value = String(
    centsToYuan(
      plan.total_amount_cents ?? plan.core.amount_cents,
      reference.getCurrency(plan.core.currency_code),
    ),
  );
  periods.value = plan.total_occurrences;
}

function onReset() {
  periods.value = null;
}

function progressText(row: InstallmentRow): string {
  const currency = reference.getCurrency(row.plan.core.currency_code);
  return row.detailFailed
    ? t("scheduled.list.loadFailed")
    : t("scheduled.progress.executed", {
        paid: formatAmount(row.ext.completedAmountCents, currency),
        total: formatAmount(row.plan.total_amount_cents ?? 0, currency),
        count: row.ext.completedCount,
        occurrences: row.plan.total_occurrences ?? 0,
      });
}

function progressPercentage(row: InstallmentRow): number {
  const total = row.plan.total_occurrences ?? 0;
  if (total <= 0) return 0;
  return Math.min(100, (row.ext.completedCount / total) * 100);
}

function progressColor(row: InstallmentRow): string {
  return progressPercentage(row) >= 100
    ? themeVars.value.successColor
    : accentColor(appStore.theme).base;
}

const columns = computed<DataTableColumns<InstallmentRow>>(() => {
  if (isMobileTier.value) {
    return [
      planMobileNoteColumn<InstallmentExt>((row) =>
        mobileSubLine(
          merchantDisplayName(reference, row.plan.merchant_id),
          reference.categoryPath(row.plan.core.category_id),
          accountDisplayName(reference, row.plan.core.account_id),
        ),
      ),
      {
        title: t("scheduled.column.totalAmount"),
        key: "total",
        minWidth: 120,
        sorter: (a, b) => (a.plan.total_amount_cents ?? 0) - (b.plan.total_amount_cents ?? 0),
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            h(
              "span",
              { class: "tabular-nums" },
              formatAmount(
                row.plan.total_amount_cents ?? 0,
                reference.getCurrency(row.plan.core.currency_code),
              ),
            ),
            h(
              "div",
              { style: MOBILE_SUB_STYLE, "data-testid": `inst-progress-${row.plan.core.id}` },
              [
                row.detailFailed
                  ? null
                  : h(NProgress, {
                      type: "line",
                      percentage: progressPercentage(row),
                      showIndicator: false,
                    }),
                h("span", progressText(row)),
              ],
            ),
            row.ext.next
              ? renderMobileNextChargeLine(
                  row,
                  reference,
                  themeVars.value.errorColor,
                  "next-installment",
                )
              : null,
          ]),
      },
      planMobileActionsColumn<InstallmentExt>((row) => list.rowActions(row)),
    ];
  }
  return [
    planNoteColumn<InstallmentExt>(),
    planMerchantColumn<InstallmentExt>(reference),
    planCategoryColumn<InstallmentExt>(reference),
    planAccountColumn<InstallmentExt>(reference),
    {
      title: t("scheduled.column.totalAmount"),
      key: "total",
      width: 110,
      align: "right",
      sorter: (a, b) => (a.plan.total_amount_cents ?? 0) - (b.plan.total_amount_cents ?? 0),
      render: (row) =>
        h(
          "span",
          { class: "tabular-nums" },
          formatAmount(
            row.plan.total_amount_cents ?? 0,
            reference.getCurrency(row.plan.core.currency_code),
          ),
        ),
    },
    {
      title: t("scheduled.column.progress"),
      key: "progress",
      minWidth: 190,
      render: (row) =>
        h("div", { "data-testid": `inst-progress-${row.plan.core.id}` }, [
          row.detailFailed
            ? null
            : h(NProgress, {
                type: "line",
                percentage: progressPercentage(row),
                color: progressColor(row),
                showIndicator: false,
                style: "max-width: 160px",
              }),
          h("span", progressText(row)),
          row.ext.next
            ? h("div", { style: "font-size: 12px; margin-top: 2px;" }, [
                renderNextChargeCell(
                  buildNextChargeOptions(
                    row,
                    reference,
                    themeVars.value.errorColor,
                    "next-installment",
                  ),
                ),
              ])
            : null,
        ]),
    },
    planRecurrenceColumn<InstallmentExt>(),
    planStartDateColumn<InstallmentExt>(),
    planStatusColumn<InstallmentExt>(),
    planActionsColumn<InstallmentExt>((row) => list.rowActions(row)),
  ];
});
</script>

<template>
  <ScheduledPlanPane
    ref="paneRef"
    :title="t('scheduled.pane.installmentList')"
    :create-label="t('scheduled.pane.createInstallment')"
    test-id-prefix="inst"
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
        kind="installment"
        :title="t('scheduled.pane.createInstallment')"
        :submit-label="t('scheduled.pane.createInstallmentSubmit')"
        test-id-prefix="inst"
        :note-placeholder="t('scheduled.form.installmentNotePlaceholder')"
        :custom-amount="true"
        :resolve-submit-spec="resolveSubmitSpec"
        :on-prefill="onPrefill"
        :on-reset="onReset"
        @created="list.load()"
      >
        <template #before-note="{ form, isMobileTier: modalMobile }">
          <NSpace vertical :size="12">
            <NFormItem :label="t('scheduled.form.totalAmount')" required>
              <NInput
                v-model:value="form.amount.text.value"
                :status="form.amount.status.value"
                data-testid="inst-total"
                :placeholder="t('scheduled.form.totalAmountPlaceholder')"
                :style="modalMobile ? { width: '100%' } : { width: '160px' }"
                @blur="form.amount.markBlurred"
              />
              <AppSelect
                :value="form.draft.currencyCode.value"
                :disabled="true"
                :options="form.options.currencyOptions.value"
                :style="modalMobile ? { width: '100%' } : { width: '130px', marginLeft: '8px' }"
              />
            </NFormItem>
            <NFormItem :label="t('scheduled.form.periods')" required>
              <NInputNumber
                v-model:value="periods"
                data-testid="inst-periods"
                :min="1"
                :precision="0"
                :placeholder="t('scheduled.form.periodsPlaceholder')"
                :style="modalMobile ? { width: '100%' } : { width: '160px' }"
              />
            </NFormItem>
            <NFormItem :label="t('scheduled.form.perPeriod')">
              <NText depth="3" style="font-size: 12px" data-testid="inst-preview">
                {{ previewText(form) }}
              </NText>
            </NFormItem>
          </NSpace>
        </template>
      </ScheduledPlanCreateModal>
    </template>
  </ScheduledPlanPane>
</template>

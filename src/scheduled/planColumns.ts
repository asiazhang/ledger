import { h, type VNodeChild } from "vue";
import type { DataTableBaseColumn } from "naive-ui";
import { t } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import type { ScheduledTransactionOccurrence } from "@ledger/types";
import {
  scheduledRecurrenceLabel,
  type ScheduledPlanRow,
  type ScheduledPlanRowAction,
} from "@ledger/scheduled-plan-list";
import { scheduledStatusLabel } from "@ledger/utils/scheduled";
import { MOBILE_CELL_STYLE, MOBILE_SUB_STYLE, mobileSubLine } from "@/components/mobile-cells";
import { renderPlanNoteCell } from "@/scheduled/failedBadge";
import ScheduledStatusTag from "@/scheduled/ScheduledStatusTag.vue";
import PlanRowActions from "@/scheduled/PlanRowActions.vue";
import {
  isNextOverdue,
  nextChargeText as buildNextChargeText,
  renderNextChargeCell,
  type NextChargeCellOptions,
} from "@/scheduled/nextChargeCell";
import type { useReferenceStore } from "@/stores/reference";

type ReferenceStore = ReturnType<typeof useReferenceStore>;

export function merchantDisplayName(reference: ReferenceStore, merchantId: string | null): string {
  const m = merchantId ? reference.merchantMap.get(merchantId) : undefined;
  return m?.name ?? "—";
}

export function accountDisplayName(reference: ReferenceStore, accountId: string): string {
  return reference.accountMap.get(accountId)?.name ?? accountId;
}

export function buildNextChargeOptions<E extends { next: ScheduledTransactionOccurrence | null }>(
  row: ScheduledPlanRow<E>,
  reference: ReferenceStore,
  errorColor: string,
  testIdPrefix: string,
): NextChargeCellOptions {
  const currency = reference.getCurrency(row.plan.core.currency_code);
  return {
    testId: `${testIdPrefix}-${row.plan.core.id}`,
    next: row.ext.next,
    detailFailed: row.detailFailed,
    errorColor,
    formatAmount: (cents) => formatAmount(cents, currency),
  };
}

export function planNoteColumn<E>(): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: t("scheduled.column.note"),
    key: "note",
    minWidth: 160,
    render: (row) =>
      renderPlanNoteCell(row.plan.core.note, row.plan.core.id, row.plan.failed_occurrences),
  };
}

export function planMerchantColumn<E>(
  reference: ReferenceStore,
): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: t("scheduled.column.merchant"),
    key: "merchant",
    minWidth: 110,
    render: (row) => merchantDisplayName(reference, row.plan.merchant_id),
  };
}

export function planCategoryColumn<E>(
  reference: ReferenceStore,
): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: t("scheduled.column.category"),
    key: "category",
    minWidth: 120,
    render: (row) => reference.categoryPath(row.plan.core.category_id) || "—",
  };
}

export function planAccountColumn<E>(
  reference: ReferenceStore,
  options: { key?: string; title?: string } = {},
): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: options.title ?? t("scheduled.column.account"),
    key: options.key ?? "account",
    minWidth: 110,
    render: (row) => accountDisplayName(reference, row.plan.core.account_id),
  };
}

export function planRecurrenceColumn<E>(): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: t("scheduled.column.recurrence"),
    key: "recurrence",
    width: 90,
    render: (row) =>
      scheduledRecurrenceLabel(row.plan.core.recurrence_type, row.plan.core.recurrence_interval),
  };
}

export function planStartDateColumn<E>(): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: t("scheduled.column.startDate"),
    key: "start_date",
    width: 100,
    sorter: (a, b) => a.plan.core.start_date.localeCompare(b.plan.core.start_date),
    render: (row) => row.plan.core.start_date,
  };
}

export function planStatusColumn<E>(): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: t("scheduled.column.status"),
    key: "status",
    width: 80,
    render: (row) => h(ScheduledStatusTag, { status: row.plan.core.status }),
  };
}

export function planNextColumn<E extends { next: ScheduledTransactionOccurrence | null }>(options: {
  title: string;
  reference: ReferenceStore;
  errorColor: string;
  testIdPrefix: string;
}): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: options.title,
    key: "next",
    minWidth: 170,
    sorter: (a, b) =>
      (a.ext.next?.scheduled_date ?? "0000-01-01").localeCompare(
        b.ext.next?.scheduled_date ?? "0000-01-01",
      ),
    render: (row) =>
      renderNextChargeCell(
        buildNextChargeOptions(row, options.reference, options.errorColor, options.testIdPrefix),
      ),
  };
}

export function planActionsColumn<E>(
  getActions: (row: ScheduledPlanRow<E>) => ScheduledPlanRowAction[],
): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: t("scheduled.column.actions"),
    key: "actions",
    width: 260,
    fixed: "right",
    render: (row) =>
      h(PlanRowActions, {
        actions: getActions(row),
        rowId: row.plan.core.id,
      }),
  };
}

export function planMobileNoteColumn<E>(
  renderSubLine2: (row: ScheduledPlanRow<E>) => string,
): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: t("scheduled.column.note"),
    key: "note",
    minWidth: 150,
    render: (row) =>
      h("div", { style: MOBILE_CELL_STYLE }, [
        renderPlanNoteCell(row.plan.core.note, row.plan.core.id, row.plan.failed_occurrences, true),
        h(
          "span",
          { style: MOBILE_SUB_STYLE },
          mobileSubLine(
            scheduledStatusLabel(row.plan.core.status),
            scheduledRecurrenceLabel(
              row.plan.core.recurrence_type,
              row.plan.core.recurrence_interval,
            ),
            row.plan.core.start_date,
          ),
        ),
        h("span", { style: MOBILE_SUB_STYLE }, renderSubLine2(row)),
      ]),
  };
}

export function renderMobileNextChargeLine<
  E extends { next: ScheduledTransactionOccurrence | null },
>(
  row: ScheduledPlanRow<E>,
  reference: ReferenceStore,
  errorColor: string,
  testIdPrefix: string,
): VNodeChild {
  const opts = buildNextChargeOptions(row, reference, errorColor, testIdPrefix);
  return h(
    "span",
    {
      style: isNextOverdue(row.ext.next)
        ? `${MOBILE_SUB_STYLE} color: ${errorColor}; opacity: 1;`
        : MOBILE_SUB_STYLE,
      "data-testid": opts.testId,
    },
    buildNextChargeText(opts),
  );
}

export function planMobileActionsColumn<E>(
  getActions: (row: ScheduledPlanRow<E>) => ScheduledPlanRowAction[],
): DataTableBaseColumn<ScheduledPlanRow<E>> {
  return {
    title: t("scheduled.column.actions"),
    key: "actions",
    width: 64,
    render: (row) =>
      h(PlanRowActions, {
        actions: getActions(row),
        rowId: row.plan.core.id,
        mobile: true,
      }),
  };
}

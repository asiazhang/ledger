import { h, type VNode } from "vue";
import { t } from "@ledger/i18n";
import { dayDiff, todayStr } from "@ledger/utils/date";
import { relativeDayLabel } from "@ledger/utils/scheduled";
import type { ScheduledTransactionOccurrence } from "@ledger/types";

export interface NextChargeCellOptions {
  testId: string;
  next: ScheduledTransactionOccurrence | null;
  detailFailed: boolean;
  errorColor: string;
  formatAmount: (cents: number) => string;
}

export function isNextOverdue(next: ScheduledTransactionOccurrence | null): boolean {
  return next ? (dayDiff(next.scheduled_date, todayStr()) ?? 0) < 0 : false;
}

export function nextChargeText(options: NextChargeCellOptions): string {
  if (!options.next) return options.detailFailed ? t("scheduled.list.loadFailed") : "—";
  const base = `${options.next.scheduled_date} · ${options.formatAmount(options.next.amount_cents)}`;
  const relative = relativeDayLabel(options.next.scheduled_date, todayStr());
  return relative ? `${base} · ${relative}` : base;
}

export function renderNextChargeCell(options: NextChargeCellOptions): VNode {
  if (!options.next) {
    return h("span", { "data-testid": options.testId }, nextChargeText(options));
  }
  const relative = relativeDayLabel(options.next.scheduled_date, todayStr());
  const overdue = isNextOverdue(options.next);
  return h(
    "span",
    {
      "data-testid": options.testId,
      style: overdue ? { color: options.errorColor } : undefined,
    },
    [
      h(
        "span",
        null,
        `${options.next.scheduled_date} · ${options.formatAmount(options.next.amount_cents)}`,
      ),
      relative ? h("span", null, ` · ${relative}`) : null,
    ],
  );
}

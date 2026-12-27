import { vt as t } from "../viewText";
import type {
  RecurrenceType,
  ScheduledKind,
  ScheduledStatus,
  ScheduledTransactionWithExt,
} from "../../../types";

export type ScheduledTab = "subscriptions" | "installments" | "transfers";

export const SCHEDULED_TABS: readonly ScheduledTab[] = [
  "subscriptions",
  "installments",
  "transfers",
];

export const KIND_TO_TAB: Record<ScheduledKind, ScheduledTab> = {
  subscription: "subscriptions",
  installment: "installments",
  scheduled_transfer: "transfers",
};

export const TAB_TO_KIND: Record<ScheduledTab, ScheduledKind> = {
  subscriptions: "subscription",
  installments: "installment",
  transfers: "scheduled_transfer",
};

export function isScheduledTab(v: unknown): v is ScheduledTab {
  return typeof v === "string" && (SCHEDULED_TABS as readonly string[]).includes(v);
}

export function statusBadgeClass(status: ScheduledStatus): string {
  if (status === "active") return "bg-success/15 text-success";
  if (status === "paused") return "bg-warning/15 text-warning";
  if (status === "completed") return "bg-info/15 text-info";
  return "bg-muted text-muted-foreground";
}

export function statusLabel(status: ScheduledStatus): string {
  return t(`scheduled.status.${status}`);
}

export function recurrenceLabel(type: RecurrenceType, interval: number): string {
  const unit = t(`scheduled.recurrence.${type}`);
  return interval > 1 ? `${interval} ${unit}` : unit;
}

export function formatNextCharge(row: ScheduledTransactionWithExt): string {
  if (!row.next_pending_occurrence) return "—";
  return row.next_pending_occurrence.scheduled_date;
}

export function isZeroExecutionActive(
  status: ScheduledStatus,
  thisYearNativeCents: number,
): boolean {
  return status === "active" && thisYearNativeCents === 0;
}

export function canTogglePauseResume(status: ScheduledStatus): boolean {
  return status === "active" || status === "paused";
}

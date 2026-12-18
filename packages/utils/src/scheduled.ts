import { t } from "@ledger/i18n";
import { dayDiff } from "./date";
import type { ScheduledStatus, ScheduledTransactionOccurrence } from "@ledger/types";

export type ScheduledStatusTagType = "default" | "warning" | "success";
export type OccurrenceStatusTagType = "default" | "info" | "warning" | "success" | "error";

export function scheduledStatusTagType(status: string): ScheduledStatusTagType {
  switch (status as ScheduledStatus) {
    case "paused":
      return "warning";
    case "completed":
      return "success";
    default:
      return "default";
  }
}

export function occurrenceStatusTagType(
  status: ScheduledTransactionOccurrence["status"],
): OccurrenceStatusTagType {
  switch (status) {
    case "pending":
      return "warning";
    case "processing":
      return "info";
    case "completed":
      return "success";
    case "failed":
      return "error";
    default:
      return "default";
  }
}

export function relativeDayLabel(dateStr: string, today: string): string | null {
  const diff = dayDiff(dateStr, today);
  if (diff === null) return null;
  if (diff > 0) return t("scheduled.list.dueInDays", { n: diff });
  if (diff < 0) return t("scheduled.list.overdueDays", { n: -diff });
  return t("scheduled.list.dueToday");
}

export function scheduledStatusLabel(status: string): string {
  switch (status as ScheduledStatus) {
    case "active":
      return t("scheduled.status.active");
    case "paused":
      return t("scheduled.status.paused");
    case "cancelled":
      return t("scheduled.status.cancelled");
    case "completed":
      return t("scheduled.status.completed");
    default:
      return status;
  }
}

export function occurrenceStatusLabel(status: ScheduledTransactionOccurrence["status"]): string {
  switch (status) {
    case "pending":
      return t("scheduled.occurrenceStatus.pending");
    case "processing":
      return t("scheduled.occurrenceStatus.processing");
    case "completed":
      return t("scheduled.occurrenceStatus.completed");
    case "failed":
      return t("scheduled.occurrenceStatus.failed");
    case "cancelled":
      return t("scheduled.occurrenceStatus.cancelled");
    default:
      return status;
  }
}

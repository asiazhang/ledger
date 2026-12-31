import { t } from "nsh/i18n";
import type {
  RecurrenceType,
  ScheduledKind,
  ScheduledStatus,
  ScheduledTransactionWithExt,
} from "../../types";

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
  if (status === "active") return "bg-success/15";
  if (status === "paused") return "bg-chart-3/15";
  if (status === "completed") return "bg-info/15";
  return "bg-muted";
}

export function statusBadgeTextClass(status: ScheduledStatus): string {
  if (status === "active") return "text-success font-medium";
  if (status === "paused") return "text-chart-3 font-medium";
  if (status === "completed") return "text-info font-medium";
  return "text-muted-foreground font-medium";
}

export function planNameTextClass(status: ScheduledStatus): string {
  if (status === "paused") return "text-chart-3";
  if (status === "completed") return "text-info";
  if (status === "cancelled") return "text-muted-foreground";
  return "text-foreground";
}

export function cycleBadgeClass(type: RecurrenceType, interval: number): string {
  if (type === "yearly" && interval === 1) return "bg-warning/15 border border-warning/30";
  if (type === "monthly" && interval === 1) return "bg-info/12 border border-info/25";
  return "bg-secondary border border-border/60";
}

export function cycleBadgeTextClass(type: RecurrenceType, interval: number): string {
  if (type === "yearly" && interval === 1) return "text-warning";
  if (type === "monthly" && interval === 1) return "text-info";
  return "text-muted-foreground";
}

export function statusLabel(status: ScheduledStatus): string {
  return t(`scheduled.status.${status}`);
}

export function recurrenceLabel(type: RecurrenceType, interval: number): string {
  if (type === "monthly" && interval === 3) return t("scheduled.cycle.quarterly");
  if (type === "monthly" && interval === 6) return t("scheduled.cycle.semiannual");
  if (interval <= 1) return t(`scheduled.recurrence.${type}`);
  const unitKey =
    type === "daily"
      ? "scheduled.recurrence.unitDaily"
      : type === "weekly"
        ? "scheduled.recurrence.unitWeekly"
        : type === "yearly"
          ? "scheduled.recurrence.unitYearly"
          : "scheduled.recurrence.unitMonthly";
  return t("scheduled.recurrence.everyN", { n: interval, unit: t(unitKey) });
}

export type CyclePreset = "monthly" | "quarterly" | "semiannual" | "yearly";

export const CYCLE_PRESETS: readonly CyclePreset[] = [
  "monthly",
  "quarterly",
  "semiannual",
  "yearly",
];

export function cyclePresetToRecurrence(preset: CyclePreset): {
  type: RecurrenceType;
  interval: number;
} {
  if (preset === "quarterly") return { type: "monthly", interval: 3 };
  if (preset === "semiannual") return { type: "monthly", interval: 6 };
  if (preset === "yearly") return { type: "yearly", interval: 1 };
  return { type: "monthly", interval: 1 };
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

export interface DueRelativeInfo {
  days: number;
  isOverdue: boolean;
}

export function computeDueRelative(isoDate: string, todayIso?: string): DueRelativeInfo | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return null;
  const targetMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  let baseMs: number;
  if (todayIso) {
    const tm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayIso.trim());
    if (!tm) return null;
    baseMs = Date.UTC(Number(tm[1]), Number(tm[2]) - 1, Number(tm[3]));
  } else {
    const now = new Date();
    baseMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  }
  const days = Math.round((targetMs - baseMs) / 86_400_000);
  return { days, isOverdue: days < 0 };
}

export function splitInstallmentCents(
  totalCents: number,
  periods: number,
): { perCents: number; lastCents: number } | null {
  if (
    !Number.isInteger(periods) ||
    periods < 1 ||
    !Number.isFinite(totalCents) ||
    totalCents <= 0
  ) {
    return null;
  }
  if (totalCents < periods) return null;
  const perCents = Math.floor(totalCents / periods);
  const lastCents = totalCents - perCents * (periods - 1);
  return { perCents, lastCents };
}

export type InterestInputMode = "total_interest" | "per_interest" | "total_amount";

export const INTEREST_INPUT_MODES: readonly InterestInputMode[] = [
  "total_interest",
  "per_interest",
  "total_amount",
];

export interface InstallmentScheduleSplit {
  perTotalCents: number;
  lastTotalCents: number;
  perInterestCents: number;
  lastInterestCents: number;
  perPrincipalCents: number;
  lastPrincipalCents: number;
}

export function splitInstallmentSchedule(
  totalAmountCents: number,
  totalInterestCents: number,
  periods: number,
): InstallmentScheduleSplit | null {
  if (
    !Number.isInteger(periods) ||
    periods < 1 ||
    !Number.isFinite(totalAmountCents) ||
    totalAmountCents < periods ||
    !Number.isFinite(totalInterestCents) ||
    totalInterestCents < 0 ||
    totalInterestCents >= totalAmountCents
  ) {
    return null;
  }
  const perTotalCents = Math.floor(totalAmountCents / periods);
  const lastTotalCents = totalAmountCents - perTotalCents * (periods - 1);
  const perInterestCents = Math.floor(totalInterestCents / periods);
  const lastInterestCents = totalInterestCents - perInterestCents * (periods - 1);
  return {
    perTotalCents,
    lastTotalCents,
    perInterestCents,
    lastInterestCents,
    perPrincipalCents: perTotalCents - perInterestCents,
    lastPrincipalCents: lastTotalCents - lastInterestCents,
  };
}

export function resolveInstallmentTotals(
  principalCents: number | null,
  periods: number | null,
  mode: InterestInputMode,
  modeValueCents: number | null,
): { totalAmountCents: number; totalInterestCents: number } | null {
  if (principalCents === null || !Number.isFinite(principalCents) || principalCents <= 0) {
    return null;
  }
  if (periods === null || !Number.isInteger(periods) || periods < 1) {
    return null;
  }
  const value = modeValueCents ?? 0;
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  if (mode === "total_interest") {
    return {
      totalAmountCents: principalCents + value,
      totalInterestCents: value,
    };
  }
  if (mode === "per_interest") {
    const totalInterestCents = value * periods;
    return {
      totalAmountCents: principalCents + totalInterestCents,
      totalInterestCents,
    };
  }
  if (modeValueCents === null) {
    return {
      totalAmountCents: principalCents,
      totalInterestCents: 0,
    };
  }
  if (value < principalCents) {
    return null;
  }
  return {
    totalAmountCents: value,
    totalInterestCents: value - principalCents,
  };
}

export function composeStartDate(yearMonth: string, day: number): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(yearMonth.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12) return null;
  const maxDay = new Date(year, month, 0).getDate();
  const clampedDay = Math.min(Math.max(1, Math.round(day)), maxDay);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

export function resolveEarliestSubscriptionYear(
  dates: readonly (string | null | undefined)[],
  currentYear: number,
): number {
  let minYear = currentYear;
  for (const d of dates) {
    if (!d || !/^\d{4}/.test(d)) continue;
    const parsed = Number(d.slice(0, 4));
    if (Number.isInteger(parsed) && parsed >= 1 && parsed < minYear) {
      minYear = parsed;
    }
  }
  return minYear;
}

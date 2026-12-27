import { t } from "../../i18n";
import { formatAmount } from "../../money";
import type { Account, Currency, SavingsGoalProgress } from "../../types";

export const ALLOWED_SAVINGS_ACCOUNT_TYPES = new Set([
  "cash",
  "bank",
  "ewallet",
  "investment",
  "other",
]);

export function isAllowedSavingsAccount(a: Account): boolean {
  return (
    ALLOWED_SAVINGS_ACCOUNT_TYPES.has(a.type) && !a.is_archived && !a.is_hidden && !a.is_deleted
  );
}

export function goalSavedPercent(row: SavingsGoalProgress): number {
  return row.goal.target_amount_cents > 0
    ? Math.round((row.saved_cents / row.goal.target_amount_cents) * 100)
    : 0;
}

export function isGoalOverdue(row: SavingsGoalProgress, todayIso: string): boolean {
  return !row.achieved && row.goal.deadline !== null && row.goal.deadline < todayIso;
}

export interface GoalProjectionLine {
  text: string;
  tone?: "success" | "error";
  action?: "edit" | "scheduled";
}

export function buildGoalProjectionLines(
  row: SavingsGoalProgress,
  currency: Currency | undefined,
  showScheduledShortcut: boolean,
): GoalProjectionLine[] {
  const setupAction = showScheduledShortcut ? "scheduled" : "edit";
  const lines: GoalProjectionLine[] = [];
  if (row.achieved) return lines;

  if (row.pace_monthly_cents !== null) {
    lines.push({
      text: t(
        row.pace_source === "plan"
          ? "savingsGoals.projection.planPace"
          : "savingsGoals.projection.manualPace",
        { amount: formatAmount(row.pace_monthly_cents, currency) },
      ),
    });
  }
  if (row.goal.deadline === null) {
    if (row.eta_months !== null) {
      lines.push({ text: t("savingsGoals.projection.etaMonths", { n: row.eta_months }) });
      if (row.eta_month !== null) {
        lines.push({ text: t("savingsGoals.projection.etaMonth", { ym: row.eta_month }) });
      }
    } else {
      lines.push({ text: t("savingsGoals.projection.setupGuide"), action: setupAction });
    }
  } else if (row.required_monthly_cents !== null) {
    lines.push({
      text: t("savingsGoals.projection.requiredMonthly", {
        amount: formatAmount(row.required_monthly_cents, currency),
      }),
    });
    if (row.pace_delta_cents !== null) {
      const amount = formatAmount(Math.abs(row.pace_delta_cents), currency);
      lines.push(
        row.pace_delta_cents >= 0
          ? { text: t("savingsGoals.projection.ahead", { amount }), tone: "success" }
          : { text: t("savingsGoals.projection.behind", { amount }), tone: "error" },
      );
    } else {
      lines.push({ text: t("savingsGoals.projection.requiredGuide"), action: setupAction });
    }
  } else {
    lines.push({ text: t("savingsGoals.projection.deadlinePassed") });
  }
  return lines;
}

export interface ActiveGoalsSummary {
  count: number;
  savedCents: number;
  targetCents: number;
  remainingCents: number;
  percent: number;
  currencyCode: string;
}

export function computeActiveGoalsSummary(
  rows: readonly SavingsGoalProgress[],
): ActiveGoalsSummary | null {
  if (rows.length === 0) return null;
  const savedCents = rows.reduce((sum, row) => sum + row.saved_cents, 0);
  const targetCents = rows.reduce((sum, row) => sum + row.goal.target_amount_cents, 0);
  const remainingCents = rows.reduce((sum, row) => sum + row.remaining_cents, 0);
  return {
    count: rows.length,
    savedCents,
    targetCents,
    remainingCents,
    percent: targetCents > 0 ? Math.round((savedCents / targetCents) * 100) : 0,
    currencyCode: rows[0].currency_code,
  };
}

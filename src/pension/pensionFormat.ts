import { t } from "@ledger/i18n";
import { amountPrivacyEnabled, AMOUNT_PRIVACY_MASK } from "@ledger/money";
import type {
  PensionEstimate,
  PensionProfile,
  PensionProfileInput,
  ExpenseCoverageTier,
} from "@ledger/types";

export type FutureContributionPath = "employed" | "stopped" | "flexible";

export function futurePathOfProfile(profile: {
  employment_end_year_month: string | null;
  flexible_contribution_index: number | null;
}): FutureContributionPath {
  if (profile.employment_end_year_month === null) return "employed";
  return profile.flexible_contribution_index !== null ? "flexible" : "stopped";
}

export function futurePathSummaryText(source: {
  employment_end_year_month: string | null;
  flexible_contribution_index: number | null;
}): string {
  const path = futurePathOfProfile(source);
  if (path === "employed") return t("pension.wizard.continueStatusYes");
  if (path === "flexible") {
    return t("pension.wizard.continueStatusFlexibleAt", {
      ym: source.employment_end_year_month ?? "",
      index: Number((source.flexible_contribution_index ?? 0).toFixed(2)),
    });
  }
  return t("pension.wizard.continueStatusStoppedAt", {
    ym: source.employment_end_year_month ?? "",
  });
}

export type BreakdownTone = "primary" | "secondary" | "accent";

export interface BreakdownLeg {
  testid: string;
  tone: BreakdownTone;
  label: string;
  tooltip: string;
  nominalCents: number;
  pvCents: number;
  share: number;
}

export function profileToInput(profile: PensionProfile): PensionProfileInput {
  return {
    birth_year_month: profile.birth_year_month,
    category: profile.category,
    contributed_months: profile.contributed_months,
    personal_account_balance_cents: profile.personal_account_balance_cents,
    current_contribution_base_cents: profile.current_contribution_base_cents,
    local_avg_wage_cents: profile.local_avg_wage_cents,
    city_code: profile.city_code,
    employment_end_year_month: profile.employment_end_year_month,
    flexible_contribution_index: profile.flexible_contribution_index,
    retirement_age_override: profile.retirement_age_override,
    wage_growth_rate: profile.wage_growth_rate,
    base_growth_rate: profile.base_growth_rate,
    account_interest_rate: profile.account_interest_rate,
    historical_avg_index: profile.historical_avg_index,
    inflation_rate: profile.inflation_rate,
    life_expectancy_age: profile.life_expectancy_age,
    post_retirement_return_rate: profile.post_retirement_return_rate,
    personal_savings_enabled: profile.personal_savings_enabled,
    personal_savings_source: profile.personal_savings_source,
    personal_savings_manual_balance_cents: profile.personal_savings_manual_balance_cents,
    personal_savings_monthly_contribution_cents:
      profile.personal_savings_monthly_contribution_cents,
    personal_savings_pre_return_rate: profile.personal_savings_pre_return_rate,
    bound_account_ids: [...profile.bound_account_ids],
    bound_goal_ids: [...profile.bound_goal_ids],
    monthly_contribution_override_cents: profile.monthly_contribution_override_cents,
    pre_retirement_monthly_expense_cents: profile.pre_retirement_monthly_expense_cents,
  };
}

export function isValidBirthYearMonth(raw: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(raw.trim());
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  return year >= 1900 && year <= 2100 && month >= 1 && month <= 12;
}

export function formatAgeText(years: number, months: number): string {
  if (months === 0) return t("pension.form.ageYearsOnly", { years });
  return t("pension.form.ageYearsMonths", { years, months });
}

export function formatDurationMonths(months: number): string {
  const safe = Math.max(0, Math.floor(months));
  return formatAgeText(Math.floor(safe / 12), safe % 12);
}

export function formatCountdownText(monthsToRetirement: number, alreadyRetired: boolean): string {
  if (alreadyRetired || monthsToRetirement <= 0) {
    return t("pension.overview.kpiCountdownReached");
  }
  const years = Math.floor(monthsToRetirement / 12);
  const months = monthsToRetirement % 12;
  if (years > 0 && months > 0) {
    return t("pension.overview.kpiCountdownYearsMonths", { years, months });
  }
  if (years > 0) {
    return t("pension.overview.kpiCountdownYearsOnly", { years });
  }
  return t("pension.overview.kpiCountdownMonthsOnly", { months });
}

export function formatShare(share: number): string {
  if (amountPrivacyEnabled.value) return AMOUNT_PRIVACY_MASK;
  return `${Math.round(share * 100)}%`;
}

export function formatPctRate(rate: number): string {
  if (amountPrivacyEnabled.value) return AMOUNT_PRIVACY_MASK;
  return `${Math.round(rate * 100)}%`;
}

export function pctWidth(value: number, max: number): string {
  if (max <= 0 || value <= 0) return "0%";
  return `${Math.min(100, (value / max) * 100).toFixed(2)}%`;
}

export function coverageScalePct(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return (Math.min(150, rate * 100) / 150) * 100;
}

export function tierTagType(tier: ExpenseCoverageTier): "error" | "warning" | "success" {
  if (tier === "tight") return "error";
  if (tier === "balanced") return "warning";
  return "success";
}

export function tierLabel(tier: ExpenseCoverageTier): string {
  return t(`pension.result.coverageTiers.${tier}`);
}

export function buildBreakdownLegs(est: PensionEstimate): BreakdownLeg[] {
  const legs: BreakdownLeg[] = [
    {
      testid: "pension-leg-base",
      tone: "primary",
      label: t("pension.result.baseLeg"),
      tooltip: t("pension.result.baseLegTooltip"),
      nominalCents: est.basic_pension_base_nominal_cents,
      pvCents: est.basic_pension_base_pv_cents,
      share: est.basic_pension_base_share,
    },
    {
      testid: "pension-leg-personal",
      tone: "secondary",
      label: t("pension.result.personalLeg"),
      tooltip: t("pension.result.personalLegTooltip"),
      nominalCents: est.basic_pension_personal_nominal_cents,
      pvCents: est.basic_pension_personal_pv_cents,
      share: est.basic_pension_personal_share,
    },
  ];
  if (est.personal_savings_enabled) {
    legs.push({
      testid: "pension-leg-savings",
      tone: "accent",
      label: t("pension.result.personalSavingsLeg"),
      tooltip: t("pension.result.personalSavingsLegTooltip"),
      nominalCents: est.personal_savings_monthly_nominal_cents,
      pvCents: est.personal_savings_monthly_pv_cents,
      share: est.personal_savings_share,
    });
  }
  return legs;
}

export function getArchivedBoundNames(est: PensionEstimate): string[] {
  return [...est.bound_account_statuses, ...est.bound_goal_statuses]
    .filter((s) => s.state === "archived")
    .map((s) => s.name);
}

export function getDeletedBoundNames(est: PensionEstimate): string[] {
  return [...est.bound_account_statuses, ...est.bound_goal_statuses]
    .filter((s) => s.state === "deleted")
    .map((s) => s.name);
}

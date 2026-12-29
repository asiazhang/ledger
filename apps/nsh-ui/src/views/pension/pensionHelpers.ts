import { vt as t } from "../viewText";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled } from "../../money";
import { loadLocal, removeLocal, saveLocal } from "../../state/storage";
import type {
  ExpenseCoverageTier,
  ParticipantCategory,
  PensionEstimate,
  PensionProfile,
  PensionProfileInput,
} from "../../types";

export const UNFINISHED_PENSION_CONFIG_KEY = "pension_unfinished_config";

export const CONTRIBUTED_MONTHS_MIN = 0;
export const CONTRIBUTED_MONTHS_MAX = 720;
export const CONTRIBUTION_INDEX_MIN = 0.6;
export const CONTRIBUTION_INDEX_MAX = 3.0;
export const RETIREMENT_AGE_OVERRIDE_MIN = 40;
export const RETIREMENT_AGE_OVERRIDE_MAX = 70;
export const LIFE_EXPECTANCY_MIN = 40;
export const LIFE_EXPECTANCY_MAX = 120;
export const RATE_PCT_MIN = -50;
export const RATE_PCT_MAX = 50;

export type FutureContributionPath = "employed" | "stopped" | "flexible";

export interface UnfinishedPensionSnapshot {
  input: Partial<PensionProfileInput>;
  savedAt: string;
}

export function loadUnfinishedConfig(): UnfinishedPensionSnapshot | null {
  return loadLocal<UnfinishedPensionSnapshot | null>(UNFINISHED_PENSION_CONFIG_KEY, null);
}

export function saveUnfinishedConfig(
  input: Partial<PensionProfileInput>,
): UnfinishedPensionSnapshot {
  const snap: UnfinishedPensionSnapshot = { input, savedAt: new Date().toISOString() };
  saveLocal(UNFINISHED_PENSION_CONFIG_KEY, snap);
  return snap;
}

export function clearUnfinishedConfig(): void {
  removeLocal(UNFINISHED_PENSION_CONFIG_KEY);
}

export function hasUnfinishedConfig(): boolean {
  const snap = loadUnfinishedConfig();
  return snap !== null && snap.input !== null;
}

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

export interface BreakdownLeg {
  testid: string;
  barClass: string;
  dotClass: string;
  label: string;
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
    bound_goal_ids: [...profile.bound_goal_ids],
    legacy_bound_account_ids: [...(profile.legacy_bound_account_ids ?? [])],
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

export function roundPctFromRate(rate: number): number {
  return Number((rate * 100).toFixed(2));
}

function yearMonthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function formatYearMonth(index: number): string {
  const year = Math.floor(index / 12);
  const month = (((index % 12) + 12) % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

export function computeEffectiveRetirement(
  birthYearMonth: string,
  category: ParticipantCategory,
  retirementAgeOverride: number | null,
): { yearMonth: string; ageYears: number; ageMonths: number } | null {
  if (!isValidBirthYearMonth(birthYearMonth)) return null;
  const [yStr, mStr] = birthYearMonth.trim().split("-");
  const birthIdx = yearMonthIndex(Number(yStr), Number(mStr));
  let statutoryTotalMonths: number;
  if (category === "male") {
    const start = yearMonthIndex(1965, 1);
    statutoryTotalMonths =
      birthIdx < start ? 720 : 720 + Math.min(36, Math.floor((birthIdx - start) / 4) + 1);
  } else if (category === "female_55") {
    const start = yearMonthIndex(1970, 1);
    statutoryTotalMonths =
      birthIdx < start ? 660 : 660 + Math.min(36, Math.floor((birthIdx - start) / 4) + 1);
  } else {
    const start = yearMonthIndex(1975, 1);
    statutoryTotalMonths =
      birthIdx < start ? 600 : 600 + Math.min(60, Math.floor((birthIdx - start) / 2) + 1);
  }
  const hasValidOverride =
    retirementAgeOverride !== null &&
    Number.isInteger(retirementAgeOverride) &&
    retirementAgeOverride >= RETIREMENT_AGE_OVERRIDE_MIN &&
    retirementAgeOverride <= RETIREMENT_AGE_OVERRIDE_MAX;
  const effectiveTotalMonths = hasValidOverride
    ? (retirementAgeOverride as number) * 12
    : statutoryTotalMonths;
  return {
    yearMonth: formatYearMonth(birthIdx + effectiveTotalMonths),
    ageYears: Math.floor(effectiveTotalMonths / 12),
    ageMonths: effectiveTotalMonths % 12,
  };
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
  if (years > 0) return t("pension.overview.kpiCountdownYearsOnly", { years });
  return t("pension.overview.kpiCountdownMonthsOnly", { months });
}

export function formatShare(share: number): string {
  if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
  return `${Math.round(share * 100)}%`;
}

export function formatPctRate(rate: number): string {
  if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
  return `${Math.round(rate * 100)}%`;
}

export function pctValue(value: number, max: number): number {
  if (max <= 0 || value <= 0) return 0;
  return Math.min(100, (value / max) * 100);
}

export function coverageScalePct(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return (Math.min(150, rate * 100) / 150) * 100;
}

export function tierBadgeClass(tier: ExpenseCoverageTier): string {
  if (tier === "tight") return "bg-destructive/15 text-destructive";
  if (tier === "balanced") return "bg-warning/15 text-warning";
  return "bg-success/15 text-success";
}

export function tierLabel(tier: ExpenseCoverageTier): string {
  return t(`pension.result.coverageTiers.${tier}`);
}

export function buildBreakdownLegs(est: PensionEstimate): BreakdownLeg[] {
  const legs: BreakdownLeg[] = [
    {
      testid: "pension-leg-base",
      barClass: "bg-primary",
      dotClass: "bg-primary",
      label: t("pension.result.baseLeg"),
      nominalCents: est.basic_pension_base_nominal_cents,
      pvCents: est.basic_pension_base_pv_cents,
      share: est.basic_pension_base_share,
    },
    {
      testid: "pension-leg-personal",
      barClass: "bg-success",
      dotClass: "bg-success",
      label: t("pension.result.personalLeg"),
      nominalCents: est.basic_pension_personal_nominal_cents,
      pvCents: est.basic_pension_personal_pv_cents,
      share: est.basic_pension_personal_share,
    },
  ];
  if (est.personal_savings_enabled) {
    legs.push({
      testid: "pension-leg-savings",
      barClass: "bg-warning",
      dotClass: "bg-warning",
      label: t("pension.result.personalSavingsLeg"),
      nominalCents: est.personal_savings_monthly_nominal_cents,
      pvCents: est.personal_savings_monthly_pv_cents,
      share: est.personal_savings_share,
    });
  }
  return legs;
}

export function getArchivedBoundNames(est: PensionEstimate): string[] {
  return est.bound_goal_statuses.filter((s) => s.state === "archived").map((s) => s.name);
}

export function getDeletedBoundNames(est: PensionEstimate): string[] {
  return est.bound_goal_statuses.filter((s) => s.state === "deleted").map((s) => s.name);
}

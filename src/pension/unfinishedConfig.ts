import { loadLocal, removeLocal, saveLocal } from "@ledger/storage";
import type { ParticipantCategory } from "@ledger/types";
import { isValidBirthYearMonth, type FutureContributionPath } from "./pensionFormat";

export type { FutureContributionPath };

export const UNFINISHED_CONFIG_KEY = "pension:unfinished_config:v1";

export type UnfinishedStep = 1 | 2 | 3 | 4;

export interface UnfinishedConfigFields {
  birthYearMonth: string | null;
  category: ParticipantCategory;
  contributedMonths: number | null;
  personalAccountYuan: number | null;
  currentBaseYuan: number | null;
  localAvgWageYuan: number | null;
  futurePath: FutureContributionPath;
  employmentEndYearMonth: string | null;
  flexibleContributionIndex: number | null;
  retirementAgeOverride: number | null;
  wageGrowthPct: number | null;
  baseGrowthPct: number | null;
  accountInterestPct: number | null;
  historicalAvgIndex: number | null;
  inflationPct: number | null;
  lifeExpectancyAge: number | null;
  postRetirementReturnPct: number | null;
  personalSavingsEnabled: boolean;
  personalSavingsPreReturnPct: number | null;
  boundGoalIds: string[];
  monthlyContributionOverrideYuan: number | null;
  preRetirementMonthlyIncomeYuan: number | null;
  targetMonthlyExpenseYuan: number | null;
}

export interface UnfinishedConfigSnapshot {
  version: 1;
  savedAt: string;
  step: UnfinishedStep;
  fields: UnfinishedConfigFields;
  baseAutoDerived: boolean;
  incomeAutoFilled: boolean;
  expenseAutoFilledSource: "budget" | "recent_expense" | null;
}

export function clampUnfinishedStep(value: number): UnfinishedStep {
  if (value === 2 || value === 3 || value === 4) return value;
  return 1;
}

export function unfinishedSnapshotJson(snapshot: {
  step: number;
  fields: UnfinishedConfigFields;
  baseAutoDerived: boolean;
  incomeAutoFilled: boolean;
  expenseAutoFilledSource: "budget" | "recent_expense" | null;
}): string {
  return JSON.stringify([
    clampUnfinishedStep(snapshot.step),
    snapshot.fields.birthYearMonth,
    snapshot.fields.category,
    snapshot.fields.contributedMonths,
    snapshot.fields.personalAccountYuan,
    snapshot.fields.currentBaseYuan,
    snapshot.fields.localAvgWageYuan,
    snapshot.fields.futurePath,
    snapshot.fields.employmentEndYearMonth,
    snapshot.fields.flexibleContributionIndex,
    snapshot.fields.retirementAgeOverride,
    snapshot.fields.wageGrowthPct,
    snapshot.fields.baseGrowthPct,
    snapshot.fields.accountInterestPct,
    snapshot.fields.historicalAvgIndex,
    snapshot.fields.inflationPct,
    snapshot.fields.lifeExpectancyAge,
    snapshot.fields.postRetirementReturnPct,
    snapshot.fields.personalSavingsEnabled,
    snapshot.fields.personalSavingsPreReturnPct,
    snapshot.fields.boundGoalIds,
    snapshot.fields.monthlyContributionOverrideYuan,
    snapshot.fields.preRetirementMonthlyIncomeYuan,
    snapshot.fields.targetMonthlyExpenseYuan,
    snapshot.baseAutoDerived,
    snapshot.incomeAutoFilled,
    snapshot.expenseAutoFilledSource,
  ]);
}

function centsOf(yuan: number | null): number | null {
  if (yuan === null || !Number.isFinite(yuan)) return null;
  return Math.round(yuan * 100);
}

function filledCentsLegal(yuan: number | null, positive: boolean): boolean {
  if (yuan === null) return true;
  const cents = centsOf(yuan);
  if (cents === null) return false;
  return positive ? cents > 0 : cents >= 0;
}

function filledRateLegal(pct: number | null): boolean {
  if (pct === null) return true;
  return Number.isFinite(pct) && pct >= -50 && pct <= 50;
}

export function filledFieldsLegal(fields: UnfinishedConfigFields): boolean {
  if (fields.birthYearMonth !== null && !isValidBirthYearMonth(fields.birthYearMonth.trim())) {
    return false;
  }
  if (
    fields.contributedMonths !== null &&
    (!Number.isInteger(fields.contributedMonths) ||
      fields.contributedMonths < 0 ||
      fields.contributedMonths > 720)
  ) {
    return false;
  }
  if (
    fields.employmentEndYearMonth !== null &&
    !isValidBirthYearMonth(fields.employmentEndYearMonth.trim())
  ) {
    return false;
  }
  if (
    fields.flexibleContributionIndex !== null &&
    (!Number.isFinite(fields.flexibleContributionIndex) ||
      fields.flexibleContributionIndex < 0.6 ||
      fields.flexibleContributionIndex > 3.0)
  ) {
    return false;
  }
  if (!filledCentsLegal(fields.personalAccountYuan, false)) return false;
  if (!filledCentsLegal(fields.currentBaseYuan, false)) return false;
  if (!filledCentsLegal(fields.localAvgWageYuan, true)) return false;
  if (
    fields.retirementAgeOverride !== null &&
    (!Number.isInteger(fields.retirementAgeOverride) ||
      fields.retirementAgeOverride < 40 ||
      fields.retirementAgeOverride > 70)
  ) {
    return false;
  }
  if (!filledRateLegal(fields.wageGrowthPct)) return false;
  if (!filledRateLegal(fields.baseGrowthPct)) return false;
  if (!filledRateLegal(fields.accountInterestPct)) return false;
  if (!filledRateLegal(fields.inflationPct)) return false;
  if (!filledRateLegal(fields.postRetirementReturnPct)) return false;
  if (!filledRateLegal(fields.personalSavingsPreReturnPct)) return false;
  if (
    fields.historicalAvgIndex !== null &&
    (!Number.isFinite(fields.historicalAvgIndex) ||
      fields.historicalAvgIndex < 0.6 ||
      fields.historicalAvgIndex > 3.0)
  ) {
    return false;
  }
  if (
    fields.lifeExpectancyAge !== null &&
    (!Number.isInteger(fields.lifeExpectancyAge) ||
      fields.lifeExpectancyAge < 40 ||
      fields.lifeExpectancyAge > 120)
  ) {
    return false;
  }
  if (!filledCentsLegal(fields.monthlyContributionOverrideYuan, false)) return false;
  if (!filledCentsLegal(fields.preRetirementMonthlyIncomeYuan, false)) return false;
  if (!filledCentsLegal(fields.targetMonthlyExpenseYuan, false)) return false;
  return true;
}

function isNullableFiniteNumber(value: unknown): boolean {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function isValidFields(value: unknown): value is UnfinishedConfigFields {
  if (typeof value !== "object" || value === null) return false;
  const f = value as Record<string, unknown>;
  return (
    isNullableString(f.birthYearMonth) &&
    (f.category === "male" || f.category === "female_55" || f.category === "female_50") &&
    isNullableFiniteNumber(f.contributedMonths) &&
    isNullableFiniteNumber(f.personalAccountYuan) &&
    isNullableFiniteNumber(f.currentBaseYuan) &&
    isNullableFiniteNumber(f.localAvgWageYuan) &&
    (f.futurePath === "employed" || f.futurePath === "stopped" || f.futurePath === "flexible") &&
    isNullableString(f.employmentEndYearMonth) &&
    isNullableFiniteNumber(f.flexibleContributionIndex) &&
    isNullableFiniteNumber(f.retirementAgeOverride) &&
    isNullableFiniteNumber(f.wageGrowthPct) &&
    isNullableFiniteNumber(f.baseGrowthPct) &&
    isNullableFiniteNumber(f.accountInterestPct) &&
    isNullableFiniteNumber(f.historicalAvgIndex) &&
    isNullableFiniteNumber(f.inflationPct) &&
    isNullableFiniteNumber(f.lifeExpectancyAge) &&
    isNullableFiniteNumber(f.postRetirementReturnPct) &&
    typeof f.personalSavingsEnabled === "boolean" &&
    isNullableFiniteNumber(f.personalSavingsPreReturnPct) &&
    Array.isArray(f.boundGoalIds) &&
    f.boundGoalIds.every((id) => typeof id === "string") &&
    isNullableFiniteNumber(f.monthlyContributionOverrideYuan) &&
    isNullableFiniteNumber(f.preRetirementMonthlyIncomeYuan) &&
    isNullableFiniteNumber(f.targetMonthlyExpenseYuan)
  );
}

export function readUnfinishedConfig(): UnfinishedConfigSnapshot | null {
  const raw = loadLocal<unknown>(UNFINISHED_CONFIG_KEY, null);
  if (typeof raw !== "object" || raw === null) return null;
  const snapshot = raw as Record<string, unknown>;
  if (snapshot.version !== 1) return null;
  if (typeof snapshot.savedAt !== "string" || snapshot.savedAt.length === 0) return null;
  if (snapshot.step !== 1 && snapshot.step !== 2 && snapshot.step !== 3 && snapshot.step !== 4) {
    return null;
  }
  if (!isValidFields(snapshot.fields)) return null;
  if (typeof snapshot.baseAutoDerived !== "boolean") return null;
  if (typeof snapshot.incomeAutoFilled !== "boolean") return null;
  if (
    snapshot.expenseAutoFilledSource !== null &&
    snapshot.expenseAutoFilledSource !== "budget" &&
    snapshot.expenseAutoFilledSource !== "recent_expense"
  ) {
    return null;
  }
  if (!filledFieldsLegal(snapshot.fields)) return null;
  return snapshot as unknown as UnfinishedConfigSnapshot;
}

export function writeUnfinishedConfig(snapshot: UnfinishedConfigSnapshot): boolean {
  return saveLocal(UNFINISHED_CONFIG_KEY, snapshot);
}

export function clearUnfinishedConfig(): void {
  removeLocal(UNFINISHED_CONFIG_KEY);
}

export function hasUnfinishedConfig(): boolean {
  return readUnfinishedConfig() !== null;
}

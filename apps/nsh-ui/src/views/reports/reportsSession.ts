import { signal } from "nsh";
import type { MonthlyGranularity } from "./reportTrends";
import { presetRange, type DateRange } from "./timePeriod";

export type CategoryKind = "expense" | "income";

export type ReportsTab = "overview" | "breakdown" | "balanceSheet";

export type RhythmWeekdayMode = "total" | "avg";

export const MERCHANT_TOP_N_OPTIONS = [5, 10] as const;

export const MERCHANT_TOP_N_DEFAULT = 5;

export const RHYTHM_TOP_N_OPTIONS = [5, 10, 20] as const;

export const RHYTHM_TOP_N_DEFAULT = 10;

export const reportsActiveTab = signal<ReportsTab>("overview");
export const reportsPeriod = signal<DateRange>(presetRange("year", new Date()));
export const netWorthPeriod = signal<DateRange>(presetRange("year", new Date()));
export const drilledRootId = signal<string | null>(null);
export const merchantTopN = signal<number>(MERCHANT_TOP_N_DEFAULT);
export const rhythmTopN = signal<number>(RHYTHM_TOP_N_DEFAULT);
export const rhythmWeekdayMode = signal<RhythmWeekdayMode>("total");
export const categoryKind = signal<CategoryKind>("expense");
export const monthlyGranularityOverride = signal<MonthlyGranularity | null>(null);
export const showBarEndPercent = signal<boolean>(true);

export function setReportsActiveTab(tab: ReportsTab): void {
  reportsActiveTab.set(tab);
}

export function setReportsPeriod(range: DateRange): void {
  const cur = reportsPeriod();
  if (range.from === cur.from && range.to === cur.to) return;
  reportsPeriod.set({ from: range.from, to: range.to });
  drilledRootId.set(null);
}

export function setNetWorthPeriod(range: DateRange): void {
  const cur = netWorthPeriod();
  if (range.from === cur.from && range.to === cur.to) return;
  netWorthPeriod.set({ from: range.from, to: range.to });
}

export function setDrilldown(categoryId: string | null): void {
  drilledRootId.set(categoryId);
}

export function setMerchantTopN(n: number): void {
  merchantTopN.set(n);
}

export function setRhythmTopN(n: number): void {
  rhythmTopN.set(n);
}

export function setRhythmWeekdayMode(mode: RhythmWeekdayMode): void {
  rhythmWeekdayMode.set(mode);
}

export function setCategoryKind(kind: CategoryKind): void {
  categoryKind.set(kind);
  drilledRootId.set(null);
}

export function setMonthlyGranularityOverride(granularity: MonthlyGranularity | null): void {
  monthlyGranularityOverride.set(granularity);
}

export function setShowBarEndPercent(value: boolean): void {
  showBarEndPercent.set(value);
}

export function resetReportsSession(today: number | Date = new Date()): void {
  reportsActiveTab.set("overview");
  reportsPeriod.set(presetRange("year", today));
  netWorthPeriod.set(presetRange("year", today));
  drilledRootId.set(null);
  merchantTopN.set(MERCHANT_TOP_N_DEFAULT);
  rhythmTopN.set(RHYTHM_TOP_N_DEFAULT);
  rhythmWeekdayMode.set("total");
  categoryKind.set("expense");
  monthlyGranularityOverride.set(null);
  showBarEndPercent.set(true);
}

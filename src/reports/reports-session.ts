import { defineStore } from "pinia";
import { ref } from "vue";
import { presetRange, type DateRange } from "@ledger/utils/time-period";
import type { MonthlyGranularity } from "./report-trends";

export type CategoryKind = "expense" | "income";

export type ReportsTab = "overview" | "breakdown" | "balanceSheet";

export type RhythmWeekdayMode = "total" | "avg";

export const MERCHANT_TOP_N_OPTIONS = [5, 10] as const;

export const MERCHANT_TOP_N_DEFAULT: number = 5;

export const RHYTHM_TOP_N_OPTIONS = [5, 10, 20] as const;

export const RHYTHM_TOP_N_DEFAULT: number = 10;

export const useReportsSessionStore = defineStore("reports-session", () => {
  const activeTab = ref<ReportsTab>("overview");

  const period = ref<DateRange>(presetRange("year", new Date()));

  const netWorthPeriod = ref<DateRange>(presetRange("year", new Date()));

  const drilledRootId = ref<string | null>(null);

  const merchantTopN = ref<number>(MERCHANT_TOP_N_DEFAULT);

  const rhythmTopN = ref<number>(RHYTHM_TOP_N_DEFAULT);

  const rhythmWeekdayMode = ref<RhythmWeekdayMode>("total");

  const categoryKind = ref<CategoryKind>("expense");

  const monthlyGranularityOverride = ref<MonthlyGranularity | null>(null);

  const showPercent = ref(false);

  function setActiveTab(tab: ReportsTab) {
    activeTab.value = tab;
  }

  function setPeriod(range: DateRange) {
    if (range.from === period.value.from && range.to === period.value.to) return;
    period.value = { from: range.from, to: range.to };
    drilledRootId.value = null;
  }

  function setNetWorthPeriod(range: DateRange) {
    if (range.from === netWorthPeriod.value.from && range.to === netWorthPeriod.value.to) return;
    netWorthPeriod.value = { from: range.from, to: range.to };
  }

  function setDrilldown(categoryId: string | null) {
    drilledRootId.value = categoryId;
  }

  function setMerchantTopN(n: number) {
    merchantTopN.value = n;
  }

  function setRhythmTopN(n: number) {
    rhythmTopN.value = n;
  }

  function setRhythmWeekdayMode(mode: RhythmWeekdayMode) {
    rhythmWeekdayMode.value = mode;
  }

  function setCategoryKind(kind: CategoryKind) {
    categoryKind.value = kind;
  }

  function setMonthlyGranularityOverride(granularity: MonthlyGranularity | null) {
    monthlyGranularityOverride.value = granularity;
  }

  function setShowPercent(value: boolean) {
    showPercent.value = value;
  }

  function resetToDefault() {
    setActiveTab("overview");
    setPeriod(presetRange("year", new Date()));
    setNetWorthPeriod(presetRange("year", new Date()));
    setDrilldown(null);
    setMerchantTopN(MERCHANT_TOP_N_DEFAULT);
    setRhythmTopN(RHYTHM_TOP_N_DEFAULT);
    setRhythmWeekdayMode("total");
    setCategoryKind("expense");
    setMonthlyGranularityOverride(null);
    setShowPercent(false);
  }

  return {
    activeTab,
    period,
    netWorthPeriod,
    drilledRootId,
    merchantTopN,
    rhythmTopN,
    rhythmWeekdayMode,
    categoryKind,
    monthlyGranularityOverride,
    showPercent,
    setActiveTab,
    setPeriod,
    setNetWorthPeriod,
    setDrilldown,
    setMerchantTopN,
    setRhythmTopN,
    setRhythmWeekdayMode,
    setCategoryKind,
    setMonthlyGranularityOverride,
    setShowPercent,
    resetToDefault,
  };
});

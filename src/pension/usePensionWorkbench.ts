import { computed, nextTick, onScopeDispose, ref, watch } from "vue";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { createLatestWins } from "@ledger/latest-wins";
import { useLoadable } from "@ledger/loadable";
import { centsToYuan } from "@ledger/money";
import { errorMessage } from "@ledger/utils/errors";
import type {
  ParticipantCategory,
  PensionEstimate,
  PensionProfile,
  PensionProfileInput,
  SavingsGoalProgress,
} from "@ledger/types";
import { deriveContributionBaseYuan, findCityAvgWage } from "./cityAvgWages";
import {
  futurePathOfProfile,
  isValidBirthYearMonth,
  profileToInput,
  type FutureContributionPath,
} from "./pensionFormat";

export type { FutureContributionPath };
import {
  clampUnfinishedStep,
  clearUnfinishedConfig,
  filledFieldsLegal,
  readUnfinishedConfig,
  unfinishedSnapshotJson,
  writeUnfinishedConfig,
  type UnfinishedConfigFields,
} from "./unfinishedConfig";

function roundPct(rate: number): number {
  return Number((rate * 100).toFixed(4));
}

function toCents(yuan: number | null): number | null {
  if (yuan === null || !Number.isFinite(yuan)) return null;
  return Math.round(yuan * 100);
}

function toRate(pct: number | null): number | null {
  if (pct === null || !Number.isFinite(pct)) return null;
  return pct / 100;
}

function sameStringList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, idx) => v === b[idx]);
}

function sameOptionalNumber(a: number | null, b: number | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return Math.abs(a - b) < 1e-9;
}

function sameInput(a: PensionProfileInput, b: PensionProfile): boolean {
  const savingsEqual =
    !a.personal_savings_enabled && !b.personal_savings_enabled
      ? true
      : a.personal_savings_enabled === b.personal_savings_enabled &&
        a.personal_savings_source === b.personal_savings_source &&
        a.personal_savings_manual_balance_cents === b.personal_savings_manual_balance_cents &&
        a.personal_savings_monthly_contribution_cents ===
          b.personal_savings_monthly_contribution_cents &&
        Math.abs(a.personal_savings_pre_return_rate - b.personal_savings_pre_return_rate) < 1e-9 &&
        sameStringList(a.bound_account_ids, b.bound_account_ids) &&
        sameStringList(a.bound_goal_ids, b.bound_goal_ids) &&
        a.monthly_contribution_override_cents === b.monthly_contribution_override_cents;

  return (
    a.birth_year_month === b.birth_year_month &&
    a.category === b.category &&
    a.contributed_months === b.contributed_months &&
    a.personal_account_balance_cents === b.personal_account_balance_cents &&
    a.current_contribution_base_cents === b.current_contribution_base_cents &&
    a.local_avg_wage_cents === b.local_avg_wage_cents &&
    a.employment_end_year_month === b.employment_end_year_month &&
    sameOptionalNumber(a.flexible_contribution_index, b.flexible_contribution_index) &&
    a.retirement_age_override === b.retirement_age_override &&
    Math.abs(a.wage_growth_rate - b.wage_growth_rate) < 1e-9 &&
    Math.abs(a.base_growth_rate - b.base_growth_rate) < 1e-9 &&
    Math.abs(a.account_interest_rate - b.account_interest_rate) < 1e-9 &&
    sameOptionalNumber(a.historical_avg_index, b.historical_avg_index) &&
    Math.abs(a.inflation_rate - b.inflation_rate) < 1e-9 &&
    a.life_expectancy_age === b.life_expectancy_age &&
    Math.abs(a.post_retirement_return_rate - b.post_retirement_return_rate) < 1e-9 &&
    savingsEqual &&
    a.pre_retirement_monthly_income_cents === b.pre_retirement_monthly_income_cents &&
    a.target_monthly_expense_cents === b.target_monthly_expense_cents
  );
}

export function usePensionWorkbench(options: { currentStep?: { value: number } } = {}) {
  const stepRef = options.currentStep ?? ref(1);
  const savedProfile = ref<PensionProfile | null>(null);
  const annualBudgetMonthlyReferenceCents = ref(0);
  const recentMonthlyIncomeReferenceCents = ref(0);
  const recentMonthlyExpenseReferenceCents = ref(0);
  const workbenchOpen = ref(false);
  const estimate = ref<PensionEstimate | null>(null);
  const estimateError = ref<string | null>(null);

  const selectedCityCode = ref<string | null>(null);
  const baseAutoDerived = ref(false);
  const incomeAutoFilled = ref(false);
  const expenseAutoFilledSource = ref<"budget" | "recent_expense" | null>(null);
  const initialEmptyDraftSnapshot = ref("");

  const birthYearMonth = ref<string | null>(null);
  const category = ref<ParticipantCategory>("male");
  const contributedMonths = ref<number | null>(null);
  const personalAccountYuan = ref<number | null>(null);
  const currentBaseYuan = ref<number | null>(null);
  const localAvgWageYuan = ref<number | null>(null);
  const futurePath = ref<FutureContributionPath>("employed");
  const employmentEndYearMonth = ref<string | null>(null);
  const flexibleContributionIndex = ref<number | null>(null);
  const retirementAgeOverride = ref<number | null>(null);
  const wageGrowthPct = ref<number | null>(4);
  const baseGrowthPct = ref<number | null>(4);
  const accountInterestPct = ref<number | null>(3);
  const historicalAvgIndex = ref<number | null>(null);
  const inflationPct = ref<number | null>(2.5);
  const lifeExpectancyAge = ref<number | null>(85);
  const postRetirementReturnPct = ref<number | null>(2);
  const personalSavingsEnabled = ref(false);
  const personalSavingsPreReturnPct = ref<number | null>(5);
  const boundGoalIds = ref<string[]>([]);
  const monthlyContributionOverrideYuan = ref<number | null>(null);
  const candidateGoals = ref<SavingsGoalProgress[]>([]);
  const preRetirementMonthlyIncomeYuan = ref<number | null>(null);
  const targetMonthlyExpenseYuan = ref<number | null>(null);

  const estimateWins = createLatestWins();
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let unfinishedTimer: ReturnType<typeof setTimeout> | null = null;
  let lastEstimatedJson: string | null = null;
  let unfinishedSuppressed = false;
  const unfinishedReady = ref(false);
  const unfinishedSavedAt = ref<string | null>(null);
  const lastUnfinishedJson = ref<string | null>(null);
  const initialUnfinishedJson = ref("");

  function clearDebounce() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function clearUnfinishedTimer() {
    if (unfinishedTimer !== null) {
      clearTimeout(unfinishedTimer);
      unfinishedTimer = null;
    }
  }

  function draftFingerprint(): string {
    return JSON.stringify([
      birthYearMonth.value,
      category.value,
      contributedMonths.value,
      personalAccountYuan.value,
      currentBaseYuan.value,
      localAvgWageYuan.value,
      futurePath.value,
      employmentEndYearMonth.value,
      flexibleContributionIndex.value,
      retirementAgeOverride.value,
      wageGrowthPct.value,
      baseGrowthPct.value,
      accountInterestPct.value,
      historicalAvgIndex.value,
      inflationPct.value,
      lifeExpectancyAge.value,
      postRetirementReturnPct.value,
      personalSavingsEnabled.value,
      personalSavingsPreReturnPct.value,
      boundGoalIds.value,
      monthlyContributionOverrideYuan.value,
      preRetirementMonthlyIncomeYuan.value,
      targetMonthlyExpenseYuan.value,
    ]);
  }

  function resetAutoFillFlags() {
    selectedCityCode.value = null;
    baseAutoDerived.value = false;
    incomeAutoFilled.value = false;
    expenseAutoFilledSource.value = null;
  }

  function applyProfileToDraft(profile: PensionProfile | null) {
    if (profile === null) {
      birthYearMonth.value = null;
      category.value = "male";
      contributedMonths.value = null;
      personalAccountYuan.value = null;
      currentBaseYuan.value = null;
      localAvgWageYuan.value = null;
      futurePath.value = "employed";
      employmentEndYearMonth.value = null;
      flexibleContributionIndex.value = null;
      retirementAgeOverride.value = null;
      wageGrowthPct.value = 4;
      baseGrowthPct.value = 4;
      accountInterestPct.value = 3;
      historicalAvgIndex.value = null;
      inflationPct.value = 2.5;
      lifeExpectancyAge.value = 85;
      postRetirementReturnPct.value = 2;
      personalSavingsEnabled.value = false;
      personalSavingsPreReturnPct.value = 5;
      boundGoalIds.value = [];
      monthlyContributionOverrideYuan.value = null;
      preRetirementMonthlyIncomeYuan.value = null;
      targetMonthlyExpenseYuan.value = null;
      return;
    }
    birthYearMonth.value = profile.birth_year_month;
    category.value = profile.category;
    contributedMonths.value = profile.contributed_months;
    personalAccountYuan.value = centsToYuan(profile.personal_account_balance_cents);
    currentBaseYuan.value = centsToYuan(profile.current_contribution_base_cents);
    localAvgWageYuan.value = centsToYuan(profile.local_avg_wage_cents);
    futurePath.value = futurePathOfProfile(profile);
    employmentEndYearMonth.value = profile.employment_end_year_month;
    flexibleContributionIndex.value = profile.flexible_contribution_index;
    retirementAgeOverride.value = profile.retirement_age_override;
    wageGrowthPct.value = roundPct(profile.wage_growth_rate);
    baseGrowthPct.value = roundPct(profile.base_growth_rate);
    accountInterestPct.value = roundPct(profile.account_interest_rate);
    historicalAvgIndex.value = profile.historical_avg_index;
    inflationPct.value = roundPct(profile.inflation_rate);
    lifeExpectancyAge.value = profile.life_expectancy_age;
    postRetirementReturnPct.value = roundPct(profile.post_retirement_return_rate);
    personalSavingsEnabled.value = profile.personal_savings_enabled;
    personalSavingsPreReturnPct.value = roundPct(profile.personal_savings_pre_return_rate);
    boundGoalIds.value = [...profile.bound_goal_ids];
    monthlyContributionOverrideYuan.value =
      profile.monthly_contribution_override_cents === null
        ? null
        : centsToYuan(profile.monthly_contribution_override_cents);
    preRetirementMonthlyIncomeYuan.value =
      profile.pre_retirement_monthly_income_cents === null
        ? null
        : centsToYuan(profile.pre_retirement_monthly_income_cents);
    targetMonthlyExpenseYuan.value =
      profile.target_monthly_expense_cents === null
        ? null
        : centsToYuan(profile.target_monthly_expense_cents);
  }

  function captureUnfinishedFields(): UnfinishedConfigFields {
    return {
      birthYearMonth: birthYearMonth.value,
      category: category.value,
      contributedMonths: contributedMonths.value,
      personalAccountYuan: personalAccountYuan.value,
      currentBaseYuan: currentBaseYuan.value,
      localAvgWageYuan: localAvgWageYuan.value,
      futurePath: futurePath.value,
      employmentEndYearMonth: employmentEndYearMonth.value,
      flexibleContributionIndex: flexibleContributionIndex.value,
      retirementAgeOverride: retirementAgeOverride.value,
      wageGrowthPct: wageGrowthPct.value,
      baseGrowthPct: baseGrowthPct.value,
      accountInterestPct: accountInterestPct.value,
      historicalAvgIndex: historicalAvgIndex.value,
      inflationPct: inflationPct.value,
      lifeExpectancyAge: lifeExpectancyAge.value,
      postRetirementReturnPct: postRetirementReturnPct.value,
      personalSavingsEnabled: personalSavingsEnabled.value,
      personalSavingsPreReturnPct: personalSavingsPreReturnPct.value,
      boundGoalIds: [...boundGoalIds.value],
      monthlyContributionOverrideYuan: monthlyContributionOverrideYuan.value,
      preRetirementMonthlyIncomeYuan: preRetirementMonthlyIncomeYuan.value,
      targetMonthlyExpenseYuan: targetMonthlyExpenseYuan.value,
    };
  }

  function applyUnfinishedFields(fields: UnfinishedConfigFields) {
    birthYearMonth.value = fields.birthYearMonth;
    category.value = fields.category;
    contributedMonths.value = fields.contributedMonths;
    personalAccountYuan.value = fields.personalAccountYuan;
    currentBaseYuan.value = fields.currentBaseYuan;
    localAvgWageYuan.value = fields.localAvgWageYuan;
    futurePath.value = fields.futurePath;
    employmentEndYearMonth.value = fields.employmentEndYearMonth;
    flexibleContributionIndex.value = fields.flexibleContributionIndex;
    retirementAgeOverride.value = fields.retirementAgeOverride;
    wageGrowthPct.value = fields.wageGrowthPct;
    baseGrowthPct.value = fields.baseGrowthPct;
    accountInterestPct.value = fields.accountInterestPct;
    historicalAvgIndex.value = fields.historicalAvgIndex;
    inflationPct.value = fields.inflationPct;
    lifeExpectancyAge.value = fields.lifeExpectancyAge;
    postRetirementReturnPct.value = fields.postRetirementReturnPct;
    personalSavingsEnabled.value = fields.personalSavingsEnabled;
    personalSavingsPreReturnPct.value = fields.personalSavingsPreReturnPct;
    boundGoalIds.value = [...fields.boundGoalIds];
    monthlyContributionOverrideYuan.value = fields.monthlyContributionOverrideYuan;
    preRetirementMonthlyIncomeYuan.value = fields.preRetirementMonthlyIncomeYuan;
    targetMonthlyExpenseYuan.value = fields.targetMonthlyExpenseYuan;
  }

  const unfinishedCurrentJson = computed(() =>
    unfinishedSnapshotJson({
      step: clampUnfinishedStep(stepRef.value),
      fields: captureUnfinishedFields(),
      baseAutoDerived: baseAutoDerived.value,
      incomeAutoFilled: incomeAutoFilled.value,
      expenseAutoFilledSource: expenseAutoFilledSource.value,
    }),
  );

  function clearUnfinishedState() {
    clearUnfinishedTimer();
    clearUnfinishedConfig();
    unfinishedSavedAt.value = null;
    lastUnfinishedJson.value = null;
  }

  function tryWriteUnfinished(): boolean {
    if (!unfinishedReady.value || savedProfile.value !== null) return false;
    const json = unfinishedCurrentJson.value;
    if (json === lastUnfinishedJson.value) return true;
    if (json === initialUnfinishedJson.value) {
      clearUnfinishedState();
      return true;
    }
    const fields = captureUnfinishedFields();
    if (!filledFieldsLegal(fields)) return false;
    const savedAt = new Date().toISOString();
    const written = writeUnfinishedConfig({
      version: 1,
      savedAt,
      step: clampUnfinishedStep(stepRef.value),
      fields,
      baseAutoDerived: baseAutoDerived.value,
      incomeAutoFilled: incomeAutoFilled.value,
      expenseAutoFilledSource: expenseAutoFilledSource.value,
    });
    if (!written) return false;
    lastUnfinishedJson.value = json;
    unfinishedSavedAt.value = savedAt;
    return true;
  }

  function flushUnfinishedAutosave(): boolean {
    clearUnfinishedTimer();
    return tryWriteUnfinished();
  }

  const unfinishedStatus = computed<"none" | "saved" | "unsaved">(() => {
    if (savedProfile.value !== null || !unfinishedReady.value) return "none";
    if (
      lastUnfinishedJson.value !== null &&
      unfinishedCurrentJson.value === lastUnfinishedJson.value
    ) {
      return "saved";
    }
    if (unfinishedCurrentJson.value === initialUnfinishedJson.value) return "none";
    return "unsaved";
  });

  const hasUnfinishedSavedConfig = computed(
    () => savedProfile.value === null && unfinishedSavedAt.value !== null,
  );

  function applyReferencePrefills() {
    if (recentMonthlyIncomeReferenceCents.value > 0) {
      preRetirementMonthlyIncomeYuan.value = centsToYuan(recentMonthlyIncomeReferenceCents.value);
      incomeAutoFilled.value = true;
    }
    if (annualBudgetMonthlyReferenceCents.value > 0) {
      targetMonthlyExpenseYuan.value = centsToYuan(annualBudgetMonthlyReferenceCents.value);
      expenseAutoFilledSource.value = "budget";
    } else if (recentMonthlyExpenseReferenceCents.value > 0) {
      targetMonthlyExpenseYuan.value = centsToYuan(recentMonthlyExpenseReferenceCents.value);
      expenseAutoFilledSource.value = "recent_expense";
    }
  }

  async function discardUnfinishedConfig() {
    clearUnfinishedTimer();
    unfinishedSuppressed = true;
    clearUnfinishedConfig();
    unfinishedSavedAt.value = null;
    lastUnfinishedJson.value = null;
    resetAutoFillFlags();
    applyProfileToDraft(null);
    applyReferencePrefills();
    stepRef.value = 1;
    initialUnfinishedJson.value = unfinishedCurrentJson.value;
    await nextTick();
    unfinishedSuppressed = false;
  }

  const step1Errors = computed(() => {
    const months = contributedMonths.value;
    const accountCents = toCents(personalAccountYuan.value);
    const baseCents = toCents(currentBaseYuan.value);
    const wageCents = toCents(localAvgWageYuan.value);

    return {
      birthYearMonth:
        birthYearMonth.value !== null && isValidBirthYearMonth(birthYearMonth.value)
          ? null
          : t("pension.wizard.errBirthYearMonth"),
      contributedMonths:
        months !== null && Number.isInteger(months) && months >= 0 && months <= 720
          ? null
          : t("pension.wizard.errContributedMonths"),
      personalAccountYuan:
        accountCents !== null && accountCents >= 0 ? null : t("pension.wizard.errPersonalAccount"),
      currentBaseYuan:
        baseCents !== null && baseCents >= 0 ? null : t("pension.wizard.errContributionBase"),
      localAvgWageYuan:
        wageCents !== null && wageCents > 0 ? null : t("pension.wizard.errLocalAvgWage"),
      employmentEndYearMonth:
        futurePath.value === "employed"
          ? null
          : employmentEndYearMonth.value !== null &&
              isValidBirthYearMonth(employmentEndYearMonth.value)
            ? null
            : t("pension.wizard.errEmploymentEndYearMonth"),
      flexibleContributionIndex:
        futurePath.value !== "flexible"
          ? null
          : flexibleContributionIndex.value !== null &&
              Number.isFinite(flexibleContributionIndex.value) &&
              flexibleContributionIndex.value >= 0.6 &&
              flexibleContributionIndex.value <= 3.0
            ? null
            : t("pension.wizard.errFlexibleContributionIndex"),
    };
  });

  const step1Valid = computed(() => Object.values(step1Errors.value).every((err) => err === null));

  const draftInput = computed<PensionProfileInput | null>(() => {
    const ym = birthYearMonth.value?.trim() ?? "";
    if (!isValidBirthYearMonth(ym)) return null;

    const months = contributedMonths.value;
    if (months === null || !Number.isInteger(months)) return null;

    const accountCents = toCents(personalAccountYuan.value);
    if (accountCents === null) return null;

    const baseCents = toCents(currentBaseYuan.value);
    if (baseCents === null) return null;

    const wageCents = toCents(localAvgWageYuan.value);
    if (wageCents === null || wageCents <= 0) return null;

    const overrideAge = retirementAgeOverride.value;
    if (overrideAge !== null && !Number.isInteger(overrideAge)) {
      return null;
    }

    const wageGrowth = toRate(wageGrowthPct.value);
    const baseGrowth = toRate(baseGrowthPct.value);
    const accountInterest = toRate(accountInterestPct.value);
    const inflation = toRate(inflationPct.value);
    if (
      wageGrowth === null ||
      baseGrowth === null ||
      accountInterest === null ||
      inflation === null
    ) {
      return null;
    }

    const histIdx = historicalAvgIndex.value;
    if (histIdx !== null && !Number.isFinite(histIdx)) return null;

    let employmentEndYm: string | null = null;
    let flexIdx: number | null = null;
    if (futurePath.value !== "employed") {
      const endYm = employmentEndYearMonth.value?.trim() ?? "";
      if (!isValidBirthYearMonth(endYm)) return null;
      employmentEndYm = endYm;
    }
    if (futurePath.value === "flexible") {
      const idx = flexibleContributionIndex.value;
      if (idx === null || !Number.isFinite(idx) || idx < 0.6 || idx > 3.0) {
        return null;
      }
      flexIdx = idx;
    }

    const lifeExp = lifeExpectancyAge.value;
    if (lifeExp === null || !Number.isInteger(lifeExp)) return null;

    const postReturn = toRate(postRetirementReturnPct.value);
    if (postReturn === null) return null;

    const parsedSavingsPreReturn = toRate(personalSavingsPreReturnPct.value);
    const overrideMonthlyCents = toCents(monthlyContributionOverrideYuan.value);
    if (personalSavingsEnabled.value && parsedSavingsPreReturn === null) {
      return null;
    }

    const saved = savedProfile.value;
    const savingsPreReturn =
      parsedSavingsPreReturn ?? saved?.personal_savings_pre_return_rate ?? 0.05;

    const preIncomeCents = toCents(preRetirementMonthlyIncomeYuan.value);
    const targetExpenseCents = toCents(targetMonthlyExpenseYuan.value);

    return {
      birth_year_month: ym,
      category: category.value,
      contributed_months: months,
      personal_account_balance_cents: accountCents,
      current_contribution_base_cents: baseCents,
      local_avg_wage_cents: wageCents,
      employment_end_year_month: employmentEndYm,
      flexible_contribution_index: flexIdx,
      retirement_age_override: overrideAge,
      wage_growth_rate: wageGrowth,
      base_growth_rate: baseGrowth,
      account_interest_rate: accountInterest,
      historical_avg_index: histIdx,
      inflation_rate: inflation,
      life_expectancy_age: lifeExp,
      post_retirement_return_rate: postReturn,
      personal_savings_enabled: personalSavingsEnabled.value,
      personal_savings_source: "bound",
      personal_savings_manual_balance_cents: 0,
      personal_savings_monthly_contribution_cents: 0,
      personal_savings_pre_return_rate: savingsPreReturn,
      bound_account_ids: [],
      bound_goal_ids: [...boundGoalIds.value],
      monthly_contribution_override_cents: overrideMonthlyCents,
      pre_retirement_monthly_income_cents: preIncomeCents,
      target_monthly_expense_cents: targetExpenseCents,
    };
  });

  async function runEstimate(input: PensionProfileInput) {
    lastEstimatedJson = JSON.stringify(input);
    const token = estimateWins.begin();
    try {
      const res = await api.estimatePension(input);
      if (token.isStale()) return;
      estimate.value = res;
      estimateError.value = null;
    } catch (e) {
      if (token.isStale()) return;
      estimateError.value = errorMessage(e);
    }
  }

  watch(draftInput, (next) => {
    clearDebounce();
    if (!workbenchOpen.value) return;
    if (next === null) {
      lastEstimatedJson = null;
      estimateWins.invalidate();
      estimate.value = null;
      estimateError.value = null;
      return;
    }
    if (JSON.stringify(next) === lastEstimatedJson) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void runEstimate(next);
    }, 150);
  });

  watch(unfinishedCurrentJson, () => {
    if (!unfinishedReady.value || savedProfile.value !== null || unfinishedSuppressed) return;
    clearUnfinishedTimer();
    unfinishedTimer = setTimeout(() => {
      unfinishedTimer = null;
      tryWriteUnfinished();
    }, 1000);
  });

  const loadRunner = useLoadable(() => api.getPensionProfile());
  const saveRunner = useLoadable(async () => {
    const input = draftInput.value;
    if (input === null) return null;
    return api.savePensionProfile(input);
  });

  async function loadBindingCandidates() {
    const goals = await api.savingsGoalProgress().catch(() => [] as SavingsGoalProgress[]);
    candidateGoals.value = goals.filter((g) => !g.goal.is_deleted);
  }

  async function loadProfile(openDraftOnEmpty = false) {
    const [snapshot] = await Promise.all([loadRunner.run(), loadBindingCandidates()]);
    if (loadRunner.error.value !== null || snapshot === null) return;
    annualBudgetMonthlyReferenceCents.value = snapshot.annual_budget_monthly_reference_cents;
    recentMonthlyIncomeReferenceCents.value = snapshot.recent_monthly_income_reference_cents;
    recentMonthlyExpenseReferenceCents.value = snapshot.recent_monthly_expense_reference_cents;
    resetAutoFillFlags();
    const profile = snapshot.profile;
    if (profile !== null) {
      savedProfile.value = profile;
      unfinishedReady.value = false;
      clearUnfinishedState();
      workbenchOpen.value = true;
      applyProfileToDraft(profile);
      await runEstimate(profileToInput(profile));
    } else {
      savedProfile.value = null;
      workbenchOpen.value = openDraftOnEmpty;
      applyProfileToDraft(null);
      applyReferencePrefills();
      initialEmptyDraftSnapshot.value = draftFingerprint();
      initialUnfinishedJson.value = unfinishedCurrentJson.value;
      const unfinished = readUnfinishedConfig();
      if (unfinished !== null) {
        const restoredJson = unfinishedSnapshotJson(unfinished);
        if (restoredJson !== initialUnfinishedJson.value) {
          applyUnfinishedFields(unfinished.fields);
          baseAutoDerived.value = unfinished.baseAutoDerived;
          incomeAutoFilled.value = unfinished.incomeAutoFilled;
          expenseAutoFilledSource.value = unfinished.expenseAutoFilledSource;
          stepRef.value = unfinished.step;
          lastUnfinishedJson.value = restoredJson;
          unfinishedSavedAt.value = unfinished.savedAt;
        }
      }
      unfinishedReady.value = true;
      estimate.value = null;
    }
  }

  function selectCity(code: string | null) {
    selectedCityCode.value = code;
    const city = findCityAvgWage(code);
    if (!city) return;
    localAvgWageYuan.value = city.avgWageYuan;
    const draftIncomeCents = toCents(preRetirementMonthlyIncomeYuan.value);
    const incomeCents =
      draftIncomeCents !== null && draftIncomeCents > 0
        ? draftIncomeCents
        : recentMonthlyIncomeReferenceCents.value;
    if ((currentBaseYuan.value === null || baseAutoDerived.value) && incomeCents > 0) {
      currentBaseYuan.value = deriveContributionBaseYuan(
        centsToYuan(incomeCents),
        city.avgWageYuan,
      );
      baseAutoDerived.value = true;
    }
  }

  function markBaseManuallyEdited() {
    baseAutoDerived.value = false;
  }

  function applyAnnualBudgetReference(): boolean {
    if (annualBudgetMonthlyReferenceCents.value <= 0) return false;
    targetMonthlyExpenseYuan.value = centsToYuan(annualBudgetMonthlyReferenceCents.value);
    expenseAutoFilledSource.value = null;
    return true;
  }

  function applyRecentIncomeReference(): boolean {
    if (recentMonthlyIncomeReferenceCents.value <= 0) return false;
    preRetirementMonthlyIncomeYuan.value = centsToYuan(recentMonthlyIncomeReferenceCents.value);
    incomeAutoFilled.value = false;
    return true;
  }

  function applyRecentExpenseReference(): boolean {
    if (recentMonthlyExpenseReferenceCents.value <= 0) return false;
    targetMonthlyExpenseYuan.value = centsToYuan(recentMonthlyExpenseReferenceCents.value);
    expenseAutoFilledSource.value = null;
    return true;
  }

  function startSetup() {
    workbenchOpen.value = true;
  }

  async function save(): Promise<boolean> {
    if (draftInput.value === null) return false;
    const saved = await saveRunner.run();
    if (saved === null) return false;
    savedProfile.value = saved;
    unfinishedReady.value = false;
    clearUnfinishedState();
    clearDebounce();
    resetAutoFillFlags();
    const savedInput = profileToInput(saved);
    lastEstimatedJson = JSON.stringify(savedInput);
    applyProfileToDraft(saved);
    await runEstimate(savedInput);
    return true;
  }

  async function revert(): Promise<boolean> {
    const profile = savedProfile.value;
    if (profile === null) return false;
    clearDebounce();
    resetAutoFillFlags();
    const restoredInput = profileToInput(profile);
    lastEstimatedJson = JSON.stringify(restoredInput);
    applyProfileToDraft(profile);
    await runEstimate(restoredInput);
    return true;
  }

  const isDirty = computed(() => {
    const saved = savedProfile.value;
    if (saved === null) return false;
    const current = draftInput.value;
    if (current === null) return true;
    return !sameInput(current, saved);
  });

  const hasUnsavedChanges = computed(() => {
    if (savedProfile.value !== null) return isDirty.value;
    return draftFingerprint() !== initialEmptyDraftSnapshot.value;
  });

  const canSave = computed(() => {
    if (draftInput.value === null) return false;
    return savedProfile.value === null || isDirty.value;
  });

  const canRevert = computed(() => savedProfile.value !== null && isDirty.value);

  onScopeDispose(() => {
    clearDebounce();
    clearUnfinishedTimer();
    estimateWins.invalidate();
  });

  return {
    loading: loadRunner.loading,
    saving: saveRunner.loading,
    savedProfile,
    annualBudgetMonthlyReferenceCents,
    recentMonthlyIncomeReferenceCents,
    recentMonthlyExpenseReferenceCents,
    selectedCityCode,
    baseAutoDerived,
    incomeAutoFilled,
    expenseAutoFilledSource,
    workbenchOpen,
    estimate,
    estimateError,
    draftInput,
    step1Errors,
    step1Valid,
    isDirty,
    hasUnsavedChanges,
    canSave,
    canRevert,
    unfinishedStatus,
    unfinishedSavedAt,
    hasUnfinishedSavedConfig,
    flushUnfinishedAutosave,
    discardUnfinishedConfig,
    birthYearMonth,
    category,
    contributedMonths,
    personalAccountYuan,
    currentBaseYuan,
    localAvgWageYuan,
    futurePath,
    employmentEndYearMonth,
    flexibleContributionIndex,
    retirementAgeOverride,
    wageGrowthPct,
    baseGrowthPct,
    accountInterestPct,
    historicalAvgIndex,
    inflationPct,
    lifeExpectancyAge,
    postRetirementReturnPct,
    personalSavingsEnabled,
    personalSavingsPreReturnPct,
    boundGoalIds,
    monthlyContributionOverrideYuan,
    candidateGoals,
    preRetirementMonthlyIncomeYuan,
    targetMonthlyExpenseYuan,
    loadProfile,
    selectCity,
    markBaseManuallyEdited,
    applyAnnualBudgetReference,
    applyRecentIncomeReference,
    applyRecentExpenseReference,
    startSetup,
    save,
    revert,
  };
}

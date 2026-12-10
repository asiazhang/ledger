import { computed, onScopeDispose, ref, watch } from "vue";
import { api } from "@ledger/api";
import { createLatestWins } from "@ledger/latest-wins";
import { useLoadable } from "@ledger/loadable";
import { centsToYuan, yuanToCents } from "@ledger/money";
import { errorMessage } from "@ledger/utils/errors";
import type {
  Account,
  ParticipantCategory,
  PensionEstimate,
  PensionProfile,
  PensionProfileInput,
  PersonalSavingsSource,
  SavingsGoalProgress,
} from "@ledger/types";

function formatPct(rate: number): string {
  return String(Number((rate * 100).toFixed(4)));
}

function parseFiniteNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function parseRatePct(raw: string): number | null {
  const num = parseFiniteNumber(raw);
  if (num === null) return null;
  return num / 100;
}

function profileToInput(profile: PensionProfile): PensionProfileInput {
  return {
    birth_year_month: profile.birth_year_month,
    category: profile.category,
    contributed_years: profile.contributed_years,
    personal_account_balance_cents: profile.personal_account_balance_cents,
    current_contribution_base_cents: profile.current_contribution_base_cents,
    local_avg_wage_cents: profile.local_avg_wage_cents,
    continue_contributing: profile.continue_contributing,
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
    pre_retirement_monthly_income_cents: profile.pre_retirement_monthly_income_cents,
    target_monthly_expense_cents: profile.target_monthly_expense_cents,
  };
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
  return (
    a.birth_year_month === b.birth_year_month &&
    a.category === b.category &&
    Math.abs(a.contributed_years - b.contributed_years) < 1e-9 &&
    a.personal_account_balance_cents === b.personal_account_balance_cents &&
    a.current_contribution_base_cents === b.current_contribution_base_cents &&
    a.local_avg_wage_cents === b.local_avg_wage_cents &&
    a.continue_contributing === b.continue_contributing &&
    a.retirement_age_override === b.retirement_age_override &&
    Math.abs(a.wage_growth_rate - b.wage_growth_rate) < 1e-9 &&
    Math.abs(a.base_growth_rate - b.base_growth_rate) < 1e-9 &&
    Math.abs(a.account_interest_rate - b.account_interest_rate) < 1e-9 &&
    sameOptionalNumber(a.historical_avg_index, b.historical_avg_index) &&
    Math.abs(a.inflation_rate - b.inflation_rate) < 1e-9 &&
    a.life_expectancy_age === b.life_expectancy_age &&
    Math.abs(a.post_retirement_return_rate - b.post_retirement_return_rate) < 1e-9 &&
    a.personal_savings_enabled === b.personal_savings_enabled &&
    a.personal_savings_source === b.personal_savings_source &&
    a.personal_savings_manual_balance_cents === b.personal_savings_manual_balance_cents &&
    a.personal_savings_monthly_contribution_cents ===
      b.personal_savings_monthly_contribution_cents &&
    Math.abs(a.personal_savings_pre_return_rate - b.personal_savings_pre_return_rate) < 1e-9 &&
    sameStringList(a.bound_account_ids, b.bound_account_ids) &&
    sameStringList(a.bound_goal_ids, b.bound_goal_ids) &&
    a.monthly_contribution_override_cents === b.monthly_contribution_override_cents &&
    a.pre_retirement_monthly_income_cents === b.pre_retirement_monthly_income_cents &&
    a.target_monthly_expense_cents === b.target_monthly_expense_cents
  );
}

export function usePensionWorkbench() {
  const savedProfile = ref<PensionProfile | null>(null);
  const annualBudgetMonthlyReferenceCents = ref(0);
  const workbenchOpen = ref(false);
  const estimate = ref<PensionEstimate | null>(null);
  const estimateError = ref<string | null>(null);

  const birthYearMonth = ref("");
  const category = ref<ParticipantCategory>("male");
  const contributedYears = ref("");
  const personalAccountYuan = ref("");
  const currentBaseYuan = ref("");
  const localAvgWageYuan = ref("");
  const continueContributing = ref(true);
  const retirementAgeOverride = ref("");
  const wageGrowthPct = ref("4");
  const baseGrowthPct = ref("4");
  const accountInterestPct = ref("3");
  const historicalAvgIndex = ref("");
  const inflationPct = ref("2.5");
  const lifeExpectancyAge = ref("85");
  const postRetirementReturnPct = ref("2");
  const personalSavingsEnabled = ref(false);
  const personalSavingsSource = ref<PersonalSavingsSource>("manual");
  const personalSavingsBalanceYuan = ref("0");
  const personalSavingsMonthlyYuan = ref("0");
  const personalSavingsPreReturnPct = ref("5");
  const boundAccountIds = ref<string[]>([]);
  const boundGoalIds = ref<string[]>([]);
  const monthlyContributionOverrideYuan = ref("");
  const candidateAccounts = ref<Account[]>([]);
  const candidateGoals = ref<SavingsGoalProgress[]>([]);
  const preRetirementMonthlyIncomeYuan = ref("");
  const targetMonthlyExpenseYuan = ref("");

  const estimateWins = createLatestWins();
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastEstimatedJson: string | null = null;

  function clearDebounce() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function applyProfileToDraft(profile: PensionProfile | null) {
    if (profile === null) {
      birthYearMonth.value = "";
      category.value = "male";
      contributedYears.value = "";
      personalAccountYuan.value = "";
      currentBaseYuan.value = "";
      localAvgWageYuan.value = "";
      continueContributing.value = true;
      retirementAgeOverride.value = "";
      wageGrowthPct.value = "4";
      baseGrowthPct.value = "4";
      accountInterestPct.value = "3";
      historicalAvgIndex.value = "";
      inflationPct.value = "2.5";
      lifeExpectancyAge.value = "85";
      postRetirementReturnPct.value = "2";
      personalSavingsEnabled.value = false;
      personalSavingsSource.value = "manual";
      personalSavingsBalanceYuan.value = "0";
      personalSavingsMonthlyYuan.value = "0";
      personalSavingsPreReturnPct.value = "5";
      boundAccountIds.value = [];
      boundGoalIds.value = [];
      monthlyContributionOverrideYuan.value = "";
      preRetirementMonthlyIncomeYuan.value = "";
      targetMonthlyExpenseYuan.value = "";
      return;
    }
    birthYearMonth.value = profile.birth_year_month;
    category.value = profile.category;
    contributedYears.value = String(profile.contributed_years);
    personalAccountYuan.value = String(centsToYuan(profile.personal_account_balance_cents));
    currentBaseYuan.value = String(centsToYuan(profile.current_contribution_base_cents));
    localAvgWageYuan.value = String(centsToYuan(profile.local_avg_wage_cents));
    continueContributing.value = profile.continue_contributing;
    retirementAgeOverride.value =
      profile.retirement_age_override === null ? "" : String(profile.retirement_age_override);
    wageGrowthPct.value = formatPct(profile.wage_growth_rate);
    baseGrowthPct.value = formatPct(profile.base_growth_rate);
    accountInterestPct.value = formatPct(profile.account_interest_rate);
    historicalAvgIndex.value =
      profile.historical_avg_index === null ? "" : String(profile.historical_avg_index);
    inflationPct.value = formatPct(profile.inflation_rate);
    lifeExpectancyAge.value = String(profile.life_expectancy_age);
    postRetirementReturnPct.value = formatPct(profile.post_retirement_return_rate);
    personalSavingsEnabled.value = profile.personal_savings_enabled;
    personalSavingsSource.value = profile.personal_savings_source;
    personalSavingsBalanceYuan.value = String(
      centsToYuan(profile.personal_savings_manual_balance_cents),
    );
    personalSavingsMonthlyYuan.value = String(
      centsToYuan(profile.personal_savings_monthly_contribution_cents),
    );
    personalSavingsPreReturnPct.value = formatPct(profile.personal_savings_pre_return_rate);
    boundAccountIds.value = [...profile.bound_account_ids];
    boundGoalIds.value = [...profile.bound_goal_ids];
    monthlyContributionOverrideYuan.value =
      profile.monthly_contribution_override_cents === null
        ? ""
        : String(centsToYuan(profile.monthly_contribution_override_cents));
    preRetirementMonthlyIncomeYuan.value =
      profile.pre_retirement_monthly_income_cents === null
        ? ""
        : String(centsToYuan(profile.pre_retirement_monthly_income_cents));
    targetMonthlyExpenseYuan.value =
      profile.target_monthly_expense_cents === null
        ? ""
        : String(centsToYuan(profile.target_monthly_expense_cents));
  }

  const draftInput = computed<PensionProfileInput | null>(() => {
    const ym = birthYearMonth.value.trim();
    if (ym.length < 7) return null;

    const years = parseFiniteNumber(contributedYears.value);
    if (years === null) return null;

    const accountCents = yuanToCents(personalAccountYuan.value);
    if (accountCents === null) return null;

    const baseCents = yuanToCents(currentBaseYuan.value);
    if (baseCents === null) return null;

    const wageCents = yuanToCents(localAvgWageYuan.value);
    if (wageCents === null) return null;

    let overrideAge: number | null = null;
    const rawOverride = retirementAgeOverride.value.trim();
    if (rawOverride !== "") {
      const parsedAge = parseFiniteNumber(rawOverride);
      if (parsedAge === null || !Number.isInteger(parsedAge)) {
        return null;
      }
      overrideAge = parsedAge;
    }

    const wageGrowth = parseRatePct(wageGrowthPct.value);
    const baseGrowth = parseRatePct(baseGrowthPct.value);
    const accountInterest = parseRatePct(accountInterestPct.value);
    const inflation = parseRatePct(inflationPct.value);
    if (
      wageGrowth === null ||
      baseGrowth === null ||
      accountInterest === null ||
      inflation === null
    ) {
      return null;
    }

    let histIdx: number | null = null;
    const rawHist = historicalAvgIndex.value.trim();
    if (rawHist !== "") {
      const parsedHist = parseFiniteNumber(rawHist);
      if (parsedHist === null) return null;
      histIdx = parsedHist;
    }

    const lifeExp = parseFiniteNumber(lifeExpectancyAge.value);
    if (lifeExp === null || !Number.isInteger(lifeExp)) return null;

    const postReturn = parseRatePct(postRetirementReturnPct.value);
    if (postReturn === null) return null;

    const parsedSavingsBalance = yuanToCents(personalSavingsBalanceYuan.value);
    const parsedSavingsMonthly = yuanToCents(personalSavingsMonthlyYuan.value);
    const parsedSavingsPreReturn = parseRatePct(personalSavingsPreReturnPct.value);
    const rawOverrideMonthly = monthlyContributionOverrideYuan.value.trim();
    const parsedOverrideMonthly =
      rawOverrideMonthly === "" ? null : yuanToCents(rawOverrideMonthly);

    if (personalSavingsEnabled.value) {
      if (parsedSavingsPreReturn === null) return null;
      if (
        personalSavingsSource.value === "manual" &&
        (parsedSavingsBalance === null || parsedSavingsMonthly === null)
      ) {
        return null;
      }
      if (personalSavingsSource.value === "investable_assets" && parsedSavingsMonthly === null) {
        return null;
      }
      if (
        personalSavingsSource.value === "bound" &&
        rawOverrideMonthly !== "" &&
        parsedOverrideMonthly === null
      ) {
        return null;
      }
    }

    const saved = savedProfile.value;
    const savingsBalanceCents =
      parsedSavingsBalance ?? saved?.personal_savings_manual_balance_cents ?? 0;
    const savingsMonthlyCents =
      parsedSavingsMonthly ?? saved?.personal_savings_monthly_contribution_cents ?? 0;
    const savingsPreReturn =
      parsedSavingsPreReturn ?? saved?.personal_savings_pre_return_rate ?? 0.05;
    const overrideMonthlyCents =
      rawOverrideMonthly === ""
        ? null
        : (parsedOverrideMonthly ?? saved?.monthly_contribution_override_cents ?? null);

    let preIncomeCents: number | null = null;
    if (preRetirementMonthlyIncomeYuan.value.trim() !== "") {
      const parsed = yuanToCents(preRetirementMonthlyIncomeYuan.value);
      if (parsed === null) return null;
      preIncomeCents = parsed;
    }

    let targetExpenseCents: number | null = null;
    if (targetMonthlyExpenseYuan.value.trim() !== "") {
      const parsed = yuanToCents(targetMonthlyExpenseYuan.value);
      if (parsed === null) return null;
      targetExpenseCents = parsed;
    }

    return {
      birth_year_month: ym,
      category: category.value,
      contributed_years: years,
      personal_account_balance_cents: accountCents,
      current_contribution_base_cents: baseCents,
      local_avg_wage_cents: wageCents,
      continue_contributing: continueContributing.value,
      retirement_age_override: overrideAge,
      wage_growth_rate: wageGrowth,
      base_growth_rate: baseGrowth,
      account_interest_rate: accountInterest,
      historical_avg_index: histIdx,
      inflation_rate: inflation,
      life_expectancy_age: lifeExp,
      post_retirement_return_rate: postReturn,
      personal_savings_enabled: personalSavingsEnabled.value,
      personal_savings_source: personalSavingsSource.value,
      personal_savings_manual_balance_cents: savingsBalanceCents,
      personal_savings_monthly_contribution_cents: savingsMonthlyCents,
      personal_savings_pre_return_rate: savingsPreReturn,
      bound_account_ids: [...boundAccountIds.value],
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

  const loadRunner = useLoadable(() => api.getPensionProfile());
  const saveRunner = useLoadable(async () => {
    const input = draftInput.value;
    if (input === null) return null;
    return api.savePensionProfile(input);
  });

  async function loadBindingCandidates() {
    const [accounts, goals] = await Promise.all([
      api.listAccounts().catch(() => [] as Account[]),
      api.savingsGoalProgress().catch(() => [] as SavingsGoalProgress[]),
    ]);
    const goalAccountIds = new Set(
      goals.filter((g) => !g.goal.is_deleted).map((g) => g.goal.account_id),
    );
    candidateAccounts.value = accounts.filter((a) => !goalAccountIds.has(a.id));
    candidateGoals.value = goals.filter((g) => !g.goal.is_deleted);
  }

  async function loadProfile() {
    const [snapshot] = await Promise.all([loadRunner.run(), loadBindingCandidates()]);
    if (loadRunner.error.value !== null || snapshot === null) return;
    annualBudgetMonthlyReferenceCents.value = snapshot.annual_budget_monthly_reference_cents;
    const profile = snapshot.profile;
    if (profile !== null) {
      savedProfile.value = profile;
      workbenchOpen.value = true;
      applyProfileToDraft(profile);
      await runEstimate(profileToInput(profile));
    } else {
      savedProfile.value = null;
      workbenchOpen.value = false;
      applyProfileToDraft(null);
      estimate.value = null;
    }
  }

  function applyAnnualBudgetReference(): boolean {
    if (annualBudgetMonthlyReferenceCents.value <= 0) return false;
    targetMonthlyExpenseYuan.value = String(centsToYuan(annualBudgetMonthlyReferenceCents.value));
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
    clearDebounce();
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

  const canSave = computed(() => {
    if (draftInput.value === null) return false;
    return savedProfile.value === null || isDirty.value;
  });

  const canRevert = computed(() => savedProfile.value !== null && isDirty.value);

  onScopeDispose(() => {
    clearDebounce();
    estimateWins.invalidate();
  });

  return {
    loading: loadRunner.loading,
    saving: saveRunner.loading,
    savedProfile,
    annualBudgetMonthlyReferenceCents,
    workbenchOpen,
    estimate,
    estimateError,
    draftInput,
    isDirty,
    canSave,
    canRevert,
    birthYearMonth,
    category,
    contributedYears,
    personalAccountYuan,
    currentBaseYuan,
    localAvgWageYuan,
    continueContributing,
    retirementAgeOverride,
    wageGrowthPct,
    baseGrowthPct,
    accountInterestPct,
    historicalAvgIndex,
    inflationPct,
    lifeExpectancyAge,
    postRetirementReturnPct,
    personalSavingsEnabled,
    personalSavingsSource,
    personalSavingsBalanceYuan,
    personalSavingsMonthlyYuan,
    personalSavingsPreReturnPct,
    boundAccountIds,
    boundGoalIds,
    monthlyContributionOverrideYuan,
    candidateAccounts,
    candidateGoals,
    preRetirementMonthlyIncomeYuan,
    targetMonthlyExpenseYuan,
    loadProfile,
    applyAnnualBudgetReference,
    startSetup,
    save,
    revert,
  };
}

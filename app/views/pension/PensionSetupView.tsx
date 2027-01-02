import { cleanup, locale, Scroll, signal, Text, View } from "nsh";
import { Button, Tab, Tabs } from "nsh/base";
import { LedgerPension, LedgerSavingsGoal } from "../../api";
import {
  ActionIcon,
  AppSwitch,
  CountNumberInput,
  Field,
  MoneyInput,
  PinyinCombobox,
  SingleSelect,
  UnifiedPeriodPicker,
} from "../../components";
import { errorCodeOf, errorMessage } from "../../errors";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import { reportAppError } from "../../state/desktop";
import { currencyByCode } from "../../state/referenceStore";
import { currentRoute, navigate } from "../../state/router";
import { bindViewShortcuts, GUIDE_SHORTCUT, tabShortcutBindings } from "../../state/shortcuts";
import { toastSuccess } from "../../state/toast";
import type {
  ParticipantCategory,
  PensionEstimate,
  PensionProfile,
  PensionProfileInput,
  PensionProfileSnapshot,
  SavingsGoalProgress,
} from "../../types";
import { CITY_AVG_WAGE_BENCHMARK_YEAR, CITY_AVG_WAGES, findCityAvgWage } from "./cityAvgWages";
import {
  hasPensionAlerts,
  PensionAlertsStrip,
  PensionMethodologyModal,
} from "./PensionAlertsStrip";
import { PensionResultVisuals } from "./PensionResultVisuals";
import {
  CONTRIBUTED_MONTHS_MAX,
  CONTRIBUTED_MONTHS_MIN,
  CONTRIBUTION_INDEX_MAX,
  CONTRIBUTION_INDEX_MIN,
  LIFE_EXPECTANCY_MAX,
  LIFE_EXPECTANCY_MIN,
  RATE_PCT_MAX,
  RATE_PCT_MIN,
  RETIREMENT_AGE_OVERRIDE_MAX,
  RETIREMENT_AGE_OVERRIDE_MIN,
  clearUnfinishedConfig,
  computeEffectiveRetirement,
  formatAgeText,
  isValidBirthYearMonth,
  loadUnfinishedConfig,
  profileToInput,
  roundPctFromRate,
  saveUnfinishedConfig,
  type FutureContributionPath,
} from "./pensionHelpers";

export function PensionSetupView() {
  const initialStepRaw = currentRoute().query?.step;
  const initialStep: 1 | 2 | 3 | 4 =
    initialStepRaw === "2" ? 2 : initialStepRaw === "3" ? 3 : initialStepRaw === "4" ? 4 : 1;

  const currentStep = signal<1 | 2 | 3 | 4>(initialStep);
  const loading = signal(false);
  const saving = signal(false);
  const savedProfile = signal<PensionProfile | null>(null);
  const estimate = signal<PensionEstimate | null>(null);
  const estimateError = signal<string | null>(null);
  const hasUnfinished = signal(loadUnfinishedConfig() !== null);
  const goals = signal<SavingsGoalProgress[]>([]);
  const methodologyOpen = signal(false);

  const birthYearMonth = signal("1990-01");
  const category = signal<ParticipantCategory>("male");
  const contributedMonths = signal<number | null>(120);
  const personalAccountCents = signal<number | null>(10_000_000);
  const currentBaseCents = signal<number | null>(1_000_000);
  const localAvgWageCents = signal<number | null>(1_000_000);
  const cityCode = signal("");
  const historicalAvgIndex = signal<number | null>(null);
  const futurePath = signal<FutureContributionPath>("employed");
  const employmentEndYm = signal("");
  const flexibleIndex = signal<number | null>(0.6);

  const personalSavingsEnabled = signal(true);
  const personalSavingsPreReturnPct = signal<number | null>(4);
  const boundGoalIds = signal<string[]>([]);
  const monthlyOverrideCents = signal<number | null>(null);

  const retirementAgeOverride = signal<number | null>(null);
  const wageGrowthPct = signal<number | null>(3);
  const baseGrowthPct = signal<number | null>(3);
  const accountInterestPct = signal<number | null>(3);
  const inflationPct = signal<number | null>(2);
  const lifeExpectancyAge = signal<number | null>(85);
  const postReturnPct = signal<number | null>(2);
  const preRetirementExpenseCents = signal<number | null>(null);

  const personalAccountError = signal<string | null>(null);
  const currentBaseError = signal<string | null>(null);
  const localAvgWageError = signal<string | null>(null);
  const monthlyOverrideError = signal<string | null>(null);
  const preRetirementExpenseError = signal<string | null>(null);

  const isRateValid = (v: number | null) =>
    v !== null && Number.isFinite(v) && v >= RATE_PCT_MIN && v <= RATE_PCT_MAX;

  const rateError = (v: number | null) =>
    isRateValid(v) ? null : errorMessage({ code: "pension.invalid-rate" });

  const effectiveRetirement = () =>
    computeEffectiveRetirement(birthYearMonth(), category(), retirementAgeOverride());

  const birthYearMonthError = () =>
    isValidBirthYearMonth(birthYearMonth())
      ? null
      : errorMessage({ code: "pension.invalid-birth-year-month" });

  const contributedMonthsError = () => {
    const v = contributedMonths();
    if (
      v === null ||
      !Number.isInteger(v) ||
      v < CONTRIBUTED_MONTHS_MIN ||
      v > CONTRIBUTED_MONTHS_MAX
    ) {
      return errorMessage({ code: "pension.invalid-contributed-months" });
    }
    return null;
  };

  const historicalAvgIndexError = () => {
    const v = historicalAvgIndex();
    if (v === null) return null;
    if (!Number.isFinite(v) || v < CONTRIBUTION_INDEX_MIN || v > CONTRIBUTION_INDEX_MAX) {
      return errorMessage({ code: "pension.invalid-historical-index" });
    }
    return null;
  };

  const employmentEndError = () => {
    if (futurePath() === "employed") return null;
    const raw = employmentEndYm().trim();
    if (!raw) {
      return futurePath() === "flexible"
        ? errorMessage({ code: "pension.flexible-index-requires-employment-end" })
        : null;
    }
    if (!isValidBirthYearMonth(raw)) {
      return errorMessage({ code: "pension.invalid-employment-end-year-month" });
    }
    const ret = effectiveRetirement();
    if (ret && raw > ret.yearMonth) {
      return errorMessage({ code: "pension.employment-end-after-retirement" });
    }
    return null;
  };

  const flexibleIndexError = () => {
    if (futurePath() !== "flexible") return null;
    const v = flexibleIndex();
    if (
      v === null ||
      !Number.isFinite(v) ||
      v < CONTRIBUTION_INDEX_MIN ||
      v > CONTRIBUTION_INDEX_MAX
    ) {
      return errorMessage({ code: "pension.invalid-flexible-index" });
    }
    return null;
  };

  const savingsPreReturnError = () =>
    personalSavingsEnabled() ? rateError(personalSavingsPreReturnPct()) : null;

  const lifeExpectancyError = () => {
    const v = lifeExpectancyAge();
    if (v === null || !Number.isInteger(v) || v < LIFE_EXPECTANCY_MIN || v > LIFE_EXPECTANCY_MAX) {
      return errorMessage({ code: "pension.invalid-life-expectancy" });
    }
    return null;
  };

  const lifeExpectancyWarning = () => {
    if (lifeExpectancyError() !== null) return null;
    const v = lifeExpectancyAge();
    const ret = effectiveRetirement();
    if (v !== null && ret && v <= ret.ageYears) {
      return t("pension.result.lifeExpectancyInvalid");
    }
    return null;
  };

  const retirementAgeOverrideError = () => {
    const v = retirementAgeOverride();
    if (v === null) return null;
    if (
      !Number.isInteger(v) ||
      v < RETIREMENT_AGE_OVERRIDE_MIN ||
      v > RETIREMENT_AGE_OVERRIDE_MAX
    ) {
      return errorMessage({ code: "pension.invalid-retirement-age" });
    }
    return null;
  };

  const hasStep1Error = () =>
    birthYearMonthError() !== null ||
    contributedMonthsError() !== null ||
    personalAccountError() !== null ||
    currentBaseError() !== null ||
    localAvgWageError() !== null ||
    (localAvgWageCents() ?? 0) <= 0 ||
    historicalAvgIndexError() !== null ||
    employmentEndError() !== null ||
    flexibleIndexError() !== null;

  const hasStep2Error = () =>
    personalSavingsEnabled() &&
    (savingsPreReturnError() !== null || monthlyOverrideError() !== null);

  const hasStep3Error = () =>
    preRetirementExpenseError() !== null ||
    lifeExpectancyError() !== null ||
    retirementAgeOverrideError() !== null ||
    rateError(wageGrowthPct()) !== null ||
    rateError(baseGrowthPct()) !== null ||
    rateError(accountInterestPct()) !== null ||
    rateError(inflationPct()) !== null ||
    rateError(postReturnPct()) !== null;

  const firstInvalidStep = (): 1 | 2 | 3 | null => {
    if (hasStep1Error()) return 1;
    if (hasStep2Error()) return 2;
    if (hasStep3Error()) return 3;
    return null;
  };

  const hasCurrentStepError = (): boolean => {
    const step = currentStep();
    if (step === 1) return hasStep1Error();
    if (step === 2) return hasStep2Error();
    if (step === 3) return hasStep3Error();
    return false;
  };

  const isInlineEmploymentEndError = (err: unknown): boolean => {
    const code = errorCodeOf(err);
    return (
      code === "pension.flexible-index-requires-employment-end" ||
      code === "pension.employment-end-after-retirement" ||
      code === "pension.invalid-employment-end-year-month"
    );
  };

  const applyInput = (input: Partial<PensionProfileInput>) => {
    if (input.birth_year_month) birthYearMonth.set(input.birth_year_month);
    if (input.category) category.set(input.category);
    if (input.contributed_months !== undefined) {
      contributedMonths.set(input.contributed_months);
    }
    if (input.personal_account_balance_cents !== undefined) {
      personalAccountCents.set(input.personal_account_balance_cents);
    }
    if (input.current_contribution_base_cents !== undefined) {
      currentBaseCents.set(input.current_contribution_base_cents);
    }
    if (input.local_avg_wage_cents !== undefined) {
      localAvgWageCents.set(input.local_avg_wage_cents);
    }
    if (input.city_code !== undefined) cityCode.set(input.city_code ?? "");
    if (input.historical_avg_index !== undefined) {
      historicalAvgIndex.set(input.historical_avg_index ?? null);
    }
    if (input.employment_end_year_month) {
      employmentEndYm.set(input.employment_end_year_month);
      if (
        input.flexible_contribution_index !== null &&
        input.flexible_contribution_index !== undefined
      ) {
        futurePath.set("flexible");
        flexibleIndex.set(input.flexible_contribution_index);
      } else {
        futurePath.set("stopped");
      }
    } else if (input.employment_end_year_month === null) {
      futurePath.set("employed");
      employmentEndYm.set("");
    }
    if (input.personal_savings_enabled !== undefined) {
      personalSavingsEnabled.set(input.personal_savings_enabled);
    }
    if (input.personal_savings_pre_return_rate !== undefined) {
      personalSavingsPreReturnPct.set(roundPctFromRate(input.personal_savings_pre_return_rate));
    }
    if (Array.isArray(input.bound_goal_ids)) {
      boundGoalIds.set([...input.bound_goal_ids]);
    }
    if (input.monthly_contribution_override_cents !== undefined) {
      monthlyOverrideCents.set(input.monthly_contribution_override_cents);
    }
    if (input.retirement_age_override !== undefined) {
      retirementAgeOverride.set(input.retirement_age_override ?? null);
    }
    if (input.wage_growth_rate !== undefined) {
      wageGrowthPct.set(roundPctFromRate(input.wage_growth_rate));
    }
    if (input.base_growth_rate !== undefined) {
      baseGrowthPct.set(roundPctFromRate(input.base_growth_rate));
    }
    if (input.account_interest_rate !== undefined) {
      accountInterestPct.set(roundPctFromRate(input.account_interest_rate));
    }
    if (input.inflation_rate !== undefined) {
      inflationPct.set(roundPctFromRate(input.inflation_rate));
    }
    if (input.life_expectancy_age !== undefined) {
      lifeExpectancyAge.set(input.life_expectancy_age);
    }
    if (input.post_retirement_return_rate !== undefined) {
      postReturnPct.set(roundPctFromRate(input.post_retirement_return_rate));
    }
    if (input.pre_retirement_monthly_expense_cents !== undefined) {
      preRetirementExpenseCents.set(input.pre_retirement_monthly_expense_cents);
    }
  };

  const buildInput = (): PensionProfileInput => {
    const pctToRate = (val: number | null, fallback: number) =>
      val !== null && Number.isFinite(val) ? val / 100 : fallback;
    const path = futurePath();
    const flexNum = flexibleIndex();
    const retOverride = retirementAgeOverride();

    return {
      birth_year_month: birthYearMonth().trim(),
      category: category(),
      contributed_months: contributedMonths() ?? 0,
      personal_account_balance_cents: personalAccountCents() ?? 0,
      current_contribution_base_cents: currentBaseCents() ?? 0,
      local_avg_wage_cents: localAvgWageCents() ?? 0,
      city_code: cityCode() || null,
      employment_end_year_month: path === "employed" ? null : employmentEndYm().trim() || null,
      flexible_contribution_index:
        path === "flexible" && flexNum !== null && Number.isFinite(flexNum) ? flexNum : null,
      retirement_age_override:
        retOverride !== null && Number.isInteger(retOverride) ? retOverride : null,
      wage_growth_rate: pctToRate(wageGrowthPct(), 0.03),
      base_growth_rate: pctToRate(baseGrowthPct(), 0.03),
      account_interest_rate: pctToRate(accountInterestPct(), 0.03),
      historical_avg_index: historicalAvgIndex(),
      inflation_rate: pctToRate(inflationPct(), 0.02),
      life_expectancy_age: lifeExpectancyAge() ?? 85,
      post_retirement_return_rate: pctToRate(postReturnPct(), 0.02),
      personal_savings_enabled: personalSavingsEnabled(),
      personal_savings_source: "bound",
      personal_savings_manual_balance_cents: 0,
      personal_savings_monthly_contribution_cents: 0,
      personal_savings_pre_return_rate: pctToRate(personalSavingsPreReturnPct(), 0.04),
      bound_goal_ids: [...boundGoalIds()],
      legacy_bound_account_ids: savedProfile()?.legacy_bound_account_ids ?? [],
      monthly_contribution_override_cents: monthlyOverrideCents(),
      pre_retirement_monthly_expense_cents: preRetirementExpenseCents(),
    };
  };

  const refreshPreview = async () => {
    if (firstInvalidStep() !== null) {
      estimateError.set(null);
      return;
    }
    const input = buildInput();
    if (savedProfile() === null) {
      saveUnfinishedConfig(input);
      hasUnfinished.set(true);
    }
    estimateError.set(null);
    try {
      const res = (await LedgerPension.estimatePension(input)) as PensionEstimate;
      estimate.set(res);
    } catch (err) {
      if (isInlineEmploymentEndError(err)) {
        estimateError.set(null);
        return;
      }
      estimateError.set(reportAppError(err));
    }
  };

  const load = async () => {
    loading.set(true);
    try {
      const [snapshot, goalList] = await Promise.all([
        LedgerPension.getPensionProfile() as Promise<PensionProfileSnapshot>,
        LedgerSavingsGoal.savingsGoalProgress() as Promise<SavingsGoalProgress[]>,
      ]);
      goals.set(goalList);
      savedProfile.set(snapshot.profile);
      if (snapshot.profile) {
        applyInput(profileToInput(snapshot.profile));
      } else {
        const unfinished = loadUnfinishedConfig();
        if (unfinished?.input) applyInput(unfinished.input);
        if (
          snapshot.recent_monthly_expense_reference_cents > 0 &&
          preRetirementExpenseCents() === null
        ) {
          preRetirementExpenseCents.set(snapshot.recent_monthly_expense_reference_cents);
        }
      }
      await refreshPreview();
    } catch (err) {
      reportAppError(err);
    } finally {
      loading.set(false);
    }
  };

  void load();

  const unbindShortcuts = bindViewShortcuts(
    {
      ...tabShortcutBindings(1, (index) => {
        const step = index + 1;
        if (step < 1 || step > 4) return;
        currentStep.set(step as 1 | 2 | 3 | 4);
        void refreshPreview();
      }),
      [GUIDE_SHORTCUT]: () => methodologyOpen.set(true),
    },
    { view: "pensionSetup" },
  );
  cleanup(() => {
    unbindShortcuts();
  });

  const save = async () => {
    if (saving()) return;
    const invalidStep = firstInvalidStep();
    if (invalidStep !== null) {
      currentStep.set(invalidStep);
      estimateError.set(null);
      return;
    }
    const input = buildInput();
    saving.set(true);
    try {
      await LedgerPension.savePensionProfile(input);
      clearUnfinishedConfig();
      hasUnfinished.set(false);
      toastSuccess(t("pension.actions.saved"));
      navigate("pension");
    } catch (err) {
      if (isInlineEmploymentEndError(err)) {
        currentStep.set(1);
        estimateError.set(null);
        return;
      }
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const toggleGoal = (goalId: string) => {
    const current = new Set(boundGoalIds());
    if (current.has(goalId)) current.delete(goalId);
    else current.add(goalId);
    boundGoalIds.set([...current]);
    void refreshPreview();
  };

  const cityItems = () =>
    CITY_AVG_WAGES.map((c) => ({
      value: c.code,
      title: locale().startsWith("en")
        ? `${c.nameEn} (${c.avgWageYuan} CNY)`
        : `${c.nameZh}（约 ${c.avgWageYuan} 元）`,
      keywords: [c.code, c.nameEn, c.nameZh],
    }));

  const categoryItems = () => [
    { value: "male", title: t("pension.form.categories.male") },
    { value: "female_55", title: t("pension.form.categories.female_55") },
    { value: "female_50", title: t("pension.form.categories.female_50") },
  ];

  const pathItems = () => [
    { value: "employed", title: t("pension.form.futurePathEmployed") },
    { value: "stopped", title: t("pension.form.futurePathStopped") },
    { value: "flexible", title: t("pension.form.futurePathFlexible") },
  ];

  return (
    <View testID="pension-setup-wizard" class="flex-1 min-h-0 gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row flex-wrap items-center gap-2 min-w-0">
          <Button
            testID="pension-wizard-back"
            class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1"
            onPress={() => navigate("pension")}
          >
            <ActionIcon name="chevron-left" tone="foreground" size={13} />
            <Text class="text-[12px] text-foreground">{t("pension.actions.backToOverview")}</Text>
          </Button>
          <If when={savedProfile() === null && hasUnfinished()}>
            <Button
              testID="pension-discard-unfinished"
              class="h-8 px-3 rounded-[6px] border border-warning/40 bg-warning/10 flex-row items-center justify-center gap-1.5"
              onPress={() => {
                clearUnfinishedConfig();
                hasUnfinished.set(false);
                toastSuccess(t("pension.wizard.unfinishedDiscard"));
                navigate("pension");
              }}
            >
              <ActionIcon name="trash" tone="warning" size={13} />
              <Text class="text-[12px] text-warning">{t("pension.wizard.unfinishedDiscard")}</Text>
            </Button>
          </If>
        </View>
        <Button
          testID="pension-methodology-btn"
          class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
          onPress={() => methodologyOpen.set(true)}
        >
          <ActionIcon name="help" tone="muted" size={13} />
          <Text class="text-[12px] text-foreground">{t("pension.actions.howItWorks")}</Text>
        </Button>
      </View>

      <Scroll horizontal scrollbar={false} class="w-full min-w-0 border-b border-border">
        <Tabs
          orientation="horizontal"
          accessibilityLabel={t("common.nav.pensionSetup")}
          class="flex-row items-center gap-1"
          indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
        >
          <Each of={[1, 2, 3, 4] as const} key={(s) => String(s)}>
            {(step) => {
              const selected = () => currentStep() === step();
              return (
                <Tab
                  testID={`pension-wizard-step-tab-${step()}`}
                  selected={selected()}
                  class={`h-8 px-3 rounded-t-[6px] shrink-0 items-center justify-center ${
                    selected() ? "" : "hover:bg-accent/60"
                  }`}
                  onPress={() => {
                    currentStep.set(step());
                    void refreshPreview();
                  }}
                >
                  <Text
                    class={`text-[12px] whitespace-nowrap ${
                      selected() ? "font-semibold text-primary" : "text-muted-foreground"
                    }`}
                  >
                    {step()}. {t(`pension.wizard.step${step()}Title`)}
                  </Text>
                </Tab>
              );
            }}
          </Each>
        </Tabs>
      </Scroll>

      <If when={loading()}>
        <Text class="text-[13px] text-muted-foreground">{t("common.loading")}</Text>
      </If>

      <If when={estimateError() !== null}>
        <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-3">
          <Text class="text-[12px] text-destructive">{estimateError()}</Text>
        </View>
      </If>

      <If when={(savedProfile()?.legacy_bound_account_ids ?? []).length > 0}>
        <View
          testID="pension-legacy-bound-accounts-alert"
          class="rounded-[8px] border border-warning/40 bg-warning/10 p-3"
        >
          <Text class="text-[12px] text-warning">
            {t("pension.form.legacyBoundAccountsHint", {
              names: (savedProfile()?.legacy_bound_account_ids ?? []).join("、"),
            })}
          </Text>
        </View>
      </If>

      <If when={currentStep() === 1}>
        <View testID="pension-wizard-step-1" class="gap-2.5">
          <View class="rounded-[12px] border border-border bg-card p-4 gap-2.5">
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <View class="gap-0.5 flex-1 min-w-[200px]">
                <Text class="text-[13px] font-semibold text-foreground">
                  {t("pension.form.step1IdentitySection")}
                </Text>
                <Text class="text-[11px] text-muted-foreground">
                  {t("pension.form.birthCategoryHint")}
                </Text>
              </View>
              <If when={estimate()?.schedule !== undefined}>
                <View class="rounded-[6px] border border-border/70 bg-muted/50 px-2.5 py-1">
                  <Text class="text-[11px] text-muted-foreground">
                    {() => {
                      const s = estimate()!.schedule;
                      return t("pension.form.statutorySummary", {
                        age: formatAgeText(s.statutory_age_years, s.statutory_age_months),
                        ym: s.statutory_retirement_year_month,
                        minYears: Number(s.min_contribution_years.toFixed(1)),
                        divisor: s.divisor_months,
                      });
                    }}
                  </Text>
                </View>
              </If>
            </View>
            <View class="flex-row flex-wrap gap-3">
              <View class="flex-1 min-w-[200px]">
                <Field
                  label={t("pension.form.birthYearMonth")}
                  required
                  error={birthYearMonthError}
                  testID="pension-birth-ym-field"
                >
                  <UnifiedPeriodPicker
                    mode="month"
                    name="pension-birth-ym"
                    inputTestID="pension-birth-ym"
                    cleanable={false}
                    value={() => birthYearMonth() || null}
                    invalid={() => birthYearMonthError() !== null}
                    isDisabled={(v) => v < "1900-01" || v > "2100-12"}
                    onChange={(v) => {
                      birthYearMonth.set(v ?? "");
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[200px]">
                <Field label={t("pension.form.category")}>
                  <SingleSelect
                    name="pension-category"
                    triggerTestID="pension-category"
                    value={category}
                    items={categoryItems()}
                    onChange={(v) => {
                      category.set(v as ParticipantCategory);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[200px]" />
            </View>
          </View>

          <View class="rounded-[12px] border border-border bg-card p-4 gap-2.5">
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-[13px] font-semibold text-foreground">
                {t("pension.form.step1ContributionSection")}
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {t("pension.form.cityPresetHint", { year: CITY_AVG_WAGE_BENCHMARK_YEAR })}
              </Text>
            </View>

            <View class="flex-row flex-wrap gap-3">
              <View class="flex-1 min-w-[200px]">
                <Field label={t("pension.form.cityPresetLabel")}>
                  <PinyinCombobox
                    name="pension-city"
                    inputTestID="pension-city-preset"
                    value={() => cityCode() || null}
                    items={cityItems()}
                    placeholder={t("pension.form.cityPresetPlaceholder")}
                    showKeywordHint={false}
                    cleanable
                    onChange={(code) => {
                      cityCode.set(code ?? "");
                      const preset = findCityAvgWage(code);
                      if (preset) {
                        localAvgWageCents.set(preset.avgWageYuan * 100);
                      }
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[200px]">
                <Field label={t("pension.form.localAvgWage")} required error={localAvgWageError}>
                  <MoneyInput
                    inputTestID="pension-local-avg-wage"
                    cents={localAvgWageCents}
                    minCents={1}
                    required
                    onCentsChange={(c) => localAvgWageCents.set(c)}
                    onErrorChange={(err) => localAvgWageError.set(err)}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[200px]">
                <Field label={t("pension.form.currentContributionBase")} error={currentBaseError}>
                  <MoneyInput
                    inputTestID="pension-contribution-base"
                    cents={currentBaseCents}
                    minCents={0}
                    onCentsChange={(c) => currentBaseCents.set(c)}
                    onErrorChange={(err) => currentBaseError.set(err)}
                  />
                </Field>
              </View>
            </View>

            <View class="flex-row flex-wrap gap-3">
              <View class="flex-1 min-w-[200px]">
                <Field
                  label={t("pension.form.personalAccountBalance")}
                  error={personalAccountError}
                >
                  <MoneyInput
                    inputTestID="pension-account-balance"
                    cents={personalAccountCents}
                    minCents={0}
                    onCentsChange={(c) => personalAccountCents.set(c)}
                    onErrorChange={(err) => personalAccountError.set(err)}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[200px]">
                <Field
                  label={t("pension.form.contributedMonths")}
                  error={contributedMonthsError}
                  testID="pension-contributed-months-field"
                >
                  <CountNumberInput
                    testID="pension-contributed-months"
                    fullWidth
                    min={CONTRIBUTED_MONTHS_MIN}
                    max={CONTRIBUTED_MONTHS_MAX}
                    step={1}
                    suffix={t("pension.form.unitMonth")}
                    value={contributedMonths}
                    invalid={() => contributedMonthsError() !== null}
                    onChange={(v) => {
                      contributedMonths.set(v);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[200px]">
                <Field
                  label={t("pension.form.historicalAvgIndex")}
                  error={historicalAvgIndexError}
                  testID="pension-historical-index-field"
                >
                  <CountNumberInput
                    testID="pension-historical-index"
                    fullWidth
                    min={CONTRIBUTION_INDEX_MIN}
                    max={CONTRIBUTION_INDEX_MAX}
                    step={0.1}
                    placeholder="1.00"
                    value={historicalAvgIndex}
                    invalid={() => historicalAvgIndexError() !== null}
                    onChange={(v) => {
                      historicalAvgIndex.set(v);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
            </View>
          </View>

          <View class="rounded-[12px] border border-border bg-card p-4 gap-2.5">
            <Text class="text-[13px] font-semibold text-foreground">
              {t("pension.form.step1FutureSection")}
            </Text>
            <View class="flex-row flex-wrap gap-3">
              <View class="flex-1 min-w-[200px]">
                <Field
                  label={t("pension.form.futurePath")}
                  helper={() => {
                    const p = futurePath();
                    if (p === "flexible") return t("pension.form.futurePathFlexibleHint");
                    if (p === "stopped") return t("pension.form.futurePathStoppedHint");
                    return t("pension.form.futurePathEmployedHint");
                  }}
                >
                  <SingleSelect
                    name="pension-future-path"
                    triggerTestID="pension-future-path"
                    value={futurePath}
                    items={pathItems()}
                    onChange={(v) => {
                      futurePath.set(v as FutureContributionPath);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
              <If when={futurePath() !== "employed"} else={<View class="flex-1 min-w-[200px]" />}>
                <View class="flex-1 min-w-[200px]">
                  <Field
                    label={t("pension.form.employmentEndYearMonth")}
                    required={futurePath() === "flexible"}
                    error={employmentEndError}
                    testID="pension-employment-end-ym-field"
                  >
                    <UnifiedPeriodPicker
                      mode="month"
                      name="pension-employment-end-ym"
                      inputTestID="pension-employment-end-ym"
                      placeholder={t("pension.form.employmentEndYearMonthPlaceholder")}
                      cleanable
                      value={() => employmentEndYm() || null}
                      invalid={() => employmentEndError() !== null}
                      isDisabled={(v) => {
                        const ret = effectiveRetirement()?.yearMonth;
                        return v < "1900-01" || (ret ? v > ret : v > "2100-12");
                      }}
                      onChange={(v) => {
                        employmentEndYm.set(v ?? "");
                        void refreshPreview();
                      }}
                    />
                  </Field>
                </View>
              </If>
              <If when={futurePath() === "flexible"} else={<View class="flex-1 min-w-[200px]" />}>
                <View class="flex-1 min-w-[200px]">
                  <Field
                    label={t("pension.form.flexibleContributionIndex")}
                    error={flexibleIndexError}
                    helper={() => t("pension.form.flexibleContributionIndexHint")}
                    testID="pension-flexible-index-field"
                  >
                    <CountNumberInput
                      testID="pension-flexible-index"
                      fullWidth
                      min={CONTRIBUTION_INDEX_MIN}
                      max={CONTRIBUTION_INDEX_MAX}
                      step={0.1}
                      placeholder="0.6"
                      value={flexibleIndex}
                      invalid={() => flexibleIndexError() !== null}
                      onChange={(v) => {
                        flexibleIndex.set(v);
                        void refreshPreview();
                      }}
                    />
                  </Field>
                </View>
              </If>
            </View>
          </View>
        </View>
      </If>

      <If when={currentStep() === 2}>
        <View
          testID="pension-wizard-step-2"
          class="rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <View class="flex-row items-center justify-between gap-3">
            <View class="gap-0.5 flex-1">
              <Text class="text-[13px] font-semibold text-foreground">
                {t("pension.form.personalSavingsSection")}
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {t("pension.form.personalSavingsEnabled")}
              </Text>
            </View>
            <AppSwitch
              testID="pension-savings-switch"
              accessibilityLabel={t("pension.form.personalSavingsEnabled")}
              checked={personalSavingsEnabled}
              onChange={(next) => {
                personalSavingsEnabled.set(next);
                void refreshPreview();
              }}
            />
          </View>

          <View
            testID="pension-savings-intro"
            class="rounded-[8px] border border-border/70 bg-muted/50 px-3 py-2"
          >
            <Text class="text-[12px] text-muted-foreground">
              {t("pension.form.personalSavingsHint")}
            </Text>
          </View>

          <If when={personalSavingsEnabled()}>
            <View class="gap-3 border-t border-border/70 pt-3">
              <View class="flex-row flex-wrap gap-4">
                <View class="flex-1 min-w-[220px]">
                  <Field
                    label={t("pension.form.personalSavingsPreReturnRate")}
                    error={savingsPreReturnError}
                  >
                    <CountNumberInput
                      testID="pension-savings-pre-return"
                      fullWidth
                      min={RATE_PCT_MIN}
                      max={RATE_PCT_MAX}
                      step={0.5}
                      suffix="%"
                      value={personalSavingsPreReturnPct}
                      invalid={() => savingsPreReturnError() !== null}
                      onChange={(v) => {
                        personalSavingsPreReturnPct.set(v);
                        void refreshPreview();
                      }}
                    />
                  </Field>
                </View>
                <View class="flex-1 min-w-[220px]">
                  <Field
                    label={t("pension.form.personalSavingsMonthlyOverride")}
                    error={monthlyOverrideError}
                    helper={() =>
                      t("pension.form.personalSavingsMonthlyDerivedPlaceholder", {
                        amount: formatAmount(
                          estimate()?.derived_bound_monthly_contribution_cents ?? 0,
                          currencyByCode("CNY"),
                        ),
                      })
                    }
                  >
                    <MoneyInput
                      cents={monthlyOverrideCents}
                      minCents={0}
                      onCentsChange={(c) => monthlyOverrideCents.set(c)}
                      onErrorChange={(err) => monthlyOverrideError.set(err)}
                    />
                  </Field>
                </View>
              </View>

              <View class="gap-1.5">
                <Text class="text-[12px] font-medium text-foreground">
                  {t("pension.form.boundGoals")}
                </Text>
                <If
                  when={goals().length > 0}
                  else={
                    <Text class="text-[12px] text-muted-foreground">
                      {t("pension.form.noSavingsGoals")}
                    </Text>
                  }
                >
                  <View class="flex-row flex-wrap gap-2">
                    <Each of={goals()} key={(g) => g.goal.id}>
                      {(g) => {
                        const selected = () => boundGoalIds().includes(g().goal.id);
                        return (
                          <Button
                            class={`h-8 px-3 rounded-[7px] border items-center justify-center ${
                              selected()
                                ? "border-primary bg-primary/15"
                                : "border-border bg-card hover:bg-accent"
                            }`}
                            onPress={() => toggleGoal(g().goal.id)}
                          >
                            <Text class="text-[12px] text-foreground">
                              {g().goal.name} ({g().currency_code}
                              {g().goal.status === "archived"
                                ? ` · ${t("pension.form.boundArchivedTag")}`
                                : ""}
                              )
                            </Text>
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                </If>
              </View>
            </View>
          </If>
        </View>
      </If>

      <If when={currentStep() === 3}>
        <View testID="pension-wizard-step-3" class="gap-3">
          <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
            <View class="gap-1">
              <Text class="text-[13px] font-semibold text-foreground">
                {t("pension.form.retirementSection")}
              </Text>
              <If when={estimate()?.schedule !== undefined}>
                <View class="self-start rounded-[6px] border border-border/70 bg-muted/50 px-2.5 py-1">
                  <Text class="text-[11px] text-muted-foreground">
                    {() => {
                      const s = estimate()!.schedule;
                      return t("pension.form.statutorySummary", {
                        age: formatAgeText(s.statutory_age_years, s.statutory_age_months),
                        ym: s.statutory_retirement_year_month,
                        minYears: Number(s.min_contribution_years.toFixed(1)),
                        divisor: s.divisor_months,
                      });
                    }}
                  </Text>
                </View>
              </If>
            </View>
            <View class="flex-row flex-wrap gap-4">
              <View class="flex-1 min-w-[220px]">
                <Field
                  label={t("pension.form.retirementAgeOverride")}
                  error={retirementAgeOverrideError}
                  helper={() => t("pension.form.retirementAgeOverrideHint")}
                  testID="pension-retirement-age-override-field"
                >
                  <CountNumberInput
                    testID="pension-retirement-age-override"
                    fullWidth
                    min={RETIREMENT_AGE_OVERRIDE_MIN}
                    max={RETIREMENT_AGE_OVERRIDE_MAX}
                    step={1}
                    suffix={t("pension.form.unitAge")}
                    placeholder={t("pension.form.retirementAgePlaceholder")}
                    value={retirementAgeOverride}
                    invalid={() => retirementAgeOverrideError() !== null}
                    onChange={(v) => {
                      retirementAgeOverride.set(v);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[220px]">
                <Field
                  label={t("pension.form.lifeExpectancyAge")}
                  error={lifeExpectancyError}
                  warning={lifeExpectancyWarning}
                  helper={() => t("pension.form.lifeExpectancyTip")}
                  testID="pension-life-expectancy-field"
                >
                  <CountNumberInput
                    testID="pension-life-expectancy"
                    fullWidth
                    min={LIFE_EXPECTANCY_MIN}
                    max={LIFE_EXPECTANCY_MAX}
                    step={1}
                    suffix={t("pension.form.unitAge")}
                    value={lifeExpectancyAge}
                    invalid={() => lifeExpectancyError() !== null}
                    onChange={(v) => {
                      lifeExpectancyAge.set(v);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
            </View>
          </View>

          <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
            <View class="max-w-[420px]">
              <Field
                label={t("pension.form.preRetirementMonthlyExpense")}
                error={preRetirementExpenseError}
                helper={() => t("pension.form.expenseBaseHint")}
              >
                <MoneyInput
                  inputTestID="pension-pre-expense"
                  cents={preRetirementExpenseCents}
                  minCents={0}
                  placeholder={t("pension.form.preRetirementMonthlyExpensePlaceholder")}
                  onCentsChange={(c) => preRetirementExpenseCents.set(c)}
                  onErrorChange={(err) => preRetirementExpenseError.set(err)}
                />
              </Field>
            </View>
          </View>

          <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
            <View class="flex-row items-start justify-between gap-3">
              <View class="gap-0.5 flex-1">
                <Text class="text-[13px] font-semibold text-foreground">
                  {t("pension.form.assumptionsSection")}
                </Text>
                <Text class="text-[11px] text-muted-foreground">
                  {t("pension.form.assumptionsHint")}
                </Text>
              </View>
              <View class="rounded bg-muted px-2 py-0.5">
                <Text class="text-[11px] tabular-nums text-muted-foreground">
                  {`${RATE_PCT_MIN}% ~ ${RATE_PCT_MAX}%`}
                </Text>
              </View>
            </View>

            <View class="flex-row flex-wrap gap-4">
              <View class="flex-1 min-w-[200px]">
                <Field
                  label={t("pension.form.wageGrowthRate")}
                  error={() => rateError(wageGrowthPct())}
                  helper={() => t("pension.form.wageGrowthTip")}
                >
                  <CountNumberInput
                    testID="pension-wage-growth"
                    fullWidth
                    min={RATE_PCT_MIN}
                    max={RATE_PCT_MAX}
                    step={0.5}
                    suffix="%"
                    value={wageGrowthPct}
                    invalid={() => !isRateValid(wageGrowthPct())}
                    onChange={(v) => {
                      wageGrowthPct.set(v);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[200px]">
                <Field
                  label={t("pension.form.baseGrowthRate")}
                  error={() => rateError(baseGrowthPct())}
                  helper={() => t("pension.form.baseGrowthTip")}
                >
                  <CountNumberInput
                    testID="pension-base-growth"
                    fullWidth
                    min={RATE_PCT_MIN}
                    max={RATE_PCT_MAX}
                    step={0.5}
                    suffix="%"
                    value={baseGrowthPct}
                    invalid={() => !isRateValid(baseGrowthPct())}
                    onChange={(v) => {
                      baseGrowthPct.set(v);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[200px]">
                <Field
                  label={t("pension.form.inflationRate")}
                  error={() => rateError(inflationPct())}
                  helper={() => t("pension.form.inflationTip")}
                >
                  <CountNumberInput
                    testID="pension-inflation"
                    fullWidth
                    min={RATE_PCT_MIN}
                    max={RATE_PCT_MAX}
                    step={0.5}
                    suffix="%"
                    value={inflationPct}
                    invalid={() => !isRateValid(inflationPct())}
                    onChange={(v) => {
                      inflationPct.set(v);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
            </View>

            <View class="flex-row flex-wrap gap-4">
              <View class="flex-1 min-w-[200px]">
                <Field
                  label={t("pension.form.accountInterestRate")}
                  error={() => rateError(accountInterestPct())}
                  helper={() => t("pension.form.accountInterestTip")}
                >
                  <CountNumberInput
                    testID="pension-account-interest"
                    fullWidth
                    min={RATE_PCT_MIN}
                    max={RATE_PCT_MAX}
                    step={0.5}
                    suffix="%"
                    value={accountInterestPct}
                    invalid={() => !isRateValid(accountInterestPct())}
                    onChange={(v) => {
                      accountInterestPct.set(v);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[200px]">
                <Field
                  label={t("pension.form.postRetirementReturnRate")}
                  error={() => rateError(postReturnPct())}
                  helper={() => t("pension.form.postRetirementReturnTip")}
                >
                  <CountNumberInput
                    testID="pension-post-return"
                    fullWidth
                    min={RATE_PCT_MIN}
                    max={RATE_PCT_MAX}
                    step={0.5}
                    suffix="%"
                    value={postReturnPct}
                    invalid={() => !isRateValid(postReturnPct())}
                    onChange={(v) => {
                      postReturnPct.set(v);
                      void refreshPreview();
                    }}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[200px]" />
            </View>
          </View>
        </View>
      </If>

      <If when={currentStep() === 4 && estimate() !== null}>
        <View testID="pension-wizard-step-4" class="gap-3">
          <If when={hasPensionAlerts(estimate()!)}>
            <PensionAlertsStrip estimate={() => estimate()!} />
          </If>
          <PensionResultVisuals estimate={() => estimate()!} />
        </View>
      </If>

      <View class="flex-row items-center justify-between border-t border-border pt-3">
        <Button
          class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent disabled:opacity-50 items-center justify-center"
          disabled={currentStep() === 1}
          onPress={() => {
            if (currentStep() > 1) {
              currentStep.set((currentStep() - 1) as 1 | 2 | 3 | 4);
              void refreshPreview();
            }
          }}
        >
          <Text class="text-[12px] text-foreground">{t("pension.wizard.prev")}</Text>
        </Button>
        <View class="flex-row items-center gap-2">
          <Button
            testID="pension-preview-btn"
            class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent disabled:opacity-50 items-center justify-center"
            disabled={firstInvalidStep() !== null}
            onPress={() => {
              void refreshPreview();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("pension.actions.preview")}</Text>
          </Button>
          <If when={currentStep() < 4}>
            <Button
              testID="pension-next-btn"
              class="h-8 px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 disabled:opacity-50 items-center justify-center"
              disabled={hasCurrentStepError()}
              onPress={() => {
                if (hasCurrentStepError()) {
                  estimateError.set(null);
                  return;
                }
                currentStep.set((currentStep() + 1) as 1 | 2 | 3 | 4);
                void refreshPreview();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">{t("pension.wizard.next")}</Text>
            </Button>
          </If>
          <Button
            testID="pension-save-btn"
            class="h-8 px-4 rounded-[6px] bg-primary hover:bg-primary/90 disabled:opacity-50 items-center justify-center"
            disabled={saving()}
            onPress={() => {
              void save();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {saving() ? t("common.saving") : t("pension.actions.save")}
            </Text>
          </Button>
        </View>
      </View>

      <PensionMethodologyModal open={methodologyOpen} onClose={() => methodologyOpen.set(false)} />
    </View>
  );
}

import { cleanup, signal, Text, View } from "nsh";
import { Button, Input, Switch } from "nsh/base";
import { LedgerPension, LedgerSavingsGoal } from "../../api";
import { ActionIcon, Field, MoneyInput, PinyinCombobox, SingleSelect } from "../../components";
import { currentLocale } from "../../i18n";
import { vt as t } from "../viewText";
import { formatAmount } from "../../money";
import { reportAppError } from "../../state/desktop";
import { currencyByCode } from "../../state/referenceStore";
import { currentRoute, navigate } from "../../state/router";
import { onTabShortcut } from "../../state/shortcuts";
import { toastSuccess, toastWarning } from "../../state/toast";
import type {
  ParticipantCategory,
  PensionEstimate,
  PensionProfile,
  PensionProfileInput,
  PensionProfileSnapshot,
  SavingsGoalProgress,
} from "../../types";
import { CITY_AVG_WAGE_BENCHMARK_YEAR, CITY_AVG_WAGES, findCityAvgWage } from "./cityAvgWages";
import { PensionAlertsStrip, PensionMethodologyModal } from "./PensionAlertsStrip";
import { PensionResultVisuals } from "./PensionResultVisuals";
import {
  clearUnfinishedConfig,
  isValidBirthYearMonth,
  loadUnfinishedConfig,
  profileToInput,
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
  const contributedMonths = signal("120");
  const personalAccountCents = signal<number | null>(10_000_000);
  const currentBaseCents = signal<number | null>(1_000_000);
  const localAvgWageCents = signal<number | null>(1_000_000);
  const cityCode = signal("");
  const historicalAvgIndex = signal("");
  const futurePath = signal<FutureContributionPath>("employed");
  const employmentEndYm = signal("");
  const flexibleIndex = signal("0.6");

  const personalSavingsEnabled = signal(true);
  const personalSavingsPreReturnPct = signal("4.0");
  const boundGoalIds = signal<string[]>([]);
  const monthlyOverrideCents = signal<number | null>(null);

  const retirementAgeOverride = signal("");
  const wageGrowthPct = signal("3.0");
  const baseGrowthPct = signal("3.0");
  const accountInterestPct = signal("3.0");
  const inflationPct = signal("2.0");
  const lifeExpectancyAge = signal("85");
  const postReturnPct = signal("2.0");
  const preRetirementExpenseCents = signal<number | null>(null);

  const applyInput = (input: Partial<PensionProfileInput>) => {
    if (input.birth_year_month) birthYearMonth.set(input.birth_year_month);
    if (input.category) category.set(input.category);
    if (input.contributed_months !== undefined) {
      contributedMonths.set(String(input.contributed_months));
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
      historicalAvgIndex.set(
        input.historical_avg_index !== null ? String(input.historical_avg_index) : "",
      );
    }
    if (input.employment_end_year_month) {
      employmentEndYm.set(input.employment_end_year_month);
      if (
        input.flexible_contribution_index !== null &&
        input.flexible_contribution_index !== undefined
      ) {
        futurePath.set("flexible");
        flexibleIndex.set(String(input.flexible_contribution_index));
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
      personalSavingsPreReturnPct.set((input.personal_savings_pre_return_rate * 100).toFixed(2));
    }
    if (Array.isArray(input.bound_goal_ids)) {
      boundGoalIds.set([...input.bound_goal_ids]);
    }
    if (input.monthly_contribution_override_cents !== undefined) {
      monthlyOverrideCents.set(input.monthly_contribution_override_cents);
    }
    if (input.retirement_age_override !== undefined) {
      retirementAgeOverride.set(
        input.retirement_age_override !== null ? String(input.retirement_age_override) : "",
      );
    }
    if (input.wage_growth_rate !== undefined) {
      wageGrowthPct.set((input.wage_growth_rate * 100).toFixed(2));
    }
    if (input.base_growth_rate !== undefined) {
      baseGrowthPct.set((input.base_growth_rate * 100).toFixed(2));
    }
    if (input.account_interest_rate !== undefined) {
      accountInterestPct.set((input.account_interest_rate * 100).toFixed(2));
    }
    if (input.inflation_rate !== undefined) {
      inflationPct.set((input.inflation_rate * 100).toFixed(2));
    }
    if (input.life_expectancy_age !== undefined) {
      lifeExpectancyAge.set(String(input.life_expectancy_age));
    }
    if (input.post_retirement_return_rate !== undefined) {
      postReturnPct.set((input.post_retirement_return_rate * 100).toFixed(2));
    }
    if (input.pre_retirement_monthly_expense_cents !== undefined) {
      preRetirementExpenseCents.set(input.pre_retirement_monthly_expense_cents);
    }
  };

  const buildInput = (): PensionProfileInput => {
    const parsePct = (raw: string, fallback: number) => {
      const n = Number(raw.trim());
      return Number.isFinite(n) ? n / 100 : fallback;
    };
    const path = futurePath();
    const flexNum = Number(flexibleIndex().trim());
    const histNum = Number(historicalAvgIndex().trim());
    const retOverride = Number(retirementAgeOverride().trim());
    const monthsNum = Math.max(0, Math.round(Number(contributedMonths().trim()) || 0));
    const lifeNum = Math.max(1, Math.round(Number(lifeExpectancyAge().trim()) || 85));

    return {
      birth_year_month: birthYearMonth().trim(),
      category: category(),
      contributed_months: monthsNum,
      personal_account_balance_cents: Math.max(0, personalAccountCents() ?? 0),
      current_contribution_base_cents: Math.max(0, currentBaseCents() ?? 0),
      local_avg_wage_cents: Math.max(100, localAvgWageCents() ?? 100),
      city_code: cityCode() || null,
      employment_end_year_month: path === "employed" ? null : employmentEndYm().trim() || null,
      flexible_contribution_index: path === "flexible" && Number.isFinite(flexNum) ? flexNum : null,
      retirement_age_override:
        retirementAgeOverride().trim() && Number.isInteger(retOverride) ? retOverride : null,
      wage_growth_rate: parsePct(wageGrowthPct(), 0.03),
      base_growth_rate: parsePct(baseGrowthPct(), 0.03),
      account_interest_rate: parsePct(accountInterestPct(), 0.03),
      historical_avg_index:
        historicalAvgIndex().trim() && Number.isFinite(histNum) ? histNum : null,
      inflation_rate: parsePct(inflationPct(), 0.02),
      life_expectancy_age: lifeNum,
      post_retirement_return_rate: parsePct(postReturnPct(), 0.02),
      personal_savings_enabled: personalSavingsEnabled(),
      personal_savings_source: "bound",
      personal_savings_manual_balance_cents: 0,
      personal_savings_monthly_contribution_cents: 0,
      personal_savings_pre_return_rate: parsePct(personalSavingsPreReturnPct(), 0.04),
      bound_goal_ids: [...boundGoalIds()],
      legacy_bound_account_ids: savedProfile()?.legacy_bound_account_ids ?? [],
      monthly_contribution_override_cents: monthlyOverrideCents(),
      pre_retirement_monthly_expense_cents: preRetirementExpenseCents(),
    };
  };

  const allFilledFieldsValid = (): boolean => {
    if (!isValidBirthYearMonth(birthYearMonth())) return false;
    const monthsText = contributedMonths().trim();
    if (monthsText && (!Number.isInteger(Number(monthsText)) || Number(monthsText) < 0)) {
      return false;
    }
    const lifeText = lifeExpectancyAge().trim();
    if (lifeText && (!Number.isInteger(Number(lifeText)) || Number(lifeText) <= 0)) {
      return false;
    }
    const retText = retirementAgeOverride().trim();
    if (retText && !Number.isInteger(Number(retText))) return false;
    const histText = historicalAvgIndex().trim();
    if (histText && !Number.isFinite(Number(histText))) return false;
    if (futurePath() === "flexible") {
      const flex = Number(flexibleIndex().trim());
      if (!Number.isFinite(flex) || flex < 0.6 || flex > 3) return false;
    }
    for (const raw of [
      wageGrowthPct(),
      baseGrowthPct(),
      accountInterestPct(),
      inflationPct(),
      postReturnPct(),
      personalSavingsPreReturnPct(),
    ]) {
      const tVal = raw.trim();
      if (tVal && !Number.isFinite(Number(tVal))) return false;
    }
    return true;
  };

  const refreshPreview = async () => {
    if (!allFilledFieldsValid()) return;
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

  const offTabShortcut = onTabShortcut(1, (index) => {
    if (currentRoute().name !== "pensionSetup") return;
    const step = index + 1;
    if (step < 1 || step > 4) return;
    currentStep.set(step as 1 | 2 | 3 | 4);
    void refreshPreview();
  });
  cleanup(() => {
    offTabShortcut();
  });

  const save = async () => {
    if (saving()) return;
    const input = buildInput();
    if (!isValidBirthYearMonth(input.birth_year_month)) {
      toastWarning(t("pension.wizard.step1ValidationHint"));
      currentStep.set(1);
      return;
    }
    saving.set(true);
    try {
      await LedgerPension.savePensionProfile(input);
      clearUnfinishedConfig();
      hasUnfinished.set(false);
      toastSuccess(t("pension.actions.saved"));
      navigate("pension");
    } catch (err) {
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
      title:
        currentLocale() === "en-US"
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
      <View class="flex-row items-center justify-between gap-2">
        <View class="flex-row items-center gap-2">
          <Button
            testID="pension-wizard-back"
            class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1"
            onPress={() => navigate("pension")}
          >
            <ActionIcon name="chevron-left" tone="foreground" size={13} />
            <Text class="text-[12px] text-foreground">{t("pension.actions.backToOverview")}</Text>
          </Button>
          <If when={savedProfile() === null && hasUnfinished()}>
            <Button
              testID="pension-discard-unfinished"
              class="h-8 px-3 rounded-[8px] border border-warning/40 bg-warning/10 flex-row items-center justify-center gap-1.5"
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
          class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
          onPress={() => methodologyOpen.set(true)}
        >
          <ActionIcon name="help" tone="muted" size={13} />
          <Text class="text-[12px] text-foreground">{t("pension.actions.howItWorks")}</Text>
        </Button>
      </View>

      <View class="flex-row items-center gap-1 border-b border-border pb-2">
        <Each of={[1, 2, 3, 4] as const} key={(s) => String(s)}>
          {(step) => {
            const selected = () => currentStep() === step();
            return (
              <Button
                testID={`pension-wizard-step-tab-${step()}`}
                class={`h-8 px-3 rounded-[7px] border items-center justify-center ${
                  selected()
                    ? "border-primary/50 bg-primary/15"
                    : "border-transparent hover:bg-accent/60"
                }`}
                onPress={() => {
                  currentStep.set(step());
                  void refreshPreview();
                }}
              >
                <Text
                  class={`text-[12px] ${
                    selected() ? "font-semibold text-primary" : "text-muted-foreground"
                  }`}
                >
                  {step()}. {t(`pension.wizard.step${step()}Title`)}
                </Text>
              </Button>
            );
          }}
        </Each>
      </View>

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
        <View
          testID="pension-wizard-step-1"
          class="rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <Field
            label={t("pension.form.cityPresetLabel")}
            helper={() => t("pension.form.cityPresetHint", { year: CITY_AVG_WAGE_BENCHMARK_YEAR })}
          >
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

          <View class="flex-row flex-wrap gap-3">
            <View class="flex-1 min-w-[180px]">
              <Field label={t("pension.form.birthYearMonth")} required>
                <Input
                  testID="pension-birth-ym"
                  value={birthYearMonth()}
                  placeholder="1990-01"
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    birthYearMonth.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[180px]">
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
            <View class="flex-1 min-w-[180px]">
              <Field label={t("pension.form.contributedMonths")}>
                <Input
                  testID="pension-contributed-months"
                  value={contributedMonths()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    contributedMonths.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
          </View>

          <View class="flex-row flex-wrap gap-3">
            <View class="flex-1 min-w-[180px]">
              <Field label={t("pension.form.personalAccountBalance")}>
                <MoneyInput
                  inputTestID="pension-account-balance"
                  cents={personalAccountCents}
                  onCentsChange={(c) => personalAccountCents.set(c)}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[180px]">
              <Field label={t("pension.form.currentContributionBase")}>
                <MoneyInput
                  inputTestID="pension-contribution-base"
                  cents={currentBaseCents}
                  onCentsChange={(c) => currentBaseCents.set(c)}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[180px]">
              <Field label={t("pension.form.localAvgWage")}>
                <MoneyInput
                  inputTestID="pension-local-avg-wage"
                  cents={localAvgWageCents}
                  onCentsChange={(c) => localAvgWageCents.set(c)}
                />
              </Field>
            </View>
          </View>

          <View class="flex-row flex-wrap gap-3">
            <View class="flex-1 min-w-[180px]">
              <Field label={t("pension.form.historicalAvgIndex")}>
                <Input
                  testID="pension-historical-index"
                  value={historicalAvgIndex()}
                  placeholder="1.00"
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    historicalAvgIndex.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[200px]">
              <Field label={t("pension.form.futurePath")}>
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
          </View>

          <If when={futurePath() !== "employed"}>
            <View class="flex-row flex-wrap gap-3">
              <View class="flex-1 min-w-[180px]">
                <Field label={t("pension.form.employmentEndYearMonth")}>
                  <Input
                    testID="pension-employment-end-ym"
                    value={employmentEndYm()}
                    placeholder="2035-06"
                    class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                    onChange={(e: { value?: string; text?: string }) => {
                      employmentEndYm.set(String(e.value ?? e.text ?? ""));
                    }}
                  />
                </Field>
              </View>
              <If when={futurePath() === "flexible"}>
                <View class="flex-1 min-w-[180px]">
                  <Field label={t("pension.form.flexibleContributionIndex")}>
                    <Input
                      testID="pension-flexible-index"
                      value={flexibleIndex()}
                      placeholder="0.6"
                      class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                      onChange={(e: { value?: string; text?: string }) => {
                        flexibleIndex.set(String(e.value ?? e.text ?? ""));
                      }}
                    />
                  </Field>
                </View>
              </If>
            </View>
          </If>
        </View>
      </If>

      <If when={currentStep() === 2}>
        <View
          testID="pension-wizard-step-2"
          class="rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <View class="flex-row items-center justify-between">
            <Text class="text-[13px] font-medium text-foreground">
              {t("pension.form.personalSavingsEnabled")}
            </Text>
            <Switch
              testID="pension-savings-switch"
              checked={personalSavingsEnabled()}
              onChange={(e: { checked: boolean }) => {
                personalSavingsEnabled.set(Boolean(e.checked));
                void refreshPreview();
              }}
            />
          </View>

          <If when={personalSavingsEnabled()}>
            <View class="gap-3">
              <View class="flex-row flex-wrap gap-3">
                <View class="flex-1 min-w-[180px]">
                  <Field label={t("pension.form.personalSavingsPreReturnRate")}>
                    <Input
                      value={personalSavingsPreReturnPct()}
                      class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                      onChange={(e: { value?: string; text?: string }) => {
                        personalSavingsPreReturnPct.set(String(e.value ?? e.text ?? ""));
                      }}
                    />
                  </Field>
                </View>
                <View class="flex-1 min-w-[200px]">
                  <Field
                    label={t("pension.form.personalSavingsMonthlyOverride")}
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
                      onCentsChange={(c) => monthlyOverrideCents.set(c)}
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
        <View
          testID="pension-wizard-step-3"
          class="rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <View class="flex-row flex-wrap gap-3">
            <View class="flex-1 min-w-[180px]">
              <Field label={t("pension.form.preRetirementMonthlyExpense")}>
                <MoneyInput
                  inputTestID="pension-pre-expense"
                  cents={preRetirementExpenseCents}
                  onCentsChange={(c) => preRetirementExpenseCents.set(c)}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[160px]">
              <Field label={t("pension.form.lifeExpectancyAge")}>
                <Input
                  value={lifeExpectancyAge()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    lifeExpectancyAge.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[160px]">
              <Field label={t("pension.form.retirementAgeOverride")}>
                <Input
                  value={retirementAgeOverride()}
                  placeholder="—"
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    retirementAgeOverride.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
          </View>

          <View class="flex-row flex-wrap gap-3">
            <View class="flex-1 min-w-[140px]">
              <Field label={t("pension.form.wageGrowthRate")}>
                <Input
                  value={wageGrowthPct()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    wageGrowthPct.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[140px]">
              <Field label={t("pension.form.baseGrowthRate")}>
                <Input
                  value={baseGrowthPct()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    baseGrowthPct.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[140px]">
              <Field label={t("pension.form.accountInterestRate")}>
                <Input
                  value={accountInterestPct()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    accountInterestPct.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[140px]">
              <Field label={t("pension.form.inflationRate")}>
                <Input
                  value={inflationPct()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    inflationPct.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[140px]">
              <Field label={t("pension.form.postRetirementReturnRate")}>
                <Input
                  value={postReturnPct()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    postReturnPct.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
          </View>
        </View>
      </If>

      <If when={currentStep() === 4 && estimate() !== null}>
        <View testID="pension-wizard-step-4" class="gap-3">
          <PensionAlertsStrip estimate={() => estimate()!} />
          <PensionResultVisuals estimate={() => estimate()!} />
        </View>
      </If>

      <View class="flex-row items-center justify-between border-t border-border pt-3">
        <Button
          class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent items-center justify-center"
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
            class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent items-center justify-center"
            onPress={() => {
              void refreshPreview();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("pension.actions.preview")}</Text>
          </Button>
          <If when={currentStep() < 4}>
            <Button
              testID="pension-next-btn"
              class="h-8 px-3.5 rounded-[8px] bg-primary hover:bg-primary/90 items-center justify-center"
              onPress={() => {
                if (currentStep() === 1 && !isValidBirthYearMonth(birthYearMonth())) {
                  toastWarning(t("pension.wizard.step1ValidationHint"));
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
            class="h-8 px-4 rounded-[8px] bg-primary hover:bg-primary/90 items-center justify-center"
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

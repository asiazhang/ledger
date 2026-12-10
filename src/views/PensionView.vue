<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import {
  NAlert,
  NButton,
  NCard,
  NCollapse,
  NCollapseItem,
  NForm,
  NFormItem,
  NInput,
  NRadioButton,
  NRadioGroup,
  NSpace,
  NSwitch,
  NTag,
  NText,
  useMessage,
} from "naive-ui";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import { t } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import { useWindowTier } from "@ledger/window-tier";
import { useReferenceStore } from "@/stores/reference";
import { usePensionWorkbench } from "@/pension/usePensionWorkbench";
import PensionMethodologyModal from "@/pension/PensionMethodologyModal.vue";
import type { ReplacementRateTier } from "@ledger/types";
import {
  barFillAccent,
  barFillMuted,
  barFillPrimary,
  barFillSecondary,
  barTrack,
  checklistList,
  comparisonBars,
  comparisonHeader,
  comparisonRow,
  formGrid,
  formGridSingle,
  headerBar,
  headerMeta,
  heroCard,
  heroGrid,
  heroValue,
  leftColumn,
  metricRow,
  metricValueGroup,
  noticeText,
  pageContainer,
  rightColumnSticky,
  scaleZoneBalanced,
  scaleZoneComfortable,
  scaleZoneTight,
  scaleZones,
  stageBlock,
  stageTitle,
  switchRow,
  workbenchDesktop,
  workbenchMobile,
} from "@/pension/pension.css";

const message = useMessage();
const router = useRouter();
const reference = useReferenceStore();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const methodologyModalOpen = ref(false);

const cnyCurrency = computed(() => reference.getCurrency("CNY"));

const {
  loading,
  saving,
  savedProfile,
  annualBudgetMonthlyReferenceCents,
  workbenchOpen,
  estimate,
  estimateError,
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
} = usePensionWorkbench();

const categoryOptions = computed(() => [
  { label: t("pension.form.categories.male"), value: "male" },
  { label: t("pension.form.categories.female_55"), value: "female_55" },
  { label: t("pension.form.categories.female_50"), value: "female_50" },
]);

const savingsSourceOptions = computed(() => [
  { label: t("pension.form.sourceManual"), value: "manual" as const },
  { label: t("pension.form.sourceBound"), value: "bound" as const },
  { label: t("pension.form.sourceInvestableAssets"), value: "investable_assets" as const },
]);

const boundAccountOptions = computed(() =>
  candidateAccounts.value.map((a) => ({
    label: a.is_archived
      ? `${a.name} (${a.currency_code} · ${t("pension.form.boundArchivedTag")})`
      : `${a.name} (${a.currency_code})`,
    value: a.id,
  })),
);

const boundGoalOptions = computed(() =>
  candidateGoals.value.map((g) => ({
    label:
      g.goal.status === "archived"
        ? `${g.goal.name} (${g.currency_code} · ${t("pension.form.boundArchivedTag")})`
        : `${g.goal.name} (${g.currency_code})`,
    value: g.goal.id,
  })),
);

const derivedMonthlyPlaceholder = computed(() =>
  t("pension.form.personalSavingsMonthlyDerivedPlaceholder", {
    amount: formatAmount(
      estimate.value?.derived_bound_monthly_contribution_cents ?? 0,
      cnyCurrency.value,
    ),
  }),
);

const archivedBoundNames = computed(() => {
  const est = estimate.value;
  if (!est) return [] as string[];
  return [...est.bound_account_statuses, ...est.bound_goal_statuses]
    .filter((s) => s.state === "archived")
    .map((s) => s.name);
});

const deletedBoundNames = computed(() => {
  const est = estimate.value;
  if (!est) return [] as string[];
  return [...est.bound_account_statuses, ...est.bound_goal_statuses]
    .filter((s) => s.state === "deleted")
    .map((s) => s.name);
});

const checklistItems = computed(() => [
  t("pension.empty.checklist.birthYearMonth"),
  t("pension.empty.checklist.category"),
  t("pension.empty.checklist.contributedYears"),
  t("pension.empty.checklist.personalAccountBalance"),
  t("pension.empty.checklist.currentContributionBase"),
  t("pension.empty.checklist.localAvgWage"),
]);

const statusBadge = computed(() => {
  if (savedProfile.value === null) return t("pension.status.unsaved");
  return isDirty.value ? t("pension.status.dirty") : t("pension.status.clean");
});

function formatAgeText(years: number, months: number): string {
  if (months === 0) return t("pension.form.ageYearsOnly", { years });
  return t("pension.form.ageYearsMonths", { years, months });
}

function formatShare(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

const breakdownLegs = computed(() => {
  const est = estimate.value;
  if (!est) return [];
  const legs = [
    {
      testid: "pension-leg-base",
      label: t("pension.result.baseLeg"),
      nominalCents: est.basic_pension_base_nominal_cents,
      pvCents: est.basic_pension_base_pv_cents,
      share: est.basic_pension_base_share,
    },
    {
      testid: "pension-leg-personal",
      label: t("pension.result.personalLeg"),
      nominalCents: est.basic_pension_personal_nominal_cents,
      pvCents: est.basic_pension_personal_pv_cents,
      share: est.basic_pension_personal_share,
    },
  ];
  if (est.personal_savings_enabled) {
    legs.push({
      testid: "pension-leg-savings",
      label: t("pension.result.personalSavingsLeg"),
      nominalCents: est.personal_savings_monthly_nominal_cents,
      pvCents: est.personal_savings_monthly_pv_cents,
      share: est.personal_savings_share,
    });
  }
  return legs;
});

const statutorySummaryText = computed(() => {
  const est = estimate.value;
  if (!est) return "";
  return t("pension.form.statutorySummary", {
    age: formatAgeText(est.schedule.statutory_age_years, est.schedule.statutory_age_months),
    ym: est.schedule.statutory_retirement_year_month,
    minYears: Number(est.schedule.min_contribution_years.toFixed(1)),
    divisor: est.schedule.divisor_months,
  });
});

const historicalIndexPlaceholder = computed(() => {
  const derived = estimate.value ? estimate.value.derived_current_index.toFixed(2) : "1.00";
  return t("pension.form.historicalAvgIndexPlaceholder", { derived });
});

const comparisonMaxCents = computed(() => {
  const est = estimate.value;
  if (!est) return 1;
  return Math.max(
    est.projected_pre_retirement_monthly_income_nominal_cents ?? 0,
    est.total_monthly_nominal_cents,
    est.projected_local_avg_wage_cents,
    1,
  );
});

function pctWidth(value: number, max: number): string {
  if (max <= 0 || value <= 0) return "0%";
  return `${Math.min(100, (value / max) * 100).toFixed(2)}%`;
}

function tierTagType(tier: ReplacementRateTier): "error" | "warning" | "success" {
  if (tier === "tight") return "error";
  if (tier === "balanced") return "warning";
  return "success";
}

function tierLabel(tier: ReplacementRateTier): string {
  return t(`pension.result.replacementTiers.${tier}`);
}

function formatPctRate(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function goToCreateSavingsGoal() {
  const est = estimate.value;
  const query: Record<string, string> = {
    create: "1",
    name: t("pension.result.suggestedGoalName"),
  };
  if (est?.reserve_gap_pv_cents && est.reserve_gap_pv_cents > 0) {
    query.targetCents = String(est.reserve_gap_pv_cents);
  }
  void router.push({ name: "savingsGoals", query });
}

async function handleSave() {
  if (await save()) {
    message.success(t("pension.actions.saved"));
  }
}

async function handleRevert() {
  if (await revert()) {
    message.info(t("pension.actions.reverted"));
  }
}

onMounted(() => {
  void loadProfile();
});
</script>

<template>
  <div :class="pageContainer">
    <NCard
      v-if="!workbenchOpen && savedProfile === null && !loading"
      :title="t('pension.empty.title')"
      size="small"
      data-testid="pension-empty-guide"
    >
      <NSpace vertical :size="14">
        <NText depth="2">{{ t("pension.empty.subtitle") }}</NText>
        <NText strong>{{ t("pension.empty.checklistTitle") }}</NText>
        <ul :class="checklistList">
          <li v-for="item in checklistItems" :key="item">
            <NText>{{ item }}</NText>
          </li>
        </ul>
        <NAlert type="info" :show-icon="false">
          <NSpace vertical :size="4">
            <NText>{{ t("pension.disclaimer") }}</NText>
            <NText depth="3">{{ t("pension.netWorthIsolation") }}</NText>
          </NSpace>
        </NAlert>
        <div>
          <NButton
            type="primary"
            :class="isMobileTier ? 'touch-hit-area' : undefined"
            data-testid="pension-start-setup"
            @click="startSetup"
          >
            {{ t("pension.empty.startButton") }}
          </NButton>
        </div>
      </NSpace>
    </NCard>

    <template v-else-if="workbenchOpen">
      <div :class="headerBar">
        <div :class="headerMeta">
          <NTag
            :type="savedProfile === null || isDirty ? 'warning' : 'success'"
            size="small"
            :bordered="false"
            data-testid="pension-draft-status"
          >
            {{ statusBadge }}
          </NTag>
        </div>
        <NSpace :size="8">
          <NButton
            :class="isMobileTier ? 'touch-hit-area' : undefined"
            data-testid="pension-methodology-btn"
            @click="methodologyModalOpen = true"
          >
            {{ t("pension.actions.howItWorks") }}
          </NButton>
          <NButton
            v-if="savedProfile !== null"
            :class="isMobileTier ? 'touch-hit-area' : undefined"
            :disabled="!canRevert || saving"
            data-testid="pension-revert"
            @click="handleRevert"
          >
            {{ t("pension.actions.revert") }}
          </NButton>
          <NButton
            type="primary"
            :class="isMobileTier ? 'touch-hit-area' : undefined"
            :loading="saving"
            :disabled="!canSave"
            data-testid="pension-save"
            @click="handleSave"
          >
            {{ t("pension.actions.save") }}
          </NButton>
        </NSpace>
      </div>

      <div :class="isMobileTier ? workbenchMobile : workbenchDesktop">
        <div :class="leftColumn">
          <NCard :title="t('pension.form.basicSection')" size="small">
            <NForm label-placement="top" :show-feedback="false" size="small">
              <NSpace vertical :size="12">
                <div :class="isMobileTier ? formGridSingle : formGrid">
                  <NFormItem :label="t('pension.form.birthYearMonth')">
                    <NInput
                      v-model:value="birthYearMonth"
                      :placeholder="t('pension.form.birthYearMonthPlaceholder')"
                      data-testid="pension-birth-ym"
                    />
                  </NFormItem>
                  <NFormItem :label="t('pension.form.category')">
                    <AppSelect
                      v-model:value="category"
                      :options="categoryOptions"
                      data-testid="pension-category"
                    />
                  </NFormItem>
                  <NFormItem :label="t('pension.form.contributedYears')">
                    <NInput
                      v-model:value="contributedYears"
                      placeholder="10"
                      data-testid="pension-contributed-years"
                    />
                  </NFormItem>
                  <NFormItem :label="t('pension.form.personalAccountBalance')">
                    <NInput
                      v-model:value="personalAccountYuan"
                      placeholder="100000"
                      data-testid="pension-account-balance"
                    />
                  </NFormItem>
                  <NFormItem :label="t('pension.form.currentContributionBase')">
                    <NInput
                      v-model:value="currentBaseYuan"
                      placeholder="10000"
                      data-testid="pension-contribution-base"
                    />
                  </NFormItem>
                  <NFormItem :label="t('pension.form.localAvgWage')">
                    <NInput
                      v-model:value="localAvgWageYuan"
                      placeholder="10000"
                      data-testid="pension-local-avg-wage"
                    />
                  </NFormItem>
                </div>
                <div :class="switchRow">
                  <div>
                    <NText strong>{{ t("pension.form.continueContributing") }}</NText>
                    <div :class="noticeText">{{ t("pension.form.continueHint") }}</div>
                  </div>
                  <NSwitch
                    v-model:value="continueContributing"
                    data-testid="pension-continue-switch"
                  />
                </div>
              </NSpace>
            </NForm>
          </NCard>

          <NCard
            :title="t('pension.form.personalSavingsSection')"
            size="small"
            data-testid="pension-personal-savings-card"
          >
            <NForm label-placement="top" :show-feedback="false" size="small">
              <NSpace vertical :size="12">
                <div :class="switchRow">
                  <div>
                    <NText strong>{{ t("pension.form.personalSavingsEnable") }}</NText>
                    <div :class="noticeText">{{ t("pension.form.personalSavingsHint") }}</div>
                  </div>
                  <NSwitch
                    v-model:value="personalSavingsEnabled"
                    data-testid="pension-personal-savings-switch"
                  />
                </div>
                <template v-if="personalSavingsEnabled">
                  <NFormItem :label="t('pension.form.personalSavingsSource')">
                    <NRadioGroup
                      v-model:value="personalSavingsSource"
                      data-testid="pension-savings-source"
                    >
                      <NRadioButton
                        v-for="opt in savingsSourceOptions"
                        :key="opt.value"
                        :value="opt.value"
                        :data-testid="`pension-savings-source-${opt.value}`"
                      >
                        {{ opt.label }}
                      </NRadioButton>
                    </NRadioGroup>
                  </NFormItem>

                  <div
                    v-if="personalSavingsSource === 'manual'"
                    :class="isMobileTier ? formGridSingle : formGrid"
                  >
                    <NFormItem :label="t('pension.form.personalSavingsBalance')">
                      <NInput
                        v-model:value="personalSavingsBalanceYuan"
                        placeholder="0"
                        data-testid="pension-savings-balance"
                      />
                    </NFormItem>
                    <NFormItem :label="t('pension.form.personalSavingsMonthlyContribution')">
                      <NInput
                        v-model:value="personalSavingsMonthlyYuan"
                        placeholder="0"
                        data-testid="pension-savings-monthly"
                      />
                    </NFormItem>
                  </div>

                  <template v-else-if="personalSavingsSource === 'bound'">
                    <NFormItem :label="t('pension.form.boundAccounts')">
                      <AppSelect
                        v-model:value="boundAccountIds"
                        multiple
                        filterable
                        clearable
                        :options="boundAccountOptions"
                        :placeholder="t('pension.form.boundAccountsPlaceholder')"
                        data-testid="pension-bound-accounts"
                      />
                    </NFormItem>
                    <NFormItem :label="t('pension.form.boundGoals')">
                      <AppSelect
                        v-model:value="boundGoalIds"
                        multiple
                        filterable
                        clearable
                        :options="boundGoalOptions"
                        :placeholder="t('pension.form.boundGoalsPlaceholder')"
                        data-testid="pension-bound-goals"
                      />
                    </NFormItem>
                    <NFormItem :label="t('pension.form.personalSavingsMonthlyOverride')">
                      <NInput
                        v-model:value="monthlyContributionOverrideYuan"
                        clearable
                        :placeholder="derivedMonthlyPlaceholder"
                        data-testid="pension-savings-monthly-override"
                      />
                    </NFormItem>
                    <NText
                      v-if="archivedBoundNames.length > 0"
                      depth="3"
                      data-testid="pension-bound-archived-hint"
                    >
                      {{
                        t("pension.form.boundArchivedHint", {
                          names: archivedBoundNames.join("、"),
                        })
                      }}
                    </NText>
                    <NAlert
                      v-if="deletedBoundNames.length > 0"
                      type="error"
                      :title="t('pension.form.boundDeletedAlertTitle')"
                      data-testid="pension-bound-deleted-alert"
                    >
                      {{
                        t("pension.form.boundDeletedAlertBody", {
                          names: deletedBoundNames.join("、"),
                        })
                      }}
                    </NAlert>
                  </template>

                  <template v-else>
                    <NText depth="2" data-testid="pension-investable-assets-hint">
                      {{ t("pension.form.investableAssetsHint") }}
                    </NText>
                    <NFormItem :label="t('pension.form.personalSavingsMonthlyContribution')">
                      <NInput
                        v-model:value="personalSavingsMonthlyYuan"
                        placeholder="0"
                        data-testid="pension-savings-monthly"
                      />
                    </NFormItem>
                  </template>

                  <NAlert
                    v-if="
                      personalSavingsSource !== 'manual' &&
                      (estimate?.unpriced_holdings_count ?? 0) > 0
                    "
                    type="warning"
                    data-testid="pension-unpriced-holdings-alert"
                  >
                    {{
                      t("pension.form.unpricedHoldingsHint", {
                        count: estimate?.unpriced_holdings_count ?? 0,
                      })
                    }}
                  </NAlert>

                  <NFormItem :label="t('pension.form.personalSavingsPreReturnRate')">
                    <NInput
                      v-model:value="personalSavingsPreReturnPct"
                      placeholder="5"
                      data-testid="pension-savings-pre-return"
                    />
                  </NFormItem>
                </template>
              </NSpace>
            </NForm>
          </NCard>

          <NCard :title="t('pension.form.retirementSection')" size="small">
            <NSpace vertical :size="10">
              <NText v-if="statutorySummaryText" depth="2" data-testid="pension-statutory-summary">
                {{ statutorySummaryText }}
              </NText>
              <NForm label-placement="top" :show-feedback="false" size="small">
                <NSpace vertical :size="12">
                  <NFormItem :label="t('pension.form.retirementAgeOverride')">
                    <NInput
                      v-model:value="retirementAgeOverride"
                      clearable
                      :placeholder="t('pension.form.retirementAgePlaceholder')"
                      data-testid="pension-retirement-age-override"
                    />
                  </NFormItem>
                </NSpace>
              </NForm>
              <NCollapse>
                <NCollapseItem :title="t('pension.form.assumptionsSection')" name="assumptions">
                  <NForm label-placement="top" :show-feedback="false" size="small">
                    <NSpace vertical :size="12">
                      <div :class="isMobileTier ? formGridSingle : formGrid">
                        <NFormItem :label="t('pension.form.wageGrowthRate')">
                          <NInput v-model:value="wageGrowthPct" data-testid="pension-wage-growth" />
                        </NFormItem>
                        <NFormItem :label="t('pension.form.baseGrowthRate')">
                          <NInput v-model:value="baseGrowthPct" data-testid="pension-base-growth" />
                        </NFormItem>
                        <NFormItem :label="t('pension.form.accountInterestRate')">
                          <NInput
                            v-model:value="accountInterestPct"
                            data-testid="pension-account-interest"
                          />
                        </NFormItem>
                        <NFormItem :label="t('pension.form.inflationRate')">
                          <NInput
                            v-model:value="inflationPct"
                            data-testid="pension-inflation-rate"
                          />
                        </NFormItem>
                        <NFormItem :label="t('pension.form.historicalAvgIndex')">
                          <NInput
                            v-model:value="historicalAvgIndex"
                            clearable
                            :placeholder="historicalIndexPlaceholder"
                            data-testid="pension-historical-index"
                          />
                        </NFormItem>
                        <NFormItem :label="t('pension.form.lifeExpectancyAge')">
                          <NInput
                            v-model:value="lifeExpectancyAge"
                            data-testid="pension-life-expectancy"
                          />
                        </NFormItem>
                        <NFormItem :label="t('pension.form.postRetirementReturnRate')">
                          <NInput
                            v-model:value="postRetirementReturnPct"
                            data-testid="pension-post-return"
                          />
                        </NFormItem>
                      </div>
                    </NSpace>
                  </NForm>
                </NCollapseItem>
              </NCollapse>
            </NSpace>
          </NCard>

          <NCard :title="t('pension.form.lifePlanningSection')" size="small">
            <NForm label-placement="top" :show-feedback="false" size="small">
              <NSpace vertical :size="12">
                <div :class="isMobileTier ? formGridSingle : formGrid">
                  <NFormItem :label="t('pension.form.preRetirementMonthlyIncome')">
                    <NInput
                      v-model:value="preRetirementMonthlyIncomeYuan"
                      :placeholder="t('pension.form.preRetirementMonthlyIncomePlaceholder')"
                      data-testid="pension-pre-income"
                    />
                  </NFormItem>
                  <NFormItem :label="t('pension.form.targetMonthlyExpense')">
                    <NInput
                      v-model:value="targetMonthlyExpenseYuan"
                      :placeholder="t('pension.form.targetMonthlyExpensePlaceholder')"
                      data-testid="pension-target-expense"
                    />
                  </NFormItem>
                </div>
                <NSpace align="center" :size="8">
                  <NButton
                    size="small"
                    :class="isMobileTier ? 'touch-hit-area' : undefined"
                    :disabled="annualBudgetMonthlyReferenceCents <= 0"
                    data-testid="pension-use-budget-ref"
                    @click="applyAnnualBudgetReference"
                  >
                    {{
                      annualBudgetMonthlyReferenceCents > 0
                        ? t("pension.form.useAnnualBudgetRef", {
                            amount: formatAmount(annualBudgetMonthlyReferenceCents, cnyCurrency),
                          })
                        : t("pension.form.useAnnualBudgetEmpty")
                    }}
                  </NButton>
                </NSpace>
                <NText depth="3" :class="noticeText">
                  {{ t("pension.form.budgetRefHint") }}
                </NText>
              </NSpace>
            </NForm>
          </NCard>
        </div>

        <div :class="isMobileTier ? undefined : rightColumnSticky">
          <NCard :title="t('pension.result.title')" size="small" data-testid="pension-result-card">
            <NSpace vertical :size="14">
              <NAlert v-if="estimateError" type="error" :show-icon="false">
                {{ estimateError }}
              </NAlert>

              <template v-if="estimate">
                <NAlert
                  v-if="estimate.insufficient_contribution_years"
                  type="warning"
                  :title="t('pension.result.shortfallTitle')"
                  data-testid="pension-shortfall-alert"
                >
                  <template v-if="estimate.delayed_fulfillment">
                    {{
                      t("pension.result.shortfallBody", {
                        shortfall: Number(estimate.shortfall_years.toFixed(1)),
                        ym: estimate.delayed_fulfillment.delayed_retirement_year_month,
                        age: formatAgeText(
                          estimate.delayed_fulfillment.delayed_retirement_age_years,
                          estimate.delayed_fulfillment.delayed_retirement_age_months,
                        ),
                        divisor: estimate.delayed_fulfillment.divisor_months,
                        nominal: formatAmount(
                          estimate.delayed_fulfillment.basic_pension_nominal_cents,
                          cnyCurrency,
                        ),
                        pv: formatAmount(
                          estimate.delayed_fulfillment.basic_pension_pv_cents,
                          cnyCurrency,
                        ),
                      })
                    }}
                  </template>
                </NAlert>

                <NAlert
                  v-if="estimate.already_retired"
                  type="info"
                  :title="t('pension.result.alreadyRetiredTitle')"
                  data-testid="pension-already-retired-alert"
                >
                  {{ t("pension.result.alreadyRetiredBody") }}
                </NAlert>

                <NAlert
                  v-if="estimate.life_expectancy_not_greater_than_retirement"
                  type="warning"
                  :title="t('pension.result.lifeExpectancyAlertTitle')"
                  data-testid="pension-life-expectancy-alert"
                >
                  {{
                    t("pension.result.lifeExpectancyAlertBody", {
                      lifeExpectancy: estimate.life_expectancy_age,
                    })
                  }}
                </NAlert>

                <div :class="stageBlock" data-testid="pension-stage-past">
                  <div :class="stageTitle">{{ t("pension.result.stagePastTitle") }}</div>
                  <div :class="metricRow">
                    <NText depth="2">{{ t("pension.result.currentContributedYears") }}</NText>
                    <NText>{{
                      t("pension.result.yearsUnit", {
                        n: Number(estimate.current_contributed_years.toFixed(1)),
                      })
                    }}</NText>
                  </div>
                  <div :class="metricRow">
                    <NText depth="2">{{ t("pension.result.currentPersonalAccount") }}</NText>
                    <NText>{{
                      formatAmount(estimate.current_personal_account_cents, cnyCurrency)
                    }}</NText>
                  </div>
                  <div v-if="estimate.personal_savings_enabled" :class="metricRow">
                    <NText depth="2">{{ t("pension.result.currentPersonalSavings") }}</NText>
                    <NText>{{
                      formatAmount(estimate.current_personal_savings_cents, cnyCurrency)
                    }}</NText>
                  </div>
                </div>

                <div :class="stageBlock" data-testid="pension-stage-retirement">
                  <div :class="stageTitle">{{ t("pension.result.stageRetirementTitle") }}</div>
                  <div :class="metricRow">
                    <NText depth="2">{{ t("pension.result.effectiveRetirement") }}</NText>
                    <NText>
                      {{
                        t("pension.result.effectiveRetirementValue", {
                          ym: estimate.schedule.effective_retirement_year_month,
                          age: formatAgeText(
                            estimate.schedule.effective_age_years,
                            estimate.schedule.effective_age_months,
                          ),
                        })
                      }}
                    </NText>
                  </div>
                  <div :class="metricRow">
                    <NText depth="2">{{ t("pension.result.minVsTotalYears") }}</NText>
                    <NText>
                      {{
                        t("pension.result.yearsUnit", {
                          n: Number(estimate.total_contributed_years_at_retirement.toFixed(1)),
                        })
                      }}
                      /
                      {{
                        t("pension.result.yearsUnit", {
                          n: Number(estimate.schedule.min_contribution_years.toFixed(1)),
                        })
                      }}
                    </NText>
                  </div>
                  <div :class="metricRow">
                    <NText depth="2">{{ t("pension.result.combinedIndex") }}</NText>
                    <NText>{{ estimate.combined_avg_index.toFixed(2) }}</NText>
                  </div>
                  <div :class="metricRow">
                    <NText depth="2">{{ t("pension.result.projectedAccount") }}</NText>
                    <NText>{{
                      formatAmount(estimate.projected_personal_account_cents, cnyCurrency)
                    }}</NText>
                  </div>
                  <div :class="metricRow">
                    <NText depth="2">{{ t("pension.result.projectedWage") }}</NText>
                    <NText>{{
                      formatAmount(estimate.projected_local_avg_wage_cents, cnyCurrency)
                    }}</NText>
                  </div>
                  <div
                    v-if="estimate.personal_savings_enabled"
                    :class="metricRow"
                    data-testid="pension-projected-savings"
                  >
                    <NText depth="2">{{ t("pension.result.projectedPersonalSavings") }}</NText>
                    <NText>{{
                      formatAmount(estimate.projected_personal_savings_cents, cnyCurrency)
                    }}</NText>
                  </div>
                </div>

                <div :class="stageBlock" data-testid="pension-stage-post-retirement">
                  <div :class="stageTitle">{{ t("pension.result.stagePostRetirementTitle") }}</div>
                  <div :class="isMobileTier ? formGridSingle : heroGrid">
                    <div :class="heroCard" data-testid="pension-nominal-hero">
                      <NText depth="3">{{ t("pension.result.nominalMonthly") }}</NText>
                      <div :class="heroValue">
                        {{ formatAmount(estimate.total_monthly_nominal_cents, cnyCurrency) }}
                      </div>
                    </div>
                    <div :class="heroCard" data-testid="pension-pv-hero">
                      <NText depth="3">{{ t("pension.result.pvMonthly") }}</NText>
                      <div :class="heroValue">
                        {{ formatAmount(estimate.total_monthly_pv_cents, cnyCurrency) }}
                      </div>
                    </div>
                  </div>

                  <div :class="metricRow">
                    <NText depth="2">{{ t("pension.result.divisorMonths") }}</NText>
                    <NText>{{
                      t("pension.result.monthsUnit", { n: estimate.schedule.divisor_months })
                    }}</NText>
                  </div>
                  <div v-if="estimate.personal_savings_enabled" :class="metricRow">
                    <NText depth="2">{{ t("pension.result.payoutHorizon") }}</NText>
                    <NText>{{
                      t("pension.result.payoutHorizonValue", {
                        age: estimate.life_expectancy_age,
                        months: estimate.personal_savings_payout_months,
                      })
                    }}</NText>
                  </div>

                  <div>
                    <NText strong>{{ t("pension.result.breakdownTitle") }}</NText>
                    <div
                      v-for="leg in breakdownLegs"
                      :key="leg.testid"
                      :class="metricRow"
                      :data-testid="leg.testid"
                    >
                      <NText depth="2">{{ leg.label }}</NText>
                      <div :class="metricValueGroup">
                        <NText>
                          {{ formatAmount(leg.nominalCents, cnyCurrency) }}
                          /
                          {{ formatAmount(leg.pvCents, cnyCurrency) }}
                        </NText>
                        <NTag size="small" :bordered="false">
                          {{ formatShare(leg.share) }}
                        </NTag>
                      </div>
                    </div>
                  </div>
                </div>

                <div :class="stageBlock" data-testid="pension-comparison-card">
                  <div :class="stageTitle">{{ t("pension.result.comparisonTitle") }}</div>
                  <div :class="comparisonBars">
                    <div
                      v-if="estimate.projected_pre_retirement_monthly_income_nominal_cents !== null"
                      :class="comparisonRow"
                      data-testid="pension-compare-pre-income"
                    >
                      <div :class="comparisonHeader">
                        <NText depth="2">{{ t("pension.result.comparisonPreIncome") }}</NText>
                        <NText strong>
                          {{
                            formatAmount(
                              estimate.projected_pre_retirement_monthly_income_nominal_cents,
                              cnyCurrency,
                            )
                          }}
                        </NText>
                      </div>
                      <div :class="barTrack">
                        <div
                          :class="barFillMuted"
                          :style="{
                            width: pctWidth(
                              estimate.projected_pre_retirement_monthly_income_nominal_cents,
                              comparisonMaxCents,
                            ),
                          }"
                        />
                      </div>
                    </div>

                    <div :class="comparisonRow" data-testid="pension-compare-post-pension">
                      <div :class="comparisonHeader">
                        <NText depth="2">{{ t("pension.result.comparisonPostPension") }}</NText>
                        <NText strong>
                          {{ formatAmount(estimate.total_monthly_nominal_cents, cnyCurrency) }}
                        </NText>
                      </div>
                      <div :class="barTrack">
                        <div
                          :class="barFillPrimary"
                          :style="{
                            width: pctWidth(
                              estimate.basic_pension_base_nominal_cents,
                              comparisonMaxCents,
                            ),
                          }"
                        />
                        <div
                          :class="barFillSecondary"
                          :style="{
                            width: pctWidth(
                              estimate.basic_pension_personal_nominal_cents,
                              comparisonMaxCents,
                            ),
                          }"
                        />
                        <div
                          v-if="estimate.personal_savings_enabled"
                          :class="barFillAccent"
                          :style="{
                            width: pctWidth(
                              estimate.personal_savings_monthly_nominal_cents,
                              comparisonMaxCents,
                            ),
                          }"
                        />
                      </div>
                    </div>

                    <div :class="comparisonRow" data-testid="pension-compare-local-wage">
                      <div :class="comparisonHeader">
                        <NText depth="2">{{ t("pension.result.comparisonLocalWage") }}</NText>
                        <NText strong>
                          {{ formatAmount(estimate.projected_local_avg_wage_cents, cnyCurrency) }}
                        </NText>
                      </div>
                      <div :class="barTrack">
                        <div
                          :class="barFillMuted"
                          :style="{
                            width: pctWidth(
                              estimate.projected_local_avg_wage_cents,
                              comparisonMaxCents,
                            ),
                          }"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div
                  v-if="
                    estimate.basic_replacement_rate !== null &&
                    estimate.total_replacement_rate !== null &&
                    estimate.basic_replacement_tier !== null &&
                    estimate.total_replacement_tier !== null
                  "
                  :class="stageBlock"
                  data-testid="pension-replacement-card"
                >
                  <div :class="stageTitle">{{ t("pension.result.replacementTitle") }}</div>
                  <div :class="scaleZones">
                    <div :class="scaleZoneTight">
                      {{ t("pension.result.replacementScaleLabels.tight") }}
                    </div>
                    <div :class="scaleZoneBalanced">
                      {{ t("pension.result.replacementScaleLabels.balanced") }}
                    </div>
                    <div :class="scaleZoneComfortable">
                      {{ t("pension.result.replacementScaleLabels.comfortable") }}
                    </div>
                  </div>
                  <div :class="metricRow" data-testid="pension-replacement-basic">
                    <NText depth="2">{{ t("pension.result.replacementBasicOnly") }}</NText>
                    <div :class="metricValueGroup">
                      <NText strong>{{ formatPctRate(estimate.basic_replacement_rate) }}</NText>
                      <NTag
                        size="small"
                        :type="tierTagType(estimate.basic_replacement_tier)"
                        :bordered="false"
                      >
                        {{ tierLabel(estimate.basic_replacement_tier) }}
                      </NTag>
                    </div>
                  </div>
                  <div
                    v-if="estimate.personal_savings_enabled"
                    :class="metricRow"
                    data-testid="pension-replacement-total"
                  >
                    <NText depth="2">{{ t("pension.result.replacementWithSavings") }}</NText>
                    <div :class="metricValueGroup">
                      <NText strong>{{ formatPctRate(estimate.total_replacement_rate) }}</NText>
                      <NTag
                        size="small"
                        :type="tierTagType(estimate.total_replacement_tier)"
                        :bordered="false"
                      >
                        {{ tierLabel(estimate.total_replacement_tier) }}
                      </NTag>
                    </div>
                  </div>
                </div>

                <div
                  v-if="estimate.monthly_surplus_pv_cents !== null"
                  :class="stageBlock"
                  data-testid="pension-gap-card"
                >
                  <div :class="stageTitle">{{ t("pension.result.gapTitle") }}</div>
                  <NAlert
                    v-if="estimate.monthly_surplus_pv_cents > 0"
                    type="success"
                    :show-icon="false"
                    data-testid="pension-gap-surplus"
                  >
                    {{
                      t("pension.result.gapSurplus", {
                        amount: formatAmount(estimate.monthly_surplus_pv_cents, cnyCurrency),
                      })
                    }}
                  </NAlert>
                  <NAlert
                    v-else-if="estimate.monthly_surplus_pv_cents === 0"
                    type="info"
                    :show-icon="false"
                  >
                    {{ t("pension.result.gapBalanced") }}
                  </NAlert>
                  <NAlert
                    v-else
                    type="warning"
                    :show-icon="false"
                    data-testid="pension-gap-shortfall"
                  >
                    <NSpace vertical :size="8">
                      <NText strong>
                        {{
                          t("pension.result.gapShortfall", {
                            amount: formatAmount(-estimate.monthly_surplus_pv_cents, cnyCurrency),
                          })
                        }}
                      </NText>
                      <NText
                        v-if="
                          estimate.reserve_gap_pv_cents !== null &&
                          estimate.reserve_gap_nominal_cents !== null
                        "
                      >
                        {{
                          t("pension.result.gapReservePrompt", {
                            pv: formatAmount(estimate.reserve_gap_pv_cents, cnyCurrency),
                            nominal: formatAmount(estimate.reserve_gap_nominal_cents, cnyCurrency),
                          })
                        }}
                      </NText>
                      <NText v-else>
                        {{ t("pension.result.gapReserveNoHorizon") }}
                      </NText>
                      <div>
                        <NButton
                          size="small"
                          type="primary"
                          :class="isMobileTier ? 'touch-hit-area' : undefined"
                          data-testid="pension-go-savings-goal"
                          @click="goToCreateSavingsGoal"
                        >
                          {{ t("pension.result.gapGoToSavingsGoal") }}
                        </NButton>
                      </div>
                    </NSpace>
                  </NAlert>
                </div>
              </template>

              <NText v-else depth="3" data-testid="pension-incomplete-hint">
                {{ t("pension.result.incompleteHint") }}
              </NText>

              <div :class="noticeText">
                <div>{{ t("pension.disclaimer") }}</div>
                <div>{{ t("pension.netWorthIsolation") }}</div>
              </div>
            </NSpace>
          </NCard>
        </div>
      </div>
    </template>

    <PensionMethodologyModal v-model:show="methodologyModalOpen" />
  </div>
</template>

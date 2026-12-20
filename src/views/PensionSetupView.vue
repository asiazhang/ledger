<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router";
import {
  NAlert,
  NButton,
  NCard,
  NCollapse,
  NCollapseItem,
  NForm,
  NFormItem,
  NInputNumber,
  NSpace,
  NSpin,
  NStep,
  NSteps,
  NSwitch,
  NTag,
  NText,
  useMessage,
} from "naive-ui";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import { currentLocale, t } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import { formatIsoMinute } from "@ledger/utils/datetime";
import { useWindowTier } from "@ledger/window-tier";
import { registerDirtyFormGuard } from "@ledger/ui-kit/dirtyFormRegistry";
import { useAppDialog } from "@/composables/useAppDialog";
import { useReferenceStore } from "@/stores/reference";
import { CITY_AVG_WAGE_BENCHMARK_YEAR, CITY_AVG_WAGES } from "@/pension/cityAvgWages";
import { usePensionWorkbench } from "@/pension/usePensionWorkbench";
import PensionAlertsStrip from "@/pension/PensionAlertsStrip.vue";
import PensionIncompleteHint, {
  type PensionMissingField,
} from "@/pension/PensionIncompleteHint.vue";
import PensionMethodologyModal from "@/pension/PensionMethodologyModal.vue";
import PensionResultVisuals from "@/pension/PensionResultVisuals.vue";
import InfoTipLabel from "@/components/InfoTipLabel.vue";
import {
  formatAgeText,
  formatDurationMonths,
  formatPctRate,
  futurePathSummaryText,
  getArchivedBoundNames,
  getDeletedBoundNames,
  tierLabel,
  tierTagType,
} from "@/pension/pensionFormat";
import {
  fieldErrorText,
  fieldStack,
  formGrid,
  formGridSingle,
  fullWidthControl,
  headerBar,
  headerMeta,
  leftColumn,
  metricRow,
  noticeText,
  pageContainer,
  reviewSummaryGrid,
  reviewSummaryItem,
  rightColumnSticky,
  summaryLinkRow,
  switchRow,
  wizardFooterBar,
  wizardLayoutDesktop,
  wizardLayoutMobile,
  wizardMobilePreviewBar,
  wizardStepsScroll,
} from "@/pension/pension.css";

const message = useMessage();
const appDialog = useAppDialog();
const router = useRouter();
const route = useRoute();
const reference = useReferenceStore();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const currentStep = ref<1 | 2 | 3 | 4>(1);
const step1Attempted = ref(false);
const skipLeaveGuard = ref(false);
const methodologyModalOpen = ref(false);

const cnyCurrency = computed(() => reference.getCurrency("CNY"));

const {
  loading,
  saving,
  savedProfile,
  recentMonthlyExpenseReferenceCents,
  selectedCityCode,
  baseAutoDerived,
  expenseAutoFilled,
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
  legacyBoundAccountIds,
  monthlyContributionOverrideYuan,
  candidateGoals,
  preRetirementMonthlyExpenseYuan,
  loadProfile,
  selectCity,
  markBaseManuallyEdited,
  applyRecentExpenseReference,
  save,
  revert,
} = usePensionWorkbench({ currentStep });

const legacyBoundAccountNames = computed(() =>
  legacyBoundAccountIds.value.map((id) => reference.accountMap.get(id)?.name ?? id),
);

const cityOptions = computed(() =>
  CITY_AVG_WAGES.map((c) => ({
    label:
      currentLocale.value === "en-US"
        ? `${c.nameEn} (${c.avgWageYuan} CNY)`
        : `${c.nameZh}（约 ${c.avgWageYuan} 元）`,
    value: c.code,
  })),
);

const futurePathOptions = computed(() => [
  { label: t("pension.form.futurePathEmployed"), value: "employed" },
  { label: t("pension.form.futurePathStopped"), value: "stopped" },
  { label: t("pension.form.futurePathFlexible"), value: "flexible" },
]);

const categoryOptions = computed(() => [
  { label: t("pension.form.categories.male"), value: "male" },
  { label: t("pension.form.categories.female_55"), value: "female_55" },
  { label: t("pension.form.categories.female_50"), value: "female_50" },
]);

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

const archivedBoundNames = computed(() =>
  estimate.value ? getArchivedBoundNames(estimate.value) : [],
);

const deletedBoundNames = computed(() =>
  estimate.value ? getDeletedBoundNames(estimate.value) : [],
);

const statusBadge = computed(() => {
  if (savedProfile.value === null) return t("pension.status.unsaved");
  return isDirty.value ? t("pension.status.dirty") : t("pension.status.clean");
});

const unfinishedStatusText = computed(() => {
  if (savedProfile.value !== null) return "";
  if (unfinishedStatus.value === "saved" && unfinishedSavedAt.value !== null) {
    return t("pension.wizard.unfinishedSaved", {
      time: formatIsoMinute(unfinishedSavedAt.value),
    });
  }
  if (unfinishedStatus.value === "unsaved") return t("pension.wizard.unfinishedUnsaved");
  return "";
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

const incompleteMissing = computed<PensionMissingField[]>(() => {
  const missing: PensionMissingField[] = [];
  const step1FieldKeys: Record<string, string> = {
    birthYearMonth: "pension.form.birthYearMonth",
    contributedMonths: "pension.form.contributedMonths",
    personalAccountYuan: "pension.form.personalAccountBalance",
    currentBaseYuan: "pension.form.currentContributionBase",
    localAvgWageYuan: "pension.form.localAvgWage",
    employmentEndYearMonth: "pension.form.employmentEndYearMonth",
    flexibleContributionIndex: "pension.form.flexibleContributionIndex",
  };
  for (const [field, labelKey] of Object.entries(step1FieldKeys)) {
    const error = step1Errors.value[field as keyof typeof step1Errors.value];
    if (error !== null) missing.push({ labelKey, step: 1 });
  }
  if (personalSavingsEnabled.value && personalSavingsPreReturnPct.value === null) {
    missing.push({ labelKey: "pension.form.personalSavingsPreReturnRate", step: 2 });
  }
  if (retirementAgeOverride.value !== null && !Number.isInteger(retirementAgeOverride.value)) {
    missing.push({ labelKey: "pension.form.retirementAgeOverride", step: 3 });
  }
  if (historicalAvgIndex.value !== null && !Number.isFinite(historicalAvgIndex.value)) {
    missing.push({ labelKey: "pension.form.historicalAvgIndex", step: 1 });
  }
  const step3Rates: Array<[unknown, string]> = [
    [wageGrowthPct.value, "pension.form.wageGrowthRate"],
    [baseGrowthPct.value, "pension.form.baseGrowthRate"],
    [accountInterestPct.value, "pension.form.accountInterestRate"],
    [inflationPct.value, "pension.form.inflationRate"],
    [postRetirementReturnPct.value, "pension.form.postRetirementReturnRate"],
  ];
  for (const [value, labelKey] of step3Rates) {
    if (value === null || value === undefined || !Number.isFinite(value as number)) {
      missing.push({ labelKey, step: 3 });
    }
  }
  if (lifeExpectancyAge.value === null || !Number.isInteger(lifeExpectancyAge.value)) {
    missing.push({ labelKey: "pension.form.lifeExpectancyAge", step: 3 });
  }
  return missing;
});

const categoryLabel = computed(
  () => categoryOptions.value.find((o) => o.value === category.value)?.label ?? category.value,
);

const reviewSavingsText = computed(() => {
  if (!personalSavingsEnabled.value) return t("pension.wizard.reviewSavingsDisabled");
  if (monthlyContributionOverrideYuan.value !== null) {
    return t("pension.wizard.reviewSavingsBoundWithOverride", {
      goals: boundGoalIds.value.length,
      monthly: formatAmount(
        Math.round(monthlyContributionOverrideYuan.value * 100),
        cnyCurrency.value,
      ),
    });
  }
  return t("pension.wizard.reviewSavingsBound", {
    goals: boundGoalIds.value.length,
  });
});

function parseQueryStep(raw: unknown): 1 | 2 | 3 | 4 {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === "2") return 2;
  if (value === "3") return 3;
  if (value === "4") return 4;
  return 1;
}

function goToStep(target: 1 | 2 | 3 | 4) {
  if (savedProfile.value === null && target > 1 && !step1Valid.value) {
    step1Attempted.value = true;
    currentStep.value = 1;
    flushUnfinishedAutosave();
    return;
  }
  currentStep.value = target;
  flushUnfinishedAutosave();
}

function handleStepUpdate(next: number) {
  if (next >= 1 && next <= 4) {
    goToStep(next as 1 | 2 | 3 | 4);
  }
}

function handleNext() {
  if (currentStep.value === 1 && !step1Valid.value) {
    step1Attempted.value = true;
    return;
  }
  if (currentStep.value < 4) {
    currentStep.value = (currentStep.value + 1) as 1 | 2 | 3 | 4;
    flushUnfinishedAutosave();
  }
}

function handlePrev() {
  if (currentStep.value > 1) {
    currentStep.value = (currentStep.value - 1) as 1 | 2 | 3 | 4;
    flushUnfinishedAutosave();
  }
}

function goBack() {
  void router.push({ name: "pension" });
}

function goToCreateSavingsGoal() {
  void router.push({ name: "savingsGoals", query: { create: "1" } });
}

async function handleSave() {
  if (await save()) {
    message.success(t("pension.actions.saved"));
    skipLeaveGuard.value = true;
    await router.push({ name: "pension" });
  }
}

async function handleRevert() {
  if (await revert()) {
    message.info(t("pension.actions.reverted"));
  }
}

function handleDiscardUnfinished() {
  appDialog.warning({
    title: t("pension.wizard.unfinishedDiscardTitle"),
    content: t("pension.wizard.unfinishedDiscardContent"),
    positiveText: t("pension.wizard.unfinishedDiscardConfirm"),
    negativeText: t("pension.wizard.unsavedLeaveCancel"),
    onPositiveClick: () => {
      void discardUnfinishedConfig();
    },
  });
}

function confirmLeave(title: string, content: string, confirmText: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const settle = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    appDialog.warning({
      title,
      content,
      positiveText: confirmText,
      negativeText: t("pension.wizard.unsavedLeaveCancel"),
      onPositiveClick: () => settle(true),
      onNegativeClick: () => settle(false),
      onClose: () => settle(false),
      onAfterLeave: () => settle(false),
    });
  });
}

onBeforeRouteLeave(() => {
  if (skipLeaveGuard.value) return true;
  flushUnfinishedAutosave();
  if (savedProfile.value === null) {
    if (unfinishedStatus.value !== "unsaved") return true;
    return confirmLeave(
      t("pension.wizard.unsavedProgressLeaveTitle"),
      t("pension.wizard.unsavedProgressLeaveContent"),
      t("pension.wizard.unsavedProgressLeaveConfirm"),
    );
  }
  if (!hasUnsavedChanges.value) return true;
  return confirmLeave(
    t("pension.wizard.unsavedLeaveTitle"),
    t("pension.wizard.unsavedLeaveContent"),
    t("pension.wizard.unsavedLeaveConfirm"),
  );
});

onMounted(async () => {
  window.addEventListener("pagehide", flushUnfinishedAutosave);
  await loadProfile(true);
  if (savedProfile.value !== null) {
    currentStep.value = parseQueryStep(route.query.step);
  }
});
const unregisterWindowDirtyGuard = registerDirtyFormGuard(
  () => hasUnsavedChanges.value || unfinishedStatus.value === "unsaved",
);

onUnmounted(() => {
  unregisterWindowDirtyGuard();
  window.removeEventListener("pagehide", flushUnfinishedAutosave);
});
</script>

<template>
  <div :class="pageContainer" data-testid="pension-setup-wizard">
    <div :class="headerBar">
      <div :class="headerMeta">
        <NButton
          :class="isMobileTier ? 'touch-hit-area' : undefined"
          data-testid="pension-wizard-back"
          @click="goBack"
        >
          {{ t("pension.actions.backToOverview") }}
        </NButton>
        <NTag
          :type="savedProfile === null || isDirty ? 'warning' : 'success'"
          size="small"
          :bordered="false"
          data-testid="pension-draft-status"
        >
          {{ statusBadge }}
        </NTag>
        <NText v-if="unfinishedStatusText" depth="3" data-testid="pension-unfinished-status">
          {{ unfinishedStatusText }}
        </NText>
      </div>
      <NSpace :size="8">
        <NButton
          v-if="savedProfile === null && hasUnfinishedSavedConfig"
          :class="isMobileTier ? 'touch-hit-area' : undefined"
          data-testid="pension-discard-unfinished"
          @click="handleDiscardUnfinished"
        >
          {{ t("pension.wizard.unfinishedDiscard") }}
        </NButton>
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
      </NSpace>
    </div>

    <NSpin :show="loading">
      <NSpace vertical :size="16">
        <NCard size="small">
          <div :class="wizardStepsScroll">
            <NSteps
              :current="currentStep"
              :size="isMobileTier ? 'small' : 'medium'"
              data-testid="pension-wizard-steps"
              @update:current="handleStepUpdate"
            >
              <NStep
                :title="t('pension.wizard.step1Title')"
                :description="isMobileTier ? undefined : t('pension.wizard.step1Desc')"
                data-testid="pension-wizard-step-tab-1"
              />
              <NStep
                :title="t('pension.wizard.step2Title')"
                :description="isMobileTier ? undefined : t('pension.wizard.step2Desc')"
                data-testid="pension-wizard-step-tab-2"
              />
              <NStep
                :title="t('pension.wizard.step3Title')"
                :description="isMobileTier ? undefined : t('pension.wizard.step3Desc')"
                data-testid="pension-wizard-step-tab-3"
              />
              <NStep
                :title="t('pension.wizard.step4Title')"
                :description="isMobileTier ? undefined : t('pension.wizard.step4Desc')"
                data-testid="pension-wizard-step-tab-4"
              />
            </NSteps>
          </div>
        </NCard>

        <NAlert
          v-if="currentStep < 4 && legacyBoundAccountNames.length > 0"
          type="warning"
          :show-icon="false"
          data-testid="pension-legacy-bound-accounts-alert"
        >
          {{
            t("pension.form.legacyBoundAccountsHint", {
              names: legacyBoundAccountNames.join("、"),
            })
          }}
        </NAlert>
        <div
          v-if="currentStep < 4"
          :class="isMobileTier ? wizardLayoutMobile : wizardLayoutDesktop"
        >
          <div :class="leftColumn">
            <NCard
              v-if="currentStep === 1"
              :title="t('pension.form.basicSection')"
              size="small"
              data-testid="pension-wizard-step-1"
            >
              <NForm label-placement="top" :show-feedback="false" size="small">
                <NSpace vertical :size="12">
                  <NAlert
                    v-if="step1Attempted && !step1Valid"
                    type="error"
                    :show-icon="false"
                    data-testid="pension-step1-validation-alert"
                  >
                    {{ t("pension.wizard.step1ValidationHint") }}
                  </NAlert>
                  <NFormItem :label="t('pension.form.cityPresetLabel')">
                    <div :class="fieldStack">
                      <PinyinSelect
                        :value="selectedCityCode"
                        clearable
                        :options="cityOptions"
                        :placeholder="t('pension.form.cityPresetPlaceholder')"
                        data-testid="pension-city-preset"
                        @update:value="selectCity"
                      />
                      <div :class="noticeText">
                        {{
                          t("pension.form.cityPresetHint", {
                            year: CITY_AVG_WAGE_BENCHMARK_YEAR,
                          })
                        }}
                      </div>
                    </div>
                  </NFormItem>
                  <div :class="isMobileTier ? formGridSingle : formGrid">
                    <NFormItem :label="t('pension.form.birthYearMonth')">
                      <div :class="fieldStack">
                        <AppDatePicker
                          v-model:formatted-value="birthYearMonth"
                          type="month"
                          value-format="yyyy-MM"
                          clearable
                          :placeholder="t('pension.form.birthYearMonthPlaceholder')"
                          :status="
                            step1Attempted && step1Errors.birthYearMonth ? 'error' : undefined
                          "
                          :class="fullWidthControl"
                          data-testid="pension-birth-ym"
                        />
                        <div
                          v-if="step1Attempted && step1Errors.birthYearMonth"
                          :class="fieldErrorText"
                        >
                          {{ step1Errors.birthYearMonth }}
                        </div>
                      </div>
                    </NFormItem>
                    <NFormItem :label="t('pension.form.category')">
                      <div :class="fieldStack">
                        <AppSelect
                          v-model:value="category"
                          :options="categoryOptions"
                          data-testid="pension-category"
                        />
                        <div :class="noticeText">
                          {{ t("pension.form.birthCategoryHint") }}
                        </div>
                      </div>
                    </NFormItem>
                    <NFormItem :label="t('pension.form.contributedMonths')">
                      <div :class="fieldStack">
                        <NInputNumber
                          v-model:value="contributedMonths"
                          :min="0"
                          :max="720"
                          :step="1"
                          :precision="0"
                          :placeholder="t('pension.form.placeholderExample', { value: '120' })"
                          :status="
                            step1Attempted && step1Errors.contributedMonths ? 'error' : undefined
                          "
                          :class="fullWidthControl"
                          data-testid="pension-contributed-months"
                        >
                          <template #suffix>{{ t("pension.form.unitMonth") }}</template>
                        </NInputNumber>
                        <div :class="noticeText">
                          {{ t("pension.empty.prepare.contributedMonthsHint") }}
                        </div>
                        <div
                          v-if="step1Attempted && step1Errors.contributedMonths"
                          :class="fieldErrorText"
                        >
                          {{ step1Errors.contributedMonths }}
                        </div>
                      </div>
                    </NFormItem>
                    <NFormItem :label="t('pension.form.personalAccountBalance')">
                      <div :class="fieldStack">
                        <NInputNumber
                          v-model:value="personalAccountYuan"
                          :min="0"
                          :step="1000"
                          :precision="2"
                          :show-button="false"
                          :placeholder="t('pension.form.placeholderExample', { value: '100000' })"
                          :status="
                            step1Attempted && step1Errors.personalAccountYuan ? 'error' : undefined
                          "
                          :class="fullWidthControl"
                          data-testid="pension-account-balance"
                        >
                          <template #prefix>¥</template>
                        </NInputNumber>
                        <div :class="noticeText">
                          {{ t("pension.empty.prepare.personalAccountBalance") }}
                        </div>
                        <div
                          v-if="step1Attempted && step1Errors.personalAccountYuan"
                          :class="fieldErrorText"
                        >
                          {{ step1Errors.personalAccountYuan }}
                        </div>
                      </div>
                    </NFormItem>
                    <NFormItem :label="t('pension.form.currentContributionBase')">
                      <div :class="fieldStack">
                        <NInputNumber
                          v-model:value="currentBaseYuan"
                          :min="0"
                          :step="500"
                          :precision="2"
                          :show-button="false"
                          :placeholder="t('pension.form.placeholderExample', { value: '10000' })"
                          :status="
                            step1Attempted && step1Errors.currentBaseYuan ? 'error' : undefined
                          "
                          :class="fullWidthControl"
                          data-testid="pension-contribution-base"
                          @update:value="markBaseManuallyEdited"
                        >
                          <template #prefix>¥</template>
                        </NInputNumber>
                        <div v-if="!baseAutoDerived" :class="noticeText">
                          {{ t("pension.empty.auto.contributionBase") }}
                        </div>
                        <div
                          v-if="baseAutoDerived"
                          :class="noticeText"
                          data-testid="pension-base-auto-hint"
                        >
                          {{ t("pension.form.baseAutoDerivedHint") }}
                        </div>
                        <div
                          v-if="step1Attempted && step1Errors.currentBaseYuan"
                          :class="fieldErrorText"
                        >
                          {{ step1Errors.currentBaseYuan }}
                        </div>
                      </div>
                    </NFormItem>
                    <NFormItem :label="t('pension.form.localAvgWage')">
                      <div :class="fieldStack">
                        <NInputNumber
                          v-model:value="localAvgWageYuan"
                          :min="1"
                          :step="500"
                          :precision="2"
                          :show-button="false"
                          :placeholder="t('pension.form.placeholderExample', { value: '10000' })"
                          :status="
                            step1Attempted && step1Errors.localAvgWageYuan ? 'error' : undefined
                          "
                          :class="fullWidthControl"
                          data-testid="pension-local-avg-wage"
                        >
                          <template #prefix>¥</template>
                        </NInputNumber>
                        <div :class="noticeText">
                          {{ t("pension.form.localAvgWageHint") }}
                        </div>
                        <div
                          v-if="step1Attempted && step1Errors.localAvgWageYuan"
                          :class="fieldErrorText"
                        >
                          {{ step1Errors.localAvgWageYuan }}
                        </div>
                      </div>
                    </NFormItem>
                    <NFormItem :label="t('pension.form.historicalAvgIndex')">
                      <div :class="fieldStack">
                        <NInputNumber
                          v-model:value="historicalAvgIndex"
                          :min="0.6"
                          :max="3"
                          :step="0.1"
                          :precision="2"
                          clearable
                          :placeholder="historicalIndexPlaceholder"
                          :class="fullWidthControl"
                          data-testid="pension-historical-index"
                        />
                        <div :class="noticeText">
                          {{ t("pension.form.historicalAvgIndexHint") }}
                        </div>
                      </div>
                    </NFormItem>
                  </div>
                  <NFormItem :label="t('pension.form.futurePath')">
                    <div :class="fieldStack">
                      <AppSelect
                        v-model:value="futurePath"
                        :options="futurePathOptions"
                        data-testid="pension-future-path"
                      />
                      <div :class="noticeText">
                        {{
                          futurePath === "employed"
                            ? t("pension.form.futurePathEmployedHint")
                            : futurePath === "flexible"
                              ? t("pension.form.futurePathFlexibleHint")
                              : t("pension.form.futurePathStoppedHint")
                        }}
                      </div>
                    </div>
                  </NFormItem>
                  <template v-if="futurePath !== 'employed'">
                    <NFormItem :label="t('pension.form.employmentEndYearMonth')">
                      <div :class="fieldStack">
                        <AppDatePicker
                          v-model:formatted-value="employmentEndYearMonth"
                          type="month"
                          value-format="yyyy-MM"
                          clearable
                          :placeholder="t('pension.form.employmentEndYearMonthPlaceholder')"
                          :status="
                            step1Attempted && step1Errors.employmentEndYearMonth
                              ? 'error'
                              : undefined
                          "
                          :class="fullWidthControl"
                          data-testid="pension-employment-end-ym"
                        />
                        <div
                          v-if="step1Attempted && step1Errors.employmentEndYearMonth"
                          :class="fieldErrorText"
                        >
                          {{ step1Errors.employmentEndYearMonth }}
                        </div>
                      </div>
                    </NFormItem>
                    <NFormItem
                      v-if="futurePath === 'flexible'"
                      :label="t('pension.form.flexibleContributionIndex')"
                    >
                      <div :class="fieldStack">
                        <NInputNumber
                          v-model:value="flexibleContributionIndex"
                          :min="0.6"
                          :max="3"
                          :step="0.1"
                          :precision="2"
                          :show-button="false"
                          :placeholder="t('pension.form.placeholderExample', { value: '0.6' })"
                          :status="
                            step1Attempted && step1Errors.flexibleContributionIndex
                              ? 'error'
                              : undefined
                          "
                          :class="fullWidthControl"
                          data-testid="pension-flexible-index"
                        />
                        <div :class="noticeText">
                          {{ t("pension.form.flexibleContributionIndexHint") }}
                        </div>
                        <div
                          v-if="step1Attempted && step1Errors.flexibleContributionIndex"
                          :class="fieldErrorText"
                        >
                          {{ step1Errors.flexibleContributionIndex }}
                        </div>
                      </div>
                    </NFormItem>
                  </template>
                  <NText
                    v-if="statutorySummaryText"
                    depth="2"
                    data-testid="pension-statutory-summary"
                  >
                    {{ statutorySummaryText }}
                  </NText>
                </NSpace>
              </NForm>
            </NCard>

            <NCard
              v-else-if="currentStep === 2"
              :title="t('pension.form.personalSavingsSection')"
              size="small"
              data-testid="pension-wizard-step-2"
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
                    <NAlert
                      v-if="candidateGoals.length === 0"
                      type="info"
                      :show-icon="false"
                      data-testid="pension-no-goals-alert"
                    >
                      <NSpace vertical :size="8">
                        <NText>{{ t("pension.form.noGoalsHint") }}</NText>
                        <div>
                          <NButton
                            size="small"
                            type="primary"
                            :class="isMobileTier ? 'touch-hit-area' : undefined"
                            data-testid="pension-go-create-goal"
                            @click="goToCreateSavingsGoal"
                          >
                            {{ t("pension.form.goToSavingsGoals") }}
                          </NButton>
                        </div>
                      </NSpace>
                    </NAlert>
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
                    <div :class="isMobileTier ? formGridSingle : formGrid">
                      <NFormItem :label="t('pension.form.personalSavingsMonthlyOverride')">
                        <NInputNumber
                          v-model:value="monthlyContributionOverrideYuan"
                          :min="0"
                          :step="100"
                          :precision="2"
                          :show-button="false"
                          clearable
                          :placeholder="derivedMonthlyPlaceholder"
                          :class="fullWidthControl"
                          data-testid="pension-savings-monthly-override"
                        >
                          <template #prefix>¥</template>
                        </NInputNumber>
                      </NFormItem>
                      <NFormItem :label="t('pension.form.personalSavingsPreReturnRate')">
                        <NInputNumber
                          v-model:value="personalSavingsPreReturnPct"
                          :min="-50"
                          :max="50"
                          :step="0.5"
                          :precision="2"
                          :placeholder="t('pension.form.placeholderExample', { value: '5' })"
                          :class="fullWidthControl"
                          data-testid="pension-savings-pre-return"
                        >
                          <template #suffix>%</template>
                        </NInputNumber>
                      </NFormItem>
                    </div>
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
                </NSpace>
              </NForm>
            </NCard>

            <NSpace
              v-else-if="currentStep === 3"
              vertical
              :size="16"
              data-testid="pension-wizard-step-3"
            >
              <NCard :title="t('pension.form.lifePlanningSection')" size="small">
                <NForm label-placement="top" :show-feedback="false" size="small">
                  <NSpace vertical :size="12">
                    <div :class="isMobileTier ? formGridSingle : formGrid">
                      <NFormItem :label="t('pension.form.preRetirementMonthlyExpense')">
                        <div :class="fieldStack">
                          <NInputNumber
                            v-model:value="preRetirementMonthlyExpenseYuan"
                            :min="0"
                            :step="500"
                            :precision="2"
                            :show-button="false"
                            clearable
                            :placeholder="t('pension.form.preRetirementMonthlyExpensePlaceholder')"
                            :class="fullWidthControl"
                            data-testid="pension-pre-expense"
                            @update:value="expenseAutoFilled = false"
                          >
                            <template #prefix>¥</template>
                          </NInputNumber>
                          <div
                            v-if="expenseAutoFilled"
                            :class="noticeText"
                            data-testid="pension-expense-auto-hint"
                          >
                            {{
                              t("pension.form.expenseAutoFilledRecentHint", {
                                amount: formatAmount(
                                  recentMonthlyExpenseReferenceCents,
                                  cnyCurrency,
                                ),
                              })
                            }}
                          </div>
                        </div>
                      </NFormItem>
                    </div>
                    <NSpace align="center" :size="8" wrap>
                      <NButton
                        v-if="recentMonthlyExpenseReferenceCents > 0"
                        size="small"
                        :class="isMobileTier ? 'touch-hit-area' : undefined"
                        data-testid="pension-use-recent-expense-ref"
                        @click="applyRecentExpenseReference"
                      >
                        {{
                          t("pension.form.useRecentExpenseRef", {
                            amount: formatAmount(recentMonthlyExpenseReferenceCents, cnyCurrency),
                          })
                        }}
                      </NButton>
                    </NSpace>
                    <NText depth="3" :class="noticeText">
                      {{ t("pension.form.expenseBaseHint") }}
                    </NText>
                  </NSpace>
                </NForm>
              </NCard>

              <NCard :title="t('pension.form.retirementSection')" size="small">
                <NSpace vertical :size="10">
                  <NText
                    v-if="statutorySummaryText"
                    depth="2"
                    data-testid="pension-statutory-summary"
                  >
                    {{ statutorySummaryText }}
                  </NText>
                  <NForm label-placement="top" :show-feedback="false" size="small">
                    <NSpace vertical :size="12">
                      <NFormItem :label="t('pension.form.retirementAgeOverride')">
                        <div :class="fieldStack">
                          <NInputNumber
                            v-model:value="retirementAgeOverride"
                            :min="40"
                            :max="70"
                            :step="1"
                            :precision="0"
                            clearable
                            :placeholder="t('pension.form.retirementAgePlaceholder')"
                            :class="fullWidthControl"
                            data-testid="pension-retirement-age-override"
                          >
                            <template #suffix>{{ t("pension.form.unitAge") }}</template>
                          </NInputNumber>
                          <div :class="noticeText">
                            {{ t("pension.form.retirementAgeOverrideHint") }}
                          </div>
                        </div>
                      </NFormItem>
                    </NSpace>
                  </NForm>
                  <NCollapse>
                    <NCollapseItem :title="t('pension.form.assumptionsSection')" name="assumptions">
                      <NForm label-placement="top" :show-feedback="false" size="small">
                        <NSpace vertical :size="12">
                          <div :class="noticeText">{{ t("pension.form.assumptionsHint") }}</div>
                          <div :class="isMobileTier ? formGridSingle : formGrid">
                            <NFormItem>
                              <template #label>
                                <InfoTipLabel
                                  :label="t('pension.form.wageGrowthRate')"
                                  :text="t('pension.form.wageGrowthTip')"
                                  :aria-label="
                                    t('pension.form.tipAria', {
                                      concept: t('pension.form.wageGrowthRate'),
                                    })
                                  "
                                  test-id="pension-wage-growth"
                                />
                              </template>
                              <NInputNumber
                                v-model:value="wageGrowthPct"
                                :min="-50"
                                :max="50"
                                :step="0.5"
                                :precision="2"
                                :class="fullWidthControl"
                                data-testid="pension-wage-growth"
                              >
                                <template #suffix>%</template>
                              </NInputNumber>
                            </NFormItem>
                            <NFormItem>
                              <template #label>
                                <InfoTipLabel
                                  :label="t('pension.form.baseGrowthRate')"
                                  :text="t('pension.form.baseGrowthTip')"
                                  :aria-label="
                                    t('pension.form.tipAria', {
                                      concept: t('pension.form.baseGrowthRate'),
                                    })
                                  "
                                  test-id="pension-base-growth"
                                />
                              </template>
                              <NInputNumber
                                v-model:value="baseGrowthPct"
                                :min="-50"
                                :max="50"
                                :step="0.5"
                                :precision="2"
                                :class="fullWidthControl"
                                data-testid="pension-base-growth"
                              >
                                <template #suffix>%</template>
                              </NInputNumber>
                            </NFormItem>
                            <NFormItem>
                              <template #label>
                                <InfoTipLabel
                                  :label="t('pension.form.accountInterestRate')"
                                  :text="t('pension.form.accountInterestTip')"
                                  :aria-label="
                                    t('pension.form.tipAria', {
                                      concept: t('pension.form.accountInterestRate'),
                                    })
                                  "
                                  test-id="pension-account-interest"
                                />
                              </template>
                              <NInputNumber
                                v-model:value="accountInterestPct"
                                :min="-50"
                                :max="50"
                                :step="0.5"
                                :precision="2"
                                :class="fullWidthControl"
                                data-testid="pension-account-interest"
                              >
                                <template #suffix>%</template>
                              </NInputNumber>
                            </NFormItem>
                            <NFormItem>
                              <template #label>
                                <InfoTipLabel
                                  :label="t('pension.form.inflationRate')"
                                  :text="t('pension.form.inflationTip')"
                                  :aria-label="
                                    t('pension.form.tipAria', {
                                      concept: t('pension.form.inflationRate'),
                                    })
                                  "
                                  test-id="pension-inflation-rate"
                                />
                              </template>
                              <NInputNumber
                                v-model:value="inflationPct"
                                :min="-50"
                                :max="50"
                                :step="0.5"
                                :precision="2"
                                :class="fullWidthControl"
                                data-testid="pension-inflation-rate"
                              >
                                <template #suffix>%</template>
                              </NInputNumber>
                            </NFormItem>
                            <NFormItem>
                              <template #label>
                                <InfoTipLabel
                                  :label="t('pension.form.lifeExpectancyAge')"
                                  :text="t('pension.form.lifeExpectancyTip')"
                                  :aria-label="
                                    t('pension.form.tipAria', {
                                      concept: t('pension.form.lifeExpectancyAge'),
                                    })
                                  "
                                  test-id="pension-life-expectancy"
                                />
                              </template>
                              <NInputNumber
                                v-model:value="lifeExpectancyAge"
                                :min="40"
                                :max="120"
                                :step="1"
                                :precision="0"
                                :class="fullWidthControl"
                                data-testid="pension-life-expectancy"
                              >
                                <template #suffix>{{ t("pension.form.unitAge") }}</template>
                              </NInputNumber>
                            </NFormItem>
                            <NFormItem>
                              <template #label>
                                <InfoTipLabel
                                  :label="t('pension.form.postRetirementReturnRate')"
                                  :text="t('pension.form.postRetirementReturnTip')"
                                  :aria-label="
                                    t('pension.form.tipAria', {
                                      concept: t('pension.form.postRetirementReturnRate'),
                                    })
                                  "
                                  test-id="pension-post-return"
                                />
                              </template>
                              <NInputNumber
                                v-model:value="postRetirementReturnPct"
                                :min="-50"
                                :max="50"
                                :step="0.5"
                                :precision="2"
                                :class="fullWidthControl"
                                data-testid="pension-post-return"
                              >
                                <template #suffix>%</template>
                              </NInputNumber>
                            </NFormItem>
                          </div>
                        </NSpace>
                      </NForm>
                    </NCollapseItem>
                  </NCollapse>
                </NSpace>
              </NCard>
            </NSpace>
          </div>

          <div
            v-if="!isMobileTier"
            :class="rightColumnSticky"
            data-testid="pension-wizard-live-preview"
          >
            <NCard :title="t('pension.wizard.livePreviewTitle')" size="small">
              <NSpace vertical :size="12">
                <NAlert v-if="estimateError" type="error" :show-icon="false">
                  {{ estimateError }}
                </NAlert>
                <template v-else-if="estimate">
                  <div :class="metricRow" data-testid="pension-nominal-hero">
                    <NText depth="2">{{ t("pension.result.nominalMonthly") }}</NText>
                    <NText strong>
                      {{ formatAmount(estimate.total_monthly_nominal_cents, cnyCurrency) }}
                    </NText>
                  </div>
                  <div :class="metricRow" data-testid="pension-pv-hero">
                    <NText depth="2">{{ t("pension.result.pvMonthly") }}</NText>
                    <NText strong>
                      {{ formatAmount(estimate.total_monthly_pv_cents, cnyCurrency) }}
                    </NText>
                  </div>
                  <NText depth="3" :class="noticeText">
                    {{ t("pension.overview.nominalVsPvHint") }}
                  </NText>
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
                  <div
                    v-if="
                      estimate.total_expense_coverage_rate !== null &&
                      estimate.total_expense_coverage_tier !== null
                    "
                    :class="metricRow"
                  >
                    <NText depth="2">{{ t("pension.overview.kpiExpenseCoverageRate") }}</NText>
                    <NTag
                      size="small"
                      :type="tierTagType(estimate.total_expense_coverage_tier)"
                      :bordered="false"
                    >
                      {{ formatPctRate(estimate.total_expense_coverage_rate) }} ·
                      {{ tierLabel(estimate.total_expense_coverage_tier) }}
                    </NTag>
                  </div>
                  <div v-if="estimate.monthly_surplus_pv_cents !== null" :class="metricRow">
                    <NText depth="2">{{ t("pension.overview.kpiMonthlyBalance") }}</NText>
                    <NText strong>
                      {{
                        estimate.monthly_surplus_pv_cents >= 0
                          ? t("pension.result.gapSurplus", {
                              amount: formatAmount(estimate.monthly_surplus_pv_cents, cnyCurrency),
                            })
                          : t("pension.result.gapShortfall", {
                              amount: formatAmount(-estimate.monthly_surplus_pv_cents, cnyCurrency),
                            })
                      }}
                    </NText>
                  </div>
                </template>
                <PensionIncompleteHint
                  v-else
                  data-testid="pension-incomplete-hint"
                  :missing="incompleteMissing"
                  @go="goToStep"
                />
              </NSpace>
            </NCard>
          </div>

          <div v-else :class="wizardMobilePreviewBar" data-testid="pension-wizard-mobile-preview">
            <template v-if="estimate">
              <NText depth="2">{{ t("pension.wizard.livePreviewMobileLabel") }}</NText>
              <NText strong>{{
                formatAmount(estimate.total_monthly_nominal_cents, cnyCurrency)
              }}</NText>
              <template
                v-if="
                  estimate.total_expense_coverage_rate !== null &&
                  estimate.total_expense_coverage_tier !== null
                "
              >
                <NText depth="2">{{ t("pension.overview.kpiExpenseCoverageRate") }}</NText>
                <NText strong>
                  {{ formatPctRate(estimate.total_expense_coverage_rate) }} ·
                  {{ tierLabel(estimate.total_expense_coverage_tier) }}
                </NText>
              </template>
              <template v-if="estimate.monthly_surplus_pv_cents !== null">
                <NText depth="2">{{ t("pension.overview.kpiMonthlyBalance") }}</NText>
                <NText strong>
                  {{
                    estimate.monthly_surplus_pv_cents >= 0
                      ? t("pension.result.gapSurplus", {
                          amount: formatAmount(estimate.monthly_surplus_pv_cents, cnyCurrency),
                        })
                      : t("pension.result.gapShortfall", {
                          amount: formatAmount(-estimate.monthly_surplus_pv_cents, cnyCurrency),
                        })
                  }}
                </NText>
              </template>
            </template>
            <PensionIncompleteHint
              v-else
              data-testid="pension-incomplete-hint"
              :missing="incompleteMissing"
              @go="goToStep"
            />
          </div>
        </div>

        <NSpace v-else vertical :size="16" data-testid="pension-wizard-step-4">
          <NCard :title="t('pension.wizard.reviewSummaryTitle')" size="small">
            <div :class="isMobileTier ? formGridSingle : reviewSummaryGrid">
              <div :class="reviewSummaryItem">
                <div :class="summaryLinkRow">
                  <NText strong>{{ t("pension.wizard.reviewBasicSummary") }}</NText>
                  <NButton
                    text
                    type="primary"
                    size="small"
                    :class="isMobileTier ? 'touch-hit-area' : undefined"
                    data-testid="pension-review-edit-1"
                    @click="goToStep(1)"
                  >
                    {{ t("pension.actions.editStep") }}
                  </NButton>
                </div>
                <NText depth="2">
                  {{ birthYearMonth || t("pension.wizard.reviewNotSet") }} · {{ categoryLabel }} ·
                  {{ formatDurationMonths(contributedMonths ?? 0) }} ·
                  {{
                    futurePathSummaryText({
                      employment_end_year_month:
                        futurePath === "employed" ? null : employmentEndYearMonth,
                      flexible_contribution_index:
                        futurePath === "flexible" ? flexibleContributionIndex : null,
                    })
                  }}
                </NText>
              </div>

              <div :class="reviewSummaryItem">
                <div :class="summaryLinkRow">
                  <NText strong>{{ t("pension.wizard.reviewSavingsSummary") }}</NText>
                  <NButton
                    text
                    type="primary"
                    size="small"
                    :class="isMobileTier ? 'touch-hit-area' : undefined"
                    data-testid="pension-review-edit-2"
                    @click="goToStep(2)"
                  >
                    {{ t("pension.actions.editStep") }}
                  </NButton>
                </div>
                <NText depth="2">{{ reviewSavingsText }}</NText>
              </div>

              <div :class="reviewSummaryItem">
                <div :class="summaryLinkRow">
                  <NText strong>{{ t("pension.wizard.reviewGoalsSummary") }}</NText>
                  <NButton
                    text
                    type="primary"
                    size="small"
                    :class="isMobileTier ? 'touch-hit-area' : undefined"
                    data-testid="pension-review-edit-3"
                    @click="goToStep(3)"
                  >
                    {{ t("pension.actions.editStep") }}
                  </NButton>
                </div>
                <NText depth="2">
                  {{ t("pension.form.preRetirementMonthlyIncome") }}：{{
                    preRetirementMonthlyExpenseYuan !== null
                      ? formatAmount(Math.round(preRetirementMonthlyExpenseYuan * 100), cnyCurrency)
                      : t("pension.wizard.reviewNotSet")
                  }}
                </NText>
              </div>
            </div>
          </NCard>

          <NAlert v-if="estimateError" type="error" :show-icon="false">
            {{ estimateError }}
          </NAlert>
          <template v-else-if="estimate">
            <PensionAlertsStrip :estimate="estimate" :is-mobile="isMobileTier" />
            <PensionResultVisuals
              :estimate="estimate"
              :profile="draftInput"
              :is-mobile="isMobileTier"
              :allow-goal-action="false"
              :allow-step-shortcuts="false"
            />
          </template>
          <PensionIncompleteHint
            v-else
            data-testid="pension-incomplete-hint"
            :missing="incompleteMissing"
            @go="goToStep"
          />
        </NSpace>

        <div :class="wizardFooterBar">
          <div>
            <NButton
              v-if="currentStep > 1"
              :class="isMobileTier ? 'touch-hit-area' : undefined"
              data-testid="pension-wizard-prev"
              @click="handlePrev"
            >
              {{ t("pension.actions.prevStep") }}
            </NButton>
          </div>
          <NSpace :size="8">
            <NButton
              v-if="savedProfile !== null && currentStep < 4"
              :class="isMobileTier ? 'touch-hit-area' : undefined"
              :loading="saving"
              :disabled="!canSave"
              data-testid="pension-save"
              @click="handleSave"
            >
              {{ t("pension.actions.saveChanges") }}
            </NButton>
            <NButton
              v-if="currentStep < 4"
              type="primary"
              :class="isMobileTier ? 'touch-hit-area' : undefined"
              data-testid="pension-wizard-next"
              @click="handleNext"
            >
              {{ t("pension.actions.nextStep") }}
            </NButton>
            <NButton
              v-else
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
      </NSpace>
    </NSpin>

    <PensionMethodologyModal v-model:show="methodologyModalOpen" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from "vue";
import {
  NAlert,
  NButton,
  NCard,
  NCollapse,
  NCollapseItem,
  NForm,
  NFormItem,
  NInput,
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
import {
  checklistList,
  formGrid,
  formGridSingle,
  headerBar,
  headerMeta,
  heroCard,
  heroGrid,
  heroValue,
  leftColumn,
  metricRow,
  noticeText,
  pageContainer,
  rightColumnSticky,
  switchRow,
  workbenchDesktop,
  workbenchMobile,
} from "@/pension/pension.css";

const message = useMessage();
const reference = useReferenceStore();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const cnyCurrency = computed(() => reference.getCurrency("CNY"));

const {
  loading,
  saving,
  savedProfile,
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
  loadProfile,
  startSetup,
  save,
  revert,
} = usePensionWorkbench();

const categoryOptions = computed(() => [
  { label: t("pension.form.categories.male"), value: "male" },
  { label: t("pension.form.categories.female_55"), value: "female_55" },
  { label: t("pension.form.categories.female_50"), value: "female_50" },
]);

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
          <NButton type="primary" data-testid="pension-start-setup" @click="startSetup">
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
            v-if="savedProfile !== null"
            :disabled="!canRevert || saving"
            data-testid="pension-revert"
            @click="handleRevert"
          >
            {{ t("pension.actions.revert") }}
          </NButton>
          <NButton
            type="primary"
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
                      </div>
                    </NSpace>
                  </NForm>
                </NCollapseItem>
              </NCollapse>
            </NSpace>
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

                <div :class="isMobileTier ? formGridSingle : heroGrid">
                  <div :class="heroCard" data-testid="pension-nominal-hero">
                    <NText depth="3">{{ t("pension.result.nominalMonthly") }}</NText>
                    <div :class="heroValue">
                      {{ formatAmount(estimate.basic_pension_nominal_cents, cnyCurrency) }}
                    </div>
                  </div>
                  <div :class="heroCard" data-testid="pension-pv-hero">
                    <NText depth="3">{{ t("pension.result.pvMonthly") }}</NText>
                    <div :class="heroValue">
                      {{ formatAmount(estimate.basic_pension_pv_cents, cnyCurrency) }}
                    </div>
                  </div>
                </div>

                <div>
                  <NText strong>{{ t("pension.result.breakdownTitle") }}</NText>
                  <div :class="metricRow" data-testid="pension-leg-base">
                    <NText depth="2">{{ t("pension.result.baseLeg") }}</NText>
                    <NText>
                      {{ formatAmount(estimate.basic_pension_base_nominal_cents, cnyCurrency) }} /
                      {{ formatAmount(estimate.basic_pension_base_pv_cents, cnyCurrency) }}
                    </NText>
                  </div>
                  <div :class="metricRow" data-testid="pension-leg-personal">
                    <NText depth="2">{{ t("pension.result.personalLeg") }}</NText>
                    <NText>
                      {{ formatAmount(estimate.basic_pension_personal_nominal_cents, cnyCurrency) }}
                      /
                      {{ formatAmount(estimate.basic_pension_personal_pv_cents, cnyCurrency) }}
                    </NText>
                  </div>
                </div>

                <div>
                  <NText strong>{{ t("pension.result.metricsTitle") }}</NText>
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
                    <NText depth="2">{{ t("pension.result.divisorMonths") }}</NText>
                    <NText>{{
                      t("pension.result.monthsUnit", { n: estimate.schedule.divisor_months })
                    }}</NText>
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
  </div>
</template>

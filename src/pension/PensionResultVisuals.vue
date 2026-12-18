<script setup lang="ts">
import { computed } from "vue";
import {
  NAlert,
  NButton,
  NCard,
  NCollapse,
  NCollapseItem,
  NIcon,
  NSpace,
  NTag,
  NText,
  NTooltip,
} from "naive-ui";
import { InformationCircleOutline } from "@vicons/ionicons5";
import AppPopover from "@ledger/ui-kit/AppPopover.vue";
import { t } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import { useInputMode } from "@/composables/useInputMode";
import { useReferenceStore } from "@/stores/reference";
import InfoTip from "@/components/InfoTip.vue";
import type { PensionEstimate, PensionProfileInput } from "@ledger/types";
import {
  buildBreakdownLegs,
  formatAgeText,
  formatCountdownText,
  formatDurationMonths,
  formatPctRate,
  formatShare,
  futurePathSummaryText,
  pctWidth,
  coverageScalePct,
  tierLabel,
  tierTagType,
  type BreakdownTone,
} from "./pensionFormat";
import {
  barFillAccent,
  barFillMuted,
  barFillPrimary,
  barFillSecondary,
  barTrack,
  breakdownAmountStack,
  breakdownAmountSub,
  breakdownHeaderRight,
  breakdownHeaderRow,
  breakdownRow,
  breakdownShareCell,
  comparisonBars,
  comparisonHeader,
  comparisonRow,
  dashboardGridDesktop,
  dashboardGridMobile,
  kpiCard,
  kpiGridDesktop,
  kpiGridMobile,
  kpiHeaderRow,
  kpiSub,
  kpiValue,
  kpiValueSuccess,
  kpiValueWarning,
  legendDotAccent,
  legendDotMuted,
  legendDotPrimary,
  legendDotSecondary,
  legendItem,
  legendRow,
  legLabelGroup,
  metricRow,
  metricValueGroup,
  milestoneArrow,
  milestoneCard,
  milestoneColumn,
  milestoneFlow,
  milestoneGridDesktop,
  milestoneGridMobile,
  milestoneGridTwoCol,
  milestoneValue,
  noticeText,
  scaleMarker,
  scaleMarkerBadgeBasic,
  scaleMarkerBadgeTotal,
  scaleMarkerLayer,
  scaleWrapper,
  scaleZoneBalanced,
  scaleZoneComfortable,
  scaleZoneTight,
  scaleZones,
  stackedBarTrack,
  stageTitle,
  tipTriggerButton,
} from "./pension.css";

const props = withDefaults(
  defineProps<{
    estimate: PensionEstimate;
    profile?: PensionProfileInput | null;
    isMobile?: boolean;
    allowGoalAction?: boolean;
    allowStepShortcuts?: boolean;
  }>(),
  {
    profile: null,
    isMobile: false,
    allowGoalAction: true,
    allowStepShortcuts: true,
  },
);

const emit = defineEmits<{
  goToStep: [step: 1 | 2 | 3];
  goToSavingsGoal: [];
}>();

const reference = useReferenceStore();
const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");
const cnyCurrency = computed(() => reference.getCurrency("CNY"));

const breakdownLegs = computed(() => buildBreakdownLegs(props.estimate));

const dotClassByTone: Record<BreakdownTone, string> = {
  primary: legendDotPrimary,
  secondary: legendDotSecondary,
  accent: legendDotAccent,
};

const comparisonMaxCents = computed(() =>
  Math.max(
    props.estimate.projected_pre_retirement_monthly_expense_nominal_cents ?? 0,
    props.estimate.total_monthly_nominal_cents,
    props.estimate.projected_local_avg_wage_cents,
    1,
  ),
);

const gapMaxCents = computed(() =>
  Math.max(
    props.estimate.projected_pre_retirement_monthly_expense_pv_cents ?? 0,
    props.estimate.total_monthly_pv_cents,
    1,
  ),
);

const hasExpenseCoverageRate = computed(
  () =>
    props.estimate.basic_expense_coverage_rate !== null &&
    props.estimate.total_expense_coverage_rate !== null &&
    props.estimate.basic_expense_coverage_tier !== null &&
    props.estimate.total_expense_coverage_tier !== null,
);

const balanceKpiClass = computed(() => {
  const surplus = props.estimate.monthly_surplus_pv_cents;
  if (surplus === null) return kpiValue;
  if (surplus > 0) return kpiValueSuccess;
  if (surplus < 0) return kpiValueWarning;
  return kpiValue;
});

const milestoneGridClass = computed(() => {
  if (props.isMobile) return milestoneGridMobile;
  return props.estimate.personal_savings_enabled ? milestoneGridDesktop : milestoneGridTwoCol;
});

const savingsSourceLabel = computed(() => {
  if (!props.profile || !props.profile.personal_savings_enabled) {
    return t("pension.wizard.reviewSavingsDisabled");
  }
  return t("pension.overview.profileSummarySavingsGoals", {
    goals: props.profile.bound_goal_ids.length,
  });
});
</script>

<template>
  <NSpace vertical :size="16">
    <div :class="isMobile ? kpiGridMobile : kpiGridDesktop" data-testid="pension-kpi-strip">
      <div :class="kpiCard" data-testid="pension-nominal-hero">
        <div :class="kpiHeaderRow">
          <NText depth="3" :class="kpiSub">{{ t("pension.overview.kpiNominalMonthly") }}</NText>
          <span style="display: inline-flex; align-items: center; gap: 4px">
            <InfoTip
              :text="t('pension.overview.cnyTip')"
              :aria-label="
                t('pension.form.tipAria', { concept: t('pension.overview.kpiNominalMonthly') })
              "
              test-id="pension-cny"
            />
            <InfoTip
              :text="t('pension.overview.nominalVsPvHint')"
              :aria-label="
                t('pension.form.tipAria', { concept: t('pension.overview.kpiNominalMonthly') })
              "
              test-id="pension-nominal-vs-pv"
            />
          </span>
        </div>
        <div :class="kpiValue">
          {{ formatAmount(estimate.total_monthly_nominal_cents, cnyCurrency) }}
        </div>
        <div :class="kpiSub" data-testid="pension-pv-hero">
          {{
            estimate.already_retired
              ? t("pension.overview.kpiAlreadyRetiredSub", {
                  amount: formatAmount(estimate.total_monthly_pv_cents, cnyCurrency),
                })
              : t("pension.overview.kpiPvSub", {
                  amount: formatAmount(estimate.total_monthly_pv_cents, cnyCurrency),
                })
          }}
        </div>
        <div :class="kpiSub">{{ t("pension.overview.nominalVsPvHint") }}</div>
      </div>

      <div :class="kpiCard" data-testid="pension-retirement-kpi">
        <NText depth="3" :class="kpiSub">{{ t("pension.overview.kpiRetirementTime") }}</NText>
        <div :class="kpiValue">{{ estimate.schedule.effective_retirement_year_month }}</div>
        <div :class="kpiSub">
          {{
            formatAgeText(
              estimate.schedule.effective_age_years,
              estimate.schedule.effective_age_months,
            )
          }}
          ·
          {{ formatCountdownText(estimate.months_to_retirement, estimate.already_retired) }}
        </div>
      </div>

      <div :class="kpiCard" data-testid="pension-coverage-kpi">
        <div :class="kpiHeaderRow">
          <NText depth="3" :class="kpiSub">{{
            t("pension.overview.kpiExpenseCoverageRate")
          }}</NText>
          <InfoTip
            :text="t('pension.overview.coverageTip')"
            :aria-label="
              t('pension.form.tipAria', {
                concept: t('pension.overview.kpiExpenseCoverageRate'),
              })
            "
            test-id="pension-coverage"
          />
          <NTag
            v-if="hasExpenseCoverageRate && estimate.total_expense_coverage_tier !== null"
            size="small"
            :type="tierTagType(estimate.total_expense_coverage_tier)"
            :bordered="false"
          >
            {{ tierLabel(estimate.total_expense_coverage_tier) }}
          </NTag>
        </div>
        <template v-if="hasExpenseCoverageRate && estimate.total_expense_coverage_rate !== null">
          <div :class="kpiValue">{{ formatPctRate(estimate.total_expense_coverage_rate) }}</div>
          <div
            v-if="
              estimate.personal_savings_enabled && estimate.basic_expense_coverage_rate !== null
            "
            :class="kpiSub"
          >
            {{
              t("pension.overview.kpiReplacementBasicSub", {
                rate: formatPctRate(estimate.basic_expense_coverage_rate),
              })
            }}
          </div>
          <div v-else :class="kpiSub">{{ t("pension.result.coverageBasicOnly") }}</div>
        </template>
        <template v-else>
          <div :class="kpiValue">{{ t("pension.overview.kpiNotSet") }}</div>
          <div v-if="allowStepShortcuts">
            <NButton
              text
              type="primary"
              size="small"
              :class="isMobile ? 'touch-hit-area' : undefined"
              data-testid="pension-setup-income-cta"
              @click="emit('goToStep', 3)"
            >
              {{ t("pension.actions.goToSetupStep") }}
            </NButton>
          </div>
        </template>
      </div>

      <div :class="kpiCard" data-testid="pension-balance-kpi">
        <NText depth="3" :class="kpiSub">{{ t("pension.overview.kpiMonthlyBalance") }}</NText>
        <template v-if="estimate.monthly_surplus_pv_cents !== null">
          <div :class="balanceKpiClass">
            {{
              estimate.monthly_surplus_pv_cents > 0
                ? `+${formatAmount(estimate.monthly_surplus_pv_cents, cnyCurrency)}`
                : estimate.monthly_surplus_pv_cents < 0
                  ? `-${formatAmount(-estimate.monthly_surplus_pv_cents, cnyCurrency)}`
                  : formatAmount(0, cnyCurrency)
            }}
          </div>
          <div :class="kpiSub">
            {{
              t("pension.overview.kpiBalanceTargetSub", {
                amount: formatAmount(
                  estimate.projected_pre_retirement_monthly_expense_pv_cents ?? 0,
                  cnyCurrency,
                ),
              })
            }}
          </div>
        </template>
        <template v-else>
          <div :class="kpiValue">{{ t("pension.overview.kpiNotSet") }}</div>
          <div v-if="allowStepShortcuts">
            <NButton
              text
              type="primary"
              size="small"
              :class="isMobile ? 'touch-hit-area' : undefined"
              data-testid="pension-setup-expense-cta"
              @click="emit('goToStep', 3)"
            >
              {{ t("pension.actions.goToSetupStep") }}
            </NButton>
          </div>
        </template>
      </div>
    </div>

    <div :class="isMobile ? dashboardGridMobile : dashboardGridDesktop">
      <NCard
        :title="t('pension.overview.breakdownVisualTitle')"
        size="small"
        data-testid="pension-breakdown-card"
      >
        <NSpace vertical :size="12">
          <div :class="stackedBarTrack">
            <div
              :class="barFillPrimary"
              :style="{ width: pctWidth(estimate.basic_pension_base_share, 1) }"
            />
            <div
              :class="barFillSecondary"
              :style="{ width: pctWidth(estimate.basic_pension_personal_share, 1) }"
            />
            <div
              v-if="estimate.personal_savings_enabled"
              :class="barFillAccent"
              :style="{ width: pctWidth(estimate.personal_savings_share, 1) }"
            />
          </div>

          <div>
            <div :class="breakdownHeaderRow">
              <span>{{ t("pension.overview.breakdownColSource") }}</span>
              <span :class="breakdownHeaderRight">{{ t("pension.overview.breakdownColPv") }}</span>
              <span :class="breakdownHeaderRight">{{
                t("pension.overview.breakdownColShare")
              }}</span>
            </div>
            <div
              v-for="leg in breakdownLegs"
              :key="leg.testid"
              :class="breakdownRow"
              :data-testid="leg.testid"
            >
              <div :class="legLabelGroup">
                <span :class="dotClassByTone[leg.tone]" />
                <NText depth="2">{{ leg.label }}</NText>
                <NTooltip v-if="!isTouch" placement="top" :style="{ maxWidth: '320px' }">
                  <template #trigger>
                    <button
                      type="button"
                      :class="tipTriggerButton"
                      :aria-label="leg.label"
                      :data-testid="`${leg.testid}-tip`"
                    >
                      <NIcon :size="14"><InformationCircleOutline /></NIcon>
                    </button>
                  </template>
                  {{ leg.tooltip }}
                </NTooltip>
                <AppPopover v-else trigger="click" placement="top" :style="{ maxWidth: '320px' }">
                  <template #trigger>
                    <button
                      type="button"
                      :class="[tipTriggerButton, 'touch-hit-area']"
                      :aria-label="leg.label"
                      :data-testid="`${leg.testid}-tip`"
                    >
                      <NIcon :size="14"><InformationCircleOutline /></NIcon>
                    </button>
                  </template>
                  {{ leg.tooltip }}
                </AppPopover>
              </div>
              <div :class="breakdownAmountStack">
                <NText strong>{{ formatAmount(leg.nominalCents, cnyCurrency) }}</NText>
                <span :class="breakdownAmountSub">
                  {{
                    t("pension.overview.breakdownPvSub", {
                      amount: formatAmount(leg.pvCents, cnyCurrency),
                    })
                  }}
                </span>
              </div>
              <div :class="breakdownShareCell">
                <NTag size="small" :bordered="false">
                  {{ formatShare(leg.share) }}
                </NTag>
              </div>
            </div>
          </div>

          <div :class="noticeText">
            {{ t("pension.overview.breakdownBasisNote") }}
          </div>
          <div :class="noticeText">
            {{ t("pension.result.divisorMonths") }}：{{
              t("pension.result.monthsUnit", { n: estimate.schedule.divisor_months })
            }}
            <template v-if="estimate.personal_savings_enabled">
              · {{ t("pension.result.payoutHorizon") }}：{{
                t("pension.result.payoutHorizonValue", {
                  age: estimate.life_expectancy_age,
                  months: estimate.personal_savings_payout_months,
                })
              }}
            </template>
          </div>
        </NSpace>
      </NCard>

      <NCard
        :title="t('pension.result.comparisonTitle')"
        size="small"
        data-testid="pension-comparison-card"
      >
        <NSpace vertical :size="12">
          <div :class="legendRow">
            <div :class="legendItem">
              <span :class="legendDotPrimary" />
              <span>{{ t("pension.overview.comparisonLegendBase") }}</span>
            </div>
            <div :class="legendItem">
              <span :class="legendDotSecondary" />
              <span>{{ t("pension.overview.comparisonLegendPersonal") }}</span>
            </div>
            <div v-if="estimate.personal_savings_enabled" :class="legendItem">
              <span :class="legendDotAccent" />
              <span>{{ t("pension.overview.comparisonLegendSavings") }}</span>
            </div>
            <div :class="legendItem">
              <span :class="legendDotMuted" />
              <span>{{ t("pension.overview.comparisonLegendRef") }}</span>
            </div>
          </div>

          <div :class="comparisonBars">
            <div
              v-if="estimate.projected_pre_retirement_monthly_expense_nominal_cents !== null"
              :class="comparisonRow"
              data-testid="pension-compare-pre-income"
            >
              <div :class="comparisonHeader">
                <NText depth="2">{{ t("pension.result.comparisonPreIncome") }}</NText>
                <NText strong>
                  {{
                    formatAmount(
                      estimate.projected_pre_retirement_monthly_expense_nominal_cents,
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
                      estimate.projected_pre_retirement_monthly_expense_nominal_cents,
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
                    width: pctWidth(estimate.basic_pension_base_nominal_cents, comparisonMaxCents),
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
                    width: pctWidth(estimate.projected_local_avg_wage_cents, comparisonMaxCents),
                  }"
                />
              </div>
            </div>
          </div>
        </NSpace>
      </NCard>

      <NCard
        v-if="
          estimate.basic_expense_coverage_rate !== null &&
          estimate.total_expense_coverage_rate !== null &&
          estimate.basic_expense_coverage_tier !== null &&
          estimate.total_expense_coverage_tier !== null
        "
        :title="t('pension.result.coverageTitle')"
        size="small"
        data-testid="pension-coverage-card"
      >
        <NSpace vertical :size="12">
          <div :class="scaleWrapper">
            <div :class="scaleMarkerLayer">
              <div
                :class="scaleMarker"
                :style="{ left: `${coverageScalePct(estimate.basic_expense_coverage_rate)}%` }"
                data-testid="pension-coverage-marker-basic"
              >
                <span :class="scaleMarkerBadgeBasic">
                  {{
                    t("pension.overview.coverageMarkerBasic", {
                      rate: formatPctRate(estimate.basic_expense_coverage_rate),
                    })
                  }}
                </span>
              </div>
            </div>
            <div v-if="estimate.personal_savings_enabled" :class="scaleMarkerLayer">
              <div
                :class="scaleMarker"
                :style="{ left: `${coverageScalePct(estimate.total_expense_coverage_rate)}%` }"
                data-testid="pension-coverage-marker-total"
              >
                <span :class="scaleMarkerBadgeTotal">
                  {{
                    t("pension.overview.coverageMarkerTotal", {
                      rate: formatPctRate(estimate.total_expense_coverage_rate),
                    })
                  }}
                </span>
              </div>
            </div>
            <div :class="scaleZones">
              <div :class="scaleZoneTight">
                {{ t("pension.result.coverageScaleLabels.tight") }}
              </div>
              <div :class="scaleZoneBalanced">
                {{ t("pension.result.coverageScaleLabels.balanced") }}
              </div>
              <div :class="scaleZoneComfortable">
                {{ t("pension.result.coverageScaleLabels.comfortable") }}
              </div>
            </div>
          </div>

          <div :class="metricRow" data-testid="pension-coverage-basic">
            <NText depth="2">{{ t("pension.result.coverageBasicOnly") }}</NText>
            <div :class="metricValueGroup">
              <NText strong>{{ formatPctRate(estimate.basic_expense_coverage_rate) }}</NText>
              <NTag
                size="small"
                :type="tierTagType(estimate.basic_expense_coverage_tier)"
                :bordered="false"
              >
                {{ tierLabel(estimate.basic_expense_coverage_tier) }}
              </NTag>
            </div>
          </div>

          <div
            v-if="estimate.personal_savings_enabled"
            :class="metricRow"
            data-testid="pension-coverage-total"
          >
            <NText depth="2">{{ t("pension.result.coverageWithSavings") }}</NText>
            <div :class="metricValueGroup">
              <NText strong>{{ formatPctRate(estimate.total_expense_coverage_rate) }}</NText>
              <NTag
                size="small"
                :type="tierTagType(estimate.total_expense_coverage_tier)"
                :bordered="false"
              >
                {{ tierLabel(estimate.total_expense_coverage_tier) }}
              </NTag>
            </div>
          </div>
        </NSpace>
      </NCard>

      <NCard
        v-if="estimate.monthly_surplus_pv_cents !== null"
        :title="t('pension.result.gapTitle')"
        size="small"
        data-testid="pension-gap-card"
      >
        <NSpace vertical :size="12">
          <div :class="comparisonBars">
            <div :class="comparisonRow">
              <div :class="comparisonHeader">
                <NText depth="2">{{ t("pension.overview.gapTargetLabel") }}</NText>
                <NText strong>
                  {{
                    formatAmount(
                      estimate.projected_pre_retirement_monthly_expense_pv_cents ?? 0,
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
                      estimate.projected_pre_retirement_monthly_expense_pv_cents ?? 0,
                      gapMaxCents,
                    ),
                  }"
                />
              </div>
            </div>
            <div :class="comparisonRow">
              <div :class="comparisonHeader">
                <NText depth="2">{{ t("pension.overview.gapIncomeLabel") }}</NText>
                <NText strong>
                  {{ formatAmount(estimate.total_monthly_pv_cents, cnyCurrency) }}
                </NText>
              </div>
              <div :class="barTrack">
                <div
                  :class="barFillPrimary"
                  :style="{ width: pctWidth(estimate.total_monthly_pv_cents, gapMaxCents) }"
                />
              </div>
            </div>
          </div>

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
          <NAlert v-else type="warning" :show-icon="false" data-testid="pension-gap-shortfall">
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
              <div v-if="allowGoalAction">
                <NButton
                  size="small"
                  type="primary"
                  :class="isMobile ? 'touch-hit-area' : undefined"
                  data-testid="pension-go-savings-goal"
                  @click="emit('goToSavingsGoal')"
                >
                  {{ t("pension.result.gapGoToSavingsGoal") }}
                </NButton>
              </div>
            </NSpace>
          </NAlert>
        </NSpace>
      </NCard>
    </div>

    <NCard
      :title="t('pension.overview.milestoneTitle')"
      size="small"
      data-testid="pension-milestones-card"
    >
      <div :class="milestoneGridClass">
        <div :class="milestoneCard" data-testid="pension-milestone-years">
          <div :class="stageTitle">{{ t("pension.overview.milestoneYearsLabel") }}</div>
          <div :class="milestoneFlow">
            <div :class="milestoneColumn">
              <NText depth="3" :class="kpiSub">{{ t("pension.overview.milestoneCurrent") }}</NText>
              <div :class="milestoneValue">
                {{ formatDurationMonths(estimate.current_contributed_months) }}
              </div>
            </div>
            <span :class="milestoneArrow">→</span>
            <div :class="milestoneColumn">
              <NText depth="3" :class="kpiSub">
                {{ t("pension.overview.milestoneAtRetirement") }}
              </NText>
              <div :class="milestoneValue">
                {{ formatDurationMonths(estimate.total_contributed_months_at_retirement) }}
                /
                {{
                  t("pension.result.yearsUnit", {
                    n: Number(estimate.schedule.min_contribution_years.toFixed(1)),
                  })
                }}
              </div>
            </div>
          </div>
        </div>

        <div :class="milestoneCard" data-testid="pension-milestone-account">
          <div :class="stageTitle">{{ t("pension.overview.milestoneAccountLabel") }}</div>
          <div :class="milestoneFlow">
            <div :class="milestoneColumn">
              <NText depth="3" :class="kpiSub">{{ t("pension.overview.milestoneCurrent") }}</NText>
              <div :class="milestoneValue">
                {{ formatAmount(estimate.current_personal_account_cents, cnyCurrency) }}
              </div>
            </div>
            <span :class="milestoneArrow">→</span>
            <div :class="milestoneColumn">
              <NText depth="3" :class="kpiSub">
                {{ t("pension.overview.milestoneAtRetirement") }}
              </NText>
              <div :class="milestoneValue">
                {{ formatAmount(estimate.projected_personal_account_cents, cnyCurrency) }}
              </div>
            </div>
          </div>
        </div>

        <div
          v-if="estimate.personal_savings_enabled"
          :class="milestoneCard"
          data-testid="pension-projected-savings"
        >
          <div :class="stageTitle">{{ t("pension.overview.milestoneSavingsLabel") }}</div>
          <div :class="milestoneFlow">
            <div :class="milestoneColumn">
              <NText depth="3" :class="kpiSub">{{ t("pension.overview.milestoneCurrent") }}</NText>
              <div :class="milestoneValue">
                {{ formatAmount(estimate.current_personal_savings_cents, cnyCurrency) }}
              </div>
            </div>
            <span :class="milestoneArrow">→</span>
            <div :class="milestoneColumn">
              <NText depth="3" :class="kpiSub">
                {{ t("pension.overview.milestoneAtRetirement") }}
              </NText>
              <div :class="milestoneValue">
                {{ formatAmount(estimate.projected_personal_savings_cents, cnyCurrency) }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </NCard>

    <NCollapse data-testid="pension-details-collapse">
      <NCollapseItem :title="t('pension.overview.detailsCollapseTitle')" name="details">
        <NSpace vertical :size="10">
          <div :class="metricRow">
            <span style="display: inline-flex; align-items: center; gap: 4px">
              <NText depth="2">{{ t("pension.result.combinedIndex") }}</NText>
              <InfoTip
                :text="t('pension.result.combinedIndexTip')"
                :aria-label="
                  t('pension.form.tipAria', { concept: t('pension.result.combinedIndex') })
                "
                test-id="pension-combined-index"
              />
            </span>
            <NText>{{ estimate.combined_avg_index.toFixed(2) }}</NText>
          </div>
          <div :class="metricRow">
            <span style="display: inline-flex; align-items: center; gap: 4px">
              <NText depth="2">{{ t("pension.result.divisorMonths") }}</NText>
              <InfoTip
                :text="t('pension.result.divisorMonthsTip')"
                :aria-label="
                  t('pension.form.tipAria', { concept: t('pension.result.divisorMonths') })
                "
                test-id="pension-divisor"
              />
            </span>
            <NText>{{
              t("pension.result.monthsUnit", { n: estimate.schedule.divisor_months })
            }}</NText>
          </div>
          <div :class="metricRow">
            <NText depth="2">{{ t("pension.result.projectedWage") }}</NText>
            <NText>{{ formatAmount(estimate.projected_local_avg_wage_cents, cnyCurrency) }}</NText>
          </div>
          <div
            v-if="estimate.flexible_employment_monthly_cents_at_switch !== null"
            :class="metricRow"
          >
            <NText depth="2">{{ t("pension.result.flexibleMonthlyAtSwitch") }}</NText>
            <NText>{{
              formatAmount(estimate.flexible_employment_monthly_cents_at_switch, cnyCurrency)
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

          <template v-if="profile">
            <div :class="metricRow">
              <NText depth="2">{{ t("pension.overview.profileSummaryContinue") }}</NText>
              <NText>{{ futurePathSummaryText(profile) }}</NText>
            </div>
            <div :class="metricRow">
              <NText depth="2">{{ t("pension.overview.profileSummarySavingsSource") }}</NText>
              <NText>{{ savingsSourceLabel }}</NText>
            </div>
            <div :class="metricRow">
              <NText depth="2">{{ t("pension.overview.profileSummaryAssumptions") }}</NText>
              <NText>
                {{
                  t("pension.overview.profileSummaryAssumptionsValue", {
                    wage: Number((profile.wage_growth_rate * 100).toFixed(2)),
                    inflation: Number((profile.inflation_rate * 100).toFixed(2)),
                    life: profile.life_expectancy_age,
                  })
                }}
              </NText>
            </div>
          </template>
        </NSpace>
      </NCollapseItem>
    </NCollapse>

    <div :class="noticeText">
      <div>{{ t("pension.disclaimer") }}</div>
      <div>{{ t("pension.netWorthIsolation") }}</div>
    </div>
  </NSpace>
</template>

<script setup lang="ts">
import { computed, h } from "vue";
import { NAlert, NCard, NSpace, NTag, NText } from "naive-ui";
import { t } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import type { Currency, PensionEstimate } from "@ledger/types";
import PensionIncompleteHint, { type PensionMissingField } from "./PensionIncompleteHint.vue";
import { formatAgeText, formatPctRate, tierLabel, tierTagType } from "./pensionFormat";
import { metricRow, noticeText, rightColumnSticky, wizardMobilePreviewBar } from "./pension.css";

const props = defineProps<{
  estimate: PensionEstimate | null;
  estimateError: string | null;
  cnyCurrency: Currency | undefined;
  isMobile: boolean;
  incompleteMissing: PensionMissingField[];
}>();

const emit = defineEmits<{
  go: [step: 1 | 2 | 3];
}>();

const nominalText = computed(() =>
  props.estimate ? formatAmount(props.estimate.total_monthly_nominal_cents, props.cnyCurrency) : "",
);

const pvText = computed(() =>
  props.estimate ? formatAmount(props.estimate.total_monthly_pv_cents, props.cnyCurrency) : "",
);

const effectiveRetirementText = computed(() => {
  const est = props.estimate;
  if (!est) return "";
  return t("pension.result.effectiveRetirementValue", {
    ym: est.schedule.effective_retirement_year_month,
    age: formatAgeText(est.schedule.effective_age_years, est.schedule.effective_age_months),
  });
});

const coverageInfo = computed(() => {
  const est = props.estimate;
  if (
    !est ||
    est.total_expense_coverage_rate === null ||
    est.total_expense_coverage_tier === null
  ) {
    return null;
  }
  return {
    type: tierTagType(est.total_expense_coverage_tier),
    text: `${formatPctRate(est.total_expense_coverage_rate)} · ${tierLabel(est.total_expense_coverage_tier)}`,
  };
});

const balanceText = computed(() => {
  const est = props.estimate;
  if (!est || est.monthly_surplus_pv_cents === null) return null;
  return est.monthly_surplus_pv_cents >= 0
    ? t("pension.result.gapSurplus", {
        amount: formatAmount(est.monthly_surplus_pv_cents, props.cnyCurrency),
      })
    : t("pension.result.gapShortfall", {
        amount: formatAmount(-est.monthly_surplus_pv_cents, props.cnyCurrency),
      });
});

const IncompleteHint = () =>
  h(PensionIncompleteHint, {
    "data-testid": "pension-incomplete-hint",
    missing: props.incompleteMissing,
    onGo: (step: 1 | 2 | 3) => emit("go", step),
  });
</script>

<template>
  <div v-if="!isMobile" :class="rightColumnSticky" data-testid="pension-wizard-live-preview">
    <NCard :title="t('pension.wizard.livePreviewTitle')" size="small">
      <NSpace vertical :size="12">
        <NAlert v-if="estimateError" type="error" :show-icon="false">
          {{ estimateError }}
        </NAlert>
        <template v-else-if="estimate">
          <div :class="metricRow" data-testid="pension-nominal-hero">
            <NText depth="2">{{ t("pension.result.nominalMonthly") }}</NText>
            <NText strong>{{ nominalText }}</NText>
          </div>
          <div :class="metricRow" data-testid="pension-pv-hero">
            <NText depth="2">{{ t("pension.result.pvMonthly") }}</NText>
            <NText strong>{{ pvText }}</NText>
          </div>
          <NText depth="3" :class="noticeText">
            {{ t("pension.overview.nominalVsPvHint") }}
          </NText>
          <div :class="metricRow">
            <NText depth="2">{{ t("pension.result.effectiveRetirement") }}</NText>
            <NText>{{ effectiveRetirementText }}</NText>
          </div>
          <div v-if="coverageInfo" :class="metricRow">
            <NText depth="2">{{ t("pension.overview.kpiExpenseCoverageRate") }}</NText>
            <NTag size="small" :type="coverageInfo.type" :bordered="false">
              {{ coverageInfo.text }}
            </NTag>
          </div>
          <div v-if="balanceText !== null" :class="metricRow">
            <NText depth="2">{{ t("pension.overview.kpiMonthlyBalance") }}</NText>
            <NText strong>{{ balanceText }}</NText>
          </div>
        </template>
        <IncompleteHint v-else />
      </NSpace>
    </NCard>
  </div>

  <div v-else :class="wizardMobilePreviewBar" data-testid="pension-wizard-mobile-preview">
    <template v-if="estimate">
      <NText depth="2">{{ t("pension.wizard.livePreviewMobileLabel") }}</NText>
      <NText strong>{{ nominalText }}</NText>
      <template v-if="coverageInfo">
        <NText depth="2">{{ t("pension.overview.kpiExpenseCoverageRate") }}</NText>
        <NText strong>{{ coverageInfo.text }}</NText>
      </template>
      <template v-if="balanceText !== null">
        <NText depth="2">{{ t("pension.overview.kpiMonthlyBalance") }}</NText>
        <NText strong>{{ balanceText }}</NText>
      </template>
    </template>
    <IncompleteHint v-else />
  </div>
</template>

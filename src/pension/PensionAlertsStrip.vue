<script setup lang="ts">
import { computed } from "vue";
import { NAlert, NButton, NSpace, NText } from "naive-ui";
import { t } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import { useReferenceStore } from "@/stores/reference";
import type { PensionEstimate } from "@ledger/types";
import {
  formatAgeText,
  formatDurationMonths,
  getArchivedBoundNames,
  getDeletedBoundNames,
} from "./pensionFormat";

const props = withDefaults(
  defineProps<{
    estimate: PensionEstimate;
    showFixActions?: boolean;
    isMobile?: boolean;
  }>(),
  {
    showFixActions: false,
    isMobile: false,
  },
);

const emit = defineEmits<{
  goToStep: [step: 2 | 3];
}>();

const reference = useReferenceStore();
const cnyCurrency = computed(() => reference.getCurrency("CNY"));

const archivedBoundNames = computed(() =>
  props.estimate.personal_savings_enabled && props.estimate.personal_savings_source === "bound"
    ? getArchivedBoundNames(props.estimate)
    : [],
);

const deletedBoundNames = computed(() =>
  props.estimate.personal_savings_enabled && props.estimate.personal_savings_source === "bound"
    ? getDeletedBoundNames(props.estimate)
    : [],
);

const hasUnpricedHoldings = computed(
  () =>
    props.estimate.personal_savings_enabled &&
    props.estimate.personal_savings_source !== "manual" &&
    props.estimate.unpriced_holdings_count > 0,
);

const hasActionAlert = computed(
  () =>
    props.estimate.life_expectancy_not_greater_than_retirement ||
    deletedBoundNames.value.length > 0 ||
    hasUnpricedHoldings.value,
);

const hasInfoAlert = computed(
  () =>
    props.estimate.insufficient_contribution_years ||
    props.estimate.already_retired ||
    archivedBoundNames.value.length > 0,
);

const hasAnyAlert = computed(() => hasActionAlert.value || hasInfoAlert.value);
</script>

<template>
  <NSpace v-if="hasAnyAlert" vertical :size="10" data-testid="pension-alerts-strip">
    <NSpace v-if="hasActionAlert" vertical :size="8" data-testid="pension-alerts-needs-action">
      <NText strong>{{ t("pension.result.alertsNeedAction") }}</NText>
      <NAlert
        v-if="estimate.life_expectancy_not_greater_than_retirement"
        type="warning"
        :title="t('pension.result.lifeExpectancyAlertTitle')"
        data-testid="pension-life-expectancy-alert"
      >
        <NSpace vertical :size="8">
          <NText>
            {{
              t("pension.result.lifeExpectancyAlertBody", {
                lifeExpectancy: estimate.life_expectancy_age,
              })
            }}
          </NText>
          <div v-if="showFixActions">
            <NButton
              size="small"
              :class="isMobile ? 'touch-hit-area' : undefined"
              data-testid="pension-fix-life-expectancy"
              @click="emit('goToStep', 3)"
            >
              {{ t("pension.actions.fixInSetup") }}
            </NButton>
          </div>
        </NSpace>
      </NAlert>
      <NAlert
        v-if="deletedBoundNames.length > 0"
        type="error"
        :title="t('pension.form.boundDeletedAlertTitle')"
        data-testid="pension-bound-deleted-alert"
      >
        <NSpace vertical :size="8">
          <NText>
            {{
              t("pension.form.boundDeletedAlertBody", {
                names: deletedBoundNames.join("、"),
              })
            }}
          </NText>
          <div v-if="showFixActions">
            <NButton
              size="small"
              type="error"
              ghost
              :class="isMobile ? 'touch-hit-area' : undefined"
              data-testid="pension-fix-deleted-bindings"
              @click="emit('goToStep', 2)"
            >
              {{ t("pension.actions.fixInSetup") }}
            </NButton>
          </div>
        </NSpace>
      </NAlert>
      <NAlert
        v-if="hasUnpricedHoldings"
        type="warning"
        data-testid="pension-unpriced-holdings-alert"
      >
        <NSpace align="center" justify="space-between" :size="8">
          <NText>
            {{
              t("pension.form.unpricedHoldingsHint", {
                count: estimate.unpriced_holdings_count,
              })
            }}
          </NText>
          <NButton
            v-if="showFixActions"
            size="small"
            :class="isMobile ? 'touch-hit-area' : undefined"
            data-testid="pension-fix-unpriced-holdings"
            @click="emit('goToStep', 2)"
          >
            {{ t("pension.actions.fixInSetup") }}
          </NButton>
        </NSpace>
      </NAlert>
    </NSpace>
    <NSpace v-if="hasInfoAlert" vertical :size="8" data-testid="pension-alerts-info-only">
      <NText strong>{{ t("pension.result.alertsInfoOnly") }}</NText>
      <NAlert
        v-if="estimate.insufficient_contribution_years"
        type="warning"
        :title="t('pension.result.shortfallTitle')"
        data-testid="pension-shortfall-alert"
      >
        <NSpace v-if="estimate.delayed_fulfillment" vertical :size="4">
          <NText>{{
            t("pension.result.shortfallLineNeed", {
              shortfall: formatDurationMonths(estimate.shortfall_months),
            })
          }}</NText>
          <NText>{{
            t("pension.result.shortfallLineDelay", {
              ym: estimate.delayed_fulfillment.delayed_retirement_year_month,
              age: formatAgeText(
                estimate.delayed_fulfillment.delayed_retirement_age_years,
                estimate.delayed_fulfillment.delayed_retirement_age_months,
              ),
              divisor: estimate.delayed_fulfillment.divisor_months,
            })
          }}</NText>
          <NText data-testid="pension-shortfall-nominal-line">{{
            t("pension.result.shortfallNominalLine", {
              nominal: formatAmount(
                estimate.delayed_fulfillment.basic_pension_nominal_cents,
                cnyCurrency,
              ),
            })
          }}</NText>
          <NText data-testid="pension-shortfall-pv-line">{{
            t("pension.result.shortfallPvLine", {
              pv: formatAmount(estimate.delayed_fulfillment.basic_pension_pv_cents, cnyCurrency),
            })
          }}</NText>
          <NText depth="3">{{ t("pension.result.shortfallLineNote") }}</NText>
        </NSpace>
        <NText v-else>{{
          t("pension.result.shortfallLineNeedStandalone", {
            shortfall: formatDurationMonths(estimate.shortfall_months),
          })
        }}</NText>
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
        v-if="archivedBoundNames.length > 0"
        type="info"
        :show-icon="false"
        data-testid="pension-bound-archived-hint"
      >
        {{
          t("pension.form.boundArchivedHint", {
            names: archivedBoundNames.join("、"),
          })
        }}
      </NAlert>
    </NSpace>
  </NSpace>
</template>

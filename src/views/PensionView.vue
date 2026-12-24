<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from "vue";
import { useRouter } from "vue-router";
import { NAlert, NButton, NIcon, NSpace, NSpin, NTag, NText } from "naive-ui";
import {
  BusinessOutline,
  CalculatorOutline,
  CheckmarkCircleOutline,
  DocumentTextOutline,
  ListOutline,
  SparklesOutline,
  TimeOutline,
  WalletOutline,
} from "@vicons/ionicons5";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { createLatestWins } from "@ledger/latest-wins";
import { useLoadable } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { useWindowTier } from "@ledger/window-tier";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import PensionAlertsStrip from "@/pension/PensionAlertsStrip.vue";
import PensionMethodologyModal from "@/pension/PensionMethodologyModal.vue";
import PensionResultVisuals from "@/pension/PensionResultVisuals.vue";
import { profileToInput } from "@/pension/pensionFormat";
import { hasUnfinishedConfig } from "@/pension/unfinishedConfig";
import type { PensionEstimate, PensionProfile } from "@ledger/types";
import {
  capabilityTagRow,
  emptyActions,
  emptyCard,
  emptyCardsDesktop,
  emptyCardsMobile,
  emptyCardTitle,
  emptyFooterNote,
  emptyGuideContainer,
  emptyHero,
  emptyItemHint,
  emptyItemList,
  emptyItemRow,
  emptyItemText,
  emptySubtitle,
  emptyTitle,
  headerBar,
  headerSpacer,
  noticeText,
  pageContainer,
} from "@/pension/pension.css";

const router = useRouter();
const windowTier = useWindowTier();
const featureToggles = useFeatureToggleStore();
const isMobileTier = computed(() => windowTier.value === "mobile");
const showSavingsGoalShortcut = computed(() => !featureToggles.isFeatureClosed("savingsGoals"));

const savedProfile = ref<PensionProfile | null>(null);
const estimate = ref<PensionEstimate | null>(null);
const estimateError = ref<string | null>(null);
const methodologyModalOpen = ref(false);

const loadRunner = useLoadable(() => api.getPensionProfile());
const estimateWins = createLatestWins();

const savedProfileInput = computed(() =>
  savedProfile.value ? profileToInput(savedProfile.value) : null,
);

const hasLedgerReference = ref(false);
const hasUnfinishedSavedConfig = ref(false);

const capabilityTags = computed(() => [
  t("pension.empty.capabilities.basicPension"),
  t("pension.empty.capabilities.personalSavings"),
  t("pension.empty.capabilities.coverageGap"),
]);

const prepareItems = computed(() => [
  {
    title: t("pension.empty.prepare.contributedMonths"),
    hint: t("pension.empty.prepare.contributedMonthsHint"),
    required: true,
    icon: DocumentTextOutline,
  },
  {
    title: t("pension.empty.prepare.personalAccountBalance"),
    hint: "",
    required: true,
    icon: WalletOutline,
  },
  {
    title: t("pension.empty.prepare.historicalAvgIndex"),
    hint: t("pension.empty.prepare.historicalAvgIndexHint"),
    required: false,
    icon: ListOutline,
  },
]);

const autoItems = computed(() => [
  {
    key: "cityWage",
    text: t("pension.empty.auto.cityWage"),
    icon: BusinessOutline,
  },
  {
    key: "contributionBase",
    text: t("pension.empty.auto.contributionBase"),
    icon: CalculatorOutline,
  },
  {
    key: "ledgerPrefill",
    text: t("pension.empty.auto.ledgerPrefill"),
    icon: CheckmarkCircleOutline,
  },
  {
    key: "delayedRetirement",
    text: t("pension.empty.auto.delayedRetirement"),
    icon: TimeOutline,
  },
]);

async function loadOverview() {
  const snapshot = await loadRunner.run();
  if (loadRunner.error.value !== null || snapshot === null) return;
  hasLedgerReference.value =
    snapshot.recent_monthly_income_reference_cents > 0 ||
    snapshot.recent_monthly_expense_reference_cents > 0;
  const profile = snapshot.profile;
  savedProfile.value = profile;
  hasUnfinishedSavedConfig.value = profile === null && hasUnfinishedConfig();
  if (profile === null) {
    estimate.value = null;
    estimateError.value = null;
    return;
  }
  const token = estimateWins.begin();
  try {
    const res = await api.estimatePension(profileToInput(profile));
    if (token.isStale()) return;
    estimate.value = res;
    estimateError.value = null;
  } catch (e) {
    if (token.isStale()) return;
    estimateError.value = errorMessage(e);
  }
}

function goToSetup(step?: 1 | 2 | 3 | 4) {
  if (step !== undefined) {
    void router.push({ name: "pensionSetup", query: { step: String(step) } });
    return;
  }
  void router.push({ name: "pensionSetup" });
}

function goToCreateSavingsGoal() {
  if (!showSavingsGoalShortcut.value) return;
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

onMounted(() => {
  void loadOverview();
});

onScopeDispose(() => {
  estimateWins.invalidate();
});
</script>

<template>
  <div :class="pageContainer">
    <NSpin :show="loadRunner.loading.value && savedProfile === null && estimate === null">
      <div v-if="loadRunner.error.value && savedProfile === null" data-testid="pension-load-error">
        <NAlert type="warning" :bordered="false">
          <NSpace align="center" :size="8">
            <span>{{ loadRunner.error.value }}</span>
            <NButton
              size="tiny"
              quaternary
              type="warning"
              data-testid="pension-retry"
              @click="loadOverview"
            >
              {{ t("common.retry") }}
            </NButton>
          </NSpace>
        </NAlert>
      </div>
      <div
        v-else-if="savedProfile === null && !loadRunner.loading.value"
        :class="emptyGuideContainer"
        data-testid="pension-empty-guide"
      >
        <div :class="emptyHero">
          <div :class="emptyTitle">
            <NIcon :size="24"><SparklesOutline /></NIcon>
            <span>{{ t("pension.empty.title") }}</span>
          </div>
          <div :class="emptySubtitle">{{ t("pension.empty.subtitle") }}</div>
          <div :class="capabilityTagRow">
            <NTag v-for="tag in capabilityTags" :key="tag" size="small" :bordered="false">
              {{ tag }}
            </NTag>
          </div>
        </div>

        <div :class="isMobileTier ? emptyCardsMobile : emptyCardsDesktop">
          <div :class="emptyCard" data-testid="pension-empty-prepare">
            <div :class="emptyCardTitle">{{ t("pension.empty.prepareTitle") }}</div>
            <ul :class="emptyItemList">
              <li v-for="item in prepareItems" :key="item.title" :class="emptyItemRow">
                <NIcon :size="18"><component :is="item.icon" /></NIcon>
                <div :class="emptyItemText">
                  <NText strong>{{ item.title }}</NText>
                  <span v-if="item.hint" :class="emptyItemHint">{{ item.hint }}</span>
                </div>
                <NTag size="small" :bordered="false" :type="item.required ? 'info' : 'default'">
                  {{
                    item.required
                      ? t("pension.empty.prepareRequired")
                      : t("pension.empty.prepareOptional")
                  }}
                </NTag>
              </li>
            </ul>
            <NText depth="3">{{ t("pension.empty.whereToCheck") }}</NText>
            <div :class="noticeText">{{ t("pension.empty.estimateTip") }}</div>
          </div>

          <div :class="emptyCard" data-testid="pension-empty-auto">
            <div :class="emptyCardTitle">{{ t("pension.empty.autoTitle") }}</div>
            <ul :class="emptyItemList">
              <li v-for="item in autoItems" :key="item.key" :class="emptyItemRow">
                <NIcon :size="18"><component :is="item.icon" /></NIcon>
                <div :class="emptyItemText">
                  <NText>{{ item.text }}</NText>
                </div>
                <NTag
                  v-if="item.key === 'ledgerPrefill' && hasLedgerReference"
                  type="success"
                  size="small"
                  :bordered="false"
                  data-testid="pension-empty-ledger-prefill-tag"
                >
                  {{ t("pension.empty.auto.ledgerPrefillReady") }}
                </NTag>
              </li>
            </ul>
          </div>
        </div>

        <div :class="emptyActions">
          <NButton
            type="primary"
            :class="isMobileTier ? 'touch-hit-area' : undefined"
            :data-testid="hasUnfinishedSavedConfig ? 'pension-resume-setup' : 'pension-start-setup'"
            @click="goToSetup()"
          >
            {{
              hasUnfinishedSavedConfig
                ? t("pension.empty.resumeButton")
                : t("pension.empty.startButton")
            }}
          </NButton>
          <NButton
            :class="isMobileTier ? 'touch-hit-area' : undefined"
            data-testid="pension-empty-methodology-btn"
            @click="methodologyModalOpen = true"
          >
            {{ t("pension.actions.howItWorks") }}
          </NButton>
        </div>

        <div :class="emptyFooterNote" data-testid="pension-empty-footer-note">
          <NText depth="3">{{ t("pension.disclaimer") }}</NText>
          <NText depth="3">{{ t("pension.netWorthIsolation") }}</NText>
        </div>
      </div>

      <NSpace v-else-if="savedProfile !== null" vertical :size="16" data-testid="pension-overview">
        <div :class="headerBar">
          <NSpace :class="headerSpacer" :size="8">
            <NButton
              :class="isMobileTier ? 'touch-hit-area' : undefined"
              data-testid="pension-methodology-btn"
              @click="methodologyModalOpen = true"
            >
              {{ t("pension.actions.howItWorks") }}
            </NButton>
            <NButton
              type="primary"
              :class="isMobileTier ? 'touch-hit-area' : undefined"
              data-testid="pension-edit-config"
              @click="goToSetup()"
            >
              {{ t("pension.actions.editConfig") }}
            </NButton>
          </NSpace>
        </div>

        <NAlert v-if="estimateError" type="error" :show-icon="false">
          {{ estimateError }}
        </NAlert>

        <template v-if="estimate">
          <PensionAlertsStrip
            :estimate="estimate"
            show-fix-actions
            :is-mobile="isMobileTier"
            @go-to-step="(step) => goToSetup(step)"
          />

          <PensionResultVisuals
            :estimate="estimate"
            :profile="savedProfileInput"
            :is-mobile="isMobileTier"
            :allow-goal-action="showSavingsGoalShortcut"
            allow-step-shortcuts
            @go-to-step="(step) => goToSetup(step)"
            @go-to-savings-goal="goToCreateSavingsGoal"
          />
        </template>
      </NSpace>
    </NSpin>

    <PensionMethodologyModal v-model:show="methodologyModalOpen" />
  </div>
</template>

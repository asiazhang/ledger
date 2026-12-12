<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from "vue";
import { useRouter } from "vue-router";
import { NAlert, NButton, NCard, NSpace, NSpin, NText } from "naive-ui";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { createLatestWins } from "@ledger/latest-wins";
import { useLoadable } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { useWindowTier } from "@ledger/window-tier";
import PensionAlertsStrip from "@/pension/PensionAlertsStrip.vue";
import PensionMethodologyModal from "@/pension/PensionMethodologyModal.vue";
import PensionResultVisuals from "@/pension/PensionResultVisuals.vue";
import { profileToInput } from "@/pension/pensionFormat";
import type { PensionEstimate, PensionProfile } from "@ledger/types";
import { checklistList, headerBar, headerSpacer, pageContainer } from "@/pension/pension.css";

const router = useRouter();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const savedProfile = ref<PensionProfile | null>(null);
const estimate = ref<PensionEstimate | null>(null);
const estimateError = ref<string | null>(null);
const methodologyModalOpen = ref(false);

const loadRunner = useLoadable(() => api.getPensionProfile());
const estimateWins = createLatestWins();

const savedProfileInput = computed(() =>
  savedProfile.value ? profileToInput(savedProfile.value) : null,
);

const checklistItems = computed(() => [
  t("pension.empty.checklist.birthYearMonth"),
  t("pension.empty.checklist.category"),
  t("pension.empty.checklist.contributedMonths"),
  t("pension.empty.checklist.historicalAvgIndex"),
  t("pension.empty.checklist.personalAccountBalance"),
  t("pension.empty.checklist.currentContributionBase"),
  t("pension.empty.checklist.localAvgWage"),
]);

async function loadOverview() {
  const snapshot = await loadRunner.run();
  if (loadRunner.error.value !== null || snapshot === null) return;
  const profile = snapshot.profile;
  savedProfile.value = profile;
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
      <NCard
        v-if="savedProfile === null && !loadRunner.loading.value"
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
              @click="goToSetup()"
            >
              {{ t("pension.empty.startButton") }}
            </NButton>
          </div>
        </NSpace>
      </NCard>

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
            allow-goal-action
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

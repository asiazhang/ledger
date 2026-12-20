<script setup lang="ts">
import { computed } from "vue";
import { NButton, NSpace, NText } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { t } from "@ledger/i18n";
import { useWindowTier } from "@ledger/window-tier";
import { guideBlock, guideBlockTitle, guideList } from "./savingsGoal.css";

defineProps<{
  show: boolean;
  showScheduledShortcut: boolean;
}>();

const emit = defineEmits<{
  "update:show": [value: boolean];
  goToTransactions: [];
  goToScheduledTransfers: [];
}>();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const ruleItems = computed(() => [
  t("savingsGoals.guide.rulesItems.projection"),
  t("savingsGoals.guide.rulesItems.achieved"),
  t("savingsGoals.guide.rulesItems.archiveAndDelete"),
  t("savingsGoals.guide.rulesItems.accountGuard"),
]);

function close() {
  emit("update:show", false);
}

function handleGoToTransactions() {
  close();
  emit("goToTransactions");
}

function handleGoToScheduledTransfers() {
  close();
  emit("goToScheduledTransfers");
}
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :title="t('savingsGoals.guide.title')"
    card-size="lg"
    data-testid="savings-goal-guide-modal"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NSpace vertical :size="12">
      <div :class="guideBlock">
        <div :class="guideBlockTitle">{{ t("savingsGoals.guide.accountTitle") }}</div>
        <NText depth="2">{{ t("savingsGoals.guide.accountBody") }}</NText>
        <NText depth="3">{{ t("savingsGoals.guide.accountRealityNote") }}</NText>
      </div>

      <div :class="guideBlock">
        <div :class="guideBlockTitle">{{ t("savingsGoals.guide.depositTitle") }}</div>
        <ul :class="guideList">
          <li>
            <NText depth="2">{{ t("savingsGoals.guide.depositIn") }}</NText>
          </li>
          <li>
            <NText depth="2">{{ t("savingsGoals.guide.depositOut") }}</NText>
          </li>
          <li>
            <NText depth="2">{{ t("savingsGoals.guide.depositAdjust") }}</NText>
          </li>
        </ul>
      </div>

      <div :class="guideBlock">
        <div :class="guideBlockTitle">{{ t("savingsGoals.guide.paceTitle") }}</div>
        <ul :class="guideList">
          <li>
            <NText depth="2">{{ t("savingsGoals.guide.pacePlan") }}</NText>
          </li>
          <li>
            <NText depth="2">{{ t("savingsGoals.guide.paceManual") }}</NText>
          </li>
        </ul>
      </div>

      <div :class="guideBlock">
        <div :class="guideBlockTitle">{{ t("savingsGoals.guide.rulesTitle") }}</div>
        <ul :class="guideList">
          <li v-for="item in ruleItems" :key="item">
            <NText depth="2">{{ item }}</NText>
          </li>
        </ul>
      </div>
    </NSpace>

    <template #footer>
      <NSpace justify="end" :wrap="true">
        <NButton
          :class="isMobileTier ? 'touch-hit-area' : undefined"
          data-testid="savings-goal-guide-go-transactions"
          @click="handleGoToTransactions"
        >
          {{ t("savingsGoals.actions.goToTransactions") }}
        </NButton>
        <NButton
          v-if="showScheduledShortcut"
          :class="isMobileTier ? 'touch-hit-area' : undefined"
          data-testid="savings-goal-guide-go-scheduled"
          @click="handleGoToScheduledTransfers"
        >
          {{ t("savingsGoals.actions.goToScheduledTransfers") }}
        </NButton>
        <NButton
          type="primary"
          :class="isMobileTier ? 'touch-hit-area' : undefined"
          data-testid="savings-goal-guide-close"
          @click="close"
        >
          {{ t("savingsGoals.actions.close") }}
        </NButton>
      </NSpace>
    </template>
  </AppModal>
</template>

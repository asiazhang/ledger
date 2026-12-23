<script setup lang="ts">
import { computed } from "vue";
import { NButton, NSpace, NText } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { t } from "@ledger/i18n";
import { useWindowTier } from "@ledger/window-tier";
import { checklistList, stageBlock, stageTitle } from "./loan-guide.css";

defineProps<{ show: boolean }>();
const emit = defineEmits<{ "update:show": [value: boolean] }>();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const modeItems = computed(() => [
  t("loans.methodology.modes.bind"),
  t("loans.methodology.modes.midStream"),
  t("loans.methodology.modes.newLoan"),
]);

const ruleItems = computed(() => [
  t("loans.methodology.rules.order"),
  t("loans.methodology.rules.adjust"),
  t("loans.methodology.rules.recalc"),
  t("loans.methodology.rules.reconcile"),
]);

const boundaryItems = computed(() => [
  t("loans.methodology.boundaries.noPenalty"),
  t("loans.methodology.boundaries.noDayCount"),
  t("loans.methodology.boundaries.noParent"),
  t("loans.methodology.boundaries.softDelete"),
]);
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :title="t('loans.methodology.title')"
    card-size="lg"
    data-testid="loan-methodology-modal"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NSpace vertical :size="12">
      <div :class="stageBlock">
        <div :class="stageTitle">{{ t("loans.methodology.natureTitle") }}</div>
        <NText depth="2">{{ t("loans.methodology.natureBody") }}</NText>
      </div>

      <div :class="stageBlock">
        <div :class="stageTitle">{{ t("loans.methodology.modesTitle") }}</div>
        <ul :class="checklistList">
          <li v-for="item in modeItems" :key="item">
            <NText depth="2">{{ item }}</NText>
          </li>
        </ul>
      </div>

      <div :class="stageBlock">
        <div :class="stageTitle">{{ t("loans.methodology.rulesTitle") }}</div>
        <ul :class="checklistList">
          <li v-for="item in ruleItems" :key="item">
            <NText depth="2">{{ item }}</NText>
          </li>
        </ul>
      </div>

      <div :class="stageBlock" data-testid="loan-methodology-boundaries">
        <div :class="stageTitle">{{ t("loans.methodology.boundariesTitle") }}</div>
        <ul :class="checklistList">
          <li v-for="item in boundaryItems" :key="item">
            <NText depth="2">{{ item }}</NText>
          </li>
        </ul>
      </div>
    </NSpace>

    <template #footer>
      <NSpace justify="end">
        <NButton
          :class="isMobileTier ? 'touch-hit-area' : undefined"
          data-testid="loan-methodology-close"
          @click="emit('update:show', false)"
        >
          {{ t("loans.actions.close") }}
        </NButton>
      </NSpace>
    </template>
  </AppModal>
</template>

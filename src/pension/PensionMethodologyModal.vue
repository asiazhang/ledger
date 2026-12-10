<script setup lang="ts">
import { computed } from "vue";
import { NButton, NSpace, NText } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { t } from "@ledger/i18n";
import { useWindowTier } from "@ledger/window-tier";
import { checklistList, stageBlock, stageTitle } from "./pension.css";

defineProps<{ show: boolean }>();
const emit = defineEmits<{ "update:show": [value: boolean] }>();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const unsupportedItems = computed(() => [
  t("pension.methodology.unsupportedItems.enterpriseAnnuity"),
  t("pension.methodology.unsupportedItems.residentPension"),
  t("pension.methodology.unsupportedItems.transitionalPension"),
  t("pension.methodology.unsupportedItems.monteCarlo"),
]);
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :title="t('pension.methodology.title')"
    card-size="lg"
    data-testid="pension-methodology-modal"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NSpace vertical :size="12">
      <div :class="stageBlock">
        <div :class="stageTitle">{{ t("pension.methodology.natureTitle") }}</div>
        <NText depth="2">{{ t("pension.methodology.natureBody") }}</NText>
      </div>

      <div :class="stageBlock">
        <div :class="stageTitle">{{ t("pension.methodology.formulaTitle") }}</div>
        <NText depth="2">{{ t("pension.methodology.formulaBasic") }}</NText>
        <NText depth="2">{{ t("pension.methodology.formulaSavings") }}</NText>
        <NText depth="2">{{ t("pension.methodology.formulaPv") }}</NText>
      </div>

      <div :class="stageBlock" data-testid="pension-methodology-unsupported">
        <div :class="stageTitle">{{ t("pension.methodology.unsupportedTitle") }}</div>
        <ul :class="checklistList">
          <li v-for="item in unsupportedItems" :key="item">
            <NText depth="2">{{ item }}</NText>
          </li>
        </ul>
      </div>
    </NSpace>

    <template #footer>
      <NSpace justify="end">
        <NButton
          :class="isMobileTier ? 'touch-hit-area' : undefined"
          data-testid="pension-methodology-close"
          @click="emit('update:show', false)"
        >
          {{ t("pension.actions.close") }}
        </NButton>
      </NSpace>
    </template>
  </AppModal>
</template>

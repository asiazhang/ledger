<script setup lang="ts">
import { computed } from "vue";
import { NCard, NSpace, NText } from "naive-ui";
import { t } from "@ledger/i18n";
import { viewLabel } from "@ledger/i18n/view-label";
import { useInputMode } from "@/composables/useInputMode";
import { deriveViewShortcuts, shortcutHint } from "@/composables/useViewShortcuts";
import { CREATE_KIND_KEYS } from "@/composables/useCreateShortcuts";
import { PAGINATION_KEYS } from "@/composables/usePaginationShortcuts";
import { PERIOD_STEP_KEYS } from "@/composables/useTimePeriodShortcuts";
import { useSidebarOrderStore } from "@/stores/sidebar-order";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import type { TransactionPageCreateKind } from "@ledger/types";

interface ShortcutRow {
  label: string;
  hint: string;
}

const inputMode = useInputMode();
const sidebarOrder = useSidebarOrderStore();
const featureToggles = useFeatureToggleStore();

const viewRows = computed<ShortcutRow[]>(() =>
  deriveViewShortcuts(sidebarOrder.sidebarGroupOrders, featureToggles.closedFeatures).map(
    (shortcut) => ({
      label: viewLabel(shortcut.name),
      hint: shortcut.key !== null ? shortcutHint(shortcut.key) : t("settings.shortcuts.noKey"),
    }),
  ),
);

const createRows = computed<ShortcutRow[]>(() =>
  (Object.entries(CREATE_KIND_KEYS) as [TransactionPageCreateKind, string][]).map(
    ([kind, key]) => ({ label: t(`transactions.kind.${kind}`), hint: key }),
  ),
);

const paginationRows = computed<ShortcutRow[]>(() => [
  { label: t("settings.shortcuts.prev"), hint: PAGINATION_KEYS.prev },
  { label: t("settings.shortcuts.next"), hint: PAGINATION_KEYS.next },
]);

const periodRows = computed<ShortcutRow[]>(() => [
  { label: t("settings.shortcuts.prev"), hint: PERIOD_STEP_KEYS.prev },
  { label: t("settings.shortcuts.next"), hint: PERIOD_STEP_KEYS.next },
]);
</script>

<template>
  <NCard v-if="inputMode === 'pointer'" :title="t('settings.shortcuts.title')" size="small">
    <NSpace vertical :size="12">
      <NText depth="3">{{ t("settings.shortcuts.hint") }}</NText>

      <NSpace vertical :size="4">
        <NText strong>{{ t("settings.shortcuts.viewsTitle") }}</NText>
        <div
          v-for="row in viewRows"
          :key="row.label"
          style="display: flex; justify-content: space-between; gap: 12px"
          data-testid="shortcut-view-row"
        >
          <NText>{{ row.label }}</NText>
          <NText depth="3">{{ row.hint }}</NText>
        </div>
      </NSpace>

      <NSpace vertical :size="4">
        <NText strong>{{ t("settings.shortcuts.createTitle") }}</NText>
        <div
          v-for="row in createRows"
          :key="row.label"
          style="display: flex; justify-content: space-between; gap: 12px"
          data-testid="shortcut-create-row"
        >
          <NText>{{ row.label }}</NText>
          <NText depth="3">{{ row.hint }}</NText>
        </div>
      </NSpace>

      <NSpace vertical :size="4">
        <NText strong>{{ t("settings.shortcuts.paginationTitle") }}</NText>
        <div
          v-for="row in paginationRows"
          :key="row.label"
          style="display: flex; justify-content: space-between; gap: 12px"
          data-testid="shortcut-pagination-row"
        >
          <NText>{{ row.label }}</NText>
          <NText depth="3">{{ row.hint }}</NText>
        </div>
      </NSpace>

      <NSpace vertical :size="4">
        <NText strong>{{ t("settings.shortcuts.periodTitle") }}</NText>
        <div
          v-for="row in periodRows"
          :key="row.label"
          style="display: flex; justify-content: space-between; gap: 12px"
          data-testid="shortcut-period-row"
        >
          <NText>{{ row.label }}</NText>
          <NText depth="3">{{ row.hint }}</NText>
        </div>
      </NSpace>
    </NSpace>
  </NCard>
</template>

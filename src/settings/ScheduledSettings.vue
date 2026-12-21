<script setup lang="ts">
import { NCard, NSpace, NSwitch, NText } from "naive-ui";
import { useAppStore } from "@/stores/app";
import { SCHEDULED_SWITCH_ROW_CLASS } from "@/settings/ScheduledSettings.css.ts";
import { t } from "@ledger/i18n";

const store = useAppStore();

function onRowClick(event: MouseEvent) {
  if ((event.target as HTMLElement).closest(".n-switch")) return;
  store.setAutoExecutionEnabled(!store.autoExecutionEnabled);
}
</script>

<template>
  <NSpace vertical :size="16">
    <NCard :title="t('settings.scheduled.title')" size="small">
      <NSpace vertical :size="12">
        <label
          :class="SCHEDULED_SWITCH_ROW_CLASS"
          data-testid="scheduled-switch-row"
          @click="onRowClick"
        >
          <NSwitch
            :value="store.autoExecutionEnabled"
            :aria-label="t('settings.scheduled.switchLabel')"
            @update:value="store.setAutoExecutionEnabled"
          />
          <NText>{{ t("settings.scheduled.switchLabel") }}</NText>
        </label>
        <NText depth="3">
          {{ t("settings.scheduled.body1") }}
        </NText>
        <NText depth="3">
          {{ t("settings.scheduled.body2") }}
        </NText>
      </NSpace>
    </NCard>
  </NSpace>
</template>

<script setup lang="ts">
import { NButton, NSpace } from "naive-ui";
import { t } from "@ledger/i18n";

const emit = defineEmits<{ select: [timestamp: number] }>();

function dayStart(daysAgo: number): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d.getTime();
}
</script>

<template>
  <NSpace :size="4" align="center" style="margin-left: 8px">
    <NButton
      size="tiny"
      quaternary
      data-testid="date-chip-today"
      @click="emit('select', dayStart(0))"
    >
      {{ t("transactions.form.today") }}
    </NButton>
    <NButton
      size="tiny"
      quaternary
      data-testid="date-chip-yesterday"
      @click="emit('select', dayStart(1))"
    >
      {{ t("transactions.form.yesterday") }}
    </NButton>
  </NSpace>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { NTooltip } from "naive-ui";
import AppPopover from "@ledger/ui-kit/AppPopover.vue";
import { useInputMode } from "@/composables/useInputMode";
import InfoTipDefaultTrigger from "@/components/InfoTipDefaultTrigger.vue";

const props = defineProps<{
  text?: string;
  lines?: readonly string[];
  ariaLabel?: string;
  testId?: string;
}>();

const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");
const contentLines = computed<readonly string[]>(
  () => props.lines ?? (props.text ? [props.text] : []),
);
</script>

<template>
  <NTooltip v-if="!isTouch" placement="top" :style="{ maxWidth: '320px' }">
    <template #trigger>
      <slot v-if="$slots.default" :is-touch="false" />
      <InfoTipDefaultTrigger
        v-else
        :touch="false"
        :aria-label="props.ariaLabel"
        :test-id="props.testId"
      />
    </template>
    <span v-for="(line, index) in contentLines" :key="index" style="display: block">
      {{ line }}
    </span>
  </NTooltip>
  <AppPopover v-else trigger="click" placement="top" :style="{ maxWidth: '320px' }">
    <template #trigger>
      <slot v-if="$slots.default" :is-touch="true" />
      <InfoTipDefaultTrigger
        v-else
        :touch="true"
        :aria-label="props.ariaLabel"
        :test-id="props.testId"
      />
    </template>
    <span v-for="(line, index) in contentLines" :key="index" style="display: block">
      {{ line }}
    </span>
  </AppPopover>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { NTooltip } from "naive-ui";
import AppPopover from "@ledger/ui-kit/AppPopover.vue";
import { useInputMode } from "@/composables/useInputMode";
import InfoTipDefaultTrigger from "@/components/InfoTipDefaultTrigger.vue";

const props = defineProps<{
  text: string;
  ariaLabel?: string;
  testId?: string;
}>();

const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");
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
    {{ props.text }}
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
    {{ props.text }}
  </AppPopover>
</template>

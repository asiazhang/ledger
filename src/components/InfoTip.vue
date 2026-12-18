<script setup lang="ts">
import { computed } from "vue";
import { NButton, NIcon, NTooltip, type TooltipProps } from "naive-ui";
import { InformationCircleOutline } from "@vicons/ionicons5";
import AppPopover from "@ledger/ui-kit/AppPopover.vue";
import { useInputMode } from "@/composables/useInputMode";

const props = withDefaults(
  defineProps<{
    text: string;
    ariaLabel?: string;
    testId?: string;
    placement?: TooltipProps["placement"];
  }>(),
  { placement: "top" },
);

const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");
</script>

<template>
  <NTooltip v-if="!isTouch" :placement="props.placement" :style="{ maxWidth: '320px' }">
    <template #trigger>
      <slot v-if="$slots.default" :is-touch="false" />
      <NButton
        v-else
        text
        :aria-label="props.ariaLabel"
        :data-testid="props.testId ? `${props.testId}-info` : undefined"
      >
        <NIcon :size="14" color="var(--n-label-text-color, #999)">
          <InformationCircleOutline />
        </NIcon>
      </NButton>
    </template>
    {{ props.text }}
  </NTooltip>
  <AppPopover v-else trigger="click" :placement="props.placement" :style="{ maxWidth: '320px' }">
    <template #trigger>
      <slot v-if="$slots.default" :is-touch="true" />
      <NButton
        v-else
        text
        class="touch-hit-area"
        :style="{ '--touch-hit-inset': '-10px -10px' }"
        :aria-label="props.ariaLabel"
        :data-testid="props.testId ? `${props.testId}-info` : undefined"
      >
        <NIcon :size="14" color="var(--n-label-text-color, #999)">
          <InformationCircleOutline />
        </NIcon>
      </NButton>
    </template>
    {{ props.text }}
  </AppPopover>
</template>

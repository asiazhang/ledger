<script setup lang="ts">
import { NButton, NIcon } from "naive-ui";
import { InformationCircleOutline } from "@vicons/ionicons5";

const props = defineProps<{
  touch: boolean;
  ariaLabel?: string;
  testId?: string;
}>();
</script>

<template>
  <NButton
    text
    :class="props.touch ? 'touch-hit-area' : undefined"
    :style="props.touch ? { '--touch-hit-inset': '-10px -10px' } : undefined"
    :aria-label="props.ariaLabel"
    :data-testid="props.testId ? `${props.testId}-info` : undefined"
  >
    <NIcon :size="14" color="var(--n-label-text-color, #999)">
      <InformationCircleOutline />
    </NIcon>
  </NButton>
</template>

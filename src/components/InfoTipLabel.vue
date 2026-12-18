<script setup lang="ts">
import InfoTip from "@/components/InfoTip.vue";

defineProps<{
  label: string;
  text: string;
  ariaLabel?: string;
  testId?: string;
}>();
</script>

<template>
  <span style="display: inline-flex; align-items: center; gap: 4px">
    {{ label }}
    <InfoTip :text="text" :aria-label="ariaLabel" :test-id="testId" />
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { NTag } from "naive-ui";
import { scheduledStatusLabel, scheduledStatusTagType } from "@ledger/utils/scheduled";

const props = defineProps<{ status: string }>();

const tagType = computed(() => scheduledStatusTagType(props.status));
const tagStyle = computed(() => (props.status === "cancelled" ? { opacity: 0.65 } : undefined));
</script>

<template>
  <NTag size="small" :bordered="false" :type="tagType" :style="tagStyle">
    {{ scheduledStatusLabel(status) }}
  </NTag>
</template>

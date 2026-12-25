<script setup lang="ts">
import { NAlert, NButton, NSpin } from "naive-ui";
import { t } from "@ledger/i18n";

defineProps<{
  loading: boolean;
  error: string | null;
  testId: string;
}>();

const emit = defineEmits<{ (e: "retry"): void }>();
</script>

<template>
  <NSpin :show="loading" :data-testid="`reports-spin-${testId}`">
    <NAlert
      v-if="error"
      type="error"
      :show-icon="true"
      :bordered="false"
      style="margin-bottom: 8px"
      :data-testid="`reports-error-${testId}`"
    >
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px">
        <span>{{ error }}</span>
        <NButton size="tiny" :data-testid="`reports-retry-${testId}`" @click="emit('retry')">
          {{ t("common.retry") }}
        </NButton>
      </div>
    </NAlert>
    <slot />
  </NSpin>
</template>

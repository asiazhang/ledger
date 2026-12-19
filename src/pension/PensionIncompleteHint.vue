<script setup lang="ts">
import { computed } from "vue";
import { NButton, NSpace, NText } from "naive-ui";
import { t } from "@ledger/i18n";

export interface PensionMissingField {
  labelKey: string;
  step: 1 | 2 | 3;
}

const props = defineProps<{ missing: PensionMissingField[] }>();

const emit = defineEmits<{ (e: "go", step: 1 | 2 | 3): void }>();

const fieldsText = computed(() =>
  props.missing.map((m) => t(m.labelKey)).join(t("pension.result.incompleteFieldSeparator")),
);

const stepTitleKey = (step: 1 | 2 | 3) => `pension.wizard.step${step}Title` as const;
</script>

<template>
  <NSpace vertical :size="8">
    <NText v-if="missing.length > 0" depth="3">
      {{ t("pension.result.incompleteHint", { fields: fieldsText }) }}
    </NText>
    <NText v-else depth="3">
      {{ t("pension.result.incompleteHintGeneric") }}
    </NText>
    <NSpace v-if="missing.length > 0" :size="8" wrap>
      <NButton
        v-for="field in missing"
        :key="`${field.step}-${field.labelKey}`"
        text
        type="primary"
        size="small"
        :data-testid="`pension-incomplete-go-${field.step}`"
        @click="emit('go', field.step)"
      >
        {{ t("pension.actions.goToSetupStep") }}：{{ t(stepTitleKey(field.step)) }} ·
        {{ t(field.labelKey) }}
      </NButton>
    </NSpace>
  </NSpace>
</template>

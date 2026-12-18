<script setup lang="ts">
import { computed } from "vue";
import { t } from "@ledger/i18n";
import InfoTip from "@/components/InfoTip.vue";
import {
  CONCEPT_SCOPE_KEY_SUFFIX,
  type ConceptKey,
  type ConceptScope,
} from "@/investment/concept-tips";
import { conceptLabel } from "./concept-label.css.ts";

const props = defineProps<{
  label: string;
  concept: ConceptKey;
  scope?: ConceptScope;
  testId?: string;
}>();

const ariaLabel = computed(() => t("investments.concepts.tipAria", { concept: props.label }));

const tip = computed(() => {
  const body = t(`investments.concepts.${props.concept}Tip`);
  if (!props.scope) return body;
  const suffix = CONCEPT_SCOPE_KEY_SUFFIX[props.scope];
  return t("investments.concepts.tipTemplate", {
    body,
    scope: t(`investments.concepts.scope${suffix}`),
  });
});
</script>

<template>
  <span :class="conceptLabel">
    <span>{{ label }}</span>
    <InfoTip :text="tip" :aria-label="ariaLabel" :test-id="testId" />
  </span>
</template>

<script setup lang="ts">
import { NProgress, NText } from "naive-ui";
import { computed } from "vue";
import { t } from "@ledger/i18n";
import type {
  PassphraseStrengthAssessment,
  PassphraseStrengthTier,
} from "@ledger/utils/passphrase-strength";

const props = defineProps<{ assessment: PassphraseStrengthAssessment }>();

const TIER_VIEW: Record<
  PassphraseStrengthTier,
  {
    status: "error" | "warning" | "success" | "info";
    labelKey: string;
  }
> = {
  weak: { status: "error", labelKey: "settings.data.encryption.passphraseStrength.weak" },
  medium: { status: "warning", labelKey: "settings.data.encryption.passphraseStrength.medium" },
  strong: { status: "success", labelKey: "settings.data.encryption.passphraseStrength.strong" },
  "very-strong": {
    status: "info",
    labelKey: "settings.data.encryption.passphraseStrength.veryStrong",
  },
};

const view = computed(() => TIER_VIEW[props.assessment.tier]);
</script>

<template>
  <div class="strength-meter" data-testid="passphrase-strength">
    <div class="strength-row">
      <NProgress
        type="line"
        :height="4"
        :show-indicator="false"
        :percentage="assessment.percent"
        :status="view.status"
      />
      <NText :type="view.status" class="strength-label">
        {{ t(view.labelKey) }}
      </NText>
    </div>
    <NText depth="3" class="strength-criteria">
      {{ t("settings.data.encryption.passphraseStrength.criteria") }}
    </NText>
  </div>
</template>

<style scoped>
.strength-meter {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: -10px;
}

.strength-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.strength-criteria {
  font-size: 12px;
}

.strength-label {
  font-size: 12px;
  flex: none;
}
</style>

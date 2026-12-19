<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { NButton } from "naive-ui";
import { useThemeVars } from "naive-ui";
import { useRenderErrorsStore } from "@/stores/render-errors";
import { t } from "@ledger/i18n";
import {
  banner,
  text,
  textCollapsed,
  textExpanded,
  actions,
  closeButton,
} from "./global-error-banner.css.ts";

const store = useRenderErrorsStore();
const themeVars = useThemeVars();

const expanded = ref(false);
const copied = ref(false);

const fullText = computed(() => `${t("common.globalErrorBanner.prefix")}${store.message ?? ""}`);
const isLong = computed(() => (store.message?.length ?? 0) > 80);

watch(
  () => store.message,
  () => {
    expanded.value = false;
    copied.value = false;
  },
);

async function copyText(): Promise<void> {
  try {
    await navigator.clipboard.writeText(fullText.value);
    copied.value = true;
  } catch {}
}
</script>

<template>
  <Transition name="global-error-banner">
    <div
      v-if="store.message"
      :class="banner"
      role="alert"
      data-testid="global-error-banner"
      :style="{ '--error-color': themeVars.errorColor }"
    >
      <span :class="[text, expanded ? textExpanded : textCollapsed]">{{ fullText }}</span>
      <span :class="actions">
        <NButton
          v-if="isLong"
          size="tiny"
          quaternary
          :class="closeButton"
          data-testid="global-error-expand"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          {{
            expanded ? t("common.globalErrorBanner.collapse") : t("common.globalErrorBanner.expand")
          }}
        </NButton>
        <NButton
          size="tiny"
          quaternary
          :class="closeButton"
          data-testid="global-error-copy"
          @click="copyText"
        >
          {{ copied ? t("common.globalErrorBanner.copied") : t("common.globalErrorBanner.copy") }}
        </NButton>
        <NButton
          size="tiny"
          quaternary
          :class="closeButton"
          :aria-label="t('common.globalErrorBanner.dismiss')"
          @click="store.dismiss()"
        >
          {{ t("common.globalErrorBanner.dismiss") }}
        </NButton>
      </span>
    </div>
  </Transition>
</template>

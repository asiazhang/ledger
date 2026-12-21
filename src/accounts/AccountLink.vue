<script setup lang="ts">
import { computed } from "vue";
import { useRouter } from "vue-router";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { accentColor, hoverOverlayColor } from "@ledger/theme/overrides";
import { t } from "@ledger/i18n";
import { accountDrilldownRoute, isInvestmentAccount } from "./account-drilldown";
import { useInputMode } from "@/composables/useInputMode";

const props = defineProps<{
  accountId: string;
  name?: string;
}>();

const reference = useReferenceStore();
const router = useRouter();
const app = useAppStore();

const account = computed(() => reference.accountMap.get(props.accountId));
const name = computed(() => props.name ?? account.value?.name ?? "-");
const isLink = computed(() => !!account.value);

const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");

const accent = computed(() => accentColor(app.theme));
const hoverOverlay = computed(() => hoverOverlayColor(app.theme));

const title = computed(() =>
  account.value !== undefined && isInvestmentAccount(account.value)
    ? t("common.link.viewInvestmentAccount")
    : t("common.link.viewAccount"),
);

function go() {
  if (!account.value) return;
  router?.push(accountDrilldownRoute(account.value));
}
</script>

<template>
  <button
    v-if="isLink"
    type="button"
    class="account-link underline-link"
    :class="isTouch ? 'touch-hit-area' : undefined"
    :title="title"
    :style="{
      color: accent.base,
      '--accent-hover': accent.hover,
      '--hover-overlay': hoverOverlay,
      '--touch-hit-inset': isTouch ? '-13px -14px' : undefined,
    }"
    @click="go"
  >
    {{ name }}
  </button>
  <span v-else class="account-placeholder">{{ name }}</span>
</template>

<style scoped>
.account-link {
  max-width: 100%;
}
.account-placeholder {
  color: inherit;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>

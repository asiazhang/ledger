<script setup lang="ts">
import { computed } from "vue";
import { useRouter } from "vue-router";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { accentColor, hoverOverlayColor } from "@ledger/theme/overrides";
import { t } from "@ledger/i18n";

const props = defineProps<{
  accountId: string;
}>();

const reference = useReferenceStore();
const router = useRouter();
const app = useAppStore();

const account = computed(() => reference.accountMap.get(props.accountId));
const name = computed(() => account.value?.name ?? "-");
const isLink = computed(() => !!account.value);

const accent = computed(() => accentColor(app.theme));
const hoverOverlay = computed(() => hoverOverlayColor(app.theme));

function go() {
  router.push({ name: "transactions", query: { account: props.accountId } });
}
</script>

<template>
  <button
    v-if="isLink"
    type="button"
    class="account-link underline-link"
    :title="t('common.link.viewAccount')"
    :style="{
      color: accent.base,
      '--accent-hover': accent.hover,
      '--hover-overlay': hoverOverlay,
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

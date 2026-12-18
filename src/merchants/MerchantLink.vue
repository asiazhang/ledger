<script setup lang="ts">
import { computed } from "vue";
import { useRouter } from "vue-router";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { accentColor, hoverOverlayColor } from "@ledger/theme/overrides";
import { t } from "@ledger/i18n";

const props = defineProps<{
  merchantId: string;
  drillIntent?: boolean;
}>();

const emit = defineEmits<{ (e: "drill", merchantId: string): void }>();

const reference = useReferenceStore();
const router = useRouter();
const app = useAppStore();

const merchant = computed(() => reference.merchantMap.get(props.merchantId));
const name = computed(() => merchant.value?.name ?? "-");
const isLink = computed(() => !!merchant.value);

const accent = computed(() => accentColor(app.theme));
const hoverOverlay = computed(() => hoverOverlayColor(app.theme));

function go() {
  if (props.drillIntent) {
    emit("drill", props.merchantId);
    return;
  }
  router.push({ name: "transactions", query: { merchant: props.merchantId } });
}
</script>

<template>
  <button
    v-if="isLink"
    type="button"
    class="merchant-link underline-link"
    :title="t('common.link.viewMerchant')"
    :style="{
      color: accent.base,
      '--accent-hover': accent.hover,
      '--hover-overlay': hoverOverlay,
    }"
    @click="go"
  >
    {{ name }}
  </button>
  <span v-else class="merchant-placeholder">{{ name }}</span>
</template>

<style scoped>
.merchant-link {
  max-width: 100%;
}
.merchant-placeholder {
  color: inherit;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>

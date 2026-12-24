<script setup lang="ts">
import { computed } from "vue";
import { useRouter } from "vue-router";
import { NIcon } from "naive-ui";
import { ChevronForwardOutline } from "@vicons/ionicons5";
import { useAppStore } from "@/stores/app";
import { accentColor } from "@ledger/theme/overrides";
import { t } from "@ledger/i18n";
import { useInputMode } from "@/composables/useInputMode";
import { useInvestmentsSessionStore } from "@/investment/investments-session";
import {
  INSTRUMENT_LINK_CLASS,
  INSTRUMENT_PLACEHOLDER_CLASS,
} from "@/investment/instrument-link.css";

const props = defineProps<{
  instrumentId: string;
  label: string | null;
  accountId?: string | null;
}>();

const router = useRouter();
const session = useInvestmentsSessionStore();
const app = useAppStore();
const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");

const accent = computed(() => accentColor(app.theme));

function go() {
  session.setActiveTab("ledger");
  session.setDetailAccount(props.accountId ?? null);
  session.setDetailInstrument(props.instrumentId);
  router.push({
    name: "investments",
    query: props.accountId
      ? { tab: "detail", account: props.accountId, instrument: props.instrumentId }
      : { tab: "detail", instrument: props.instrumentId },
  });
}
</script>

<template>
  <button
    v-if="label"
    type="button"
    :class="[INSTRUMENT_LINK_CLASS, isTouch ? 'touch-hit-area' : undefined]"
    :aria-label="t('common.link.viewInstrument')"
    :style="{
      color: accent.base,
      '--accent-hover': accent.hover,
      display: 'inline-flex',
      alignItems: 'center',
      gap: '2px',
      '--touch-hit-inset': isTouch ? '-10px -10px' : undefined,
    }"
    @click="go"
  >
    <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%">{{
      label
    }}</span
    ><NIcon :size="12" style="flex: none"><ChevronForwardOutline /></NIcon>
  </button>
  <span v-else :class="INSTRUMENT_PLACEHOLDER_CLASS">-</span>
</template>

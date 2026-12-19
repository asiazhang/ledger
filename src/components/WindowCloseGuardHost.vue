<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { NButton, NSpace, NText } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { t } from "@ledger/i18n";
import {
  WINDOW_CLOSE_REQUESTED_EVENT,
  handleWindowCloseRequested,
  registerWindowCloseConfirmer,
} from "@/composables/windowCloseGuard";

const confirmOpen = ref(false);
let settleConfirm: ((accepted: boolean) => void) | null = null;
let unlisten: UnlistenFn | null = null;
let unregisterConfirmer: (() => void) | null = null;
let disposed = false;

function settle(accepted: boolean): void {
  confirmOpen.value = false;
  settleConfirm?.(accepted);
  settleConfirm = null;
}

onMounted(() => {
  unregisterConfirmer = registerWindowCloseConfirmer(
    () =>
      new Promise<boolean>((resolve) => {
        settleConfirm = resolve;
        confirmOpen.value = true;
      }),
  );
  void listen(WINDOW_CLOSE_REQUESTED_EVENT, () => {
    void handleWindowCloseRequested();
  }).then((next) => {
    if (disposed) {
      next();
      return;
    }
    unlisten = next;
  });
});

onUnmounted(() => {
  disposed = true;
  unlisten?.();
  unregisterConfirmer?.();
  settleConfirm?.(false);
  settleConfirm = null;
});
</script>

<template>
  <AppModal
    :show="confirmOpen"
    preset="dialog"
    :title="t('common.windowClose.title')"
    :mask-closable="false"
    @update:show="
      (show: boolean) => {
        if (!show) settle(false);
      }
    "
  >
    <NText>{{ t("common.windowClose.content") }}</NText>
    <template #action>
      <NSpace justify="end">
        <NButton data-testid="window-close-cancel" @click="settle(false)">
          {{ t("common.windowClose.cancel") }}
        </NButton>
        <NButton type="error" data-testid="window-close-confirm" @click="settle(true)">
          {{ t("common.windowClose.confirm") }}
        </NButton>
      </NSpace>
    </template>
  </AppModal>
</template>

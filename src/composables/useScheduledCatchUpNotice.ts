import { ref } from "vue";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { t } from "@ledger/i18n";

export const SCHEDULED_CATCH_UP_EVENT = "ledger:scheduled-catch-up";

const consumed = ref(false);

let subscribed = false;
let unlisten: UnlistenFn | null = null;

export function catchUpNoticeText(executed: unknown): string | null {
  if (typeof executed !== "number" || !Number.isFinite(executed) || executed <= 0) return null;
  return t("scheduled.toast.startupCatchUp", { count: executed });
}

export function useScheduledCatchUpNotice(show: (content: string) => void) {
  async function init(): Promise<void> {
    if (subscribed) return;
    subscribed = true;
    try {
      unlisten = await listen<number>(SCHEDULED_CATCH_UP_EVENT, (event) => {
        if (consumed.value) return;
        const text = catchUpNoticeText(event.payload);
        if (text === null) return;
        consumed.value = true;
        show(text);
      });
    } catch (e) {
      console.warn(`订阅 ${SCHEDULED_CATCH_UP_EVENT} 失败`, e);
      subscribed = false;
    }
  }

  function dispose(): void {
    unlisten?.();
    unlisten = null;
    subscribed = false;
  }

  return { consumed, init, dispose };
}

export function resetScheduledCatchUpNoticeForTest(): void {
  consumed.value = false;
  subscribed = false;
  unlisten?.();
  unlisten = null;
}

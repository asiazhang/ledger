import { onScopeDispose } from "vue";
import { useRouter } from "vue-router";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  closeTopOverlay,
  closeTopOverlayExcluding,
  hasOpenOverlay,
} from "@ledger/ui-kit/overlayRegistry";
import { hasDirtyForm } from "@ledger/ui-kit/dirtyFormRegistry";
import { createLatestWins } from "@ledger/latest-wins";
import { useAppDialog } from "@/composables/useAppDialog";
import { t } from "@ledger/i18n";

export function useSystemBack(): void {
  const router = useRouter();
  const dialog = useAppDialog();

  let activeUnlisten: (() => void) | null = null;
  let handling = false;
  const wins = createLatestWins();

  function confirmAction(
    title: string,
    content: string,
    positiveText: string,
    negativeText: string,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      dialog.warning({
        title,
        content,
        positiveText,
        negativeText,
        maskClosable: false,
        onPositiveClick: () => resolve(true),
        onNegativeClick: () => resolve(false),
        onClose: () => resolve(false),
      });
    });
  }

  async function exitApp(): Promise<void> {
    const confirmed = await confirmAction(
      t("common.systemBack.exitTitle"),
      t("common.systemBack.exitContent"),
      t("common.systemBack.exitConfirm"),
      t("common.systemBack.exitCancel"),
    );
    if (confirmed) {
      getCurrentWindow()
        .destroy()
        .catch(() => {});
    }
  }

  async function proceedWithoutOverlay(): Promise<void> {
    if (router.currentRoute.value.name !== "dashboard") {
      await router.push({ name: "dashboard" });
      return;
    }
    await exitApp();
  }

  async function handleBackPress(): Promise<void> {
    if (handling) return;
    handling = true;
    try {
      if (hasDirtyForm()) {
        const confirmed = await confirmAction(
          t("common.systemBack.dirtyTitle"),
          t("common.systemBack.dirtyContent"),
          t("common.systemBack.dirtyConfirm"),
          t("common.systemBack.dirtyCancel"),
        );
        if (!confirmed) return;
        dialog.destroyAll();
        if (closeTopOverlayExcluding("dialog")) return;
        await proceedWithoutOverlay();
        return;
      }
      if (hasOpenOverlay() && closeTopOverlay()) return;
      await proceedWithoutOverlay();
    } finally {
      handling = false;
    }
  }

  const myToken = wins.begin();
  onBackButtonPress(() => void handleBackPress())
    .then((listener) => {
      if (myToken.isStale()) {
        void listener.unregister();
        return;
      }
      activeUnlisten = () => void listener.unregister();
    })
    .catch(() => {});

  onScopeDispose(() => {
    wins.invalidate();
    activeUnlisten?.();
    activeUnlisten = null;
  });
}

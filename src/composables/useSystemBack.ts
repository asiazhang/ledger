import { onScopeDispose } from "vue";
import { useRouter } from "vue-router";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { closeTopOverlay, hasOpenOverlay } from "@ledger/ui-kit/overlayRegistry";
import { createLatestWins } from "@ledger/latest-wins";

export function useSystemBack(): void {
  const router = useRouter();

  let activeUnlisten: (() => void) | null = null;
  const wins = createLatestWins();

  function handleBackPress(payload: { canGoBack: boolean }): void {
    if (hasOpenOverlay()) {
      closeTopOverlay();
      return;
    }
    if (payload.canGoBack) {
      router.back();
      return;
    }
    getCurrentWindow()
      .destroy()
      .catch(() => {});
  }

  const myToken = wins.begin();
  onBackButtonPress(handleBackPress)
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

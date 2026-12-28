import { cleanup, effect, mount, Text, View } from "nsh";
import { isAvailable as isDesktopAvailable, Window } from "nsh/desktop";
import { t } from "./src/i18n";
import { DesktopShell } from "./src/shell/DesktopShell";
import { MobileShell } from "./src/shell/MobileShell";
import { StartupFailureScreen } from "./src/shell/StartupFailureScreen";
import { ToastHost } from "./src/shell/ToastHost";
import { UnlockScreen } from "./src/shell/UnlockScreen";
import { UpdateReminderHost } from "./src/shell/UpdateReminderHost";
import { WindowCloseModal } from "./src/shell/WindowCloseModal";
import { hydrateAppStore } from "./src/state/appStore";
import { refreshBooks } from "./src/state/bookStore";
import { hydrateTransactionPrefs } from "./src/state/coreDomain";
import {
  handleMainWindowClose,
  hydrateDesktopPreferences,
  setupDesktopLifecycle,
  syncDesktopTray,
} from "./src/state/desktop";
import { bootstrapAndProbe, gatePhase } from "./src/state/encryptionGate";
import { hydrateFeatureToggles } from "./src/state/featureToggles";
import { setupMobileBackHandler } from "./src/state/mobile";
import {
  refreshReferenceData,
  startReferencePushSync,
  stopReferencePushSync,
} from "./src/state/referenceStore";
import { isMobileTier, safeAreaPaddingStyle } from "./src/state/responsive";
import { restoreLastView } from "./src/state/router";
import { registerGlobalShortcuts } from "./src/state/shortcuts";
import { hydrateSidebarOrder } from "./src/state/sidebarOrder";
import { hydrateStorage } from "./src/state/storage";

export function LedgerAppRoot() {
  const disposeLifecycle = isDesktopAvailable ? setupDesktopLifecycle() : () => {};
  const unbindShortcuts = registerGlobalShortcuts(() => gatePhase() === "ready");
  const unbindBack = setupMobileBackHandler(() => gatePhase() === "ready");

  cleanup(() => {
    disposeLifecycle();
    unbindShortcuts();
    unbindBack();
    stopReferencePushSync();
  });

  effect(() => {
    if (isDesktopAvailable && gatePhase() === "ready") {
      syncDesktopTray();
    }
  });

  effect(() => {
    if (gatePhase() !== "ready") {
      queueMicrotask(() => {
        stopReferencePushSync();
      });
      return;
    }
    queueMicrotask(() => {
      startReferencePushSync();
      void refreshReferenceData();
      void refreshBooks();
    });
  });

  void (async () => {
    await hydrateStorage();
    hydrateAppStore();
    hydrateDesktopPreferences();
    hydrateFeatureToggles();
    hydrateSidebarOrder();
    hydrateTransactionPrefs();
    restoreLastView();
    await bootstrapAndProbe();
  })();

  return (
    <View testID="app-root" class="flex-1 bg-background" style={safeAreaPaddingStyle()}>
      <If
        when={gatePhase() === "failed"}
        else={
          <If
            when={gatePhase() === "locked"}
            else={
              <If
                when={gatePhase() === "ready"}
                else={
                  <View
                    testID="startup-loading"
                    class="flex-1 bg-background items-center justify-center gap-3"
                  >
                    <View class="w-3 h-3 rounded-full bg-primary" />
                    <Text class="text-[14px] text-muted-foreground">
                      {t("common.startup.loading")}
                    </Text>
                  </View>
                }
              >
                <If when={isMobileTier()} else={<DesktopShell />}>
                  <MobileShell />
                </If>
              </If>
            }
          >
            <UnlockScreen />
          </If>
        }
      >
        <StartupFailureScreen />
      </If>

      <UpdateReminderHost />
      <If when={isDesktopAvailable}>
        <WindowCloseModal />
      </If>
      <ToastHost />
    </View>
  );
}

mount(() =>
  isDesktopAvailable ? (
    <Window
      id="main"
      title={t("common.app.name")}
      defaultSize={{ width: 1200, height: 760 }}
      minSize={{ width: 360, height: 560 }}
      restoreBounds
      closeOnPress={false}
      onClosePress={() => {
        void handleMainWindowClose();
      }}
    >
      {LedgerAppRoot}
    </Window>
  ) : (
    <LedgerAppRoot />
  ),
);

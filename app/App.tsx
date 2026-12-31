import { cleanup, effect, mount, Text, View } from "nsh";
import { isAvailable as isDesktopAvailable, Window } from "nsh/desktop";
import { t } from "nsh/i18n";
import { DesktopShell } from "./shell/DesktopShell";
import { MobileShell } from "./shell/MobileShell";
import { StartupFailureScreen } from "./shell/StartupFailureScreen";
import { ToastHost } from "./shell/ToastHost";
import { UnlockScreen } from "./shell/UnlockScreen";
import { UpdateReminderHost } from "./shell/UpdateReminderHost";
import { WindowCloseModal } from "./shell/WindowCloseModal";
import { hydrateAppStore } from "./state/appStore";
import { refreshBooks } from "./state/bookStore";
import { hydrateTransactionPrefs } from "./state/coreDomain";
import { handleMainWindowClose, setupDesktopLifecycle } from "./state/desktop";
import { bootstrapAndProbe, gatePhase } from "./state/encryptionGate";
import { hydrateFeatureToggles } from "./state/featureToggles";
import { setupMobileBackHandler } from "./state/mobile";
import {
  refreshReferenceData,
  startReferencePushSync,
  stopReferencePushSync,
} from "./state/referenceStore";
import { isMobileTier, safeAreaPaddingStyle } from "./state/responsive";
import { restoreLastView } from "./state/router";
import { registerGlobalShortcuts } from "./state/shortcuts";
import { hydrateSidebarOrder } from "./state/sidebarOrder";
import { hydrateStorage } from "./state/storage";
import { resetDashboardSnapshot } from "./views/dashboard/useDashboardData";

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
    if (gatePhase() !== "ready") {
      resetDashboardSnapshot();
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

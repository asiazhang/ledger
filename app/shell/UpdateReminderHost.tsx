import { cleanup, effect, Overlay, Text, View, windowSize } from "nsh";
import { Button, Progress } from "nsh/base";
import { AppDialog } from "../components/AppDialog";
import { hasOpenOverlay } from "../overlayRegistry";
import { registerBeforeExitHook } from "../state/desktop";
import {
  keyboardBottomOffset,
  modalCardClass,
  modalCardStyle,
  touchControlHeight,
} from "../state/responsive";
import { gatePhase } from "../state/encryptionGate";
import { visibleToasts } from "../state/toast";
import {
  confirmInstallAndRestart,
  confirmInstallOnQuit,
  dismissUpdateFlow,
  dismissUpdatedModal,
  initAppUpdate,
  openUpdateReleasePage,
  refreshPreUpdateBackupOnExit,
  scheduleStartupUpdateCheck,
  startUpdateDownload,
  syncDeferredOverlayState,
  updateCanInstall,
  updateDownloadPercent,
  updateFlowError,
  updateInstalling,
  updateInstallOnQuitPending,
  updateModalOpen,
  updateNotes,
  updateReadyCardOpen,
  updateStage,
  updatedInfo,
  updatedModalOpen,
  updateUrl,
  updateVersion,
} from "../state/appUpdate";
import { t } from "nsh/i18n";

function parseNotePoints(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split("\n")
    .map((line) =>
      line
        .trim()
        .replace(/^[-*•]\s*/, "")
        .replace(/^\d+[.)、]\s*/, ""),
    )
    .filter((line) => line !== "");
}

export function UpdateReminderHost() {
  let cancelStartupCheck: (() => void) | null = null;
  const unbindExitHook = registerBeforeExitHook(async () => {
    if (gatePhase() !== "ready") return;
    await refreshPreUpdateBackupOnExit();
  });

  cleanup(() => {
    unbindExitHook();
    cancelStartupCheck?.();
    cancelStartupCheck = null;
  });

  effect(() => {
    if (gatePhase() !== "ready") {
      cancelStartupCheck?.();
      cancelStartupCheck = null;
      return;
    }
    queueMicrotask(() => {
      if (gatePhase() !== "ready") return;
      void initAppUpdate();
      if (!cancelStartupCheck) {
        cancelStartupCheck = scheduleStartupUpdateCheck();
      }
    });
  });

  effect(() => {
    const overlayOpen = hasOpenOverlay();
    if (!overlayOpen) {
      queueMicrotask(() => {
        syncDeferredOverlayState();
      });
    }
  });

  const modalTitle = () => {
    if (updateStage() === "downloading") return t("settings.update.downloadingTitle");
    if (updateStage() === "downloaded") return t("settings.update.downloadedTitle");
    return t("settings.update.remindTitle");
  };

  const versionLabel = () => {
    const v = updateVersion();
    return v ? t("settings.update.newVersion", { version: v }) : "";
  };

  const updatedTitle = () => {
    const info = updatedInfo();
    return info
      ? t("settings.update.updatedTitle", { version: info.version })
      : t("settings.update.updatedTitleFallback");
  };

  const notePoints = () => parseNotePoints(updatedInfo()?.notes ?? null);

  return (
    <>
      <If when={updateReadyCardOpen()}>
        <Overlay
          class="fixed right-4 z-40 pointer-events-box-none"
          style={{
            bottom:
              visibleToasts().length > 0 ? keyboardBottomOffset(104) : keyboardBottomOffset(16),
            width: Math.min(340, Math.max(240, windowSize().width - 32)),
          }}
        >
          <View
            testID="update-ready-card"
            class="w-full rounded-[12px] border border-primary/40 bg-card p-4 gap-2.5 shadow-lg"
          >
            <Text class="text-[14px] font-semibold text-card-foreground">
              {t("settings.update.readyCardTitle")}
            </Text>
            <Text
              testID="update-ready-version"
              class="text-[12px] leading-[1.5] text-muted-foreground"
            >
              {t("settings.update.readyCardBody", { version: updateVersion() ?? "" })}
            </Text>
            <If when={updateFlowError() !== null}>
              <Text testID="update-ready-error" class="text-[12px] text-destructive">
                {updateFlowError() ?? ""}
              </Text>
            </If>
            <View class="flex-row justify-end gap-2">
              <Button
                testID="update-ready-later-btn"
                class={`${touchControlHeight("h-8")} px-3 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
                onPress={() => dismissUpdateFlow()}
              >
                <Text class="text-[12px] text-secondary-foreground">
                  {t("settings.update.later")}
                </Text>
              </Button>
              <Button
                testID="update-ready-install-btn"
                disabled={updateInstalling()}
                class={`${touchControlHeight("h-8")} px-3 rounded-[8px] bg-primary items-center justify-center`}
                onPress={() => {
                  void confirmInstallAndRestart();
                }}
              >
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("settings.update.upgradeNow")}
                </Text>
              </Button>
            </View>
          </View>
        </Overlay>
      </If>

      <AppDialog
        name="app-update"
        testID="update-modal"
        open={updateModalOpen}
        onOpenChange={(open) => {
          if (!open) dismissUpdateFlow();
        }}
      >
        <View class={`${modalCardClass("w-[440px]")} p-5 gap-3.5`} style={modalCardStyle(440)}>
          <Text testID="update-modal-title" class="text-[16px] font-semibold text-card-foreground">
            {modalTitle()}
          </Text>

          <If when={updateStage() === "remind"}>
            <View class="gap-3">
              <Text testID="update-offer-version" class="text-[14px] font-medium text-foreground">
                {versionLabel()}
              </Text>
              <If
                when={Boolean(updateNotes())}
                else={
                  <Text class="text-[13px] text-muted-foreground">
                    {t("settings.update.noNotes")}
                  </Text>
                }
              >
                <Text class="text-[13px] leading-[1.5] text-muted-foreground">
                  {updateNotes() ?? ""}
                </Text>
              </If>
              <If when={updateFlowError() !== null}>
                <Text testID="update-flow-error" class="text-[12px] text-destructive">
                  {updateFlowError() ?? ""}
                </Text>
              </If>
              <View class="flex-row justify-end gap-2">
                <Button
                  testID="update-later-btn"
                  class={`${touchControlHeight("h-8")} px-3.5 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
                  onPress={() => dismissUpdateFlow()}
                >
                  <Text class="text-[13px] text-secondary-foreground">
                    {t("settings.update.later")}
                  </Text>
                </Button>
                <If
                  when={updateCanInstall()}
                  else={
                    <Button
                      testID="update-open-release-btn"
                      class={`${touchControlHeight("h-8")} px-3.5 rounded-[8px] bg-primary items-center justify-center`}
                      onPress={() => {
                        void openUpdateReleasePage(updateUrl());
                      }}
                    >
                      <Text class="text-[13px] font-medium text-primary-foreground">
                        {t("settings.update.openReleasePage")}
                      </Text>
                    </Button>
                  }
                >
                  <Button
                    testID="update-download-btn"
                    class={`${touchControlHeight("h-8")} px-3.5 rounded-[8px] bg-primary items-center justify-center`}
                    onPress={() => {
                      void startUpdateDownload();
                    }}
                  >
                    <Text class="text-[13px] font-medium text-primary-foreground">
                      {t("settings.update.download")}
                    </Text>
                  </Button>
                </If>
              </View>
            </View>
          </If>

          <If when={updateStage() === "downloading"}>
            <View class="gap-3">
              <View class="gap-1.5">
                <Progress
                  testID="update-progress-bar"
                  value={updateDownloadPercent() ?? 0}
                  indeterminate={updateDownloadPercent() === null}
                  accessibilityLabel={
                    updateDownloadPercent() === null
                      ? t("settings.update.cardDownloading")
                      : t("settings.update.cardDownloadingPercent", {
                          percent: updateDownloadPercent() ?? 0,
                        })
                  }
                  class="w-full"
                  trackClass="h-2 w-full rounded-full bg-muted overflow-hidden"
                  indicatorClass={
                    updateDownloadPercent() === null
                      ? "h-full w-1/3 rounded-full bg-primary"
                      : "h-full rounded-full bg-primary"
                  }
                />
                <Text testID="update-progress-text" class="text-[12px] text-muted-foreground">
                  {updateDownloadPercent() === null
                    ? t("settings.update.cardDownloading")
                    : t("settings.update.cardDownloadingPercent", {
                        percent: updateDownloadPercent() ?? 0,
                      })}
                </Text>
              </View>
              <Text class="text-[13px] text-muted-foreground">
                {t("settings.update.downloadingBody")}
              </Text>
              <View class="flex-row justify-end gap-2">
                <Button
                  testID="update-hide-btn"
                  class={`${touchControlHeight("h-8")} px-3.5 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
                  onPress={() => dismissUpdateFlow()}
                >
                  <Text class="text-[13px] text-secondary-foreground">
                    {t("settings.update.hide")}
                  </Text>
                </Button>
              </View>
            </View>
          </If>

          <If when={updateStage() === "downloaded"}>
            <View class="gap-3">
              <Text
                testID="update-downloaded-version"
                class="text-[14px] font-medium text-foreground"
              >
                {versionLabel()}
              </Text>
              <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 gap-1">
                <Text class="text-[13px] font-medium text-foreground">
                  {t("settings.update.installWarning")}
                </Text>
                <Text class="text-[12px] text-muted-foreground">
                  {t("settings.update.installBackupNote")}
                </Text>
              </View>
              <If when={updateInstallOnQuitPending()}>
                <Text testID="update-install-on-quit-status" class="text-[12px] text-primary">
                  {t("settings.update.installOnQuitPending")}
                </Text>
              </If>
              <If when={updateFlowError() !== null}>
                <Text testID="update-flow-error" class="text-[12px] text-destructive">
                  {updateFlowError() ?? ""}
                </Text>
              </If>
              <View class="flex-row flex-wrap justify-end gap-2">
                <Button
                  testID="update-later-btn"
                  class={`${touchControlHeight("h-8")} px-3.5 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
                  onPress={() => dismissUpdateFlow()}
                >
                  <Text class="text-[13px] text-secondary-foreground">
                    {t("settings.update.later")}
                  </Text>
                </Button>
                <If when={!updateInstallOnQuitPending()}>
                  <Button
                    testID="update-install-on-quit-btn"
                    disabled={updateInstalling()}
                    class={`${touchControlHeight("h-8")} px-3.5 rounded-[8px] border border-border bg-card items-center justify-center hover:bg-accent`}
                    onPress={() => {
                      void confirmInstallOnQuit();
                    }}
                  >
                    <Text class="text-[13px] text-foreground">
                      {t("settings.update.installOnQuit")}
                    </Text>
                  </Button>
                </If>
                <Button
                  testID="update-install-btn"
                  disabled={updateInstalling()}
                  class={`${touchControlHeight("h-8")} px-3.5 rounded-[8px] bg-warning items-center justify-center`}
                  onPress={() => {
                    void confirmInstallAndRestart();
                  }}
                >
                  <Text class="text-[13px] font-medium text-background">
                    {t("settings.update.installNow")}
                  </Text>
                </Button>
              </View>
            </View>
          </If>
        </View>
      </AppDialog>

      <AppDialog
        name="app-updated"
        testID="updated-modal"
        open={updatedModalOpen}
        onOpenChange={(open) => {
          if (!open) dismissUpdatedModal();
        }}
      >
        <View class={`${modalCardClass("w-[420px]")} p-5 gap-3.5`} style={modalCardStyle(420)}>
          <Text class="text-[16px] font-semibold text-card-foreground">{updatedTitle()}</Text>
          <If
            when={notePoints().length > 0}
            else={
              <Text testID="updated-version-only" class="text-[13px] text-muted-foreground">
                {t("settings.update.updatedNoNotes")}
              </Text>
            }
          >
            <View testID="updated-notes" class="gap-1.5">
              <Each of={notePoints()} key={(point, index) => `${index}-${point}`}>
                {(point) => (
                  <Text class="text-[13px] leading-[1.4] text-muted-foreground">{`• ${point()}`}</Text>
                )}
              </Each>
            </View>
          </If>
          <View class="flex-row justify-end gap-2">
            <If when={notePoints().length === 0}>
              <Button
                testID="updated-open-release-page"
                class={`${touchControlHeight("h-8")} px-3.5 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
                onPress={() => {
                  void openUpdateReleasePage();
                }}
              >
                <Text class="text-[13px] text-secondary-foreground">
                  {t("settings.update.openReleasePage")}
                </Text>
              </Button>
            </If>
            <Button
              testID="updated-confirm-btn"
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[8px] bg-primary items-center justify-center`}
              onPress={() => dismissUpdatedModal()}
            >
              <Text class="text-[13px] font-medium text-primary-foreground">
                {t("settings.update.updatedConfirm")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>
    </>
  );
}

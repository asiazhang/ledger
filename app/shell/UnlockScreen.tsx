import { signal, Text, View } from "nsh";
import { Button, Checkbox, Input } from "nsh/base";
import { isAvailable as isDesktopAvailable } from "nsh/desktop";
import { AppDialog } from "../components/AppDialog";
import { errorMessage } from "../errors";
import { t } from "nsh/i18n";
import { rememberPassphrase, setRememberPassphrase } from "../state/appStore";
import { pickBackupFile } from "../state/desktop";
import {
  escapeAutoUnlockWait,
  loadRememberSupport,
  rememberSupport,
  resetForgottenPassphrase,
  restartBackendAndProbe,
  restoreFromBackupFile,
  syncRememberCache,
  unlockLedger,
  unlockWithRemembered,
} from "../state/encryptionGate";
import { modalCardClass, modalCardStyle, touchControlHeight } from "../state/responsive";
import { toastSuccess, toastWarning } from "../state/toast";
import { RestoreConfirmModal } from "./RestoreConfirmModal";

export function UnlockScreen() {
  const passphrase = signal("");
  const showPassword = signal(false);
  const submitting = signal(false);
  const resetting = signal(false);
  const errorText = signal("");
  const autoUnlocking = signal(rememberPassphrase());
  const autoUnlockFallback = signal("");
  const rememberChecked = signal(rememberPassphrase());
  const resetConfirmOpen = signal(false);
  const resetConfirmText = signal("");
  const restorePath = signal<string | null>(null);
  const restorePassphrase = signal("");
  const restoring = signal(false);

  void (async () => {
    await loadRememberSupport();
    if (!autoUnlocking()) return;
    if (!rememberSupport()?.supported) {
      autoUnlocking.set(false);
      return;
    }
    try {
      const wait = await unlockWithRemembered();
      if (wait.status === "escaped") {
        autoUnlocking.set(false);
        return;
      }
      if (wait.status === "timeout") {
        autoUnlocking.set(false);
        autoUnlockFallback.set(t("unlock.autoUnlockTimeout"));
        return;
      }
      if (wait.relocated) {
        toastSuccess(t("unlock.relocated"));
        await restartBackendAndProbe();
      }
    } catch (err) {
      autoUnlocking.set(false);
      autoUnlockFallback.set(errorMessage(err));
    }
  })();

  const submit = async () => {
    if (submitting() || !passphrase()) return;
    errorText.set("");
    submitting.set(true);
    try {
      const relocated = await unlockLedger(passphrase());
      const cached = await syncRememberCache(passphrase(), rememberChecked());
      if (!cached) toastWarning(t("unlock.rememberFailed"));
      if (relocated) {
        toastSuccess(t("unlock.relocated"));
        await restartBackendAndProbe();
      }
      passphrase.set("");
    } catch (err) {
      errorText.set(errorMessage(err));
    } finally {
      submitting.set(false);
    }
  };

  const resetConfirmWord = () => t("unlock.resetConfirmWord");
  const resetConfirmMatches = () => resetConfirmText().trim() === resetConfirmWord();

  const closeResetModal = () => {
    resetConfirmOpen.set(false);
    resetConfirmText.set("");
  };

  const confirmReset = async () => {
    if (resetting() || !resetConfirmMatches()) return;
    closeResetModal();
    resetting.set(true);
    errorText.set("");
    try {
      const bakPath = await resetForgottenPassphrase();
      setRememberPassphrase(false);
      toastSuccess(bakPath ? t("unlock.resetOkWithPath", { path: bakPath }) : t("unlock.resetOk"));
    } catch (err) {
      errorText.set(errorMessage(err));
    } finally {
      resetting.set(false);
    }
  };

  const pickRestore = async () => {
    errorText.set("");
    try {
      const selected = await pickBackupFile(t("unlock.restorePickTitle"));
      if (!selected) return;
      restorePath.set(selected);
      restorePassphrase.set(passphrase());
    } catch (err) {
      errorText.set(errorMessage(err));
    }
  };

  const confirmRestore = async () => {
    const path = restorePath();
    if (!path || restoring()) return;
    restoring.set(true);
    errorText.set("");
    try {
      await restoreFromBackupFile(path, restorePassphrase() || null);
      restorePath.set(null);
      await restartBackendAndProbe();
    } catch (err) {
      errorText.set(errorMessage(err));
    } finally {
      restoring.set(false);
    }
  };

  return (
    <View testID="unlock-screen" class="flex-1 bg-background items-center justify-center p-6">
      <If
        when={autoUnlocking()}
        else={
          <View class="w-full max-w-[380px] rounded-[12px] border border-border bg-card p-6 gap-4 shadow-lg">
            <View class="items-center gap-1.5">
              <View class="w-10 h-10 rounded-[10px] bg-primary/15 items-center justify-center">
                <View class="w-4 h-3 rounded-[2px] border-2 border-primary" />
              </View>
              <Text testID="unlock-title" class="text-[18px] font-semibold text-card-foreground">
                {t("unlock.title")}
              </Text>
              <Text class="text-[13px] text-muted-foreground">{t("unlock.hint")}</Text>
            </View>

            <View class="gap-2">
              <View class="flex-row items-center gap-2">
                <Input
                  testID="unlock-passphrase-input"
                  value={passphrase()}
                  onChange={(e) => {
                    passphrase.set(e.value);
                  }}
                  onSubmit={() => {
                    void submit();
                  }}
                  masked={!showPassword()}
                  placeholder={t("unlock.placeholder")}
                  disabled={submitting()}
                  class="flex-1 h-8 rounded-[8px] border border-input bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                />
                <Button
                  testID="unlock-toggle-visibility"
                  class="h-8 px-2.5 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent"
                  onPress={() => {
                    showPassword.set(!showPassword());
                  }}
                >
                  <Text class="text-[12px] text-secondary-foreground">
                    {showPassword() ? "隐藏" : "显示"}
                  </Text>
                </Button>
              </View>

              <If when={errorText().length > 0}>
                <Text testID="unlock-error" class="text-[12px] text-destructive">
                  {errorText()}
                </Text>
              </If>

              <If when={autoUnlockFallback().length > 0}>
                <Text testID="unlock-fallback" class="text-[12px] text-warning">
                  {autoUnlockFallback()}
                </Text>
              </If>
            </View>

            <Button
              testID="unlock-submit-btn"
              disabled={submitting() || passphrase().length === 0}
              class={`${touchControlHeight("h-9")} w-full rounded-[8px] bg-primary items-center justify-center disabled:opacity-45`}
              onPress={() => {
                void submit();
              }}
            >
              <Text class="text-[13px] font-medium text-primary-foreground">
                {submitting() ? t("common.globalBusyBar.label") : t("unlock.button")}
              </Text>
            </Button>

            <If when={Boolean(rememberSupport()?.supported)}>
              <View class="gap-1.5">
                <Checkbox
                  testID="unlock-remember-checkbox"
                  checked={rememberChecked()}
                  disabled={submitting()}
                  onChange={(e) => {
                    rememberChecked.set(Boolean(e.checked));
                  }}
                  class="flex-row items-center gap-2 disabled:opacity-50"
                  indicatorClass="w-4 h-4 rounded-[4px] border border-input bg-background checked:border-primary checked:bg-primary items-center justify-center shrink-0"
                  indicator={
                    <If when={rememberChecked()}>
                      <Text class="text-[11px] font-bold text-primary-foreground">✓</Text>
                    </If>
                  }
                >
                  <Text class="text-[12px] text-muted-foreground">{t("unlock.remember")}</Text>
                </Checkbox>
                <Text class="text-[11px] leading-[1.5] text-muted-foreground">
                  {rememberSupport()?.mode === "dev-fallback"
                    ? t("unlock.rememberDevFallbackHint")
                    : t("unlock.rememberHint")}
                </Text>
              </View>
            </If>

            <View class="flex-row items-center justify-center gap-3 pt-1 border-t border-border">
              <If when={isDesktopAvailable}>
                <Button
                  testID="unlock-restore-open"
                  disabled={resetting()}
                  class="h-7 px-2 rounded-[6px] items-center justify-center hover:bg-accent"
                  onPress={() => {
                    void pickRestore();
                  }}
                >
                  <Text class="text-[12px] text-muted-foreground">{t("unlock.restore")}</Text>
                </Button>
              </If>
              <Button
                testID="unlock-forgot-open"
                disabled={resetting()}
                class="h-7 px-2 rounded-[6px] items-center justify-center hover:bg-accent"
                onPress={() => {
                  errorText.set("");
                  resetConfirmText.set("");
                  resetConfirmOpen.set(true);
                }}
              >
                <Text class="text-[12px] text-muted-foreground">{t("unlock.forgot")}</Text>
              </Button>
            </View>
          </View>
        }
      >
        <View class="items-center gap-3">
          <Text class="text-[14px] text-foreground">{t("unlock.autoUnlocking")}</Text>
          <Button
            testID="unlock-auto-escape"
            class={`${touchControlHeight("h-8")} px-3 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
            onPress={() => {
              escapeAutoUnlockWait();
            }}
          >
            <Text class="text-[12px] text-secondary-foreground">
              {t("unlock.useManualPassphrase")}
            </Text>
          </Button>
        </View>
      </If>

      <AppDialog
        name="unlock-reset-confirm"
        testID="unlock-reset-modal"
        open={() => resetConfirmOpen()}
        onOpenChange={(open) => {
          if (!open && !resetting()) closeResetModal();
        }}
        closeOnEscape={!resetting()}
      >
        <View class={`${modalCardClass("w-[420px]")} p-5 gap-3.5`} style={modalCardStyle(420)}>
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("unlock.resetTitle")}
          </Text>
          <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-3">
            <Text class="text-[13px] font-medium text-destructive">{t("unlock.resetStrong")}</Text>
          </View>
          <Text class="text-[12px] leading-[1.6] text-muted-foreground">
            {t("unlock.resetDetail")}
          </Text>
          <View class="gap-1.5">
            <Text class="text-[12px] font-medium text-foreground">
              {t("unlock.resetConfirmInputLabel", { word: resetConfirmWord() })}
            </Text>
            <Input
              testID="unlock-reset-confirm-input"
              value={resetConfirmText()}
              disabled={resetting()}
              placeholder={t("unlock.resetConfirmInputPlaceholder", { word: resetConfirmWord() })}
              class="h-8 rounded-[8px] border border-input bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
              onChange={(e) => {
                resetConfirmText.set(e.value);
              }}
              onSubmit={() => {
                void confirmReset();
              }}
            />
          </View>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              testID="unlock-reset-cancel"
              disabled={resetting()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[8px] border border-border bg-secondary items-center justify-center`}
              onPress={closeResetModal}
            >
              <Text class="text-[13px] text-secondary-foreground">{t("unlock.resetCancel")}</Text>
            </Button>
            <Button
              testID="unlock-reset-confirm"
              disabled={resetting() || !resetConfirmMatches()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[8px] bg-destructive items-center justify-center disabled:opacity-45`}
              onPress={() => {
                void confirmReset();
              }}
            >
              <Text class="text-[13px] font-medium text-destructive-foreground">
                {t("unlock.resetConfirm")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>

      <RestoreConfirmModal
        name="unlock-restore-confirm"
        testID="unlock-restore-modal"
        title={() => t("unlock.restore")}
        confirmLabel={() => t("unlock.button")}
        cancelLabel={() => t("unlock.resetCancel")}
        path={() => restorePath()}
        passphrase={() => restorePassphrase()}
        submitting={() => restoring()}
        onPassphraseChange={(val) => {
          restorePassphrase.set(val);
        }}
        onCancel={() => {
          restorePath.set(null);
        }}
        onConfirm={() => {
          void confirmRestore();
        }}
      />
    </View>
  );
}

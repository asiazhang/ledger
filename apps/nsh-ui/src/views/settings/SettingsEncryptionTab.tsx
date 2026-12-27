import { signal, Text, View } from "nsh";
import { Button, Checkbox, Input } from "nsh/base";
import { LedgerEncryption } from "../../../api";
import { errorMessage } from "../../../errors";
import type { EncryptionStatus } from "../../../types";
import { AppDialog, Field } from "../../components";
import { rememberPassphrase, setRememberPassphrase } from "../../state/appStore";
import { reportAppError } from "../../state/desktop";
import {
  clearRememberCache,
  loadRememberSupport,
  rememberSupport,
  restartBackendAndProbe,
  syncRememberCache,
} from "../../state/encryptionGate";
import { toastSuccess, toastWarning } from "../../state/toast";
import { vt as t } from "../viewText";
import {
  PASSPHRASE_MIN_LENGTH,
  assessPassphraseStrengthLocal,
  isPassphraseTooShort,
  type PassphraseStrengthTier,
} from "./settingsDataHelpers";

const STRENGTH_COLOR: Record<PassphraseStrengthTier, { bar: string; text: string; key: string }> = {
  weak: {
    bar: "bg-destructive",
    text: "text-destructive",
    key: "settings.data.encryption.passphraseStrength.weak",
  },
  medium: {
    bar: "bg-warning",
    text: "text-warning",
    key: "settings.data.encryption.passphraseStrength.medium",
  },
  strong: {
    bar: "bg-success",
    text: "text-success",
    key: "settings.data.encryption.passphraseStrength.strong",
  },
  "very-strong": {
    bar: "bg-primary",
    text: "text-primary",
    key: "settings.data.encryption.passphraseStrength.veryStrong",
  },
};

function StrengthMeter(props: { testID: string; value: () => string }) {
  const assessment = () => assessPassphraseStrengthLocal(props.value());
  return (
    <If when={assessment() !== null}>
      <View testID={props.testID} class="gap-1">
        <View class="flex-row items-center gap-2">
          <View class="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
            <View
              class={`h-1.5 rounded-full ${STRENGTH_COLOR[assessment()!.tier].bar}`}
              style={{ width: `${assessment()!.percent}%` }}
            />
          </View>
          <Text class={`text-[11px] font-medium ${STRENGTH_COLOR[assessment()!.tier].text}`}>
            {t(STRENGTH_COLOR[assessment()!.tier].key)}
          </Text>
        </View>
        <Text class="text-[11px] text-muted-foreground">
          {t("settings.data.encryption.passphraseStrength.criteria")}
        </Text>
      </View>
    </If>
  );
}

function EncryptionConfirmDialog(props: {
  name: string;
  testID: string;
  open: () => boolean;
  title: string;
  lead: string;
  alertTitle: string;
  strongWarning: string;
  detail: string;
  confirmLabel: string;
  cancelLabel: string;
  dangerLevel: "error" | "warning";
  submitting: () => boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AppDialog
      name={props.name}
      testID={props.testID}
      open={props.open}
      onOpenChange={(next) => {
        if (!next && !props.submitting()) props.onCancel();
      }}
      closeOnEscape={!props.submitting()}
    >
      <View class="w-[440px] rounded-[12px] border border-border bg-card p-5 gap-3.5 shadow-2xl">
        <Text class="text-[16px] font-semibold text-card-foreground">{props.title}</Text>
        <Text class="text-[12px] leading-[1.5] text-muted-foreground">{props.lead}</Text>
        <View
          class={`rounded-[8px] border p-3 gap-1 ${
            props.dangerLevel === "error"
              ? "border-destructive/40 bg-destructive/10"
              : "border-warning/40 bg-warning/10"
          }`}
        >
          <Text
            class={`text-[12px] font-semibold ${
              props.dangerLevel === "error" ? "text-destructive" : "text-warning"
            }`}
          >
            {props.alertTitle}
          </Text>
          <Text
            class={`text-[12px] font-medium ${
              props.dangerLevel === "error" ? "text-destructive" : "text-warning"
            }`}
          >
            {props.strongWarning}
          </Text>
        </View>
        <Text class="text-[12px] leading-[1.5] text-muted-foreground">{props.detail}</Text>
        <View class="flex-row justify-end gap-2">
          <Button
            testID={`${props.testID}-cancel`}
            disabled={props.submitting()}
            class="h-8 px-3 rounded-[8px] border border-border bg-secondary items-center justify-center"
            onPress={props.onCancel}
          >
            <Text class="text-[13px] text-secondary-foreground">{props.cancelLabel}</Text>
          </Button>
          <Button
            testID={`${props.testID}-confirm`}
            disabled={props.submitting()}
            class={`h-8 px-3 rounded-[8px] items-center justify-center disabled:opacity-45 ${
              props.dangerLevel === "error" ? "bg-destructive" : "bg-warning"
            }`}
            onPress={props.onConfirm}
          >
            <Text
              class={`text-[13px] font-medium ${
                props.dangerLevel === "error" ? "text-destructive-foreground" : "text-foreground"
              }`}
            >
              {props.confirmLabel}
            </Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  );
}

export function SettingsEncryptionTab() {
  const encStatus = signal<EncryptionStatus | null>(null);
  const encPassphrase = signal("");
  const encConfirmPassphrase = signal("");
  const encNewPassphrase = signal("");
  const encChangeConfirm = signal("");
  const enableRemember = signal(false);
  const changeRemember = signal(rememberPassphrase());
  const encError = signal<string | null>(null);
  const encSuccess = signal<string | null>(null);
  const encBusy = signal(false);

  const enableConfirmOpen = signal(false);
  const changeConfirmOpen = signal(false);
  const disableConfirmOpen = signal(false);

  const autoUnlockModalOpen = signal(false);
  const autoUnlockPass = signal("");
  const autoUnlockError = signal<string | null>(null);
  const autoUnlockBusy = signal(false);

  const loadEncryption = async () => {
    try {
      const s = (await LedgerEncryption.getEncryptionStatus()) as EncryptionStatus;
      encStatus.set(s);
      changeRemember.set(rememberPassphrase());
    } catch (err) {
      encError.set(reportAppError(err));
    }
  };

  void loadEncryption();
  void loadRememberSupport();

  const enableTooShort = () => isPassphraseTooShort(encPassphrase());
  const enableMismatch = () =>
    encConfirmPassphrase().length > 0 && encConfirmPassphrase() !== encPassphrase();
  const enableReady = () =>
    encPassphrase().length >= PASSPHRASE_MIN_LENGTH &&
    encConfirmPassphrase().length > 0 &&
    !enableMismatch() &&
    !encBusy();

  const changeNewTooShort = () => isPassphraseTooShort(encNewPassphrase());
  const changeMismatch = () =>
    encChangeConfirm().length > 0 && encChangeConfirm() !== encNewPassphrase();
  const changeUnchanged = () =>
    encNewPassphrase().length > 0 && encNewPassphrase() === encPassphrase();
  const changeReady = () =>
    encPassphrase().length > 0 &&
    encNewPassphrase().length >= PASSPHRASE_MIN_LENGTH &&
    encChangeConfirm().length > 0 &&
    !changeMismatch() &&
    !changeUnchanged() &&
    !encBusy();

  const disableReady = () => encPassphrase().length > 0 && !encBusy();

  const requestEnable = () => {
    encError.set(null);
    if (!encPassphrase()) {
      encError.set(t("settings.encryption.msg.passphraseRequired"));
      return;
    }
    if (enableTooShort() || enableMismatch() || encConfirmPassphrase().length === 0) return;
    enableConfirmOpen.set(true);
  };

  const confirmEnable = async () => {
    enableConfirmOpen.set(false);
    if (encBusy()) return;
    encBusy.set(true);
    encError.set(null);
    encSuccess.set(null);
    try {
      const pass = encPassphrase();
      await LedgerEncryption.enableEncryption(pass);
      const cached = await syncRememberCache(pass, enableRemember());
      if (!cached) toastWarning(t("settings.data.encryption.rememberFailed"));
      changeRemember.set(rememberPassphrase());
      await restartBackendAndProbe();
      encPassphrase.set("");
      encConfirmPassphrase.set("");
      encSuccess.set(t("settings.encryption.msg.enabled"));
      toastSuccess(t("settings.encryption.msg.enabled"));
      await loadEncryption();
    } catch (err) {
      encError.set(reportAppError(err));
    } finally {
      encBusy.set(false);
    }
  };

  const requestChange = () => {
    encError.set(null);
    if (!encPassphrase() || !encNewPassphrase()) {
      encError.set(t("settings.encryption.msg.passphraseRequired"));
      return;
    }
    if (!changeReady()) return;
    changeConfirmOpen.set(true);
  };

  const confirmChange = async () => {
    changeConfirmOpen.set(false);
    if (encBusy()) return;
    encBusy.set(true);
    encError.set(null);
    encSuccess.set(null);
    try {
      const nextPass = encNewPassphrase();
      await LedgerEncryption.changeEncryptionPassphrase(encPassphrase(), nextPass);
      const cached = await syncRememberCache(nextPass, changeRemember());
      if (!cached) toastWarning(t("settings.data.encryption.rememberFailed"));
      changeRemember.set(rememberPassphrase());
      await restartBackendAndProbe();
      encPassphrase.set("");
      encNewPassphrase.set("");
      encChangeConfirm.set("");
      encSuccess.set(t("settings.encryption.msg.changed"));
      toastSuccess(t("settings.encryption.msg.changed"));
      await loadEncryption();
    } catch (err) {
      encError.set(reportAppError(err));
    } finally {
      encBusy.set(false);
    }
  };

  const requestDisable = () => {
    encError.set(null);
    if (!encPassphrase()) {
      encError.set(t("settings.encryption.msg.passphraseRequired"));
      return;
    }
    disableConfirmOpen.set(true);
  };

  const confirmDisable = async () => {
    disableConfirmOpen.set(false);
    if (encBusy()) return;
    encBusy.set(true);
    encError.set(null);
    encSuccess.set(null);
    try {
      await LedgerEncryption.disableEncryption(encPassphrase());
      await clearRememberCache();
      changeRemember.set(false);
      await restartBackendAndProbe();
      encPassphrase.set("");
      encNewPassphrase.set("");
      encChangeConfirm.set("");
      encSuccess.set(t("settings.encryption.msg.disabled"));
      toastSuccess(t("settings.encryption.msg.disabled"));
      await loadEncryption();
    } catch (err) {
      encError.set(reportAppError(err));
    } finally {
      encBusy.set(false);
    }
  };

  const openAutoUnlock = () => {
    autoUnlockPass.set("");
    autoUnlockError.set(null);
    autoUnlockModalOpen.set(true);
  };

  const confirmAutoUnlock = async () => {
    if (autoUnlockBusy() || !autoUnlockPass()) return;
    autoUnlockBusy.set(true);
    autoUnlockError.set(null);
    try {
      await LedgerEncryption.setRememberPassphrase(autoUnlockPass());
      setRememberPassphrase(true);
      changeRemember.set(true);
      autoUnlockModalOpen.set(false);
      autoUnlockPass.set("");
      toastSuccess(t("settings.data.encryption.rememberEnabled"));
    } catch (err) {
      autoUnlockError.set(errorMessage(err));
    } finally {
      autoUnlockBusy.set(false);
    }
  };

  const disableAutoUnlock = async () => {
    if (autoUnlockBusy()) return;
    autoUnlockBusy.set(true);
    try {
      await clearRememberCache();
      changeRemember.set(false);
      toastSuccess(t("settings.data.encryption.rememberDisabledToast"));
    } finally {
      autoUnlockBusy.set(false);
    }
  };

  return (
    <View
      testID="settings-encryption-card"
      class="rounded-[12px] border border-border bg-card p-4 gap-3"
    >
      <View class="flex-row items-center justify-between">
        <Text class="text-[14px] font-semibold text-foreground">
          {t("settings.data.encryption.title")}
        </Text>
        <View
          class={`rounded-[5px] px-2 py-0.5 ${
            encStatus()?.file_encrypted
              ? "bg-success/15 text-success"
              : "bg-muted text-muted-foreground"
          }`}
        >
          <Text class="text-[11px]">
            {encStatus()?.file_encrypted
              ? t("settings.encryption.statusEncrypted")
              : t("settings.encryption.statusPlaintext")}
          </Text>
        </View>
      </View>

      <Text class="text-[12px] text-muted-foreground">{t("settings.data.encryption.hint")}</Text>

      <If when={encError() !== null}>
        <View
          testID="settings-encryption-error"
          class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-2.5"
        >
          <Text class="text-[12px] text-destructive">{encError()}</Text>
        </View>
      </If>
      <If when={encSuccess() !== null}>
        <View class="rounded-[8px] border border-success/40 bg-success/10 p-2.5">
          <Text class="text-[12px] text-success">{encSuccess()}</Text>
        </View>
      </If>

      <If
        when={encStatus()?.file_encrypted === true}
        else={
          <View class="gap-3">
            <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-2.5 gap-0.5">
              <Text class="text-[12px] font-semibold text-warning">
                {t("settings.data.encryption.warnTitle")}
              </Text>
              <Text class="text-[12px] text-warning">{t("settings.data.encryption.warnBody")}</Text>
            </View>

            <View class="gap-1.5">
              <Field label={t("settings.data.encryption.passphraseLabel")}>
                <Input
                  testID="settings-encryption-passphrase"
                  value={encPassphrase()}
                  masked
                  disabled={encBusy()}
                  placeholder={t("settings.data.encryption.passphrasePlaceholder")}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    encPassphrase.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
              <If when={enableTooShort()}>
                <Text
                  testID="settings-encryption-passphrase-error"
                  class="text-[11px] text-destructive"
                >
                  {t("settings.data.encryption.tooShort", { min: PASSPHRASE_MIN_LENGTH })}
                </Text>
              </If>
              <StrengthMeter testID="settings-encryption-strength" value={encPassphrase} />
            </View>

            <View class="gap-1">
              <Field label={t("settings.data.encryption.confirmLabel")}>
                <Input
                  testID="settings-encryption-confirm-passphrase"
                  value={encConfirmPassphrase()}
                  masked
                  disabled={encBusy()}
                  placeholder={t("settings.data.encryption.confirmPlaceholder")}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    encConfirmPassphrase.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
              <If when={enableMismatch()}>
                <Text
                  testID="settings-encryption-confirm-error"
                  class="text-[11px] text-destructive"
                >
                  {t("settings.data.encryption.mismatch")}
                </Text>
              </If>
            </View>

            <If when={Boolean(rememberSupport()?.supported)}>
              <View class="gap-1">
                <Checkbox
                  testID="settings-encryption-enable-remember"
                  checked={enableRemember()}
                  disabled={encBusy()}
                  onChange={(e: { checked: boolean }) => enableRemember.set(Boolean(e.checked))}
                  class="flex-row items-center gap-2"
                >
                  <View class="w-4 h-4 rounded-[4px] border border-input bg-background items-center justify-center" />
                  <Text class="text-[12px] text-muted-foreground">
                    {t("settings.data.encryption.rememberCheckbox")}
                  </Text>
                </Checkbox>
                <Text class="text-[11px] text-muted-foreground">
                  {rememberSupport()?.mode === "dev-fallback"
                    ? t("settings.data.encryption.rememberCheckboxDevFallbackHint")
                    : t("settings.data.encryption.rememberCheckboxHint")}
                </Text>
              </View>
            </If>

            <View class="flex-row flex-wrap gap-2">
              <Button
                testID="settings-encryption-enable-btn"
                class="h-8 px-3 rounded-[8px] bg-primary disabled:opacity-45 items-center justify-center"
                disabled={!enableReady()}
                onPress={requestEnable}
              >
                <Text class="text-[12px] text-primary-foreground">
                  {t("settings.data.encryption.enable")}
                </Text>
              </Button>
            </View>
          </View>
        }
      >
        <View class="gap-3">
          <If when={Boolean(rememberSupport()?.supported)}>
            <View
              testID="settings-encryption-auto-unlock"
              class="rounded-[8px] border border-border/70 bg-background/50 p-3 gap-2"
            >
              <Text class="text-[12px] font-semibold text-foreground">
                {t("settings.data.encryption.rememberSectionLabel")}
              </Text>
              <Text
                testID="settings-encryption-auto-unlock-status"
                class="text-[12px] text-muted-foreground"
              >
                {rememberPassphrase()
                  ? t("settings.data.encryption.rememberStatusOn")
                  : t("settings.data.encryption.rememberStatusOff")}
              </Text>
              <If when={rememberSupport()?.mode === "dev-fallback"}>
                <Text class="text-[11px] text-warning">
                  {t("settings.data.encryption.rememberDevFallbackHint")}
                </Text>
              </If>
              <Text class="text-[11px] text-muted-foreground">
                {rememberSupport()?.mode === "dev-fallback"
                  ? t("settings.data.encryption.rememberToggleDevFallbackHint")
                  : t("settings.data.encryption.rememberToggleHint")}
              </Text>
              <View class="flex-row gap-2">
                <If
                  when={rememberPassphrase()}
                  else={
                    <Button
                      testID="settings-encryption-auto-unlock-open"
                      class="h-7 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                      onPress={openAutoUnlock}
                    >
                      <Text class="text-[12px] text-foreground">
                        {t("settings.data.encryption.rememberEnableButton")}
                      </Text>
                    </Button>
                  }
                >
                  <Button
                    testID="settings-encryption-auto-unlock-disable"
                    class="h-7 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                    disabled={autoUnlockBusy()}
                    onPress={() => {
                      void disableAutoUnlock();
                    }}
                  >
                    <Text class="text-[12px] text-foreground">
                      {t("settings.data.encryption.rememberDisableButton")}
                    </Text>
                  </Button>
                </If>
              </View>
            </View>
          </If>

          <Field label={t("settings.data.encryption.oldPassphraseLabel")}>
            <Input
              testID="settings-encryption-passphrase"
              value={encPassphrase()}
              masked
              disabled={encBusy()}
              placeholder={t("settings.data.encryption.oldPassphrasePlaceholder")}
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
              onChange={(e: { value?: string; text?: string }) => {
                encPassphrase.set(String(e.value ?? e.text ?? ""));
              }}
            />
          </Field>

          <View class="gap-1.5">
            <Field label={t("settings.encryption.newPassphrase")}>
              <Input
                testID="settings-encryption-new-passphrase"
                value={encNewPassphrase()}
                masked
                disabled={encBusy()}
                placeholder={t("settings.data.encryption.newPassphrasePlaceholder")}
                class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  encNewPassphrase.set(String(e.value ?? e.text ?? ""));
                }}
              />
            </Field>
            <If when={changeNewTooShort()}>
              <Text
                testID="settings-encryption-change-new-error"
                class="text-[11px] text-destructive"
              >
                {t("settings.data.encryption.tooShort", { min: PASSPHRASE_MIN_LENGTH })}
              </Text>
            </If>
            <StrengthMeter testID="settings-encryption-change-strength" value={encNewPassphrase} />
          </View>

          <View class="gap-1">
            <Field label={t("settings.data.encryption.confirmNewLabel")}>
              <Input
                testID="settings-encryption-change-confirm"
                value={encChangeConfirm()}
                masked
                disabled={encBusy()}
                placeholder={t("settings.data.encryption.confirmNewPlaceholder")}
                class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  encChangeConfirm.set(String(e.value ?? e.text ?? ""));
                }}
              />
            </Field>
            <If when={changeMismatch() || changeUnchanged()}>
              <Text
                testID="settings-encryption-change-confirm-error"
                class={`text-[11px] ${changeMismatch() ? "text-destructive" : "text-warning"}`}
              >
                {changeMismatch()
                  ? t("settings.data.encryption.mismatch")
                  : t("settings.data.encryption.unchanged")}
              </Text>
            </If>
          </View>

          <If when={Boolean(rememberSupport()?.supported)}>
            <Checkbox
              testID="settings-encryption-change-remember"
              checked={changeRemember()}
              disabled={encBusy()}
              onChange={(e: { checked: boolean }) => changeRemember.set(Boolean(e.checked))}
              class="flex-row items-center gap-2"
            >
              <View class="w-4 h-4 rounded-[4px] border border-input bg-background items-center justify-center" />
              <Text class="text-[12px] text-muted-foreground">
                {t("settings.data.encryption.rememberCheckbox")}
              </Text>
            </Checkbox>
          </If>

          <View class="flex-row flex-wrap gap-2">
            <Button
              testID="settings-encryption-change-btn"
              class="h-8 px-3 rounded-[8px] bg-primary disabled:opacity-45 items-center justify-center"
              disabled={!changeReady()}
              onPress={requestChange}
            >
              <Text class="text-[12px] text-primary-foreground">
                {t("settings.encryption.change")}
              </Text>
            </Button>
            <Button
              testID="settings-encryption-disable-btn"
              class="h-8 px-3 rounded-[8px] border border-destructive/40 bg-destructive/10 disabled:opacity-45 items-center justify-center"
              disabled={!disableReady()}
              onPress={requestDisable}
            >
              <Text class="text-[12px] text-destructive">
                {t("settings.data.encryption.disable")}
              </Text>
            </Button>
          </View>
        </View>
      </If>

      <EncryptionConfirmDialog
        name="settings-encryption-enable-confirm"
        testID="settings-encryption-enable-confirm-modal"
        open={() => enableConfirmOpen()}
        title={t("settings.data.encryption.confirmTitle")}
        lead={t("settings.data.encryption.enableConfirmLead")}
        alertTitle={t("settings.data.encryption.warnTitle")}
        strongWarning={t("settings.data.encryption.enableConfirmStrong")}
        detail={t("settings.data.encryption.enableConfirmRest")}
        confirmLabel={t("settings.data.encryption.enableConfirmOk")}
        cancelLabel={t("settings.data.encryption.enableConfirmCancel")}
        dangerLevel="error"
        submitting={() => encBusy()}
        onCancel={() => enableConfirmOpen.set(false)}
        onConfirm={() => {
          void confirmEnable();
        }}
      />

      <EncryptionConfirmDialog
        name="settings-encryption-change-confirm"
        testID="settings-encryption-change-confirm-modal"
        open={() => changeConfirmOpen()}
        title={t("settings.data.encryption.changeConfirmTitle")}
        lead={t("settings.data.encryption.changeConfirmLead")}
        alertTitle={t("settings.data.encryption.warnTitle")}
        strongWarning={t("settings.data.encryption.changeConfirmStrong")}
        detail={t("settings.data.encryption.changeConfirmRest")}
        confirmLabel={t("settings.data.encryption.changeConfirmOk")}
        cancelLabel={t("settings.data.encryption.changeConfirmCancel")}
        dangerLevel="error"
        submitting={() => encBusy()}
        onCancel={() => changeConfirmOpen.set(false)}
        onConfirm={() => {
          void confirmChange();
        }}
      />

      <EncryptionConfirmDialog
        name="settings-encryption-disable-confirm"
        testID="settings-encryption-disable-confirm-modal"
        open={() => disableConfirmOpen()}
        title={t("settings.data.encryption.disableConfirmTitle")}
        lead={t("settings.data.encryption.disableConfirmLead")}
        alertTitle={t("settings.data.encryption.disableWarnTitle")}
        strongWarning={t("settings.data.encryption.disableConfirmStrong")}
        detail={t("settings.data.encryption.disableConfirmRest")}
        confirmLabel={t("settings.data.encryption.disableConfirmOk")}
        cancelLabel={t("settings.data.encryption.disableConfirmCancel")}
        dangerLevel="warning"
        submitting={() => encBusy()}
        onCancel={() => disableConfirmOpen.set(false)}
        onConfirm={() => {
          void confirmDisable();
        }}
      />

      <AppDialog
        name="settings-encryption-auto-unlock"
        testID="settings-encryption-auto-unlock-modal"
        open={() => autoUnlockModalOpen()}
        onOpenChange={(next) => {
          if (!next && !autoUnlockBusy()) autoUnlockModalOpen.set(false);
        }}
        closeOnEscape={!autoUnlockBusy()}
      >
        <View class="w-[420px] rounded-[12px] border border-border bg-card p-5 gap-3.5 shadow-2xl">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("settings.data.encryption.rememberEnableModalTitle")}
          </Text>
          <Text class="text-[12px] leading-[1.5] text-muted-foreground">
            {t("settings.data.encryption.rememberEnableModalLead")}
          </Text>
          <Input
            testID="settings-encryption-auto-unlock-passphrase"
            value={autoUnlockPass()}
            masked
            disabled={autoUnlockBusy()}
            placeholder={t("settings.data.encryption.rememberEnableModalPlaceholder")}
            class="h-8 rounded-[8px] border border-input bg-background px-2.5 text-[13px] text-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              autoUnlockPass.set(String(e.value ?? e.text ?? ""));
            }}
            onSubmit={() => {
              void confirmAutoUnlock();
            }}
          />
          <If when={autoUnlockError() !== null}>
            <Text
              testID="settings-encryption-auto-unlock-error"
              class="text-[12px] text-destructive"
            >
              {autoUnlockError()}
            </Text>
          </If>
          <View class="flex-row justify-end gap-2">
            <Button
              testID="settings-encryption-auto-unlock-cancel"
              disabled={autoUnlockBusy()}
              class="h-8 px-3 rounded-[8px] border border-border bg-secondary items-center justify-center"
              onPress={() => autoUnlockModalOpen.set(false)}
            >
              <Text class="text-[13px] text-secondary-foreground">
                {t("settings.data.encryption.rememberEnableModalCancel")}
              </Text>
            </Button>
            <Button
              testID="settings-encryption-auto-unlock-confirm"
              disabled={autoUnlockBusy() || !autoUnlockPass()}
              class="h-8 px-3 rounded-[8px] bg-primary items-center justify-center disabled:opacity-45"
              onPress={() => {
                void confirmAutoUnlock();
              }}
            >
              <Text class="text-[13px] font-medium text-primary-foreground">
                {t("settings.data.encryption.rememberEnableModalOk")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>
    </View>
  );
}

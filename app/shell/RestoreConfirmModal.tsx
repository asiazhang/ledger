import { Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { AppDialog } from "../components/AppDialog";
import { modalCardClass, modalCardStyle, touchControlHeight } from "../state/responsive";
import { t, type TranslationKey } from "nsh/i18n";
import {
  formatByteSize,
  resolveSchemaCompat,
  restoreCrossModeWarningKey,
} from "../views/settings/settingsDataHelpers";

export interface RestorePreviewMeta {
  backupEncrypted: boolean;
  currentEncrypted: boolean;
  backupCreatedAt?: string | null;
  backupAppVersion?: string | null;
  backupSchemaVersion?: number | null;
  backupDeviceId?: string | null;
  backupSizeBytes?: number | null;
  expectedSchemaVersion?: number | null;
}

export interface RestoreConfirmModalProps {
  name: string;
  testID?: string;
  title: () => string;
  confirmLabel: () => string;
  cancelLabel: () => string;
  path: () => string | null;
  passphrase: () => string;
  submitting: () => boolean;
  preview?: () => RestorePreviewMeta | null;
  errorText?: () => string | null;
  description?: () => string | null;
  passphraseRequired?: () => boolean;
  onPassphraseChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function RestoreConfirmModal(props: RestoreConfirmModalProps) {
  const meta = () => (props.preview ? props.preview() : null);
  const compat = () => {
    const m = meta();
    if (!m) return "unknown" as const;
    return resolveSchemaCompat(m.backupSchemaVersion, m.expectedSchemaVersion);
  };
  const crossModeWarning = () => {
    const m = meta();
    if (!m) return null;
    const key = restoreCrossModeWarningKey(m.backupEncrypted, m.currentEncrypted);
    return key ? t(key as TranslationKey) : null;
  };
  const showPassphrase = () => {
    if (!props.preview) return true;
    const m = meta();
    return Boolean(m?.backupEncrypted) || Boolean(props.passphraseRequired?.());
  };
  const confirmDisabled = () =>
    props.submitting() ||
    compat() === "newer" ||
    (props.preview !== undefined && showPassphrase() && props.passphrase().length === 0);

  const tid = (suffix: string) => (props.testID ? `${props.testID}-${suffix}` : undefined);

  return (
    <AppDialog
      name={props.name}
      testID={props.testID}
      open={() => props.path() !== null}
      onOpenChange={(open) => {
        if (!open && !props.submitting()) props.onCancel();
      }}
      closeOnEscape={!props.submitting()}
    >
      <View class={`${modalCardClass("w-[460px]")} p-5 gap-3.5`} style={modalCardStyle(460)}>
        <Text class="text-[16px] font-semibold text-card-foreground">{props.title()}</Text>
        <If when={Boolean(props.description?.())}>
          <Text class="text-[12px] leading-[1.5] text-muted-foreground">
            {props.description?.() ?? ""}
          </Text>
        </If>
        <Text class="text-[12px] text-muted-foreground">{props.path() ?? ""}</Text>

        <If when={meta() !== null}>
          <View
            testID={tid("preview")}
            class="rounded-[8px] border border-border bg-background/60 p-3 gap-1"
          >
            <Text class="text-[12px] font-semibold text-foreground">
              {t("settings.data.msg.restorePreviewTitle")}
            </Text>
            <Text testID={tid("preview-time")} class="text-[12px] text-muted-foreground">
              {meta()?.backupCreatedAt
                ? t("settings.data.msg.restorePreviewTime", {
                    time: meta()!.backupCreatedAt!,
                  })
                : t("settings.data.msg.restorePreviewMetaMissing")}
            </Text>
            <If when={meta()?.backupSchemaVersion != null}>
              <Text testID={tid("preview-schema")} class="text-[12px] text-muted-foreground">
                {t("settings.data.msg.restorePreviewSchema", {
                  schema: meta()!.backupSchemaVersion!,
                  expected: meta()!.expectedSchemaVersion ?? "?",
                })}
              </Text>
            </If>
            <If when={Boolean(meta()?.backupDeviceId)}>
              <Text testID={tid("preview-device")} class="text-[12px] text-muted-foreground">
                {t("settings.data.msg.restorePreviewDevice", {
                  device: meta()!.backupDeviceId!,
                })}
              </Text>
            </If>
            <If when={Boolean(meta()?.backupAppVersion)}>
              <Text testID={tid("preview-app-version")} class="text-[12px] text-muted-foreground">
                {t("settings.data.msg.restorePreviewAppVersion", {
                  version: meta()!.backupAppVersion!,
                })}
              </Text>
            </If>
            <If when={meta()?.backupSizeBytes != null}>
              <Text testID={tid("preview-size")} class="text-[12px] text-muted-foreground">
                {t("settings.data.msg.restorePreviewSize", {
                  size: formatByteSize(meta()!.backupSizeBytes!),
                })}
              </Text>
            </If>
          </View>
        </If>

        <If when={compat() === "newer"}>
          <View
            testID={tid("incompatible")}
            class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-2.5"
          >
            <Text class="text-[12px] text-destructive">
              {t("settings.data.msg.restorePreviewNewer")}
            </Text>
          </View>
        </If>
        <If when={compat() === "older"}>
          <View
            testID={tid("upgrade")}
            class="rounded-[8px] border border-primary/40 bg-primary/10 p-2.5"
          >
            <Text class="text-[12px] text-foreground">
              {t("settings.data.msg.restorePreviewOlder")}
            </Text>
          </View>
        </If>

        <If when={crossModeWarning() !== null}>
          <View
            testID={tid("cross-mode")}
            class="rounded-[8px] border border-warning/40 bg-warning/10 p-2.5 gap-0.5"
          >
            <Text class="text-[12px] font-semibold text-warning">
              {t("settings.data.msg.restoreCrossModeWarnTitle")}
            </Text>
            <Text class="text-[12px] text-warning">{crossModeWarning() ?? ""}</Text>
          </View>
        </If>

        <If when={showPassphrase()}>
          <View class="gap-1">
            <If when={props.preview !== undefined}>
              <Text class="text-[12px] text-foreground">
                {t("settings.data.msg.restorePassphraseLabel")}
              </Text>
            </If>
            <Input
              testID={tid("passphrase")}
              value={props.passphrase()}
              onChange={(e) => {
                props.onPassphraseChange(e.value);
              }}
              onSubmit={() => {
                if (!confirmDisabled()) props.onConfirm();
              }}
              masked
              disabled={props.submitting()}
              placeholder={
                props.preview !== undefined
                  ? t("settings.data.msg.restorePassphraseHint")
                  : t("unlock.placeholder")
              }
              class="h-8 rounded-[8px] border border-input bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
            />
          </View>
        </If>

        <If when={Boolean(props.errorText?.())}>
          <View
            testID={tid("error")}
            class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-2.5"
          >
            <Text class="text-[12px] text-destructive">{props.errorText?.() ?? ""}</Text>
          </View>
        </If>

        <View class="flex-row justify-end gap-2">
          <Button
            testID={tid("cancel")}
            disabled={props.submitting()}
            class={`${touchControlHeight("h-8")} px-3 rounded-[8px] border border-border bg-secondary items-center justify-center`}
            onPress={props.onCancel}
          >
            <Text class="text-[13px] text-secondary-foreground">{props.cancelLabel()}</Text>
          </Button>
          <Button
            testID={tid("confirm")}
            disabled={confirmDisabled()}
            class={`${touchControlHeight("h-8")} px-3 rounded-[8px] items-center justify-center disabled:opacity-45 ${
              props.preview !== undefined ? "bg-destructive" : "bg-primary"
            }`}
            onPress={props.onConfirm}
          >
            <Text
              class={`text-[13px] font-medium ${
                props.preview !== undefined
                  ? "text-destructive-foreground"
                  : "text-primary-foreground"
              }`}
            >
              {props.confirmLabel()}
            </Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  );
}

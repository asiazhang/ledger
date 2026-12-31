import { signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { isAvailable as isDesktopAvailable } from "nsh/desktop";
import { LedgerBackup, LedgerEncryption, LedgerRuntime } from "../../api";
import { errorCodeOf, errorMessage } from "../../errors";
import type {
  AutoBackupState,
  BackupFileInfo,
  BackupMetaSummary,
  EncryptionStatus,
} from "../../types";
import { ActionIcon, Field } from "../../components";
import { RestoreConfirmModal, type RestorePreviewMeta } from "../../shell/RestoreConfirmModal";
import { backupDir, backupMaxCount, setBackupDir, setBackupMaxCount } from "../../state/appStore";
import {
  pickBackupFile,
  pickFolder,
  pickSaveBackupFile,
  reportAppError,
} from "../../state/desktop";
import { restartBackendAndProbe, restoreFromBackupFile } from "../../state/encryptionGate";
import { toastSuccess, toastWarning } from "../../state/toast";
import { t } from "nsh/i18n";
import { formatByteSize, formatIsoMinute } from "./settingsDataHelpers";
import { SettingsSwitch } from "./SettingsSwitch";

const BACKUP_PASSPHRASE_REQUIRED = "backup.passphrase-required";

export function SettingsBackupTab() {
  const backupState = signal<AutoBackupState | null>(null);
  const backups = signal<BackupFileInfo[]>([]);
  const bookFingerprint = signal<string | null>(null);
  const deviceId = signal<string | null>(null);
  const backupStatusMsg = signal<string | null>(null);
  const backupErrorMsg = signal<string | null>(null);
  const backupDirDraft = signal(backupDir());
  const backupKeepDraft = signal(String(backupMaxCount()));
  const backupBusy = signal(false);
  const refreshing = signal(false);
  const preUpdateStatus = signal<string | null>(null);

  const restorePath = signal<string | null>(null);
  const restorePreview = signal<RestorePreviewMeta | null>(null);
  const restorePassphrase = signal("");
  const restorePassphraseRequired = signal(false);
  const restoreError = signal<string | null>(null);
  const restoring = signal(false);

  const loadBackups = async (dir = backupDir().trim()) => {
    if (!dir) {
      backups.set([]);
      return;
    }
    try {
      const list = (await LedgerBackup.listBackups(dir)) as BackupFileInfo[];
      backups.set(Array.isArray(list) ? list : []);
    } catch (err) {
      backups.set([]);
      backupErrorMsg.set(t("settings.data.msg.listFailed", { msg: errorMessage(err) }));
    }
  };

  const loadIdentity = async () => {
    try {
      const fp = (await LedgerBackup.getBookFingerprint()) as string | null;
      bookFingerprint.set(fp || null);
    } catch {
      bookFingerprint.set(null);
    }
    try {
      const id = (await LedgerBackup.getDeviceId()) as string | null;
      deviceId.set(id || null);
    } catch {
      deviceId.set(null);
    }
  };

  const loadBackupState = async () => {
    try {
      const s = (await LedgerBackup.getAutoBackupState()) as AutoBackupState;
      backupState.set(s);
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    }
  };

  const refreshAll = async () => {
    refreshing.set(true);
    try {
      await Promise.all([loadBackupState(), loadBackups(), loadIdentity()]);
    } finally {
      refreshing.set(false);
    }
  };

  void loadBackupState();
  void loadBackups();
  void loadIdentity();

  const createManualBackup = async () => {
    if (!isDesktopAvailable || backupBusy()) return;
    backupBusy.set(true);
    backupErrorMsg.set(null);
    backupStatusMsg.set(null);
    try {
      const target = await pickSaveBackupFile(
        `ledger-backup-${new Date().toISOString().slice(0, 10)}.db`,
      );
      if (!target) return;
      await LedgerBackup.createBackup(target);
      backupStatusMsg.set(t("settings.backup.msg.created", { path: target }));
      toastSuccess(t("settings.backup.msg.created", { path: target }));
      await Promise.all([loadBackupState(), loadBackups()]);
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    } finally {
      backupBusy.set(false);
    }
  };

  const openRestoreConfirm = async () => {
    if (!isDesktopAvailable || backupBusy() || restoring()) return;
    backupErrorMsg.set(null);
    backupStatusMsg.set(null);
    try {
      const path = await pickBackupFile(
        t("settings.data.backup.restoreButton"),
        backupDir() || undefined,
      );
      if (!path) return;

      let meta: BackupMetaSummary;
      try {
        meta = (await LedgerBackup.getBackupMeta(path)) as BackupMetaSummary;
      } catch (err) {
        const msg = t("settings.data.msg.backupMetaFailed", { msg: errorMessage(err) });
        backupErrorMsg.set(msg);
        toastWarning(msg);
        return;
      }

      let currentEncrypted = false;
      try {
        const enc = (await LedgerEncryption.getEncryptionStatus()) as EncryptionStatus;
        currentEncrypted = Boolean(enc?.file_encrypted);
      } catch (err) {
        const msg = t("settings.data.msg.encryptionStatusFailed", { msg: errorMessage(err) });
        backupErrorMsg.set(msg);
        toastWarning(msg);
        return;
      }

      restorePreview.set({
        backupEncrypted: Boolean(meta.encrypted),
        currentEncrypted,
        backupCreatedAt: meta.created_at ?? null,
        backupAppVersion: meta.app_version ?? null,
        backupSchemaVersion: meta.schema_version ?? null,
        backupDeviceId: meta.device_id ?? null,
        backupSizeBytes: meta.size_bytes ?? null,
        expectedSchemaVersion: meta.expected_schema_version ?? null,
      });
      restorePassphrase.set("");
      restorePassphraseRequired.set(Boolean(meta.encrypted));
      restoreError.set(null);
      restorePath.set(path);
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    }
  };

  const closeRestoreConfirm = () => {
    if (restoring()) return;
    restorePath.set(null);
    restorePreview.set(null);
    restorePassphrase.set("");
    restorePassphraseRequired.set(false);
    restoreError.set(null);
  };

  const confirmRestore = async () => {
    const path = restorePath();
    const preview = restorePreview();
    if (!path || restoring()) return;
    restoring.set(true);
    restoreError.set(null);
    backupErrorMsg.set(null);
    backupStatusMsg.set(null);
    try {
      const pass =
        preview?.backupEncrypted || restorePassphrase() ? restorePassphrase() || null : null;
      await restoreFromBackupFile(path, pass);
      restorePath.set(null);
      restorePreview.set(null);
      restorePassphrase.set("");
      restorePassphraseRequired.set(false);
    } catch (err) {
      const msg = errorMessage(err);
      restoreError.set(msg);
      if (preview?.backupEncrypted || errorCodeOf(err) === BACKUP_PASSPHRASE_REQUIRED) {
        restorePassphraseRequired.set(true);
      }
      restoring.set(false);
      return;
    }
    try {
      await restartBackendAndProbe();
      backupStatusMsg.set(t("settings.backup.msg.restored"));
      toastSuccess(t("settings.backup.msg.restored"));
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    } finally {
      restoring.set(false);
    }
  };

  const saveAutoBackupConfig = async () => {
    backupErrorMsg.set(null);
    backupStatusMsg.set(null);
    try {
      const dir = backupDirDraft().trim();
      const keep = Math.max(1, Number(backupKeepDraft().trim() || "30"));
      await LedgerBackup.setAutoBackupDir(dir);
      setBackupDir(dir);
      setBackupMaxCount(keep);
      backupStatusMsg.set(t("settings.backup.msg.dirSaved"));
      toastSuccess(t("settings.backup.msg.dirSaved"));
      await Promise.all([loadBackupState(), loadBackups(dir)]);
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    }
  };

  const toggleAutoBackup = async (enabled: boolean) => {
    backupErrorMsg.set(null);
    try {
      await LedgerBackup.setAutoBackupEnabled(enabled);
      await loadBackupState();
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    }
  };

  const pruneBackups = async () => {
    const dir = backupDirDraft().trim();
    if (!dir) {
      toastWarning(t("settings.backup.msg.dirRequired"));
      return;
    }
    backupErrorMsg.set(null);
    try {
      const keep = Math.max(1, Number(backupKeepDraft().trim() || "30"));
      await LedgerBackup.pruneBackups(dir, keep);
      backupStatusMsg.set(t("settings.backup.msg.pruned"));
      toastSuccess(t("settings.backup.msg.pruned"));
      await loadBackups(dir);
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    }
  };

  const handlePreUpdateBackup = async () => {
    preUpdateStatus.set(null);
    backupErrorMsg.set(null);
    try {
      let version = "0.12.0";
      try {
        const info = LedgerRuntime.appBuildInfo() as Record<string, unknown>;
        if (info?.version) version = String(info.version);
      } catch {}
      await LedgerRuntime.createPreUpdateBackup(version);
      preUpdateStatus.set(t("settings.update.installBackupNote"));
      toastSuccess(t("settings.update.installBackupNote"));
      await Promise.all([loadBackupState(), loadBackups()]);
    } catch (err) {
      preUpdateStatus.set(reportAppError(err));
    }
  };

  return (
    <View class="gap-3">
      <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
        <View class="flex-row items-center justify-between">
          <Text class="text-[14px] font-semibold text-foreground">
            {t("settings.data.backup.autoTitle")}
          </Text>
          <View class="flex-row items-center gap-2">
            <Text class="text-[12px] text-muted-foreground">
              {t("settings.data.backup.autoSwitchLabel")}
            </Text>
            <SettingsSwitch
              testID="settings-auto-backup-switch"
              checked={() => backupState()?.enabled ?? false}
              accessibilityLabel={t("settings.data.backup.autoSwitchLabel")}
              onChange={(next) => {
                void toggleAutoBackup(next);
              }}
            />
          </View>
        </View>

        <Text class="text-[12px] text-muted-foreground">
          {t("settings.data.backup.autoLast")}
          {backupState()?.last_backup_at
            ? formatIsoMinute(backupState()!.last_backup_at!)
            : t("settings.data.backup.autoLastNever")}
        </Text>

        <If when={Boolean(backupState()?.failure_alerting)}>
          <View
            testID="settings-backup-failure-alert"
            class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-2.5"
          >
            <Text class="text-[12px] text-destructive">
              {t("settings.data.backup.autoFailures", {
                n: backupState()?.consecutive_failures ?? 0,
              })}
            </Text>
          </View>
        </If>

        <If when={bookFingerprint() !== null || deviceId() !== null}>
          <View class="flex-row flex-wrap gap-3 rounded-[8px] border border-border/60 bg-background/50 px-3 py-2">
            <If when={bookFingerprint() !== null}>
              <Text testID="settings-backup-fingerprint" class="text-[11px] text-muted-foreground">
                {t("settings.backup.bookFingerprint", { fingerprint: bookFingerprint()! })}
              </Text>
            </If>
            <If when={deviceId() !== null}>
              <Text testID="settings-backup-device-id" class="text-[11px] text-muted-foreground">
                {`${t("settings.data.sync.deviceIdLabel")}：${deviceId()}`}
              </Text>
            </If>
          </View>
        </If>

        <If when={backupErrorMsg() !== null}>
          <View
            testID="settings-backup-error"
            class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-2.5"
          >
            <Text class="text-[12px] text-destructive">{backupErrorMsg()}</Text>
          </View>
        </If>
        <If when={backupStatusMsg() !== null}>
          <View class="rounded-[8px] border border-success/40 bg-success/10 p-2.5">
            <Text class="text-[12px] text-success">{backupStatusMsg()}</Text>
          </View>
        </If>

        <View class="flex-row flex-wrap items-end gap-2">
          <View class="flex-1 min-w-[220px]">
            <Field label={t("settings.data.backup.dirTitle")}>
              <Input
                testID="settings-backup-dir-input"
                value={backupDirDraft()}
                class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  backupDirDraft.set(String(e.value ?? e.text ?? ""));
                }}
              />
            </Field>
          </View>
          <View class="w-[100px]">
            <Field label={t("settings.data.backup.keepLimitLabel")}>
              <Input
                value={backupKeepDraft()}
                class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  backupKeepDraft.set(String(e.value ?? e.text ?? ""));
                }}
              />
            </Field>
          </View>
          <If when={isDesktopAvailable}>
            <Button
              testID="settings-backup-browse"
              class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={() => {
                if (!isDesktopAvailable) return;
                void (async () => {
                  const picked = await pickFolder();
                  if (picked) backupDirDraft.set(picked);
                })();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("common.browse")}</Text>
            </Button>
          </If>
          <Button
            testID="settings-backup-save-dir"
            class="h-8 px-3 rounded-[6px] bg-primary items-center justify-center"
            onPress={() => {
              void saveAutoBackupConfig();
            }}
          >
            <Text class="text-[12px] text-primary-foreground">{t("common.save")}</Text>
          </Button>
        </View>

        <View class="flex-row flex-wrap gap-2">
          <If when={isDesktopAvailable}>
            <Button
              testID="settings-backup-create"
              class="h-8 px-3 rounded-[6px] bg-primary items-center justify-center"
              disabled={backupBusy()}
              onPress={() => {
                void createManualBackup();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">
                {t("settings.backup.createNow")}
              </Text>
            </Button>
            <Button
              testID="settings-backup-restore"
              class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
              disabled={backupBusy() || restoring()}
              onPress={() => {
                void openRestoreConfirm();
              }}
            >
              <Text class="text-[12px] text-foreground">
                {t("settings.data.backup.restoreButton")}
              </Text>
            </Button>
          </If>
          <Button
            class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
            onPress={() => {
              void pruneBackups();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("settings.data.backup.pruneNow")}</Text>
          </Button>
          <Button
            testID="settings-pre-update-backup"
            class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
            onPress={() => {
              void handlePreUpdateBackup();
            }}
          >
            <ActionIcon name="download" tone="foreground" size={13} />
            <Text class="text-[12px] text-foreground">{t("settings.about.preUpdateBackup")}</Text>
          </Button>
        </View>
        <If when={preUpdateStatus() !== null}>
          <Text class="text-[12px] text-muted-foreground">{preUpdateStatus()}</Text>
        </If>
      </View>

      <View
        testID="settings-backup-list"
        class="rounded-[12px] border border-border bg-card p-4 gap-2.5"
      >
        <View class="flex-row items-center justify-between">
          <Text class="text-[14px] font-semibold text-foreground">
            {t("settings.data.backup.listTitle")}
          </Text>
          <View class="flex-row items-center gap-2">
            <Text class="text-[11px] text-muted-foreground">
              {t("settings.data.backup.count", {
                n: backups().length,
                max: backupMaxCount(),
              })}
            </Text>
            <Button
              testID="settings-backup-list-refresh"
              class="h-7 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
              disabled={refreshing()}
              onPress={() => {
                void refreshAll();
              }}
            >
              <Text class="text-[11px] text-foreground">{t("settings.data.backup.refresh")}</Text>
            </Button>
          </View>
        </View>

        <Text class="text-[11px] text-muted-foreground">{t("settings.data.backup.listHint")}</Text>

        <If
          when={backups().length > 0}
          else={
            <Text class="text-[12px] text-muted-foreground py-2">
              {backupDir().trim()
                ? t("settings.data.backup.emptyWithDir")
                : t("settings.data.backup.emptyNoDir")}
            </Text>
          }
        >
          <View class="gap-1.5">
            <Each of={backups()} key={(b) => b.path}>
              {(b) => (
                <View
                  testID={`settings-backup-list-row-${b().file_name}`}
                  class="flex-row flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border/60 bg-background/50 px-3 py-2"
                >
                  <View class="gap-0.5 flex-1 min-w-[200px]">
                    <Text class="text-[12px] font-medium text-foreground">{b().file_name}</Text>
                    <Text class="text-[11px] text-muted-foreground">
                      {`${
                        b().kind === "auto"
                          ? t("settings.data.source.auto")
                          : t("settings.data.source.manual")
                      } · ${
                        b().source_device_id ?? t("settings.data.source.deviceUnknown")
                      } · ${formatByteSize(b().size_bytes)} · ${formatIsoMinute(b().created_at)}`}
                    </Text>
                  </View>
                  <If when={b().encrypted}>
                    <View class="rounded-[5px] bg-warning/15 px-2 py-0.5">
                      <Text class="text-[11px] text-warning">
                        {t("settings.data.backup.encryptedLabel")}
                      </Text>
                    </View>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>

      <RestoreConfirmModal
        name="settings-backup-restore-confirm"
        testID="settings-backup-restore-modal"
        title={() => t("settings.data.msg.restoreConfirmTitle")}
        description={() => t("settings.data.msg.restoreConfirm")}
        confirmLabel={() => t("settings.data.msg.restoreConfirmAction")}
        cancelLabel={() => t("settings.data.msg.restoreCancel")}
        path={() => restorePath()}
        preview={() => restorePreview()}
        passphrase={() => restorePassphrase()}
        passphraseRequired={() => restorePassphraseRequired()}
        errorText={() => restoreError()}
        submitting={() => restoring()}
        onPassphraseChange={(val) => {
          restorePassphrase.set(val);
        }}
        onCancel={closeRestoreConfirm}
        onConfirm={() => {
          void confirmRestore();
        }}
      />
    </View>
  );
}

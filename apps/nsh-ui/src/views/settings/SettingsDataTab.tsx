import { signal, Text, View } from "nsh";
import { Button, Input, Switch } from "nsh/base";
import {
  LedgerAccounts,
  LedgerBackup,
  LedgerDataLocation,
  LedgerEncryption,
  LedgerSyncChannel,
} from "../../../api";
import { Field } from "../../components";
import { vt as t } from "../viewText";
import { backupDir, backupMaxCount, setBackupDir, setBackupMaxCount } from "../../state/appStore";
import {
  pickBackupFile,
  pickFolder,
  pickSaveBackupFile,
  reportAppError,
} from "../../state/desktop";
import { restartBackendAndProbe, restoreFromBackupFile } from "../../state/encryptionGate";
import { toastSuccess, toastWarning } from "../../state/toast";

type DataSubTab = "backup" | "location" | "encryption" | "sync" | "repair";

interface EncryptionStatusState {
  locked: boolean;
  file_encrypted: boolean;
}

interface AutoBackupState {
  enabled: boolean;
  last_backup_at: string | null;
  consecutive_failures: number;
  failure_alerting: boolean;
}

interface SyncConfigState {
  space_id: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  access_key: string;
  has_secret: boolean;
  secret_warning: string | null;
  path_style: boolean;
  configured: boolean;
}

interface SyncStatusState {
  device_id: string;
  channel_configured: boolean;
  last_sync_at: string | null;
  parked_count: number;
  library_encrypted: boolean;
  last_failure_at: string | null;
  last_failure_code: string | null;
  consecutive_failures: number;
  failure_alerting: boolean;
}

interface ParkedOpItem {
  op_id: string;
  entity: string;
  entity_id: string;
  code: string;
  message: string;
  parked_at: string;
}

interface DataLocationInfo {
  current_dir?: string;
  default_dir?: string;
  pending_dir?: string | null;
}

export function SettingsDataTab() {
  const subTab = signal<DataSubTab>("backup");

  const backupState = signal<AutoBackupState | null>(null);
  const backupStatusMsg = signal<string | null>(null);
  const backupErrorMsg = signal<string | null>(null);
  const backupDirDraft = signal(backupDir());
  const backupKeepDraft = signal(String(backupMaxCount()));
  const restorePassphrase = signal("");
  const backupBusy = signal(false);

  const locationInfo = signal<DataLocationInfo | null>(null);
  const locationTarget = signal("");
  const locationMsg = signal<string | null>(null);
  const locationErr = signal<string | null>(null);

  const encStatus = signal<EncryptionStatusState | null>(null);
  const encPassphrase = signal("");
  const encNewPassphrase = signal("");
  const encError = signal<string | null>(null);
  const encSuccess = signal<string | null>(null);
  const encBusy = signal(false);

  const syncStatus = signal<SyncStatusState | null>(null);
  const parkedOps = signal<ParkedOpItem[]>([]);
  const syncEndpoint = signal("");
  const syncRegion = signal("");
  const syncBucket = signal("");
  const syncPrefix = signal("");
  const syncAccessKey = signal("");
  const syncSecretKey = signal("");
  const syncPathStyle = signal(false);
  const syncPassphrase = signal("");
  const syncHasSecret = signal(false);
  const syncWarning = signal<string | null>(null);
  const syncError = signal<string | null>(null);
  const syncSuccess = signal<string | null>(null);
  const syncBusy = signal(false);

  const auditResult = signal<string | null>(null);
  const auditError = signal<string | null>(null);

  const loadBackup = async () => {
    try {
      const s = (await LedgerBackup.getAutoBackupState()) as AutoBackupState;
      backupState.set(s);
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    }
  };

  const loadLocation = async () => {
    try {
      const info = (await LedgerDataLocation.getDataLocationInfo()) as DataLocationInfo;
      locationInfo.set(info);
    } catch (err) {
      locationErr.set(reportAppError(err));
    }
  };

  const loadEncryption = async () => {
    try {
      const s = (await LedgerEncryption.getEncryptionStatus()) as EncryptionStatusState;
      encStatus.set(s);
    } catch (err) {
      encError.set(reportAppError(err));
    }
  };

  const loadSync = async () => {
    try {
      const [status, cfg, parked] = await Promise.all([
        LedgerSyncChannel.getSyncStatus() as Promise<SyncStatusState>,
        LedgerSyncChannel.getSyncChannelConfig() as Promise<SyncConfigState>,
        LedgerSyncChannel.getParkedOps() as Promise<ParkedOpItem[]>,
      ]);
      syncStatus.set(status);
      parkedOps.set(parked);
      syncEndpoint.set(cfg.endpoint);
      syncRegion.set(cfg.region);
      syncBucket.set(cfg.bucket);
      syncPrefix.set(cfg.prefix);
      syncAccessKey.set(cfg.access_key);
      syncPathStyle.set(cfg.path_style);
      syncHasSecret.set(cfg.has_secret);
      syncWarning.set(cfg.secret_warning);
    } catch (err) {
      syncError.set(reportAppError(err));
    }
  };

  void loadBackup();
  void loadLocation();
  void loadEncryption();
  void loadSync();

  const createManualBackup = async () => {
    if (backupBusy()) return;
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
      await loadBackup();
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    } finally {
      backupBusy.set(false);
    }
  };

  const restoreFromFile = async () => {
    if (backupBusy()) return;
    backupBusy.set(true);
    backupErrorMsg.set(null);
    backupStatusMsg.set(null);
    try {
      const path = await pickBackupFile();
      if (!path) return;
      await restoreFromBackupFile(path, restorePassphrase() || null);
      await restartBackendAndProbe();
      backupStatusMsg.set(t("settings.backup.msg.restored"));
      toastSuccess(t("settings.backup.msg.restored"));
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    } finally {
      backupBusy.set(false);
    }
  };

  const saveAutoBackupConfig = async () => {
    backupErrorMsg.set(null);
    backupStatusMsg.set(null);
    try {
      const dir = backupDirDraft().trim();
      const keep = Math.max(1, Number(backupKeepDraft().trim() || "30"));
      setBackupDir(dir);
      setBackupMaxCount(keep);
      await LedgerBackup.setAutoBackupDir(dir);
      backupStatusMsg.set(t("settings.backup.msg.dirSaved"));
      toastSuccess(t("settings.backup.msg.dirSaved"));
      await loadBackup();
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    }
  };

  const toggleAutoBackup = async (enabled: boolean) => {
    backupErrorMsg.set(null);
    try {
      await LedgerBackup.setAutoBackupEnabled(enabled);
      await loadBackup();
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
    } catch (err) {
      backupErrorMsg.set(reportAppError(err));
    }
  };

  const runEnableEncryption = async () => {
    if (encBusy()) return;
    if (!encPassphrase().trim()) {
      encError.set(t("settings.encryption.msg.passphraseRequired"));
      return;
    }
    encBusy.set(true);
    encError.set(null);
    encSuccess.set(null);
    try {
      await LedgerEncryption.enableEncryption(encPassphrase());
      await restartBackendAndProbe();
      encPassphrase.set("");
      encSuccess.set(t("settings.encryption.msg.enabled"));
      toastSuccess(t("settings.encryption.msg.enabled"));
      await loadEncryption();
    } catch (err) {
      encError.set(reportAppError(err));
    } finally {
      encBusy.set(false);
    }
  };

  const runDisableEncryption = async () => {
    if (encBusy()) return;
    if (!encPassphrase().trim()) {
      encError.set(t("settings.encryption.msg.passphraseRequired"));
      return;
    }
    encBusy.set(true);
    encError.set(null);
    encSuccess.set(null);
    try {
      await LedgerEncryption.disableEncryption(encPassphrase());
      await restartBackendAndProbe();
      encPassphrase.set("");
      encSuccess.set(t("settings.encryption.msg.disabled"));
      toastSuccess(t("settings.encryption.msg.disabled"));
      await loadEncryption();
    } catch (err) {
      encError.set(reportAppError(err));
    } finally {
      encBusy.set(false);
    }
  };

  const runChangePassphrase = async () => {
    if (encBusy()) return;
    if (!encPassphrase().trim() || !encNewPassphrase().trim()) {
      encError.set(t("settings.encryption.msg.passphraseRequired"));
      return;
    }
    encBusy.set(true);
    encError.set(null);
    encSuccess.set(null);
    try {
      await LedgerEncryption.changeEncryptionPassphrase(encPassphrase(), encNewPassphrase());
      await restartBackendAndProbe();
      encPassphrase.set("");
      encNewPassphrase.set("");
      encSuccess.set(t("settings.encryption.msg.changed"));
      toastSuccess(t("settings.encryption.msg.changed"));
      await loadEncryption();
    } catch (err) {
      encError.set(reportAppError(err));
    } finally {
      encBusy.set(false);
    }
  };

  const currentSyncPayload = () => ({
    endpoint: syncEndpoint().trim(),
    region: syncRegion().trim(),
    bucket: syncBucket().trim(),
    prefix: syncPrefix().trim(),
    access_key: syncAccessKey().trim(),
    secret_key: syncSecretKey(),
    path_style: syncPathStyle(),
  });

  const saveSyncConfig = async () => {
    if (syncBusy()) return;
    syncBusy.set(true);
    syncError.set(null);
    syncSuccess.set(null);
    try {
      await LedgerSyncChannel.setSyncChannelConfig(currentSyncPayload());
      syncSecretKey.set("");
      syncSuccess.set(t("settings.sync.msg.saved"));
      toastSuccess(t("settings.sync.msg.saved"));
      await loadSync();
    } catch (err) {
      syncError.set(reportAppError(err));
    } finally {
      syncBusy.set(false);
    }
  };

  const testSyncConnection = async () => {
    if (syncBusy()) return;
    syncBusy.set(true);
    syncError.set(null);
    syncSuccess.set(null);
    try {
      await LedgerSyncChannel.testSyncChannelConnection(currentSyncPayload());
      syncSuccess.set(t("settings.sync.msg.testOk"));
      toastSuccess(t("settings.sync.msg.testOk"));
    } catch (err) {
      syncError.set(reportAppError(err));
    } finally {
      syncBusy.set(false);
    }
  };

  const runSyncNow = async () => {
    if (syncBusy()) return;
    syncBusy.set(true);
    syncError.set(null);
    syncSuccess.set(null);
    try {
      await LedgerSyncChannel.syncNow(syncPassphrase() || null);
      syncSuccess.set(t("settings.sync.msg.synced"));
      toastSuccess(t("settings.sync.msg.synced"));
      await loadSync();
    } catch (err) {
      syncError.set(reportAppError(err));
    } finally {
      syncBusy.set(false);
    }
  };

  const publishCheckpoint = async () => {
    if (syncBusy()) return;
    syncBusy.set(true);
    syncError.set(null);
    syncSuccess.set(null);
    try {
      await LedgerSyncChannel.publishSyncCheckpoint(syncPassphrase() || null);
      syncSuccess.set(t("settings.sync.msg.checkpointPublished"));
    } catch (err) {
      syncError.set(reportAppError(err));
    } finally {
      syncBusy.set(false);
    }
  };

  const runBalanceAudit = async () => {
    auditError.set(null);
    auditResult.set(null);
    try {
      const res = await LedgerAccounts.auditBalanceCache();
      auditResult.set(JSON.stringify(res, null, 2));
    } catch (err) {
      auditError.set(reportAppError(err));
    }
  };

  const SUB_TABS: DataSubTab[] = ["backup", "location", "encryption", "sync", "repair"];

  return (
    <View testID="settings-data-tab" class="gap-3">
      <View class="flex-row flex-wrap items-center gap-1 border-b border-border pb-2">
        <Each of={SUB_TABS} key={(k) => k}>
          {(k) => (
            <Button
              testID={`settings-data-subtab-${k()}`}
              class={`h-7 px-2.5 rounded-[6px] ${
                subTab() === k() ? "bg-accent" : "hover:bg-accent/60"
              }`}
              onPress={() => subTab.set(k())}
            >
              <Text
                class={`text-[12px] ${
                  subTab() === k() ? "font-semibold text-foreground" : "text-muted-foreground"
                }`}
              >
                {t(`settings.data.tabs.${k()}`)}
              </Text>
            </Button>
          )}
        </Each>
      </View>

      <If when={subTab() === "backup"}>
        <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
          <View class="flex-row items-center justify-between">
            <Text class="text-[14px] font-semibold text-foreground">
              {t("settings.data.backup.autoTitle")}
            </Text>
            <View class="flex-row items-center gap-2">
              <Text class="text-[12px] text-muted-foreground">
                {t("settings.data.backup.autoSwitchLabel")}
              </Text>
              <Switch
                testID="settings-auto-backup-switch"
                checked={backupState()?.enabled ?? false}
                onChange={(e: { checked: boolean }) => {
                  void toggleAutoBackup(Boolean(e.checked));
                }}
              />
            </View>
          </View>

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
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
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
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    backupKeepDraft.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <Button
              class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent"
              onPress={() => {
                void (async () => {
                  const picked = await pickFolder();
                  if (picked) backupDirDraft.set(picked);
                })();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("common.browse")}</Text>
            </Button>
            <Button
              testID="settings-backup-save-dir"
              class="h-8 px-3 rounded-[8px] bg-primary"
              onPress={() => {
                void saveAutoBackupConfig();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">{t("common.save")}</Text>
            </Button>
          </View>

          <Field label={t("settings.data.encryption.passphraseLabel")}>
            <Input
              value={restorePassphrase()}
              masked
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
              onChange={(e: { value?: string; text?: string }) => {
                restorePassphrase.set(String(e.value ?? e.text ?? ""));
              }}
            />
          </Field>

          <View class="flex-row flex-wrap gap-2">
            <Button
              testID="settings-backup-create"
              class="h-8 px-3 rounded-[8px] bg-primary"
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
              class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent"
              disabled={backupBusy()}
              onPress={() => {
                void restoreFromFile();
              }}
            >
              <Text class="text-[12px] text-foreground">
                {t("settings.data.backup.restoreButton")}
              </Text>
            </Button>
            <Button
              class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent"
              onPress={() => {
                void pruneBackups();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("settings.data.backup.pruneNow")}</Text>
            </Button>
          </View>
        </View>
      </If>

      <If when={subTab() === "location"}>
        <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
          <Text class="text-[14px] font-semibold text-foreground">
            {t("settings.data.location.title")}
          </Text>
          <If when={locationErr() !== null}>
            <Text class="text-[12px] text-destructive">{locationErr()}</Text>
          </If>
          <If when={locationMsg() !== null}>
            <Text class="text-[12px] text-success">{locationMsg()}</Text>
          </If>
          <Text class="text-[12px] text-muted-foreground">
            {locationInfo()?.current_dir ?? "—"}
          </Text>
          <View class="flex-row items-end gap-2">
            <View class="flex-1">
              <Field label={t("settings.data.location.title")}>
                <Input
                  value={locationTarget()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    locationTarget.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <Button
              class="h-8 px-3 rounded-[8px] border border-border bg-card"
              onPress={() => {
                void (async () => {
                  const picked = await pickFolder();
                  if (picked) locationTarget.set(picked);
                })();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("common.browse")}</Text>
            </Button>
          </View>
          <View class="flex-row gap-2">
            <Button
              class="h-8 px-3 rounded-[8px] bg-primary"
              onPress={() => {
                void (async () => {
                  locationErr.set(null);
                  try {
                    await LedgerDataLocation.submitDataLocationChange(locationTarget(), false);
                    locationMsg.set(t("settings.dataLocation.msg.submitted"));
                    await loadLocation();
                  } catch (err) {
                    locationErr.set(reportAppError(err));
                  }
                })();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">
                {t("settings.dataLocation.apply")}
              </Text>
            </Button>
            <Button
              class="h-8 px-3 rounded-[8px] border border-border bg-card"
              onPress={() => {
                void (async () => {
                  locationErr.set(null);
                  try {
                    await LedgerDataLocation.restoreDefaultDataLocation(false);
                    locationMsg.set(t("settings.dataLocation.msg.restored"));
                    await loadLocation();
                  } catch (err) {
                    locationErr.set(reportAppError(err));
                  }
                })();
              }}
            >
              <Text class="text-[12px] text-foreground">
                {t("settings.data.location.restoreDefault")}
              </Text>
            </Button>
          </View>
        </View>
      </If>

      <If when={subTab() === "encryption"}>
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

          <Field label={t("settings.data.encryption.passphraseLabel")}>
            <Input
              testID="settings-encryption-passphrase"
              value={encPassphrase()}
              masked
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
              onChange={(e: { value?: string; text?: string }) => {
                encPassphrase.set(String(e.value ?? e.text ?? ""));
              }}
            />
          </Field>

          <If when={encStatus()?.file_encrypted === true}>
            <Field label={t("settings.encryption.newPassphrase")}>
              <Input
                testID="settings-encryption-new-passphrase"
                value={encNewPassphrase()}
                masked
                class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  encNewPassphrase.set(String(e.value ?? e.text ?? ""));
                }}
              />
            </Field>
          </If>

          <View class="flex-row flex-wrap gap-2">
            <If when={!encStatus()?.file_encrypted}>
              <Button
                testID="settings-encryption-enable-btn"
                class="h-8 px-3 rounded-[8px] bg-primary"
                disabled={encBusy()}
                onPress={() => {
                  void runEnableEncryption();
                }}
              >
                <Text class="text-[12px] text-primary-foreground">
                  {t("settings.data.encryption.enable")}
                </Text>
              </Button>
            </If>
            <If when={encStatus()?.file_encrypted === true}>
              <Button
                testID="settings-encryption-change-btn"
                class="h-8 px-3 rounded-[8px] bg-primary"
                disabled={encBusy()}
                onPress={() => {
                  void runChangePassphrase();
                }}
              >
                <Text class="text-[12px] text-primary-foreground">
                  {t("settings.encryption.change")}
                </Text>
              </Button>
              <Button
                testID="settings-encryption-disable-btn"
                class="h-8 px-3 rounded-[8px] border border-destructive/40 bg-destructive/10"
                disabled={encBusy()}
                onPress={() => {
                  void runDisableEncryption();
                }}
              >
                <Text class="text-[12px] text-destructive">
                  {t("settings.data.encryption.disable")}
                </Text>
              </Button>
            </If>
          </View>
        </View>
      </If>

      <If when={subTab() === "sync"}>
        <View
          testID="settings-sync-card"
          class="rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <Text class="text-[14px] font-semibold text-foreground">
              {t("settings.data.sync.cardTitle")}
            </Text>
            <Text class="text-[11px] text-muted-foreground">
              {syncStatus()
                ? `${t("settings.data.sync.deviceIdLabel")}: ${syncStatus()!.device_id} · ${
                    syncStatus()!.last_sync_at ?? t("settings.data.sync.neverSynced")
                  }`
                : ""}
            </Text>
          </View>

          <If when={syncWarning() !== null}>
            <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-2.5">
              <Text class="text-[12px] text-warning">{syncWarning()}</Text>
            </View>
          </If>
          <If when={syncError() !== null}>
            <View
              testID="settings-sync-error"
              class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-2.5"
            >
              <Text class="text-[12px] text-destructive">{syncError()}</Text>
            </View>
          </If>
          <If when={syncSuccess() !== null}>
            <View class="rounded-[8px] border border-success/40 bg-success/10 p-2.5">
              <Text class="text-[12px] text-success">{syncSuccess()}</Text>
            </View>
          </If>

          <View class="flex-row flex-wrap gap-3">
            <View class="flex-1 min-w-[240px]">
              <Field label={t("settings.data.sync.endpointLabel")}>
                <Input
                  testID="settings-sync-endpoint"
                  value={syncEndpoint()}
                  placeholder="https://s3.example.com"
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    syncEndpoint.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="w-[140px]">
              <Field label={t("settings.data.sync.regionLabel")}>
                <Input
                  value={syncRegion()}
                  placeholder="auto"
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    syncRegion.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="w-[160px]">
              <Field label={t("settings.data.sync.bucketLabel")}>
                <Input
                  testID="settings-sync-bucket"
                  value={syncBucket()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    syncBucket.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="w-[140px]">
              <Field label={t("settings.data.sync.prefixLabel")}>
                <Input
                  value={syncPrefix()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    syncPrefix.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
          </View>

          <View class="flex-row flex-wrap gap-3">
            <View class="flex-1 min-w-[200px]">
              <Field label={t("settings.data.sync.accessKeyLabel")}>
                <Input
                  value={syncAccessKey()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    syncAccessKey.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-[200px]">
              <Field
                label={t("settings.data.sync.secretKeyLabel")}
                helper={() =>
                  syncHasSecret() ? t("settings.data.sync.secretKeySavedPlaceholder") : null
                }
              >
                <Input
                  value={syncSecretKey()}
                  masked
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    syncSecretKey.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
          </View>

          <View class="flex-row items-center justify-between">
            <View class="flex-row items-center gap-2">
              <Text class="text-[12px] text-foreground">
                {t("settings.data.sync.pathStyleLabel")}
              </Text>
              <Switch
                checked={syncPathStyle()}
                onChange={(e: { checked: boolean }) => syncPathStyle.set(Boolean(e.checked))}
              />
            </View>
            <View class="w-[220px]">
              <Input
                value={syncPassphrase()}
                masked
                placeholder={t("settings.data.sync.passphrasePlaceholder")}
                class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  syncPassphrase.set(String(e.value ?? e.text ?? ""));
                }}
              />
            </View>
          </View>

          <View class="flex-row flex-wrap gap-2">
            <Button
              testID="settings-sync-save-btn"
              class="h-8 px-3 rounded-[8px] bg-primary"
              disabled={syncBusy()}
              onPress={() => {
                void saveSyncConfig();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">{t("common.save")}</Text>
            </Button>
            <Button
              testID="settings-sync-test-btn"
              class="h-8 px-3 rounded-[8px] border border-border bg-card"
              disabled={syncBusy()}
              onPress={() => {
                void testSyncConnection();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("settings.sync.test")}</Text>
            </Button>
            <Button
              testID="settings-sync-now-btn"
              class="h-8 px-3 rounded-[8px] border border-border bg-card"
              disabled={syncBusy()}
              onPress={() => {
                void runSyncNow();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("settings.data.sync.syncNow")}</Text>
            </Button>
            <Button
              class="h-8 px-3 rounded-[8px] border border-border bg-card"
              disabled={syncBusy()}
              onPress={() => {
                void publishCheckpoint();
              }}
            >
              <Text class="text-[12px] text-foreground">
                {t("settings.sync.publishCheckpoint")}
              </Text>
            </Button>
          </View>

          <If when={parkedOps().length > 0}>
            <View testID="settings-sync-parked" class="gap-1.5 pt-2 border-t border-border">
              <Text class="text-[12px] font-semibold text-warning">
                {t("settings.sync.parkedTitle", { count: parkedOps().length })}
              </Text>
              <Each of={parkedOps()} key={(op) => op.op_id}>
                {(op) => (
                  <View class="rounded-[6px] bg-warning/10 px-2.5 py-1.5">
                    <Text class="text-[11px] text-foreground">
                      {op().parked_at} · {op().entity}/{op().entity_id} · {op().message}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>
      </If>

      <If when={subTab() === "repair"}>
        <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
          <Text class="text-[14px] font-semibold text-foreground">
            {t("settings.data.tabs.repair")}
          </Text>
          <Button
            testID="settings-audit-balance-btn"
            class="h-8 px-3 rounded-[8px] bg-primary self-start"
            onPress={() => {
              void runBalanceAudit();
            }}
          >
            <Text class="text-[12px] text-primary-foreground">{t("settings.repair.audit")}</Text>
          </Button>
          <If when={auditError() !== null}>
            <Text class="text-[12px] text-destructive">{auditError()}</Text>
          </If>
          <If when={auditResult() !== null}>
            <View class="rounded-[8px] bg-background/60 border border-border p-2.5">
              <Text class="text-[11px] text-foreground">{auditResult()}</Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

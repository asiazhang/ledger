import { Clipboard, signal, Text, View } from "nsh";
import { Button, Input, Progress } from "nsh/base";
import { t, type TranslationKey } from "nsh/i18n";
import { LedgerSyncChannel } from "../../api";
import { AppDialog, Field, ModalCard } from "../../components";
import { errorMessage } from "../../errors";
import { reportAppError } from "../../state/desktop";
import { restartBackendAndProbe } from "../../state/encryptionGate";
import { toastError, toastSuccess } from "../../state/toast";
import type {
  SyncBootstrapOutcome,
  SyncChannelConfig,
  SyncCheckpointInfo,
  SyncCheckpointPublished,
  SyncStatus,
} from "../../types";
import {
  assessPassphraseStrengthLocal,
  computeNextCheckpointGeneration,
  formatIsoMinute,
  formatSizeMb,
  type PassphraseStrengthTier,
} from "./settingsDataHelpers";
import { SettingsSwitch } from "./SettingsSwitch";

const STRENGTH_STYLE: Record<PassphraseStrengthTier, { bar: string; text: string; key: string }> = {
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

export function SettingsSyncTab() {
  const loaded = signal(false);
  const syncStatus = signal<SyncStatus | null>(null);
  const savedConfig = signal<SyncChannelConfig | null>(null);

  const syncSpaceId = signal("default");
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

  const channelEditing = signal(false);
  const channelAdvancedOpen = signal(false);
  const advancedOpen = signal(false);

  const publishConfirmOpen = signal(false);
  const publishPrechecking = signal(false);
  const publishNextGen = signal<number | null>(null);
  const publishPassphrase = signal("");
  const publishError = signal<string | null>(null);

  const bootstrapOpen = signal(false);
  const bootstrapPrechecking = signal(false);
  const bootstrapPrecheckError = signal<string | null>(null);
  const bootstrapCheckpoint = signal<SyncCheckpointInfo | null>(null);
  const bootstrapPassphrase = signal("");
  const bootstrapError = signal<string | null>(null);
  const bootstrapping = signal(false);

  const applyConfigToDraft = (cfg: SyncChannelConfig) => {
    syncSpaceId.set(cfg.configured ? cfg.space_id : "default");
    syncEndpoint.set(cfg.endpoint);
    syncRegion.set(cfg.region);
    syncBucket.set(cfg.bucket);
    syncPrefix.set(cfg.prefix);
    syncAccessKey.set(cfg.access_key);
    syncPathStyle.set(cfg.path_style);
    syncHasSecret.set(cfg.has_secret);
    syncWarning.set(cfg.secret_warning);
    syncSecretKey.set("");
  };

  const loadSync = async () => {
    try {
      const [status, cfg] = await Promise.all([
        LedgerSyncChannel.getSyncStatus() as Promise<SyncStatus>,
        LedgerSyncChannel.getSyncChannelConfig() as Promise<SyncChannelConfig>,
      ]);
      syncStatus.set(status);
      savedConfig.set(cfg);
      applyConfigToDraft(cfg);
    } catch (err) {
      syncError.set(reportAppError(err));
    } finally {
      loaded.set(true);
    }
  };

  void loadSync();

  const isConfigured = () => Boolean(syncStatus()?.channel_configured || savedConfig()?.configured);

  const isLibraryEncrypted = () => Boolean(syncStatus()?.library_encrypted);

  const showChannelForm = () => loaded() && (!isConfigured() || channelEditing());

  const currentSyncPayload = () => ({
    space_id: syncSpaceId().trim() || undefined,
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
      channelEditing.set(false);
      channelAdvancedOpen.set(false);
      syncSuccess.set(t("settings.sync.msg.saved"));
      toastSuccess(t("settings.sync.msg.saved"));
      await loadSync();
    } catch (err) {
      syncError.set(reportAppError(err));
    } finally {
      syncBusy.set(false);
    }
  };

  const cancelChannelEdit = () => {
    const cfg = savedConfig();
    if (cfg) applyConfigToDraft(cfg);
    syncError.set(null);
    channelEditing.set(false);
    channelAdvancedOpen.set(false);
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
      const pass = isLibraryEncrypted() ? null : syncPassphrase() || null;
      await LedgerSyncChannel.syncNow(pass);
      syncSuccess.set(t("settings.sync.msg.synced"));
      toastSuccess(t("settings.sync.msg.synced"));
      await loadSync();
    } catch (err) {
      syncError.set(reportAppError(err));
    } finally {
      syncBusy.set(false);
    }
  };

  const copyDeviceId = async () => {
    const id = syncStatus()?.device_id;
    if (!id) return;
    try {
      const result = await Clipboard.writeText(id);
      if (result === "failed") {
        toastError(t("settings.data.sync.deviceIdCopyFailed"));
        return;
      }
      toastSuccess(t("settings.data.sync.deviceIdCopyOk"));
    } catch {
      toastError(t("settings.data.sync.deviceIdCopyFailed"));
    }
  };

  const requestPublishCheckpoint = async () => {
    publishConfirmOpen.set(true);
    publishPrechecking.set(true);
    publishNextGen.set(null);
    publishPassphrase.set(isLibraryEncrypted() ? "" : syncPassphrase());
    publishError.set(null);
    try {
      const info =
        (await LedgerSyncChannel.getSyncChannelCheckpoint()) as SyncCheckpointInfo | null;
      publishNextGen.set(computeNextCheckpointGeneration(info, false));
    } catch {
      publishNextGen.set(computeNextCheckpointGeneration(null, true));
    } finally {
      publishPrechecking.set(false);
    }
  };

  const confirmPublishCheckpoint = async () => {
    if (syncBusy()) return;
    syncBusy.set(true);
    publishError.set(null);
    syncError.set(null);
    syncSuccess.set(null);
    try {
      const pass = isLibraryEncrypted() ? null : publishPassphrase() || null;
      const result = (await LedgerSyncChannel.publishSyncCheckpoint(
        pass,
      )) as SyncCheckpointPublished;
      publishConfirmOpen.set(false);
      const msg = t("settings.data.sync.publishOk", {
        generation: result.generation,
        size: formatSizeMb(result.size),
      });
      syncSuccess.set(msg);
      toastSuccess(msg);
    } catch (err) {
      publishError.set(reportAppError(err));
    } finally {
      syncBusy.set(false);
    }
  };

  const openBootstrap = async () => {
    bootstrapOpen.set(true);
    bootstrapPrechecking.set(true);
    bootstrapPrecheckError.set(null);
    bootstrapCheckpoint.set(null);
    bootstrapPassphrase.set("");
    bootstrapError.set(null);
    try {
      const info =
        (await LedgerSyncChannel.getSyncChannelCheckpoint()) as SyncCheckpointInfo | null;
      bootstrapCheckpoint.set(info ?? null);
    } catch (err) {
      bootstrapPrecheckError.set(errorMessage(err));
    } finally {
      bootstrapPrechecking.set(false);
    }
  };

  const confirmBootstrap = async () => {
    if (!bootstrapCheckpoint() || bootstrapping()) return;
    bootstrapping.set(true);
    bootstrapError.set(null);
    syncError.set(null);
    let outcome: SyncBootstrapOutcome;
    try {
      outcome = (await LedgerSyncChannel.bootstrapSyncFromChannel(
        bootstrapPassphrase() || null,
      )) as SyncBootstrapOutcome;
      bootstrapOpen.set(false);
    } catch (err) {
      bootstrapError.set(errorMessage(err));
      bootstrapping.set(false);
      return;
    }
    const msg = t("settings.data.sync.bootstrapOk", {
      generation: outcome.generation,
      size: formatSizeMb(outcome.size),
      reencrypted: outcome.reencrypted ? t("settings.data.sync.bootstrapReencrypted") : "",
    });
    try {
      await restartBackendAndProbe();
      syncSuccess.set(msg);
      toastSuccess(msg);
    } catch (err) {
      syncError.set(reportAppError(err));
    } finally {
      bootstrapping.set(false);
    }
  };

  const statusBadge = () => {
    if (!isConfigured()) {
      return {
        label: t("settings.data.sync.statusUnconfigured"),
        wrap: "bg-muted",
        text: "text-muted-foreground",
      };
    }
    if (syncStatus()?.failure_alerting) {
      return {
        label: t("settings.data.sync.statusFailing"),
        wrap: "bg-destructive/15",
        text: "text-destructive",
      };
    }
    return {
      label: t("settings.data.sync.statusReady"),
      wrap: "bg-success/15",
      text: "text-success",
    };
  };

  const lastSyncSummary = () => {
    const status = syncStatus();
    if (!status) return "";
    if (status.last_sync_at) {
      return `${t("settings.data.sync.lastSyncAt")}：${formatIsoMinute(status.last_sync_at)}`;
    }
    return (status.consecutive_failures ?? 0) > 0
      ? t("settings.data.sync.neverSyncedFailing")
      : t("settings.data.sync.neverSynced");
  };

  const lastFailureReason = () => {
    const code = syncStatus()?.last_failure_code;
    return code ? errorMessage({ code, message: code }) : "";
  };

  const lastFailureTime = () => {
    const at = syncStatus()?.last_failure_at;
    return at ? formatIsoMinute(at) : "";
  };

  const channelSummaryText = () => {
    const cfg = savedConfig();
    const bucket = cfg?.bucket || syncBucket();
    const space = cfg?.space_id || syncSpaceId() || "default";
    return t("settings.data.sync.channelSummary", { bucket, space });
  };

  const syncPassphraseStrength = () => assessPassphraseStrengthLocal(syncPassphrase());

  return (
    <View testID="settings-sync-card" class="gap-3">
      <View
        testID="settings-sync-status-card"
        class="rounded-[12px] border border-border bg-card p-4 gap-3"
      >
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <Text class="text-[14px] font-semibold text-foreground">
              {t("settings.data.sync.cardTitle")}
            </Text>
            <If when={loaded()}>
              <View
                testID="settings-sync-status-badge"
                class={`rounded-[5px] px-2 py-0.5 ${statusBadge().wrap}`}
              >
                <Text class={`text-[11px] font-medium ${statusBadge().text}`}>
                  {statusBadge().label}
                </Text>
              </View>
            </If>
          </View>
          <If when={loaded() && isConfigured()}>
            <Button
              testID="settings-sync-now-btn"
              class="h-8 px-3 rounded-[6px] bg-primary disabled:opacity-45 items-center justify-center"
              disabled={syncBusy()}
              onPress={() => {
                void runSyncNow();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">
                {t("settings.data.sync.syncNow")}
              </Text>
            </Button>
          </If>
        </View>

        <If when={loaded() && !isConfigured()}>
          <Text testID="settings-sync-unconfigured-hint" class="text-[12px] text-muted-foreground">
            {t("settings.data.sync.unconfiguredHint")}
          </Text>
        </If>

        <If when={loaded() && isConfigured()}>
          <View class="gap-2.5">
            <Text testID="settings-sync-last-sync" class="text-[12px] text-muted-foreground">
              {lastSyncSummary()}
            </Text>

            <If when={isLibraryEncrypted()}>
              <Text testID="settings-sync-encrypted-hint" class="text-[12px] text-muted-foreground">
                {t("settings.data.sync.encryptedHint")}
              </Text>
            </If>

            <If when={!isLibraryEncrypted()}>
              <View testID="settings-sync-plaintext-warning" class="gap-2">
                <Text class="text-[12px] text-muted-foreground">
                  {t("settings.data.sync.plaintextWarning")}
                </Text>
                <View class="max-w-[360px] gap-1.5">
                  <Field
                    label={t("settings.data.sync.passphraseLabel")}
                    helper={() => t("settings.data.sync.passphraseSessionHint")}
                  >
                    <Input
                      testID="settings-sync-passphrase"
                      value={syncPassphrase()}
                      masked
                      placeholder={t("settings.data.sync.passphrasePlaceholder")}
                      class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                      onChange={(e: { value?: string; text?: string }) => {
                        syncPassphrase.set(String(e.value ?? e.text ?? ""));
                      }}
                    />
                  </Field>
                  <If when={syncPassphraseStrength() !== null}>
                    <View
                      testID="settings-sync-passphrase-strength"
                      class="flex-row items-center gap-2"
                    >
                      <Progress
                        value={syncPassphraseStrength()!.percent}
                        accessibilityLabel={t(
                          STRENGTH_STYLE[syncPassphraseStrength()!.tier].key as TranslationKey,
                        )}
                        class="flex-1"
                        trackClass="h-1.5 rounded-full bg-muted overflow-hidden"
                        indicatorClass={`h-1.5 rounded-full ${STRENGTH_STYLE[syncPassphraseStrength()!.tier].bar}`}
                      />
                      <Text
                        class={`text-[11px] font-medium ${STRENGTH_STYLE[syncPassphraseStrength()!.tier].text}`}
                      >
                        {t(STRENGTH_STYLE[syncPassphraseStrength()!.tier].key as TranslationKey)}
                      </Text>
                    </View>
                  </If>
                </View>
              </View>
            </If>
          </View>
        </If>

        <If when={Boolean(syncStatus()?.failure_alerting)}>
          <View
            testID="settings-sync-failure-alert"
            class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-2.5"
          >
            <Text class="text-[12px] text-destructive">
              {t("settings.data.sync.failureAlert", {
                count: syncStatus()?.consecutive_failures ?? 0,
                time: lastFailureTime(),
                reason: lastFailureReason(),
              })}
            </Text>
          </View>
        </If>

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
      </View>

      <If when={loaded()}>
        <View
          testID="settings-sync-channel-card"
          class="rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <If
            when={showChannelForm()}
            else={
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <View class="gap-0.5 flex-1 min-w-0">
                  <Text class="text-[13px] font-semibold text-foreground">
                    {t("settings.data.sync.channelTitle")}
                  </Text>
                  <Text
                    testID="settings-sync-channel-summary"
                    class="text-[12px] text-muted-foreground truncate"
                  >
                    {channelSummaryText()}
                  </Text>
                </View>
                <Button
                  testID="settings-sync-edit-channel-btn"
                  class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                  onPress={() => {
                    syncError.set(null);
                    syncSuccess.set(null);
                    channelEditing.set(true);
                  }}
                >
                  <Text class="text-[12px] text-foreground">
                    {t("settings.data.sync.channelEdit")}
                  </Text>
                </Button>
              </View>
            }
          >
            <Text class="text-[13px] font-semibold text-foreground">
              {t("settings.data.sync.channelTitle")}
            </Text>

            <View class="flex-row flex-wrap gap-3">
              <View class="flex-1 min-w-[240px]">
                <Field label={t("settings.data.sync.endpointLabel")}>
                  <Input
                    testID="settings-sync-endpoint"
                    value={syncEndpoint()}
                    placeholder={t("settings.data.sync.endpointPlaceholder")}
                    class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                    onChange={(e: { value?: string; text?: string }) => {
                      syncEndpoint.set(String(e.value ?? e.text ?? ""));
                    }}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-[180px]">
                <Field label={t("settings.data.sync.bucketLabel")}>
                  <Input
                    testID="settings-sync-bucket"
                    value={syncBucket()}
                    placeholder={t("settings.data.sync.bucketPlaceholder")}
                    class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                    onChange={(e: { value?: string; text?: string }) => {
                      syncBucket.set(String(e.value ?? e.text ?? ""));
                    }}
                  />
                </Field>
              </View>
            </View>

            <View class="flex-row flex-wrap gap-3">
              <View class="flex-1 min-w-[200px]">
                <Field label={t("settings.data.sync.accessKeyLabel")}>
                  <Input
                    testID="settings-sync-access-key"
                    value={syncAccessKey()}
                    placeholder={t("settings.data.sync.accessKeyPlaceholder")}
                    class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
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
                    testID="settings-sync-secret-key"
                    value={syncSecretKey()}
                    masked
                    placeholder={t("settings.data.sync.secretKeyPlaceholder")}
                    class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                    onChange={(e: { value?: string; text?: string }) => {
                      syncSecretKey.set(String(e.value ?? e.text ?? ""));
                    }}
                  />
                </Field>
              </View>
            </View>

            <View class="gap-2.5 pt-1 border-t border-border/60">
              <Button
                testID="settings-sync-channel-advanced-toggle"
                class="flex-row items-center gap-1.5 self-start py-1"
                onPress={() => channelAdvancedOpen.set(!channelAdvancedOpen())}
              >
                <Text class="text-[12px] font-medium text-muted-foreground">
                  {`${channelAdvancedOpen() ? "▾" : "▸"} ${t("settings.data.sync.channelAdvanced")}`}
                </Text>
              </Button>

              <If when={channelAdvancedOpen()}>
                <View testID="settings-sync-channel-advanced-section" class="gap-3">
                  <View class="flex-row flex-wrap gap-3">
                    <View class="flex-1 min-w-[140px]">
                      <Field label={t("settings.data.sync.regionLabel")}>
                        <Input
                          testID="settings-sync-region"
                          value={syncRegion()}
                          placeholder={t("settings.data.sync.regionPlaceholder")}
                          class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                          onChange={(e: { value?: string; text?: string }) => {
                            syncRegion.set(String(e.value ?? e.text ?? ""));
                          }}
                        />
                      </Field>
                    </View>
                    <View class="flex-1 min-w-[160px]">
                      <Field label={t("settings.data.sync.prefixLabel")}>
                        <Input
                          testID="settings-sync-prefix"
                          value={syncPrefix()}
                          placeholder={t("settings.data.sync.prefixPlaceholder")}
                          class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                          onChange={(e: { value?: string; text?: string }) => {
                            syncPrefix.set(String(e.value ?? e.text ?? ""));
                          }}
                        />
                      </Field>
                    </View>
                    <View class="flex-1 min-w-[160px]">
                      <Field label={t("settings.data.sync.spaceLabel")}>
                        <Input
                          testID="settings-sync-space"
                          value={syncSpaceId()}
                          placeholder={t("settings.data.sync.spacePlaceholder")}
                          class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                          onChange={(e: { value?: string; text?: string }) => {
                            syncSpaceId.set(String(e.value ?? e.text ?? ""));
                          }}
                        />
                      </Field>
                    </View>
                  </View>
                  <Text class="text-[11px] text-muted-foreground">
                    {t("settings.data.sync.spaceHint")}
                  </Text>
                  <View class="flex-row items-center gap-2">
                    <SettingsSwitch
                      checked={syncPathStyle}
                      accessibilityLabel={t("settings.data.sync.pathStyleLabel")}
                      onChange={(next) => syncPathStyle.set(next)}
                    />
                    <Text class="text-[12px] text-foreground">
                      {t("settings.data.sync.pathStyleLabel")}
                    </Text>
                  </View>
                </View>
              </If>
            </View>

            <View class="flex-row flex-wrap gap-2 pt-1">
              <Button
                testID="settings-sync-save-btn"
                class="h-8 px-3 rounded-[6px] bg-primary disabled:opacity-45 items-center justify-center"
                disabled={syncBusy()}
                onPress={() => {
                  void saveSyncConfig();
                }}
              >
                <Text class="text-[12px] text-primary-foreground">
                  {t("settings.data.sync.saveChannel")}
                </Text>
              </Button>
              <Button
                testID="settings-sync-test-btn"
                class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent disabled:opacity-45 items-center justify-center"
                disabled={syncBusy()}
                onPress={() => {
                  void testSyncConnection();
                }}
              >
                <Text class="text-[12px] text-foreground">{t("settings.sync.test")}</Text>
              </Button>
              <If when={isConfigured()}>
                <Button
                  testID="settings-sync-cancel-edit-btn"
                  class="h-8 px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent disabled:opacity-45 items-center justify-center"
                  disabled={syncBusy()}
                  onPress={cancelChannelEdit}
                >
                  <Text class="text-[12px] text-secondary-foreground">{t("common.cancel")}</Text>
                </Button>
              </If>
            </View>
          </If>
        </View>
      </If>

      <If when={loaded()}>
        <View
          testID="settings-sync-advanced-card"
          class="rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <Button
            testID="settings-sync-advanced-toggle"
            class="flex-row items-center justify-between"
            onPress={() => advancedOpen.set(!advancedOpen())}
          >
            <Text class="text-[13px] font-semibold text-foreground">
              {`${advancedOpen() ? "▾" : "▸"} ${t("settings.data.sync.advancedTitle")}`}
            </Text>
          </Button>

          <If when={advancedOpen()}>
            <View
              testID="settings-sync-advanced-section"
              class="gap-3 pt-2 border-t border-border/60"
            >
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <View class="gap-0.5 flex-1 min-w-0">
                  <Text class="text-[12px] font-medium text-foreground">
                    {t("settings.data.sync.deviceIdLabel")}
                  </Text>
                  <Text testID="settings-sync-device-id" class="text-[12px] text-muted-foreground">
                    {syncStatus()?.device_id ?? ""}
                  </Text>
                </View>
                <Button
                  testID="settings-sync-copy-device-id"
                  class="h-7 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent disabled:opacity-45 items-center justify-center"
                  disabled={!syncStatus()?.device_id}
                  onPress={() => {
                    void copyDeviceId();
                  }}
                >
                  <Text class="text-[12px] text-foreground">
                    {t("settings.data.sync.deviceIdCopy")}
                  </Text>
                </Button>
              </View>

              <View class="gap-2 pt-3 border-t border-border/60">
                <Text class="text-[12px] font-medium text-foreground">
                  {t("settings.data.sync.checkpointTitle")}
                </Text>
                <Text class="text-[11px] leading-[1.5] text-muted-foreground">
                  {t("settings.data.sync.checkpointHint")}
                </Text>
                <View class="flex-row flex-wrap items-center gap-2">
                  <Button
                    testID="settings-sync-publish-checkpoint"
                    class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent disabled:opacity-45 items-center justify-center"
                    disabled={syncBusy() || !isConfigured()}
                    onPress={() => {
                      void requestPublishCheckpoint();
                    }}
                  >
                    <Text class="text-[12px] text-foreground">
                      {t("settings.data.sync.publishCheckpoint")}
                    </Text>
                  </Button>
                  <View class="flex-row items-center gap-2">
                    <Button
                      testID="settings-sync-bootstrap-btn"
                      class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent disabled:opacity-45 items-center justify-center"
                      disabled={syncBusy() || !isConfigured()}
                      onPress={() => {
                        void openBootstrap();
                      }}
                    >
                      <Text class="text-[12px] text-foreground">
                        {t("settings.data.sync.bootstrapTitle")}
                      </Text>
                    </Button>
                    <Text class="text-[11px] text-muted-foreground">
                      {t("settings.data.sync.bootstrapEmptyOnlyHint")}
                    </Text>
                  </View>
                </View>
              </View>
            </View>
          </If>
        </View>
      </If>

      <AppDialog
        name="settings-sync-publish-confirm"
        testID="settings-sync-publish-confirm-modal"
        open={() => publishConfirmOpen()}
        onOpenChange={(next) => {
          if (!next && !syncBusy()) publishConfirmOpen.set(false);
        }}
        closeOnEscape={!syncBusy()}
      >
        <ModalCard
          testID="settings-sync-publish-confirm-modal-card"
          width={440}
          contentClass="p-5 gap-3.5"
        >
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("settings.data.sync.publishConfirmTitle")}
          </Text>
          <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3">
            <Text class="text-[12px] font-medium text-warning">
              {publishNextGen() !== null
                ? t("settings.data.sync.publishConfirmStrong", {
                    generation: publishNextGen()!,
                  })
                : t("settings.data.sync.publishConfirmStrongUnknown")}
            </Text>
          </View>
          <Text class="text-[12px] leading-[1.5] text-muted-foreground">
            {t("settings.data.sync.publishConfirmDetail")}
          </Text>
          <If when={!isLibraryEncrypted()}>
            <Field label={t("settings.data.sync.publishPassphraseLabel")}>
              <Input
                testID="settings-sync-publish-passphrase"
                value={publishPassphrase()}
                masked
                disabled={syncBusy()}
                placeholder={t("settings.data.sync.passphrasePlaceholder")}
                class="h-8 rounded-[6px] border border-input bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  publishPassphrase.set(String(e.value ?? e.text ?? ""));
                }}
              />
            </Field>
          </If>
          <If when={publishError() !== null}>
            <View
              testID="settings-sync-publish-error"
              class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-2.5"
            >
              <Text class="text-[12px] text-destructive">{publishError()}</Text>
            </View>
          </If>
          <View class="flex-row justify-end gap-2">
            <Button
              testID="settings-sync-publish-confirm-modal-cancel"
              disabled={syncBusy()}
              class="h-8 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center"
              onPress={() => publishConfirmOpen.set(false)}
            >
              <Text class="text-[13px] text-secondary-foreground">
                {t("settings.data.sync.publishConfirmCancel")}
              </Text>
            </Button>
            <Button
              testID="settings-sync-publish-confirm-modal-confirm"
              disabled={syncBusy() || publishPrechecking()}
              class="h-8 px-3 rounded-[6px] bg-warning items-center justify-center disabled:opacity-45"
              onPress={() => {
                void confirmPublishCheckpoint();
              }}
            >
              <Text class="text-[13px] font-medium text-foreground">
                {t("settings.data.sync.publishConfirmOk")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="settings-sync-bootstrap"
        testID="settings-sync-bootstrap-modal"
        open={() => bootstrapOpen()}
        onOpenChange={(next) => {
          if (!next && !bootstrapping()) bootstrapOpen.set(false);
        }}
        closeOnEscape={!bootstrapping()}
      >
        <ModalCard
          testID="settings-sync-bootstrap-modal-card"
          width={460}
          contentClass="p-5 gap-3.5"
        >
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("settings.data.sync.bootstrapModalTitle")}
          </Text>
          <View
            testID="settings-sync-bootstrap-modal-warning"
            class="rounded-[8px] border border-warning/40 bg-warning/10 p-3"
          >
            <Text class="text-[12px] text-warning">{t("settings.data.sync.bootstrapWarning")}</Text>
          </View>

          <If
            when={bootstrapPrechecking()}
            else={
              <If
                when={bootstrapPrecheckError() !== null}
                else={
                  <If
                    when={bootstrapCheckpoint() !== null}
                    else={
                      <View
                        testID="settings-sync-bootstrap-modal-not-found"
                        class="rounded-[8px] border border-primary/40 bg-primary/10 p-2.5"
                      >
                        <Text class="text-[12px] text-foreground">
                          {t("settings.data.sync.bootstrapNotFound")}
                        </Text>
                      </View>
                    }
                  >
                    <Text
                      testID="settings-sync-bootstrap-modal-found"
                      class="text-[12px] font-medium text-foreground"
                    >
                      {t("settings.data.sync.bootstrapFound", {
                        generation: bootstrapCheckpoint()!.generation,
                        size: formatSizeMb(bootstrapCheckpoint()!.size),
                      })}
                    </Text>
                  </If>
                }
              >
                <View
                  testID="settings-sync-bootstrap-modal-precheck-error"
                  class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-2.5"
                >
                  <Text class="text-[12px] text-destructive">
                    {t("settings.data.sync.bootstrapPrecheckFailed", {
                      msg: bootstrapPrecheckError()!,
                    })}
                  </Text>
                </View>
              </If>
            }
          >
            <Text
              testID="settings-sync-bootstrap-modal-prechecking"
              class="text-[12px] text-muted-foreground"
            >
              {t("settings.data.sync.bootstrapPrechecking")}
            </Text>
          </If>

          <Input
            testID="settings-sync-bootstrap-modal-passphrase"
            value={bootstrapPassphrase()}
            masked
            disabled={bootstrapping() || !bootstrapCheckpoint()}
            placeholder={t("settings.data.sync.bootstrapPassphrasePlaceholder")}
            class="h-8 rounded-[6px] border border-input bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              bootstrapPassphrase.set(String(e.value ?? e.text ?? ""));
            }}
            onSubmit={() => {
              void confirmBootstrap();
            }}
          />

          <If when={bootstrapError() !== null}>
            <View
              testID="settings-sync-bootstrap-modal-error"
              class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-2.5"
            >
              <Text class="text-[12px] text-destructive">{bootstrapError()}</Text>
            </View>
          </If>

          <View class="flex-row justify-end gap-2">
            <Button
              testID="settings-sync-bootstrap-modal-cancel"
              disabled={bootstrapping()}
              class="h-8 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center"
              onPress={() => bootstrapOpen.set(false)}
            >
              <Text class="text-[13px] text-secondary-foreground">
                {t("settings.data.sync.bootstrapCancel")}
              </Text>
            </Button>
            <Button
              testID="settings-sync-bootstrap-modal-confirm"
              disabled={!bootstrapCheckpoint() || bootstrapping()}
              class="h-8 px-3 rounded-[6px] bg-warning items-center justify-center disabled:opacity-45"
              onPress={() => {
                void confirmBootstrap();
              }}
            >
              <Text class="text-[13px] font-medium text-foreground">
                {t("settings.data.sync.bootstrapConfirm")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>
    </View>
  );
}

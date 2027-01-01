import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { resetOverlays } from "../../overlayRegistry";
import { resetAppStore } from "../../state/appStore";
import { THEME_PRESETS, getThemePreset, toNshTheme } from "../../theme";
import { resetBookStore } from "../../state/bookStore";
import { resetDesktopState } from "../../state/desktop";
import { resetEncryptionGateState } from "../../state/encryptionGate";
import { resetFeatureToggles } from "../../state/featureToggles";
import { resetReferenceStore } from "../../state/referenceStore";
import { resetRouter } from "../../state/router";
import { normalizeSettingsTab, resolveFxSyncStatus } from "./SettingsView";
import { encodeQrMatrix } from "./qrMatrix";
import { decodeSyncPairingUri, encodeSyncPairingUri } from "./syncPairing";
import { resetShortcutState } from "../../state/shortcuts";
import { resetSidebarOrder } from "../../state/sidebarOrder";
import { resetStorageCache } from "../../state/storage";
import { clearAllToasts } from "../../state/toast";
import {
  assessPassphraseStrengthLocal,
  computeNextCheckpointGeneration,
  formatByteSize,
  formatIsoMinute,
  formatSizeMb,
  isPassphraseTooShort,
  resolveSchemaCompat,
  restoreCrossModeWarningKey,
} from "./settingsDataHelpers";

function resetAllState() {
  resetOverlays();
  resetStorageCache();
  resetAppStore();
  resetFeatureToggles();
  resetSidebarOrder();
  resetRouter();
  resetReferenceStore();
  resetBookStore();
  resetEncryptionGateState();
  resetShortcutState();
  resetDesktopState();
  clearAllToasts();
  setLocale("zh-Hans");
}

function createBaseMock(overrides?: {
  native?: Record<string, {} | null | ((...args: any[]) => unknown)>;
  desktop?: Record<string, {} | null | ((...args: any[]) => unknown)>;
}) {
  return {
    "nsh/desktop": {
      "FileDialog.openFile": async () => null,
      "FileDialog.openFolder": async () => null,
      "FileDialog.saveFile": async () => null,
      ...overrides?.desktop,
    },
    "ledger-native": {
      "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.restartApp": async () => ({ phase: "ready" }),
      "LedgerRuntime.latestEventSeq": () => 0,
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.appBuildInfo": () => ({ version: "0.12.0", commit: "abc1234" }),
      "LedgerRuntime.logFrontendError": () => {},
      "LedgerRuntime.prepareExit": async () => {},
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", minor_units: 2 },
      ],
      "LedgerAccounts.listAccounts": async () => [],
      "LedgerAccounts.auditBalanceCache": async () => ({
        accounts_checked: 2,
        drifts: [],
        repaired: false,
      }),
      "LedgerCategories.listCategories": async () => [],
      "LedgerMerchants.listMerchants": async () => [],
      "LedgerInsurer.listInsurers": async () => [],
      "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
      "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      "LedgerBook.listBooks": async () => ({
        books: [{ id: "default", name: "默认账本", path: "/tmp/default" }],
        active_id: "default",
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerDashboard.dashboardOverview": async () => ({
        native_currency: "CNY",
        net_worth_cents: 0,
        total_assets_cents: 0,
        total_liabilities_cents: 0,
        liquid_cash_cents: 0,
        investable_assets_cents: 0,
        physical_assets_cents: 0,
        month_income_cents: 0,
        month_expense_cents: 0,
        month_refund_cents: 0,
        month_net_cents: 0,
        recent_transactions: [],
        upcoming_scheduled: [],
        upcoming_loans: [],
        expiring_policies: [],
        active_goals: [],
        budget_summary: null,
        net_worth_mini_trend: [],
        portfolio_stats: null,
      }),
      "LedgerScheduled.setAutoExecutionEnabled": () => {},
      "LedgerDataLocation.getDataLocationInfo": async () => ({
        active_dir: "/tmp/ledger",
        configured_dir: null,
        pending_restart: false,
        fallback_reason: null,
      }),
      "LedgerBackup.getAutoBackupState": async () => ({
        enabled: true,
        last_backup_at: "2026-12-26T08:15:00Z",
        consecutive_failures: 0,
        failure_alerting: false,
      }),
      "LedgerBackup.listBackups": async () => [],
      "LedgerBackup.getBookFingerprint": async () => "fp-9a8b7c6d",
      "LedgerBackup.getDeviceId": async () => "dev-mac-01",
      "LedgerBackup.getBackupMeta": async () => ({
        kind: "manual",
        encrypted: false,
        created_at: "2026-12-25T10:30:00Z",
        app_version: "0.12.0",
        schema_version: 20,
        device_id: "dev-mac-01",
        size_bytes: 2048,
        expected_schema_version: 20,
      }),
      "LedgerBackup.restoreBackup": async () => ({
        schema_version: 20,
        restored_at: "2026-12-27T08:00:00Z",
      }),
      "LedgerEncryption.getEncryptionStatus": async () => ({
        locked: false,
        file_encrypted: false,
      }),
      "LedgerEncryption.getRememberPassphraseSupport": async () => ({
        supported: false,
        mode: "biometry",
      }),
      "LedgerSyncChannel.getSyncStatus": async () => ({
        device_id: "dev-mac-01",
        channel_configured: true,
        last_sync_at: null,
        parked_count: 0,
        library_encrypted: false,
        last_failure_at: null,
        last_failure_code: null,
        consecutive_failures: 0,
        failure_alerting: false,
      }),
      "LedgerSyncChannel.getSyncChannelConfig": async () => ({
        space_id: "default",
        endpoint: "https://s3.example.com",
        region: "auto",
        bucket: "ledger",
        prefix: "",
        access_key: "ak",
        has_secret: true,
        secret_warning: null,
        path_style: false,
        configured: true,
      }),
      "LedgerSyncChannel.getParkedOps": async () => [],
      "LedgerSyncChannel.getSyncChannelCheckpoint": async () => null,
      ...overrides?.native,
    },
  };
}

async function openSettingsSection(
  app: Awaited<ReturnType<typeof open>>,
  tab: "backup" | "sync" | "encryption" | "location" | "repair" = "backup",
) {
  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press(`id:settings-tab-${tab}`);
}

test("settings data helpers format values, evaluate schema compatibility, and score passphrases", () => {
  expect(formatByteSize(512)).toBe("512 B");
  expect(formatByteSize(2048)).toBe("2.0 KB");
  expect(formatByteSize(2 * 1024 * 1024)).toBe("2.0 MB");
  expect(formatSizeMb(1536 * 1024)).toBe("1.5 MB");
  expect(formatIsoMinute("2026-12-27T08:15:42Z")).toBe("2026-12-27 08:15");
  expect(resolveSchemaCompat(20, 20)).toBe("same");
  expect(resolveSchemaCompat(18, 20)).toBe("older");
  expect(resolveSchemaCompat(21, 20)).toBe("newer");
  expect(resolveSchemaCompat(null, 20)).toBe("unknown");
  expect(restoreCrossModeWarningKey(true, true)).toBeNull();
  expect(restoreCrossModeWarningKey(true, false)).toBe("settings.data.msg.restoreToEncryptedWarn");
  expect(restoreCrossModeWarningKey(false, true)).toBe("settings.data.msg.restoreToPlaintextWarn");
  expect(isPassphraseTooShort("")).toBe(false);
  expect(isPassphraseTooShort("1234567")).toBe(true);
  expect(isPassphraseTooShort("12345678")).toBe(false);
  expect(assessPassphraseStrengthLocal("")).toBeNull();
  expect(assessPassphraseStrengthLocal("12345678")?.tier).toBe("weak");
  expect(assessPassphraseStrengthLocal("Str0ng!Pass#2026")?.tier).toBe("very-strong");
  expect(computeNextCheckpointGeneration(null, false)).toBe(1);
  expect(computeNextCheckpointGeneration(null, true)).toBeNull();
  expect(computeNextCheckpointGeneration({ generation: 4 }, false)).toBe(5);
});

test("backup tab lists managed backups, shows fingerprint/device/alert, prechecks restore, and skips restoreBackup on cancel", async () => {
  resetAllState();
  let restoreCalls = 0;
  let restartCalls = 0;
  let metaCalls = 0;
  let metaMode: "newer" | "encrypted" | "fail" = "encrypted";
  let bootPhase: "ready" | "locked" = "ready";

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    storage: {
      backup_dir: JSON.stringify("/tmp/backups"),
    },
    modules: createBaseMock({
      desktop: {
        "FileDialog.openFile": async () => "/tmp/backups/b1.zip",
      },
      native: {
        "LedgerRuntime.getBootStatus": () => ({ phase: bootPhase, error_code: null }),
        "LedgerRuntime.restartApp": async () => {
          restartCalls += 1;
          bootPhase = "locked";
          return { phase: bootPhase };
        },
        "LedgerBackup.getAutoBackupState": async () => ({
          enabled: true,
          last_backup_at: "2026-12-26T08:15:00Z",
          consecutive_failures: 3,
          failure_alerting: true,
        }),
        "LedgerBackup.listBackups": async () => [
          {
            file_name: "ledger-20261226.zip",
            path: "/tmp/backups/ledger-20261226.zip",
            size_bytes: 4096,
            created_at: "2026-12-26T08:15:00Z",
            kind: "auto",
            encrypted: true,
            source_device_id: "dev-mac-01",
            source_unknown: false,
          },
          {
            file_name: "ledger-legacy.zip",
            path: "/tmp/backups/ledger-legacy.zip",
            size_bytes: 1024,
            created_at: "2026-12-20T09:00:00Z",
            kind: "manual",
            encrypted: false,
            source_device_id: null,
            source_unknown: true,
          },
        ],
        "LedgerBackup.getBackupMeta": async () => {
          metaCalls += 1;
          if (metaMode === "fail") {
            throw { code: "backup.corrupt", message: "损坏的备份" };
          }
          if (metaMode === "newer") {
            return {
              kind: "manual",
              encrypted: false,
              created_at: "2026-12-27T01:00:00Z",
              app_version: "0.13.0",
              schema_version: 25,
              device_id: "dev-new",
              size_bytes: 8192,
              expected_schema_version: 20,
            };
          }
          return {
            kind: "manual",
            encrypted: true,
            created_at: "2026-12-25T10:30:00Z",
            app_version: "0.11.0",
            schema_version: 18,
            device_id: "dev-other",
            size_bytes: 3072,
            expected_schema_version: 20,
          };
        },
        "LedgerBackup.restoreBackup": async (_path: string, pass: string | null) => {
          restoreCalls += 1;
          if (pass !== "backup-secret") {
            throw { code: "encryption.passphrase-incorrect", message: "口令不正确" };
          }
          return { schema_version: 18, restored_at: "2026-12-27T08:00:00Z" };
        },
      },
    }),
  });

  await openSettingsSection(app, "backup");
  await app.waitFor("id:settings-backup-list-row-ledger-20261226.zip");
  await app.waitFor("id:settings-backup-list-row-ledger-legacy.zip");
  expect(app.texts("id:settings-backup-fingerprint")[0]).toContain("fp-9a8b7c6d");
  expect(app.texts("id:settings-backup-device-id")[0]).toContain("dev-mac-01");
  expect(app.shows("id:settings-backup-failure-alert")).toBe(true);

  await app.press("id:settings-backup-restore");
  await app.waitFor("id:settings-backup-restore-modal");
  expect(metaCalls).toBe(1);
  expect(app.shows("id:settings-backup-restore-modal-preview")).toBe(true);
  expect(app.shows("id:settings-backup-restore-modal-upgrade")).toBe(true);
  expect(app.shows("id:settings-backup-restore-modal-cross-mode")).toBe(true);
  expect(app.texts("id:settings-backup-restore-modal-preview-device")[0]).toContain("dev-other");
  expect(app.texts("id:settings-backup-restore-modal-preview-size")[0]).toContain("3.0 KB");

  await app.press("id:settings-backup-restore-modal-cancel");
  await app.waitUntil(() => !app.shows("id:settings-backup-restore-modal"));
  expect(restoreCalls).toBe(0);
  expect(restartCalls).toBe(0);

  metaMode = "fail";
  await app.press("id:settings-backup-restore");
  await app.waitFor("id:settings-backup-error");
  expect(app.shows("id:settings-backup-restore-modal")).toBe(false);
  expect(restoreCalls).toBe(0);

  metaMode = "newer";
  await app.press("id:settings-backup-restore");
  await app.waitFor("id:settings-backup-restore-modal-incompatible");
  expect(app.enabled("id:settings-backup-restore-modal-confirm")).toBe(false);
  expect(restoreCalls).toBe(0);
  await app.press("id:settings-backup-restore-modal-cancel");
  await app.waitUntil(() => !app.shows("id:settings-backup-restore-modal"));

  metaMode = "encrypted";
  await app.press("id:settings-backup-restore");
  await app.waitFor("id:settings-backup-restore-modal-passphrase");
  await app.type("id:settings-backup-restore-modal-passphrase", "wrong");
  await app.press("id:settings-backup-restore-modal-confirm");
  await app.waitFor("id:settings-backup-restore-modal-error");
  expect(app.shows("id:settings-backup-restore-modal")).toBe(true);

  await app.clear("id:settings-backup-restore-modal-passphrase");
  await app.type("id:settings-backup-restore-modal-passphrase", "backup-secret");
  await app.press("id:settings-backup-restore-modal-confirm");
  await app.waitFor("id:unlock-screen");
  expect(restoreCalls).toBe(2);
  expect(restartCalls).toBe(1);
});

test("encryption tab enforces validation, confirmation modals, and auto-unlock management", async () => {
  resetAllState();
  let fileEncrypted = false;
  let enableCalls = 0;
  let changeCalls = 0;
  let disableCalls = 0;
  let remembered = "";
  let clearCalls = 0;

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerEncryption.getEncryptionStatus": async () => ({
          locked: false,
          file_encrypted: fileEncrypted,
        }),
        "LedgerEncryption.getRememberPassphraseSupport": async () => ({
          supported: true,
          mode: "dev-fallback",
        }),
        "LedgerEncryption.enableEncryption": async () => {
          enableCalls += 1;
          fileEncrypted = true;
        },
        "LedgerEncryption.setRememberPassphrase": async (pass: string) => {
          if (pass !== "Str0ng!Pass#2026" && pass !== "N3w!Pass#2027") {
            throw { code: "encryption.passphrase-incorrect", message: "口令错误" };
          }
          remembered = pass;
        },
        "LedgerEncryption.clearRememberPassphrase": async () => {
          clearCalls += 1;
          remembered = "";
        },
        "LedgerEncryption.changeEncryptionPassphrase": async () => {
          changeCalls += 1;
        },
        "LedgerEncryption.disableEncryption": async () => {
          disableCalls += 1;
          fileEncrypted = false;
        },
      },
    }),
  });

  await openSettingsSection(app, "encryption");
  await app.waitFor("id:settings-encryption-card");

  await app.type("id:settings-encryption-passphrase", "short");
  await app.waitFor("id:settings-encryption-passphrase-error");
  await app.waitFor("id:settings-encryption-strength");

  await app.clear("id:settings-encryption-passphrase");
  await app.type("id:settings-encryption-passphrase", "Str0ng!Pass#2026");
  await app.type("id:settings-encryption-confirm-passphrase", "different-pass");
  await app.waitFor("id:settings-encryption-confirm-error");
  expect(app.enabled("id:settings-encryption-enable-btn")).toBe(false);
  expect(app.shows("id:settings-encryption-enable-confirm-modal")).toBe(false);

  await app.clear("id:settings-encryption-confirm-passphrase");
  await app.type("id:settings-encryption-confirm-passphrase", "Str0ng!Pass#2026");
  await app.waitFor("id:settings-encryption-enable-remember");
  await app.hover("id:settings-encryption-enable-remember-tip");
  await app.waitFor("id:settings-encryption-enable-remember-tooltip");
  expect(app.accessibility("id:settings-encryption-enable-remember")?.checked).toBe("false");
  expect(app.shows("id:settings-encryption-enable-remember >> text:✓")).toBe(false);
  await app.press("id:settings-encryption-enable-remember");
  await app.waitUntil(
    () => app.accessibility("id:settings-encryption-enable-remember")?.checked === "true",
  );
  await app.waitFor("id:settings-encryption-enable-remember >> text:✓");
  await app.press("id:settings-encryption-enable-btn");
  await app.waitFor("id:settings-encryption-enable-confirm-modal");
  await app.press("id:settings-encryption-enable-confirm-modal-cancel");
  await app.waitUntil(() => !app.shows("id:settings-encryption-enable-confirm-modal"));
  expect(enableCalls).toBe(0);

  await app.press("id:settings-encryption-enable-btn");
  await app.waitFor("id:settings-encryption-enable-confirm-modal");
  await app.press("id:settings-encryption-enable-confirm-modal-confirm");
  await app.waitFor("id:settings-encryption-auto-unlock");
  expect(enableCalls).toBe(1);
  expect(remembered).toBe("Str0ng!Pass#2026");

  await app.waitFor("id:settings-encryption-auto-unlock-disable");
  await app.press("id:settings-encryption-auto-unlock-disable");
  await app.waitFor("id:settings-encryption-auto-unlock-open");
  expect(clearCalls).toBeGreaterThan(0);
  await app.press("id:settings-encryption-auto-unlock-open");
  await app.waitFor("id:settings-encryption-auto-unlock-modal");
  await app.type("id:settings-encryption-auto-unlock-passphrase", "wrong");
  await app.press("id:settings-encryption-auto-unlock-confirm");
  await app.waitFor("id:settings-encryption-auto-unlock-error");
  expect(app.shows("id:settings-encryption-auto-unlock-modal")).toBe(true);

  await app.clear("id:settings-encryption-auto-unlock-passphrase");
  await app.type("id:settings-encryption-auto-unlock-passphrase", "Str0ng!Pass#2026");
  await app.press("id:settings-encryption-auto-unlock-confirm");
  await app.waitUntil(() => !app.shows("id:settings-encryption-auto-unlock-modal"));
  expect(remembered).toBe("Str0ng!Pass#2026");

  await app.waitFor("id:settings-encryption-auto-unlock-disable");
  await app.press("id:settings-encryption-auto-unlock-disable");
  await app.waitFor("id:settings-encryption-auto-unlock-open");
  expect(clearCalls).toBeGreaterThan(0);

  await app.waitFor("id:settings-encryption-change-open");
  await app.press("id:settings-encryption-change-open");
  await app.waitFor("id:settings-encryption-change-modal");
  await app.type("id:settings-encryption-passphrase", "Str0ng!Pass#2026");
  await app.type("id:settings-encryption-new-passphrase", "Str0ng!Pass#2026");
  await app.type("id:settings-encryption-change-confirm", "Str0ng!Pass#2026");
  await app.waitFor("id:settings-encryption-change-confirm-error");
  expect(app.enabled("id:settings-encryption-change-btn")).toBe(false);

  await app.press("id:settings-encryption-change-cancel");
  await app.waitUntil(() => !app.shows("id:settings-encryption-change-modal"));
  expect(changeCalls).toBe(0);

  await app.press("id:settings-encryption-change-open");
  await app.waitFor("id:settings-encryption-change-modal");
  expect(app.value("id:settings-encryption-passphrase")).toBe("");
  await app.type("id:settings-encryption-passphrase", "Str0ng!Pass#2026");
  await app.type("id:settings-encryption-new-passphrase", "N3w!Pass#2027");
  await app.type("id:settings-encryption-change-confirm", "N3w!Pass#2027");
  expect(app.enabled("id:settings-encryption-change-btn")).toBe(true);
  await app.waitFor("id:settings-encryption-change-remember");
  await app.hover("id:settings-encryption-change-remember-tip");
  await app.waitFor("id:settings-encryption-change-remember-tooltip");
  expect(app.accessibility("id:settings-encryption-change-remember")?.checked).toBe("false");
  expect(app.shows("id:settings-encryption-change-remember >> text:✓")).toBe(false);
  await app.press("id:settings-encryption-change-remember");
  await app.waitUntil(
    () => app.accessibility("id:settings-encryption-change-remember")?.checked === "true",
  );
  await app.waitFor("id:settings-encryption-change-remember >> text:✓");
  await app.press("id:settings-encryption-change-btn");
  await app.waitUntil(() => changeCalls === 1);
  await app.waitUntil(() => !app.shows("id:settings-encryption-change-modal"));
  expect(remembered).toBe("N3w!Pass#2027");

  await app.waitFor("id:settings-encryption-disable-open");
  await app.press("id:settings-encryption-disable-open");
  await app.waitFor("id:settings-encryption-disable-modal");
  expect(app.enabled("id:settings-encryption-disable-btn")).toBe(false);
  await app.type("id:settings-encryption-disable-passphrase", "N3w!Pass#2027");
  expect(app.enabled("id:settings-encryption-disable-btn")).toBe(true);
  await app.press("id:settings-encryption-disable-cancel");
  await app.waitUntil(() => !app.shows("id:settings-encryption-disable-modal"));
  expect(disableCalls).toBe(0);

  await app.press("id:settings-encryption-disable-open");
  await app.waitFor("id:settings-encryption-disable-modal");
  expect(app.value("id:settings-encryption-disable-passphrase")).toBe("");
  await app.type("id:settings-encryption-disable-passphrase", "N3w!Pass#2027");
  await app.press("id:settings-encryption-disable-btn");
  await app.waitFor("id:settings-encryption-enable-btn");
  expect(disableCalls).toBe(1);
});

test("sync tab wires progressive disclosure, space_id, alerts, publish passphrase, and bootstrap wizard", async () => {
  resetAllState();
  let libraryEncrypted = false;
  let failureAlerting = true;
  let savedSpaceId: string | undefined;
  let checkpoint: { generation: number; size: number; created_at: string } | null = null;
  let publishCalls = 0;
  let publishedPassphrase: string | null | undefined;
  let bootstrapCalls = 0;
  let restartCalls = 0;
  let bootPhase: "ready" | "locked" = "ready";
  const syncNowArgs: Array<string | null> = [];

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerRuntime.getBootStatus": () => ({ phase: bootPhase, error_code: null }),
        "LedgerRuntime.restartApp": async () => {
          restartCalls += 1;
          bootPhase = "locked";
          return { phase: bootPhase };
        },
        "LedgerSyncChannel.getSyncStatus": async () => ({
          device_id: "dev-sync-01",
          channel_configured: true,
          last_sync_at: null,
          parked_count: 0,
          library_encrypted: libraryEncrypted,
          last_failure_at: "2026-12-27T07:30:00Z",
          last_failure_code: "sync-channel.endpoint-insecure",
          consecutive_failures: 4,
          failure_alerting: failureAlerting,
        }),
        "LedgerSyncChannel.getSyncChannelConfig": async () => ({
          space_id: savedSpaceId ?? "default",
          endpoint: "https://s3.example.com",
          region: "auto",
          bucket: "ledger",
          prefix: "",
          access_key: "ak",
          has_secret: true,
          secret_warning: null,
          path_style: false,
          configured: true,
        }),
        "LedgerSyncChannel.setSyncChannelConfig": async (payload: { space_id?: string }) => {
          savedSpaceId = payload.space_id;
        },
        "LedgerSyncChannel.syncNow": async (pass: string | null) => {
          syncNowArgs.push(pass);
          return {
            uploaded_segments: 0,
            downloaded_segments: 0,
            applied: 0,
            deleted: 0,
            skipped: 0,
          };
        },
        "LedgerSyncChannel.getSyncChannelCheckpoint": async () => checkpoint,
        "LedgerSyncChannel.publishSyncCheckpoint": async (pass: string | null) => {
          publishCalls += 1;
          publishedPassphrase = pass;
          return { generation: 2, size: 2 * 1024 * 1024, plaintext_mode: false };
        },
        "LedgerSyncChannel.bootstrapSyncFromChannel": async (pass: string | null) => {
          bootstrapCalls += 1;
          if (pass !== "sync-pass") {
            throw { code: "sync-channel.passphrase-required", message: "需要同步口令" };
          }
          return { generation: 3, size: 2 * 1024 * 1024, reencrypted: true };
        },
      },
    }),
  });

  await openSettingsSection(app, "sync");
  await app.waitFor("id:settings-sync-plaintext-warning");
  await app.waitFor("id:settings-sync-failure-alert");
  expect(app.shows("id:settings-sync-encrypted-hint")).toBe(false);
  expect(app.shows("id:settings-sync-passphrase")).toBe(true);
  expect(app.enabled("id:settings-sync-now-btn")).toBe(true);
  expect(app.texts("id:settings-sync-failure-alert")[0]).toContain("4");
  expect(app.shows("id:settings-sync-channel-summary")).toBe(true);
  expect(app.shows("id:settings-sync-endpoint")).toBe(false);
  expect(app.shows("id:settings-sync-advanced-section")).toBe(false);

  await app.press("id:settings-sync-now-btn");
  await app.waitUntil(() => syncNowArgs.length === 1);
  expect(syncNowArgs[0]).toBeNull();

  await app.press("id:settings-sync-edit-channel-btn");
  await app.waitFor("id:settings-sync-endpoint");
  expect(app.shows("id:settings-sync-channel-advanced-section")).toBe(false);
  await app.press("id:settings-sync-channel-advanced-toggle");
  await app.waitFor("id:settings-sync-space");
  await app.clear("id:settings-sync-space");
  await app.type("id:settings-sync-space", "temp-book");
  await app.press("id:settings-sync-cancel-edit-btn");
  await app.waitFor("id:settings-sync-channel-summary");
  expect(app.texts("id:settings-sync-channel-summary")[0]).toContain("default");

  await app.press("id:settings-sync-edit-channel-btn");
  await app.waitFor("id:settings-sync-channel-advanced-toggle");
  await app.press("id:settings-sync-channel-advanced-toggle");
  await app.waitFor("id:settings-sync-space");
  await app.clear("id:settings-sync-space");
  await app.type("id:settings-sync-space", "family-book");
  await app.press("id:settings-sync-save-btn");
  await app.waitUntil(() => savedSpaceId === "family-book");
  await app.waitFor("id:settings-sync-channel-summary");
  expect(app.texts("id:settings-sync-channel-summary")[0]).toContain("family-book");

  await app.press("id:settings-sync-advanced-toggle");
  await app.waitFor("id:settings-sync-advanced-section");
  expect(app.texts("id:settings-sync-device-id")[0]).toBe("dev-sync-01");

  await app.press("id:settings-sync-bootstrap-btn");
  await app.waitFor("id:settings-sync-bootstrap-modal-not-found");
  expect(app.enabled("id:settings-sync-bootstrap-modal-confirm")).toBe(false);
  expect(bootstrapCalls).toBe(0);
  await app.press("id:settings-sync-bootstrap-modal-cancel");
  await app.waitUntil(() => !app.shows("id:settings-sync-bootstrap-modal"));

  await app.type("id:settings-sync-passphrase", "my-sync-pass-123");
  checkpoint = { generation: 3, size: 2 * 1024 * 1024, created_at: "2026-12-27T07:00:00Z" };
  await app.press("id:settings-sync-publish-checkpoint");
  await app.waitFor("id:settings-sync-publish-confirm-modal");
  expect(app.value("id:settings-sync-publish-passphrase")).toBe("my-sync-pass-123");
  await app.press("id:settings-sync-publish-confirm-modal-cancel");
  await app.waitUntil(() => !app.shows("id:settings-sync-publish-confirm-modal"));
  expect(publishCalls).toBe(0);

  await app.press("id:settings-sync-publish-checkpoint");
  await app.waitFor("id:settings-sync-publish-confirm-modal");
  await app.clear("id:settings-sync-publish-passphrase");
  await app.type("id:settings-sync-publish-passphrase", "override-pass-456");
  await app.press("id:settings-sync-publish-confirm-modal-confirm");
  await app.waitUntil(() => publishCalls === 1);
  expect(publishedPassphrase).toBe("override-pass-456");

  await app.press("id:settings-sync-bootstrap-btn");
  await app.waitFor("id:settings-sync-bootstrap-modal-found");
  expect(app.texts("id:settings-sync-bootstrap-modal-found")[0]).toContain("3");
  await app.press("id:settings-sync-bootstrap-modal-cancel");
  await app.waitUntil(() => !app.shows("id:settings-sync-bootstrap-modal"));
  expect(bootstrapCalls).toBe(0);

  await app.press("id:settings-sync-bootstrap-btn");
  await app.waitFor("id:settings-sync-bootstrap-modal-found");
  await app.type("id:settings-sync-bootstrap-modal-passphrase", "wrong");
  await app.press("id:settings-sync-bootstrap-modal-confirm");
  await app.waitFor("id:settings-sync-bootstrap-modal-error");
  expect(app.shows("id:settings-sync-bootstrap-modal")).toBe(true);

  await app.clear("id:settings-sync-bootstrap-modal-passphrase");
  await app.type("id:settings-sync-bootstrap-modal-passphrase", "sync-pass");
  await app.press("id:settings-sync-bootstrap-modal-confirm");
  await app.waitFor("id:unlock-screen");
  expect(bootstrapCalls).toBe(2);
  expect(restartCalls).toBe(1);
});

test("sync tab keeps independent passphrase inputs when library is encrypted", async () => {
  resetAllState();
  const syncNowArgs: Array<string | null> = [];
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerSyncChannel.getSyncStatus": async () => ({
          device_id: "dev-enc-01",
          channel_configured: true,
          last_sync_at: "2026-12-27T07:00:00Z",
          parked_count: 0,
          library_encrypted: true,
          last_failure_at: null,
          last_failure_code: null,
          consecutive_failures: 0,
          failure_alerting: false,
        }),
        "LedgerSyncChannel.syncNow": async (pass: string | null) => {
          syncNowArgs.push(pass);
          return {
            uploaded_segments: 0,
            downloaded_segments: 0,
            applied: 0,
            deleted: 0,
            skipped: 0,
          };
        },
      },
    }),
  });

  await openSettingsSection(app, "sync");
  await app.waitFor("id:settings-sync-encrypted-hint");
  expect(app.texts("id:settings-sync-encrypted-hint")[0]).toContain("同步口令");
  expect(app.shows("id:settings-sync-plaintext-warning")).toBe(false);
  expect(app.shows("id:settings-sync-failure-alert")).toBe(false);
  expect(app.shows("id:settings-sync-passphrase")).toBe(true);
  expect(app.enabled("id:settings-sync-now-btn")).toBe(true);

  await app.press("id:settings-sync-now-btn");
  await app.waitUntil(() => syncNowArgs.length === 1);
  expect(syncNowArgs[0]).toBeNull();

  await app.press("id:settings-sync-advanced-toggle");
  await app.waitFor("id:settings-sync-publish-checkpoint");
  await app.press("id:settings-sync-publish-checkpoint");
  await app.waitFor("id:settings-sync-publish-confirm-modal");
  expect(app.shows("id:settings-sync-publish-passphrase")).toBe(true);
});

test("sync pairing codec enforces https, strips passphrase, and ignores unknown fields", () => {
  const uri = encodeSyncPairingUri({
    space_id: "family",
    endpoint: "https://s3.example.com",
    region: "cn-hangzhou",
    bucket: "ledger-sync",
    prefix: "v3",
    access_key: "AKIA123",
    secret_key: "SECRET456",
    path_style: true,
    sync_passphrase: "should-never-be-exported",
    passphrase: "should-never-be-exported-either",
  } as Parameters<typeof encodeSyncPairingUri>[0]);

  expect(uri.startsWith("ledger-sync://pair/v1?payload=")).toBe(true);
  const decoded = decodeSyncPairingUri(uri);
  expect(decoded).toEqual({
    space_id: "family",
    endpoint: "https://s3.example.com",
    region: "cn-hangzhou",
    bucket: "ledger-sync",
    prefix: "v3",
    access_key: "AKIA123",
    secret_key: "SECRET456",
    path_style: true,
  });
  expect("sync_passphrase" in decoded).toBe(false);
  expect("passphrase" in decoded).toBe(false);

  expect(() =>
    encodeSyncPairingUri({
      space_id: "default",
      endpoint: "http://s3.example.com",
      region: "auto",
      bucket: "b",
      prefix: "",
      access_key: "ak",
      secret_key: "sk",
      path_style: false,
    }),
  ).toThrow();

  expect(() => decodeSyncPairingUri("ledger-sync://pair/v2?payload=e30")).toThrow();
  expect(() => decodeSyncPairingUri("not-a-pairing-uri")).toThrow();

  const b64 = uri.slice("ledger-sync://pair/v1?payload=".length);
  const qr = encodeQrMatrix(uri);
  expect(qr.size).toBeGreaterThanOrEqual(21);
  expect((qr.size - 17) % 4).toBe(0);
  expect(qr.modules.length).toBe(qr.size);
  expect(qr.modules[0]![0]).toBe(true);
  expect(qr.modules[0]![6]).toBe(true);
  expect(qr.modules[6]![0]).toBe(true);
  expect(qr.modules[qr.size - 1]![0]).toBe(true);
  expect(qr.modules[0]![qr.size - 1]).toBe(true);
  expect(b64.includes("=")).toBe(false);
});

test("sync tab manages saved sync passphrase and pairing export/import modals", async () => {
  resetAllState();
  let hasSavedPassphrase = true;
  let clearedPassphrase = false;
  let savedConfig: Record<string, unknown> | null = null;
  const sampleUri = encodeSyncPairingUri({
    space_id: "mobile-space",
    endpoint: "https://oss.example.com",
    region: "ap-east-1",
    bucket: "my-ledger",
    prefix: "sync",
    access_key: "AK_IMPORT",
    secret_key: "SK_IMPORT",
    path_style: true,
  });

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    clipboard: sampleUri,
    modules: createBaseMock({
      native: {
        "LedgerSyncChannel.getSyncStatus": async () => ({
          device_id: "dev-pair-01",
          channel_configured: true,
          has_sync_passphrase: hasSavedPassphrase,
          last_sync_at: "2026-12-27T07:00:00Z",
          parked_count: 0,
          library_encrypted: false,
          last_failure_at: null,
          last_failure_code: null,
          consecutive_failures: 0,
          failure_alerting: false,
        }),
        "LedgerSyncChannel.getSyncChannelConfig": async () => ({
          space_id: "default",
          endpoint: "https://s3.example.com",
          region: "auto",
          bucket: "ledger",
          prefix: "",
          access_key: "ak",
          has_secret: true,
          secret_warning: null,
          path_style: false,
          configured: true,
        }),
        "LedgerSyncChannel.clearSyncPassphrase": async () => {
          clearedPassphrase = true;
          hasSavedPassphrase = false;
        },
        "LedgerSyncChannel.exportSyncPairingUri": async () => sampleUri,
        "LedgerSyncChannel.setSyncChannelConfig": async (payload: Record<string, unknown>) => {
          savedConfig = payload;
        },
        "LedgerSyncChannel.getSyncChannelCheckpoint": async () => ({
          generation: 5,
          size: 3 * 1024 * 1024,
          created_at: "2026-12-27T08:00:00Z",
        }),
      },
    }),
  });

  await openSettingsSection(app, "sync");
  await app.waitFor("id:settings-sync-passphrase-saved");
  await app.waitFor("id:settings-sync-channel-summary");

  await app.press("id:settings-sync-export-pairing-btn");
  await app.waitFor("id:settings-sync-export-pairing-modal");
  await app.waitFor("id:settings-sync-export-qr-canvas");
  await app.press("id:settings-sync-export-copy-btn");
  await app.waitUntil(() => app.clipboard() === sampleUri);
  await app.press("id:settings-sync-export-close-btn");
  await app.waitUntil(() => !app.shows("id:settings-sync-export-pairing-modal"));

  await app.press("id:settings-sync-import-pairing-btn");
  await app.waitFor("id:settings-sync-import-pairing-modal");
  await app.press("id:settings-sync-import-clipboard-btn");
  await app.waitFor("id:settings-sync-import-preview");
  await app.waitFor("id:settings-sync-import-overwrite-warn");
  await app.press("id:settings-sync-import-confirm");
  await app.waitUntil(() => savedConfig !== null);
  expect(savedConfig).toEqual({
    space_id: "mobile-space",
    endpoint: "https://oss.example.com",
    region: "ap-east-1",
    bucket: "my-ledger",
    prefix: "sync",
    access_key: "AK_IMPORT",
    secret_key: "SK_IMPORT",
    path_style: true,
  });
  await app.waitFor("id:settings-sync-import-bootstrap-prompt");

  await app.press("id:settings-sync-passphrase-clear");
  await app.waitUntil(() => clearedPassphrase);
  await app.waitUntil(() => !app.shows("id:settings-sync-passphrase-saved"));
});

test("sync tab shows empty state and expanded form when channel is not configured", async () => {
  resetAllState();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerSyncChannel.getSyncStatus": async () => ({
          device_id: "dev-new-01",
          channel_configured: false,
          last_sync_at: null,
          parked_count: 0,
          library_encrypted: false,
          last_failure_at: null,
          last_failure_code: null,
          consecutive_failures: 0,
          failure_alerting: false,
        }),
        "LedgerSyncChannel.getSyncChannelConfig": async () => ({
          space_id: "",
          endpoint: "",
          region: "",
          bucket: "",
          prefix: "",
          access_key: "",
          has_secret: false,
          secret_warning: null,
          path_style: false,
          configured: false,
        }),
      },
    }),
  });

  await openSettingsSection(app, "sync");
  await app.waitFor("id:settings-sync-unconfigured-hint");
  expect(app.texts("id:settings-sync-unconfigured-hint")[0]).toContain("同步口令");
  expect(app.shows("id:settings-sync-now-btn")).toBe(false);
  expect(app.shows("id:settings-sync-passphrase")).toBe(false);
  expect(app.shows("id:settings-sync-endpoint")).toBe(true);
  expect(app.shows("id:settings-sync-export-pairing-btn")).toBe(true);
  expect(app.enabled("id:settings-sync-export-pairing-btn")).toBe(false);
  expect(app.shows("id:settings-sync-import-pairing-btn")).toBe(true);
  expect(app.enabled("id:settings-sync-import-pairing-btn")).toBe(true);
  expect(app.shows("id:settings-sync-cancel-edit-btn")).toBe(false);
  expect(app.shows("id:settings-sync-channel-advanced-section")).toBe(false);
});

test("backup restore surfaces restartBackendAndProbe failure outside the closed modal", async () => {
  resetAllState();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createBaseMock({
      desktop: {
        "FileDialog.openFile": async () => "/tmp/backups/plain.zip",
      },
      native: {
        "LedgerRuntime.restartApp": async () => {
          throw { code: "runtime.restart-failed", message: "重启失败" };
        },
      },
    }),
  });

  await openSettingsSection(app, "backup");
  await app.press("id:settings-backup-restore");
  await app.waitFor("id:settings-backup-restore-modal");
  await app.press("id:settings-backup-restore-modal-confirm");
  await app.waitUntil(() => !app.shows("id:settings-backup-restore-modal"));
  await app.waitFor("id:settings-backup-error");
  expect(app.texts("id:settings-backup-error")[0]).toContain("重启失败");
});

test("data location tab renders active_dir, alerts, and handles adopt_existing choice modal", async () => {
  resetAllState();
  let configuredDir: string | null = null;
  let pendingRestart = false;
  let fallbackReason: string | null = "原目录不可写";
  const submitCalls: Array<{ dir: string; adoptExisting: boolean }> = [];
  const restoreCalls: boolean[] = [];

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerDataLocation.getDataLocationInfo": async () => ({
          active_dir: "/data/current",
          configured_dir: configuredDir,
          pending_restart: pendingRestart,
          fallback_reason: fallbackReason,
        }),
        "LedgerDataLocation.submitDataLocationChange": async (
          dir: string,
          adoptExisting: boolean,
        ) => {
          submitCalls.push({ dir, adoptExisting });
          if (!adoptExisting) {
            return { requires_choice: true, committed: false, target_dir: null };
          }
          configuredDir = dir;
          pendingRestart = true;
          fallbackReason = null;
          return { requires_choice: false, committed: true, target_dir: dir };
        },
        "LedgerDataLocation.restoreDefaultDataLocation": async (adoptExisting: boolean) => {
          restoreCalls.push(adoptExisting);
          if (!adoptExisting) {
            return { requires_choice: true, committed: false, target_dir: null };
          }
          configuredDir = null;
          pendingRestart = false;
          return { requires_choice: false, committed: true, target_dir: "/data/default" };
        },
      },
    }),
  });

  await openSettingsSection(app, "location");
  await app.waitFor("id:settings-location-active-dir");
  expect(app.texts("id:settings-location-active-dir")[0]).toContain("/data/current");
  expect(app.shows("id:settings-location-fallback")).toBe(true);
  expect(app.texts("id:settings-location-fallback")[0]).toContain("原目录不可写");
  expect(app.enabled("id:settings-location-restore-btn")).toBe(false);

  await app.type("id:settings-location-target-input", "/data/existing");
  await app.press("id:settings-location-apply-btn");
  await app.waitFor("id:settings-location-adopt-modal");
  expect(app.shows("id:settings-location-message")).toBe(false);
  expect(submitCalls).toEqual([{ dir: "/data/existing", adoptExisting: false }]);

  await app.press("id:settings-location-adopt-cancel");
  await app.waitUntil(() => !app.shows("id:settings-location-adopt-modal"));
  expect(app.texts("id:settings-location-message")[0]).toContain("已取消更改");
  expect(submitCalls).toEqual([{ dir: "/data/existing", adoptExisting: false }]);

  await app.press("id:settings-location-apply-btn");
  await app.waitFor("id:settings-location-adopt-modal");
  await app.press("id:settings-location-adopt-confirm");
  await app.waitUntil(() => !app.shows("id:settings-location-adopt-modal"));
  await app.waitFor("id:settings-location-pending");
  expect(submitCalls).toEqual([
    { dir: "/data/existing", adoptExisting: false },
    { dir: "/data/existing", adoptExisting: false },
    { dir: "/data/existing", adoptExisting: true },
  ]);
  expect(app.texts("id:settings-location-pending")[0]).toContain("/data/existing");
  expect(app.enabled("id:settings-location-restore-btn")).toBe(true);

  await app.press("id:settings-location-restore-btn");
  await app.waitFor("id:settings-location-adopt-modal");
  await app.press("id:settings-location-adopt-confirm");
  await app.waitUntil(() => !app.shows("id:settings-location-adopt-modal"));
  await app.waitUntil(() => !app.shows("id:settings-location-pending"));
  expect(restoreCalls).toEqual([false, true]);
  expect(app.enabled("id:settings-location-restore-btn")).toBe(false);
});

test("repair tab renders balance cache explanation, noop summary, and drift table", async () => {
  resetAllState();
  let callIndex = 0;
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerAccounts.listAccounts": async () => [
          {
            id: "a1",
            name: "招商银行",
            type: "bank",
            currency_code: "CNY",
            initial_balance_cents: 0,
            created_at: "2026-01-01T00:00:00Z",
            is_hidden: false,
            is_archived: false,
            credit_limit_cents: null,
            statement_day: null,
            due_day: null,
            version: 1,
            device_id: "dev1",
            updated_at: "2026-01-01T00:00:00Z",
            is_deleted: false,
          },
          {
            id: "a2",
            name: "现金钱包",
            type: "cash",
            currency_code: "CNY",
            initial_balance_cents: 0,
            created_at: "2026-01-01T00:00:00Z",
            is_hidden: false,
            is_archived: false,
            credit_limit_cents: null,
            statement_day: null,
            due_day: null,
            version: 1,
            device_id: "dev1",
            updated_at: "2026-01-01T00:00:00Z",
            is_deleted: false,
          },
        ],
        "LedgerAccounts.auditBalanceCache": async () => {
          callIndex += 1;
          if (callIndex === 1) {
            return { accounts_checked: 2, drifts: [], repaired: false };
          }
          return {
            accounts_checked: 2,
            drifts: [
              {
                account_id: "a1",
                account_name: "招商银行",
                cached_cents: 10000,
                actual_cents: 25000,
              },
              {
                account_id: "a2",
                account_name: "现金钱包",
                cached_cents: null,
                actual_cents: 5000,
              },
            ],
            repaired: true,
          };
        },
      },
    }),
  });

  await openSettingsSection(app, "repair");
  await app.waitFor("id:settings-repair-tab");
  expect(app.shows("text:账户余额缓存")).toBe(true);
  expect(app.shows("text:一键修复")).toBe(true);

  await app.press("id:settings-audit-balance-btn");
  await app.waitFor("id:settings-audit-report");
  expect(app.shows("text:无需修复")).toBe(true);
  expect(app.texts("id:settings-audit-report").some((txt) => txt.includes("全部 2 个账户"))).toBe(
    true,
  );
  expect(app.shows("id:settings-audit-drift-table")).toBe(false);

  await app.press("id:settings-audit-balance-btn");
  await app.waitFor("id:settings-audit-drift-table");
  expect(app.texts("id:settings-audit-report").some((txt) => txt.includes("已校准 2 个账户"))).toBe(
    true,
  );
  const tableTexts = app.texts("id:settings-audit-drift-table");
  expect(tableTexts.some((txt) => txt.includes("招商银行"))).toBe(true);
  expect(tableTexts.some((txt) => txt.includes("（缓存行缺失）"))).toBe(true);
});

test("settings general renders 9 Paseo theme tiles, persists selection, toggles remembered dark theme on mobile, and omits window close policy", async () => {
  expect(THEME_PRESETS.map((p) => p.id)).toEqual([
    "system",
    "light",
    "dark",
    "zinc",
    "midnight",
    "claude",
    "ghostty",
    "nikus",
    "pureBlack",
  ]);
  expect(toNshTheme(getThemePreset("system"))).toBeNull();
  const claudeTheme = toNshTheme(getThemePreset("claude"));
  expect(claudeTheme?.cssVars.dark?.primary).toBe("#d97757");
  expect(Object.keys(claudeTheme?.cssVars.light ?? {}).sort()).toEqual(
    Object.keys(claudeTheme?.cssVars.dark ?? {}).sort(),
  );

  resetAllState();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    storage: {
      last_route_name: JSON.stringify("settings"),
    },
    modules: createBaseMock(),
  });

  await app.waitFor("id:settings-theme-grid");
  expect(app.shows("text:关闭窗口")).toBe(false);

  for (const preset of THEME_PRESETS) {
    expect(app.shows(`id:settings-theme-option-${preset.id}`)).toBe(true);
  }
  expect(app.accessibility("id:settings-theme-option-system")?.checked).toBe("true");

  await app.press("id:settings-theme-option-claude");
  await app.waitUntil(() => app.storage().appearance === JSON.stringify("claude"));
  expect(app.storage().last_dark_theme).toBe(JSON.stringify("claude"));
  expect(app.accessibility("id:settings-theme-option-claude")?.checked).toBe("true");

  await app.setViewport(390, 844);
  await app.waitFor("id:mobile-shell");
  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-theme-toggle-btn");
  await app.press("id:mobile-theme-toggle-btn");
  await app.waitUntil(() => app.storage().appearance === JSON.stringify("light"));
  expect(app.storage().last_dark_theme).toBe(JSON.stringify("claude"));

  await app.press("id:mobile-theme-toggle-btn");
  await app.waitUntil(() => app.storage().appearance === JSON.stringify("claude"));
  await app.back();

  await app.setViewport(1280, 820);
  await app.waitFor("id:settings-theme-option-system");
  await app.press("id:settings-theme-option-system");
  await app.waitUntil(() => app.storage().appearance === JSON.stringify("system"));
  expect(app.accessibility("id:settings-theme-option-system")?.checked).toBe("true");
});

test("settings sidebar replaces nested tabs, relocates controls, and preserves legacy query aliases", async () => {
  expect(normalizeSettingsTab("general")).toBe("appearance");
  expect(normalizeSettingsTab("currencies")).toBe("currency");
  expect(normalizeSettingsTab("scheduled")).toBe("features");
  expect(normalizeSettingsTab("data")).toBe("backup");
  expect(normalizeSettingsTab("encryption")).toBe("encryption");
  expect(normalizeSettingsTab("unknown")).toBeNull();

  resetAllState();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    modules: createBaseMock(),
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-sidebar");
  expect(app.accessibility("id:settings-tab-appearance")?.role).toBe("tab");
  expect(app.accessibility("id:settings-tab-appearance")?.selected).toBe(true);
  expect(app.shows("id:settings-data-tab")).toBe(false);
  expect(app.shows("id:settings-books-card")).toBe(false);
  expect(app.shows("id:settings-theme-grid")).toBe(true);
  const viewBox = app.layout("id:settings-view");
  const gridBox = app.layout("id:settings-theme-grid");
  expect(viewBox).not.toBeNull();
  expect(gridBox).not.toBeNull();
  expect(viewBox!.x + viewBox!.width - (gridBox!.x + gridBox!.width)).toBeLessThanOrEqual(20);

  await app.press("id:settings-tab-currency");
  await app.waitFor("id:settings-sync-fx-btn");
  expect(app.texts("id:settings-sync-fx-source")[0]).toContain("ecb.europa.eu");
  expect(app.accessibility("id:settings-tab-currency")?.selected).toBe(true);
  expect(app.accessibility("id:settings-tab-appearance")?.selected).toBe(false);

  await app.press("id:settings-tab-features");
  await app.waitFor("id:settings-auto-exec-card");
  expect(app.shows("id:settings-features-card")).toBe(true);

  await app.press("id:settings-tab-backup");
  await app.waitFor("id:settings-pre-update-backup");

  await app.press("id:settings-tab-appearance");
  await app.waitFor("id:settings-theme-grid");

  await app.press("id:settings-tab-about");
  await app.waitFor("id:settings-current-book-card");
  await app.waitFor("id:settings-demo-book-btn");
  expect(app.shows("text:当前版本：0.12.0 (abc1234)")).toBe(true);
  expect(app.shows("id:settings-pre-update-backup")).toBe(false);
  expect(app.accessibility("id:settings-tab-about")?.selected).toBe(true);
});

test("balance cache drift table stacks cleanly at 360x780 and fits without overflow at 600x900", async () => {
  resetAllState();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerAccounts.listAccounts": async () => [
          {
            id: "a1",
            name: "招商银行主储蓄账户",
            type: "bank",
            currency_code: "CNY",
            initial_balance_cents: 0,
            created_at: "2026-01-01T00:00:00Z",
            is_hidden: false,
            is_archived: false,
            credit_limit_cents: null,
            statement_day: null,
            due_day: null,
            version: 1,
            device_id: "dev1",
            updated_at: "2026-01-01T00:00:00Z",
            is_deleted: false,
          },
          {
            id: "a2",
            name: "现金钱包",
            type: "cash",
            currency_code: "CNY",
            initial_balance_cents: 0,
            created_at: "2026-01-01T00:00:00Z",
            is_hidden: false,
            is_archived: false,
            credit_limit_cents: null,
            statement_day: null,
            due_day: null,
            version: 1,
            device_id: "dev1",
            updated_at: "2026-01-01T00:00:00Z",
            is_deleted: false,
          },
        ],
        "LedgerAccounts.auditBalanceCache": async () => ({
          accounts_checked: 2,
          drifts: [
            {
              account_id: "a1",
              account_name: "招商银行主储蓄账户",
              cached_cents: 10000,
              actual_cents: 25000,
            },
            {
              account_id: "a2",
              account_name: "现金钱包",
              cached_cents: null,
              actual_cents: 5000,
            },
          ],
          repaired: true,
        }),
      },
    }),
  });

  await openSettingsSection(app, "repair");
  await app.press("id:settings-audit-balance-btn");
  await app.waitFor("id:settings-audit-drift-table");

  const assertFitsViewport = (id: string, maxWidth: number) => {
    const box = app.layout(`id:${id}`);
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(maxWidth + 0.5);
    return box!;
  };

  await app.setViewport(360, 780);
  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:settings-audit-balance-btn");
  await app.press("id:settings-audit-balance-btn");
  await app.waitFor("id:settings-audit-drift-table");
  assertFitsViewport("settings-audit-drift-table", 360);
  expect(app.shows("id:settings-audit-drift-header")).toBe(false);
  const driftTexts = app.texts("id:settings-audit-drift-table");
  expect(driftTexts.some((txt) => txt.includes("招商银行主储蓄账户"))).toBe(true);
  expect(driftTexts.some((txt) => txt.includes("（缓存行缺失）"))).toBe(true);

  await app.setViewport(600, 900);
  await app.waitFor("id:settings-audit-drift-header");
  assertFitsViewport("settings-audit-drift-table", 600);
  assertFitsViewport("settings-audit-drift-header", 600);
});

test("currency tab shows ECB sync source and formats sync results instead of echoing button label", async () => {
  resetAllState();
  expect(
    resolveFxSyncStatus({
      full_backfilled: false,
      persist: { pairs: 0, points: 0, earliest: null, latest: null, manual_protected: 0 },
    }),
  ).toEqual({
    tone: "muted",
    text: "无任何外币账户，无外币业务，无需同步。",
  });
  expect(
    resolveFxSyncStatus({
      full_backfilled: true,
      persist: {
        pairs: 2,
        points: 120,
        earliest: "2024-01-01",
        latest: "2026-12-27",
        manual_protected: 0,
      },
    }),
  ).toEqual({
    tone: "success",
    text: "同步完成：120 条汇率数据（覆盖 2024-01-01 至 2026-12-27）",
  });
  expect(
    resolveFxSyncStatus({
      full_backfilled: false,
      persist: { pairs: 1, points: 10, earliest: null, latest: null, manual_protected: 0 },
    }),
  ).toEqual({
    tone: "success",
    text: "汇率同步完成",
  });

  let mode: "ok" | "skip" | "error" = "ok";
  let releaseOk: (() => void) | null = null;
  const okGate = new Promise<void>((resolve) => {
    releaseOk = resolve;
  });
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerSync.syncExchangeRates": async () => {
          if (mode === "error") {
            throw { code: "fx.sync-in-progress", message: "已有汇率同步在进行，请稍后再试" };
          }
          if (mode === "skip") {
            return {
              full_backfilled: false,
              persist: { pairs: 0, points: 0, earliest: null, latest: null, manual_protected: 0 },
            };
          }
          await okGate;
          return {
            full_backfilled: true,
            persist: {
              pairs: 2,
              points: 120,
              earliest: "2024-01-01",
              latest: "2026-12-27",
              manual_protected: 0,
            },
          };
        },
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-currency");
  await app.waitFor("id:settings-sync-fx-source");
  expect(app.texts("id:settings-sync-fx-source")[0]).toContain("欧洲央行");
  expect(
    app.shows(
      "text:从欧洲央行同步当期与历史参考汇率（每日自动同步，也可手动触发）。参考汇率只用于折算展示，不改写原币金额。",
    ),
  ).toBe(true);
  expect(app.shows("id:settings-sync-fx-spinner")).toBe(false);

  await app.press("id:settings-sync-fx-btn");
  await app.waitFor("id:settings-sync-fx-spinner");
  expect(app.enabled("id:settings-sync-fx-btn")).toBe(false);
  releaseOk!();
  await app.waitFor("id:settings-sync-fx-status");
  expect(app.shows("id:settings-sync-fx-spinner")).toBe(false);
  expect(app.texts("id:settings-sync-fx-status")[0]).toBe(
    "同步完成：120 条汇率数据（覆盖 2024-01-01 至 2026-12-27）",
  );
  expect(app.texts("id:settings-sync-fx-status")[0]).not.toBe("立即同步");
  expect(app.shows("id:toast-success")).toBe(false);

  mode = "skip";
  await app.press("id:settings-sync-fx-btn");
  await app.waitUntil(() =>
    (app.texts("id:settings-sync-fx-status")[0] ?? "").includes("无任何外币账户"),
  );
  expect(app.shows("id:toast-success")).toBe(false);

  mode = "error";
  await app.press("id:settings-sync-fx-btn");
  await app.waitUntil(() =>
    (app.texts("id:settings-sync-fx-status")[0] ?? "").includes("已有汇率同步在进行"),
  );
  expect(app.shows("id:toast-error")).toBe(false);
});

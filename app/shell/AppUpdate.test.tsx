import { expect, open, test } from "nsh/test";
import type { AppUpdate, ShellInfo, UpdateProgress } from "nsh/updater";
import { setLocale } from "nsh/i18n";
import { createOverlayToken, resetOverlays } from "../overlayRegistry";
import { markUpdateReminded, resetAppStore, updateRemindedVersion } from "../state/appStore";
import {
  PERIODIC_UPDATE_CHECK_INTERVAL_MS,
  RELEASE_PAGE_URL,
  STARTUP_UPDATE_CHECK_DELAY_MS,
  compareAppVersions,
  offerUpdate,
  refreshPreUpdateBackupOnExit,
  resetAppUpdateState,
  updateInstallOnQuitPending,
  updateModalOpen,
  updateReadyCardOpen,
  updateStage,
  updateSurface,
} from "../state/appUpdate";
import { resetBookStore } from "../state/bookStore";
import { prepareExitSafe, registerBeforeExitHook, resetDesktopState } from "../state/desktop";
import { resetEncryptionGateState } from "../state/encryptionGate";
import { resetFeatureToggles } from "../state/featureToggles";
import { resetReferenceStore } from "../state/referenceStore";
import { resetRouter } from "../state/router";
import { resetShortcutState } from "../state/shortcuts";
import { resetSidebarOrder } from "../state/sidebarOrder";
import { resetStorageCache } from "../state/storage";
import { clearAllToasts } from "../state/toast";

function resetAllState() {
  resetOverlays();
  resetStorageCache();
  resetAppStore();
  resetAppUpdateState();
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
  native?: Record<string, unknown>;
  updater?: Record<string, unknown>;
}) {
  return {
    "ledger-native": {
      "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.latestEventSeq": () => 0,
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.appBuildInfo": () => ({ version: "0.12.0", commit: "abc1234" }),
      "LedgerRuntime.logFrontendError": () => {},
      "LedgerRuntime.prepareExit": async () => {},
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
      "LedgerRuntime.isAutoUpdateEnabled": () => true,
      "LedgerRuntime.getUpdateSurface": () => ({
        platform: "linux",
        arch: "x86_64",
        appimage: true,
        managedBy: "nsh/desktop",
      }),
      "LedgerRuntime.createPreUpdateBackup": async () => ({ path: "/tmp/pre-update.db" }),
      "LedgerScheduled.setAutoExecutionEnabled": () => {},
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", minor_units: 2 },
      ],
      "LedgerAccounts.listAccounts": async () => [],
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
      "LedgerReports.dashboardNetWorthSnapshot": async () => ({
        overview: {
          native_currency: "CNY",
          net_worth_cents: 0,
          accounts_balance_cents: 0,
          holdings_market_value_cents: 0,
          physical_assets_value_cents: 0,
        },
        balance_sheet: {
          native_currency: "CNY",
          as_of_date: "2026-12-27",
          total_assets_cents: 0,
          total_liabilities_cents: 0,
          net_worth_cents: 0,
          accounts_balance_cents: 0,
          holdings_market_value_cents: 0,
          physical_assets_value_cents: 0,
          hidden_holdings_native_cents: 0,
          unpriced_holding_count: 0,
          buckets: [],
        },
        net_worth_trend: {
          native_currency: "CNY",
          granularity: "month",
          points: [],
          missing_price_total: 0,
          missing_fx_total: 0,
        },
      }),
      "LedgerReports.monthlySummary": async () => [],
      "LedgerReports.reportDateRange": async () => ({
        min_date: "2026-01-01",
        max_date: "2026-12-27",
      }),
      "LedgerBudget.budgetAnnualSummary": async () => ({
        annual_budget_total_cents: 0,
        spent_cents: 0,
        over_budget: false,
      }),
      "LedgerFinancialFreedom.financialFreedom": async () => ({
        ratio: 0,
        numerator_cents: 0,
        denominator_cents: 0,
        coverage_years: 0,
        native_currency: "CNY",
      }),
      "LedgerInvestment.listHoldings": async () => [],
      "LedgerInvestment.listInstruments": async () => ({ items: [], total: 0 }),
      "LedgerInvestment.cumulativePnlNativeTotal": async () => ({
        total_cents: 0,
        native_currency: "CNY",
      }),
      "LedgerScheduled.listScheduledTransactions": async () => [],
      "LedgerScheduled.subscriptionSpendOverview": async () => ({
        native_currency: "CNY",
        this_month_native_cents: 0,
        this_year_native_cents: 0,
        months: [],
        rows: [],
        projected_month_native_cents: 0,
        projected_year_native_cents: 0,
      }),
      "LedgerSavingsGoal.savingsGoalProgress": async () => [],
      ...overrides?.native,
    },
    "nsh/updater": {
      shellInfo: {
        version: "0.12.0",
        build: 1,
        nshVersion: "0.11.0",
        packages: false,
      } satisfies ShellInfo,
      checkForUpdate: async () => null,
      downloadUpdate: async () => {},
      installAndRestart: async () => {},
      installOnQuit: async () => {},
      ...overrides?.updater,
    },
  };
}

test("compareAppVersions orders semver and prerelease versions accurately", () => {
  expect(compareAppVersions("0.12.0", "0.12.0")).toBe(0);
  expect(compareAppVersions("v0.13.0", "0.12.9")).toBe(1);
  expect(compareAppVersions("0.12.0-beta.1", "0.12.0")).toBe(-1);
  expect(compareAppVersions("0.12.0-beta.2", "0.12.0-beta.1")).toBe(1);
  expect(compareAppVersions("0.11.0", "0.12.0")).toBe(-1);
});

test("startup silent check is blocked when autoUpdateEnabled is false", async () => {
  resetAllState();
  let checkCalls = 0;
  let runtimeEnabled = true;

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    clock: { time: 0 },
    modules: createBaseMock({
      native: {
        "LedgerRuntime.setAutoUpdateEnabled": (enabled: boolean) => {
          runtimeEnabled = enabled;
        },
        "LedgerRuntime.isAutoUpdateEnabled": () => runtimeEnabled,
      },
      updater: {
        checkForUpdate: async () => {
          checkCalls += 1;
          return {
            version: "0.13.0",
            notes: "- New feature",
            url: RELEASE_PAGE_URL,
            canInstall: true,
            shell: false,
          } satisfies AppUpdate;
        },
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-about");
  await app.waitFor("id:settings-auto-update-switch");
  await app.press("id:settings-auto-update-switch");

  await app.clock!.fastForward(STARTUP_UPDATE_CHECK_DELAY_MS + 500);
  expect(checkCalls).toBe(0);
  expect(app.shows("id:update-modal")).toBe(false);

  await app.press("id:update-check-btn");
  await app.waitFor("id:update-check-version");
  expect(checkCalls).toBe(1);
});

test("installAndRestart and installOnQuit require createPreUpdateBackup and abort when backup fails", async () => {
  resetAllState();
  const events: string[] = [];
  let failBackup = true;
  const availableUpdate: AppUpdate = {
    version: "0.13.0",
    notes: "- Security fix\n- Faster charts",
    url: RELEASE_PAGE_URL,
    canInstall: true,
    shell: false,
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerRuntime.createPreUpdateBackup": async (version: string) => {
          events.push(`backup:${version}`);
          if (failBackup) {
            throw {
              code: "update.backup-failed",
              message: "更新前备份创建失败，已中止安装；请排查磁盘与权限后重试",
            };
          }
          return { path: "/tmp/pre-update.db" };
        },
      },
      updater: {
        checkForUpdate: async () => availableUpdate,
        downloadUpdate: async (onProgress?: (p: UpdateProgress) => void) => {
          events.push("download");
          onProgress?.({ received: 50, total: 100 });
          onProgress?.({ received: 100, total: 100 });
        },
        installAndRestart: async () => {
          events.push("installAndRestart");
        },
        installOnQuit: async () => {
          events.push("installOnQuit");
        },
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-about");
  await app.waitFor("id:update-check-btn");

  await app.press("id:update-check-btn");
  await app.waitFor("id:update-check-version");
  await app.press("id:update-card-download-btn");
  await app.waitFor("id:update-install-btn");

  await app.press("id:update-install-btn");
  await app.waitFor("id:update-flow-error");
  expect(events).toEqual(["download", "backup:0.12.0"]);
  expect(app.texts("id:update-flow-error")[0]).toContain("更新前备份创建失败");

  await app.press("id:update-install-on-quit-btn");
  await app.waitUntil(() => events.length === 3);
  expect(events).toEqual(["download", "backup:0.12.0", "backup:0.12.0"]);
  expect(app.shows("id:update-install-on-quit-status")).toBe(false);

  failBackup = false;
  await app.press("id:update-install-on-quit-btn");
  await app.waitFor("id:update-install-on-quit-status");
  expect(events).toEqual([
    "download",
    "backup:0.12.0",
    "backup:0.12.0",
    "backup:0.12.0",
    "installOnQuit",
  ]);

  await app.press("id:update-install-btn");
  await app.waitUntil(() => events.includes("installAndRestart"));
  expect(events).toEqual([
    "download",
    "backup:0.12.0",
    "backup:0.12.0",
    "backup:0.12.0",
    "installOnQuit",
    "backup:0.12.0",
    "installAndRestart",
  ]);
});

test("offerUpdate reminds at most once per version and defers when an overlay is open", () => {
  resetAllState();
  updateSurface.set("updater");
  const availableUpdate: AppUpdate = {
    version: "0.13.0",
    notes: "- Better updater",
    url: RELEASE_PAGE_URL,
    canInstall: true,
    shell: false,
  };
  const blocker = createOverlayToken("test-blocker");
  blocker.set(true);

  expect(offerUpdate(availableUpdate)).toBe(true);
  expect(updateStage()).toBe("remind");
  expect(updateModalOpen()).toBe(false);

  blocker.set(false);
  markUpdateReminded("0.13.0");
  expect(updateRemindedVersion()).toBe("0.13.0");
  expect(offerUpdate(availableUpdate)).toBe(false);
});

test("desktop startup silently downloads, backs up, stages installOnQuit, shows ready card and dot", async () => {
  resetAllState();
  const events: string[] = [];
  const storageData = new Map<string, string>();
  const availableUpdate: AppUpdate = {
    version: "0.13.0",
    notes: "- Silent updater\n- Bug fixes",
    url: RELEASE_PAGE_URL,
    canInstall: true,
    shell: false,
  };

  const base = createBaseMock({
    native: {
      "LedgerRuntime.createPreUpdateBackup": async (version: string) => {
        events.push(`backup:${version}`);
        return { path: "/tmp/pre-update.db" };
      },
      "LedgerRuntime.prepareExit": async () => {
        events.push("prepareExit");
      },
    },
    updater: {
      checkForUpdate: async () => {
        events.push("check");
        return availableUpdate;
      },
      downloadUpdate: async (onProgress?: (p: UpdateProgress) => void) => {
        events.push("download");
        onProgress?.({ received: 50, total: 100 });
        onProgress?.({ received: 100, total: 100 });
      },
      installOnQuit: async () => {
        events.push("installOnQuit");
      },
      installAndRestart: async () => {
        events.push("installAndRestart");
      },
    },
  });

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    clock: { time: 0 },
    modules: {
      ...base,
      nsh: {
        "Storage.keys": async () => [...storageData.keys()],
        "Storage.getItem": async (key: string) => storageData.get(key) ?? null,
        "Storage.setItem": async (key: string, value: string) => {
          storageData.set(key, value);
        },
        "Storage.removeItem": async (key: string) => {
          storageData.delete(key);
        },
      },
    },
  });

  await app.waitFor("id:desktop-shell");
  await app.clock!.fastForward(STARTUP_UPDATE_CHECK_DELAY_MS + 500);
  await app.waitFor("id:update-ready-card");
  expect(app.shows("id:update-modal")).toBe(false);
  expect(app.texts("id:update-ready-version")[0]).toContain("0.13.0");
  expect(events).toEqual(["check", "download", "backup:0.12.0", "installOnQuit"]);
  expect(JSON.parse(storageData.get("update_post_install") ?? "null")).toEqual({
    version: "0.13.0",
    notes: "- Silent updater\n- Bug fixes",
  });

  await app.press("id:update-ready-later-btn");
  await app.waitUntil(() => !app.shows("id:update-ready-card"));
  expect(JSON.parse(storageData.get("update_reminded_version") ?? "null")).toBe("0.13.0");
  await app.waitFor("id:nav-settings-update-dot");

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-about");
  await app.waitFor("id:settings-install-on-quit-pending");
  await app.waitFor("id:update-card-install-now-btn");
  expect(app.texts("id:settings-install-on-quit-pending")[0]).toContain("已安排在退出应用时");

  await app.press("id:settings-auto-update-switch");
  await app.waitUntil(() =>
    (app.texts("id:settings-install-on-quit-pending")[0] ?? "").includes("自动更新已关闭"),
  );
  expect(app.texts("id:settings-install-on-quit-pending")[0]).toContain("0.13.0");
});

test("desktop silent backup failure skips installOnQuit and hides ready card while showing dot and error in settings", async () => {
  resetAllState();
  const events: string[] = [];
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    clock: { time: 0 },
    modules: createBaseMock({
      native: {
        "LedgerRuntime.createPreUpdateBackup": async () => {
          events.push("backup-fail");
          throw {
            code: "update.backup-failed",
            message: "磁盘空间不足",
          };
        },
      },
      updater: {
        checkForUpdate: async () =>
          ({
            version: "0.13.0",
            notes: "- Fix",
            url: RELEASE_PAGE_URL,
            canInstall: true,
            shell: false,
          }) satisfies AppUpdate,
        downloadUpdate: async () => {
          events.push("download");
        },
        installOnQuit: async () => {
          events.push("installOnQuit");
        },
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.clock!.fastForward(STARTUP_UPDATE_CHECK_DELAY_MS + 500);
  await app.waitUntil(() => events.includes("backup-fail"));
  expect(events).toEqual(["download", "backup-fail"]);
  expect(updateReadyCardOpen()).toBe(false);
  expect(app.shows("id:update-ready-card")).toBe(false);
  expect(app.shows("id:update-modal")).toBe(false);
  await app.waitFor("id:nav-settings-update-dot");

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-about");
  await app.waitFor("id:update-card-flow-error");
  expect(app.texts("id:update-card-flow-error")[0]).toContain("更新前备份创建失败");
});

test("desktop silent download failure logs quietly and retries on next 24h periodic check", async () => {
  resetAllState();
  let downloadAttempts = 0;
  let checkCount = 0;
  const logged: string[] = [];
  const availableUpdate: AppUpdate = {
    version: "0.13.0",
    notes: "- Retry ok",
    url: RELEASE_PAGE_URL,
    canInstall: true,
    shell: false,
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    clock: { time: 0 },
    modules: createBaseMock({
      native: {
        "LedgerRuntime.logFrontendError": (msg: string) => {
          logged.push(msg);
        },
      },
      updater: {
        checkForUpdate: async () => {
          checkCount += 1;
          return availableUpdate;
        },
        downloadUpdate: async () => {
          downloadAttempts += 1;
          if (downloadAttempts === 1) {
            throw new Error("network down");
          }
        },
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.clock!.fastForward(STARTUP_UPDATE_CHECK_DELAY_MS + 500);
  await app.waitUntil(() => logged.some((msg) => msg.includes("silentDownloadUpdate")));
  expect(checkCount).toBe(1);
  expect(downloadAttempts).toBe(1);
  expect(app.shows("id:update-modal")).toBe(false);
  expect(app.shows("id:update-ready-card")).toBe(false);
  expect(updateStage()).toBe("idle");

  await app.clock!.fastForward(PERIODIC_UPDATE_CHECK_INTERVAL_MS);
  await app.waitFor("id:update-ready-card");
  expect(checkCount).toBe(2);
  expect(downloadAttempts).toBe(2);
});

test("one-click upgrade from ready card triggers backup and installAndRestart", async () => {
  resetAllState();
  const events: string[] = [];

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    clock: { time: 0 },
    modules: createBaseMock({
      native: {
        "LedgerRuntime.createPreUpdateBackup": async (version: string) => {
          events.push(`backup:${version}`);
          return { path: "/tmp/pre-update.db" };
        },
      },
      updater: {
        checkForUpdate: async () =>
          ({
            version: "0.13.0",
            notes: "- Ready",
            url: RELEASE_PAGE_URL,
            canInstall: true,
            shell: false,
          }) satisfies AppUpdate,
        downloadUpdate: async () => {
          events.push("download");
        },
        installOnQuit: async () => {
          events.push("installOnQuit");
        },
        installAndRestart: async () => {
          events.push("installAndRestart");
        },
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.clock!.fastForward(STARTUP_UPDATE_CHECK_DELAY_MS + 500);
  await app.waitFor("id:update-ready-install-btn");

  await app.press("id:update-ready-install-btn");
  await app.waitUntil(() => events.includes("installAndRestart"));
  expect(events).toEqual([
    "download",
    "backup:0.12.0",
    "installOnQuit",
    "backup:0.12.0",
    "installAndRestart",
  ]);
});

test("prepareExitSafe runs beforeExitHook and does not block when refreshPreUpdateBackupOnExit fails", async () => {
  resetAllState();
  const events: string[] = [];
  const unbindExit = registerBeforeExitHook(async () => {
    events.push("before-exit-start");
    await refreshPreUpdateBackupOnExit();
    events.push("before-exit-end");
  });

  try {
    updateStage.set("downloaded");
    updateInstallOnQuitPending.set(true);
    await prepareExitSafe();
    expect(events).toEqual(["before-exit-start", "before-exit-end"]);
  } finally {
    unbindExit();
  }
});

test("android startup check keeps manual remind modal and defers behind open overlay without silent download", async () => {
  resetAllState();
  let downloadCalls = 0;
  const availableUpdate: AppUpdate = {
    version: "0.13.0",
    notes: "- Better updater\n- Bug fixes",
    url: RELEASE_PAGE_URL,
    canInstall: true,
    shell: false,
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    platform: "android",
    width: 1200,
    height: 760,
    colorScheme: "light",
    clock: { time: 0 },
    modules: createBaseMock({
      native: {
        "LedgerRuntime.getUpdateSurface": () => ({
          platform: "android",
          arch: "aarch64",
          appimage: false,
          managedBy: "nsh/android",
          apkSelfUpdate: true,
        }),
      },
      updater: {
        checkForUpdate: async () => availableUpdate,
        downloadUpdate: async () => {
          downloadCalls += 1;
        },
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:book-entry");
  await app.waitFor("id:book-summary-entry");

  await app.clock!.fastForward(STARTUP_UPDATE_CHECK_DELAY_MS + 500);
  expect(downloadCalls).toBe(0);
  expect(app.shows("id:update-modal")).toBe(false);

  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("id:book-summary-entry"));
  await app.waitFor("id:update-modal");
  expect(app.texts("id:update-offer-version")[0]).toContain("0.13.0");

  await app.press("id:update-later-btn");
  await app.waitUntil(() => !app.shows("id:update-modal"));
});

test("linux non-appimage shows release-page even when shellInfo has a version", async () => {
  resetAllState();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerRuntime.getUpdateSurface": () => ({
          platform: "linux",
          arch: "x86_64",
          appimage: false,
          managedBy: "nsh/desktop",
        }),
      },
      updater: {
        shellInfo: {
          version: "0.12.0",
          build: 1,
          nshVersion: "0.11.0",
          packages: false,
        } satisfies ShellInfo,
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-about");
  await app.waitFor("id:update-open-release-page");
  expect(app.shows("id:update-check-btn")).toBe(false);

  await app.press("id:update-open-release-page");
  expect(app.openedUrls()).toEqual([RELEASE_PAGE_URL]);
});

test("android with apkSelfUpdate enabled uses updater surface", async () => {
  resetAllState();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 1200,
    height: 760,
    colorScheme: "light",
    modules: createBaseMock({
      native: {
        "LedgerRuntime.getUpdateSurface": () => ({
          platform: "android",
          arch: "aarch64",
          appimage: false,
          managedBy: "nsh/android",
          apkSelfUpdate: true,
        }),
      },
      updater: {
        shellInfo: {
          version: "0.12.0",
          build: 12000,
          nshVersion: "0.11.1",
          packages: false,
        } satisfies ShellInfo,
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-about");
  await app.waitFor("id:update-check-btn");
  expect(app.shows("id:update-open-release-page")).toBe(false);
});

test("post-install modal displays persisted release notes once after upgrade", async () => {
  resetAllState();
  const storageData = new Map<string, string>([
    [
      "update_post_install",
      JSON.stringify({ version: "0.12.0", notes: "- Auto updater\n- Backup guard" }),
    ],
  ]);

  const base = createBaseMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    modules: {
      ...base,
      nsh: {
        "Storage.keys": async () => [...storageData.keys()],
        "Storage.getItem": async (key: string) => storageData.get(key) ?? null,
        "Storage.setItem": async (key: string, value: string) => {
          storageData.set(key, value);
        },
        "Storage.removeItem": async (key: string) => {
          storageData.delete(key);
        },
      },
    },
  });

  await app.waitFor("id:updated-modal");
  expect(app.texts("id:updated-notes").join("\n")).toContain("Auto updater");
  await app.press("id:updated-confirm-btn");
  await app.waitUntil(() => !app.shows("id:updated-modal"));
  expect(JSON.parse(storageData.get("update_seen_version") ?? "null")).toBe("0.12.0");
  expect(JSON.parse(storageData.get("update_post_install") ?? "null")).toBeNull();
});

test("runtime isAutoUpdateEnabled=false blocks silent startup check even when UI switch is on", async () => {
  resetAllState();
  let checkCalls = 0;

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    clock: { time: 0 },
    modules: createBaseMock({
      native: {
        "LedgerRuntime.isAutoUpdateEnabled": () => false,
      },
      updater: {
        checkForUpdate: async () => {
          checkCalls += 1;
          return {
            version: "0.13.0",
            notes: "Should not prompt",
            url: RELEASE_PAGE_URL,
            canInstall: true,
            shell: false,
          } satisfies AppUpdate;
        },
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.clock!.fastForward(STARTUP_UPDATE_CHECK_DELAY_MS + 500);
  expect(checkCalls).toBe(0);
  expect(app.shows("id:update-modal")).toBe(false);
});

test("canInstall=false update opens release URL instead of calling downloadUpdate", async () => {
  resetAllState();
  let downloadCalls = 0;
  const externalUrl = "https://github.com/asiazhang/ledger/releases/tag/v0.13.0";

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    modules: createBaseMock({
      updater: {
        checkForUpdate: async () =>
          ({
            version: "0.13.0",
            notes: "System package update",
            url: externalUrl,
            canInstall: false,
            shell: false,
          }) satisfies AppUpdate,
        downloadUpdate: async () => {
          downloadCalls += 1;
        },
      },
    }),
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-about");
  await app.waitFor("id:update-check-btn");
  await app.press("id:update-check-btn");
  await app.waitFor("id:update-card-open-release-btn");
  await app.press("id:update-card-open-release-btn");
  expect(downloadCalls).toBe(0);
  expect(app.openedUrls()).toEqual([externalUrl]);
});

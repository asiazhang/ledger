import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { AMOUNT_PRIVACY_MASK } from "../money";
import { resetOverlays } from "../overlayRegistry";
import { resetAppStore } from "../state/appStore";
import { resetBookStore } from "../state/bookStore";
import { resetCoreDomainState } from "../state/coreDomain";
import { resetDesktopState } from "../state/desktop";
import { resetEncryptionGateState } from "../state/encryptionGate";
import { resetFeatureToggles } from "../state/featureToggles";
import { resetReferenceStore } from "../state/referenceStore";
import { resetRouter } from "../state/router";
import { resetShortcutState } from "../state/shortcuts";
import { resetSidebarOrder } from "../state/sidebarOrder";
import { resetStorageCache } from "../state/storage";
import { clearAllToasts } from "../state/toast";
import type { Transaction } from "../types";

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
  resetCoreDomainState();
  clearAllToasts();
  setLocale("zh-Hans");
}

function createMobileMockModules() {
  const txs: Transaction[] = [
    {
      id: "tx-m1",
      kind: "expense",
      amount_cents: 3800,
      currency_code: "CNY",
      account_id: "a1",
      category_id: "c1",
      merchant_id: "m1",
      date: "2026-12-27",
      note: "午餐咖啡",
      fundings: [],
      purchases: [],
    } as unknown as Transaction,
    {
      id: "tx-m2",
      kind: "income",
      amount_cents: 500000,
      currency_code: "CNY",
      account_id: "a1",
      category_id: null,
      merchant_id: null,
      date: "2026-12-26",
      note: "报销入账",
      fundings: [],
      purchases: [],
    } as unknown as Transaction,
  ];

  return {
    txs,
    modules: {
      "ledger-native": {
        "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
        "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
        "LedgerRuntime.latestEventSeq": () => 0,
        "LedgerRuntime.waitEvents": () => new Promise(() => {}),
        "LedgerRuntime.restartApp": async () => ({ phase: "ready" }),
        "LedgerRuntime.prepareExit": async () => {},
        "LedgerRuntime.logFrontendError": () => {},
        "LedgerRuntime.setAutoUpdateEnabled": () => {},
        "LedgerRuntime.appBuildInfo": () => ({ version: "0.12.0", commit: "test" }),
        "LedgerScheduled.setAutoExecutionEnabled": () => {},
        "LedgerEncryption.getRememberPassphraseSupport": async () => ({
          supported: false,
          mode: "biometry",
        }),
        "LedgerCurrencies.listCurrencies": async () => [
          { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
        ],
        "LedgerAccounts.listAccounts": async () => [
          { id: "a1", name: "招商储蓄", type: "bank", currency_code: "CNY", is_archived: false },
          { id: "a2", name: "现金", type: "cash", currency_code: "CNY", is_archived: false },
        ],
        "LedgerCategories.listCategories": async () => [
          {
            id: "c1",
            name: "餐饮",
            kind: "expense",
            parent_id: null,
            sort_order: 0,
            is_deleted: false,
          },
        ],
        "LedgerMerchants.listMerchants": async () => [
          { id: "m1", name: "星巴克", is_deleted: false },
        ],
        "LedgerInsurer.listInsurers": async () => [],
        "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
        "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
        "LedgerBook.listBooks": async () => ({
          books: [{ id: "b1", name: "家庭账本", dir: "/tmp/b1" }],
          active_id: "b1",
          mutable: true,
          fallback_reason: null,
        }),
        "LedgerReports.dashboardNetWorthSnapshot": async () => ({
          overview: {
            native_currency: "CNY",
            net_worth_cents: 120000,
            accounts_balance_cents: 120000,
            holdings_market_value_cents: 0,
            physical_assets_value_cents: 0,
          },
          balance_sheet: {
            native_currency: "CNY",
            as_of_date: "2026-12-27",
            total_assets_cents: 120000,
            total_liabilities_cents: 0,
            net_worth_cents: 120000,
            accounts_balance_cents: 120000,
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
        "LedgerTransactions.listTransactions": async () => ({
          items: [...txs],
          total: txs.length,
          summary: {
            income_net_cents: txs
              .filter((t) => t.kind === "income")
              .reduce((s, t) => s + t.amount_cents, 0),
            expense_net_cents: txs
              .filter((t) => t.kind === "expense")
              .reduce((s, t) => s + t.amount_cents, 0),
            transfer_cents: 0,
            buy_cents: 0,
            sell_cents: 0,
          },
        }),
        "LedgerTransactions.getTransaction": async (id: string) =>
          txs.find((t) => t.id === id) ?? txs[0],
        "LedgerTransactions.createTransaction": async (input: Record<string, unknown>) => {
          const created = {
            id: `tx-new-${txs.length + 1}`,
            kind: input.kind,
            amount_cents: input.amount_cents,
            currency_code: input.currency_code ?? "CNY",
            account_id: input.account_id ?? "a1",
            category_id: input.category_id ?? null,
            merchant_id: input.merchant_id ?? null,
            date: input.date ?? "2026-12-27",
            note: input.note ?? null,
            fundings: input.fundings ?? [],
            purchases: [],
          } as unknown as Transaction;
          txs.unshift(created);
          return created;
        },
        "LedgerTransactions.deleteTransaction": async (id: string) => {
          const idx = txs.findIndex((t) => t.id === id);
          if (idx >= 0) txs.splice(idx, 1);
        },
      },
    },
  };
}

test("840dp single breakpoint switches cleanly between desktop shell and mobile shell", async () => {
  resetAllState();
  const mock = createMobileMockModules();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 840,
    height: 760,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  expect(app.shows("id:mobile-shell")).toBe(false);

  await app.setViewport(839, 760);
  await app.waitFor("id:mobile-shell");
  expect(app.shows("id:desktop-shell")).toBe(false);
  expect(app.shows("id:mobile-topbar")).toBe(true);

  await app.setViewport(840, 760);
  await app.waitFor("id:desktop-shell");
  expect(app.shows("id:mobile-shell")).toBe(false);
});

test("android mobile shell renders drawer without desktop-only views, handles back stack, and suppresses bare shortcuts", async () => {
  resetAllState();
  const mock = createMobileMockModules();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 390,
    height: 844,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "dark",
    modules: mock.modules,
  });

  await app.waitFor("id:mobile-shell");
  expect(app.shows("id:desktop-shell")).toBe(false);
  expect(app.shows("id:mobile-topbar")).toBe(true);

  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-drawer");
  expect(app.shows("id:mobile-nav-item-dashboard")).toBe(true);
  expect(app.shows("id:mobile-nav-item-transactions")).toBe(true);
  expect(app.shows("id:mobile-nav-item-loans")).toBe(true);
  expect(app.shows("id:mobile-nav-item-subscriptions")).toBe(true);
  expect(app.shows("id:mobile-nav-item-installments")).toBe(true);
  expect(app.shows("id:mobile-nav-item-transfers")).toBe(true);

  await app.press("id:mobile-nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.waitUntil(() => !app.shows("id:mobile-nav-drawer"));
  await app.waitFor("id:settings-tab-features");
  await app.press("id:settings-tab-features");
  await app.waitFor("id:settings-features-card");
  await app.waitFor("id:feature-toggle-scheduled");
  await app.press("id:feature-toggle-scheduled");
  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-drawer");
  expect(app.shows("id:mobile-nav-item-subscriptions")).toBe(false);
  expect(app.shows("id:mobile-nav-item-installments")).toBe(false);
  expect(app.shows("id:mobile-nav-item-transfers")).toBe(false);
  expect(app.shows("id:mobile-nav-item-loans")).toBe(true);
  await app.press("id:mobile-nav-item-settings");
  await app.waitUntil(() => !app.shows("id:mobile-nav-drawer"));
  await app.waitFor("id:settings-mobile-back");
  await app.press("id:settings-mobile-back");
  await app.waitFor("id:settings-mobile-list");
  await app.press("id:settings-tab-features");
  await app.waitFor("id:feature-toggle-scheduled");
  await app.press("id:feature-toggle-scheduled");
  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-drawer");
  expect(app.shows("id:mobile-nav-item-subscriptions")).toBe(true);
  await app.press("id:mobile-nav-item-dashboard");
  await app.waitUntil(() => !app.shows("id:mobile-nav-drawer"));
  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-drawer");
  expect(app.shows("id:mobile-nav-item-settings")).toBe(true);
  expect(app.shows("id:mobile-nav-item-ai")).toBe(false);
  expect(app.shows("id:book-register-existing")).toBe(false);

  await app.back();
  await app.waitUntil(() => !app.shows("id:mobile-nav-drawer"));
  expect(app.texts("id:page-title")).toEqual(["概览"]);

  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-drawer");
  await app.press("id:mobile-nav-item-transactions");
  await app.waitFor("id:view-transactions");
  await app.waitUntil(() => !app.shows("id:mobile-nav-drawer"));
  expect(app.shows("id:tx-mobile-list")).toBe(true);
  expect(app.shows("id:tx-data-table")).toBe(false);
  expect(app.shows("id:tx-columns-toggle")).toBe(false);
  expect(app.shows("id:tx-batch-mode-toggle")).toBe(false);
  expect(app.shows("id:tx-mobile-fab")).toBe(true);
  await app.waitFor("id:tx-mobile-card-0");

  await app.keyboard.press("q");
  expect(app.value("id:tx-period-input")).not.toContain("Q");

  await app.press("id:mobile-privacy-btn");
  await app.waitUntil(() => app.texts("id:tx-summary-expense")[0] === AMOUNT_PRIVACY_MASK);
  await app.press("id:mobile-privacy-btn");

  await app.press("id:tx-mobile-more-0");
  await app.waitFor("id:tx-context-menu");
  expect(app.shows("id:tx-menu-detail")).toBe(true);
  expect(app.shows("id:tx-menu-edit")).toBe(true);
  expect(app.shows("id:tx-menu-duplicate")).toBe(true);
  expect(app.shows("id:tx-menu-refund")).toBe(true);
  expect(app.shows("id:tx-menu-delete")).toBe(true);
  await app.back();
  await app.waitUntil(() => !app.shows("id:tx-context-menu"));
  expect(app.texts("id:page-title")).toEqual(["交易"]);

  await app.press("id:tx-mobile-more-1");
  await app.waitFor("id:tx-context-menu");
  expect(app.shows("id:tx-menu-detail")).toBe(true);
  expect(app.shows("id:tx-menu-refund")).toBe(false);
  expect(app.shows("id:tx-menu-delete")).toBe(true);
  await app.back();
  await app.waitUntil(() => !app.shows("id:tx-context-menu"));

  await app.press("id:tx-mobile-fab");
  await app.waitFor("id:tx-mobile-fab-menu");
  expect(app.shows("id:tx-fab-create-expense")).toBe(true);
  expect(app.shows("id:tx-fab-create-income")).toBe(true);
  expect(app.shows("id:tx-fab-create-transfer")).toBe(true);
  const fabRect = app.layout("id:tx-mobile-fab");
  const fabMenuRect = app.layout("id:tx-mobile-fab-menu");
  expect(fabRect).not.toBeNull();
  expect(fabMenuRect).not.toBeNull();
  expect(fabMenuRect!.y + fabMenuRect!.height).toBeLessThanOrEqual(fabRect!.y + 0.5);
  await app.back();
  await app.waitUntil(() => !app.shows("id:tx-mobile-fab-menu"));
  expect(app.texts("id:page-title")).toEqual(["交易"]);

  await app.press("id:tx-mobile-fab");
  await app.waitFor("id:tx-fab-create-expense");
  await app.press("id:tx-fab-create-expense");
  await app.waitFor("id:tx-form-dialog");
  expect(app.shows("id:tx-form-funding-toggle")).toBe(false);
  await app.setKeyboardHeight(280);
  await app.type("id:tx-form-amount", "66.50");
  await app.type("id:tx-form-note", "手机记账");
  await app.press("id:tx-form-submit");
  await app.waitUntil(() => !app.shows("id:tx-form-dialog"));
  expect(mock.txs.some((t) => t.note === "手机记账" && t.amount_cents === 6650)).toBe(true);
  await app.setKeyboardHeight(0);

  await app.back();
  await app.waitFor("id:dashboard-view");
  expect(app.texts("id:page-title")).toEqual(["概览"]);

  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-drawer");
  await app.press("id:mobile-nav-item-settings");
  await app.waitFor("id:settings-view");
  expect(app.shows("text:关闭窗口")).toBe(false);
});

test("restored desktop-only ai route renders read-only notice on mobile with back to dashboard", async () => {
  resetAllState();
  const mock = createMobileMockModules();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 390,
    height: 844,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    storage: { last_route_name: JSON.stringify("ai") },
    modules: mock.modules,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:mobile-desktop-only-notice");
  await app.press("id:mobile-desktop-only-back");
  await app.waitFor("id:dashboard-view");
  expect(app.texts("id:page-title")).toEqual(["概览"]);
});

test("narrow desktop window keeps ai route reachable instead of blocking by width", async () => {
  resetAllState();
  const mock = createMobileMockModules();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 600,
    height: 760,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("ai") },
    modules: mock.modules,
  });

  await app.waitFor("id:mobile-shell");
  expect(app.shows("id:mobile-desktop-only-notice")).toBe(false);
  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-drawer");
  expect(app.shows("id:mobile-nav-item-ai")).toBe(true);
});

test("wide mobile tablet hides desktop-only ai entry in DesktopShell and blocks restored ai route", async () => {
  resetAllState();
  const mock = createMobileMockModules();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 1024,
    height: 760,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("ai") },
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  expect(app.shows("id:nav-item-ai")).toBe(false);
  await app.waitFor("id:mobile-desktop-only-notice");
  await app.press("id:mobile-desktop-only-back");
  await app.waitFor("id:dashboard-view");
  expect(app.shows("id:nav-item-ai")).toBe(false);
});

test("mobile hides desktop-only settings entries and file-dialog actions", async () => {
  resetAllState();
  const base = createMobileMockModules();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 390,
    height: 844,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    storage: { last_route_name: JSON.stringify("settings") },
    modules: {
      "ledger-native": {
        ...base.modules["ledger-native"],
        "LedgerBackup.getAutoBackupState": async () => ({
          enabled: false,
          last_backup_at: null,
          consecutive_failures: 0,
          failure_alerting: false,
        }),
        "LedgerBackup.listBackups": async () => [],
        "LedgerBackup.getBookFingerprint": async () => null,
        "LedgerBackup.getDeviceId": async () => null,
      },
    },
  });

  await app.waitFor("id:settings-view");
  await app.waitFor("id:settings-mobile-list");
  expect(app.shows("id:settings-tab-ai")).toBe(false);
  expect(app.shows("id:settings-tab-location")).toBe(false);
  expect(app.shows("id:settings-tab-backup")).toBe(true);

  await app.press("id:settings-tab-backup");
  await app.waitFor("id:settings-auto-backup-switch");
  expect(app.shows("id:settings-backup-browse")).toBe(false);
  expect(app.shows("id:settings-backup-create")).toBe(false);
  expect(app.shows("id:settings-backup-restore")).toBe(false);
  expect(app.shows("id:settings-backup-list")).toBe(true);
});

test("mobile startup failure hides desktop file-dialog restore channel", async () => {
  resetAllState();
  const base = createMobileMockModules();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 390,
    height: 844,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    modules: {
      "ledger-native": {
        ...base.modules["ledger-native"],
        "LedgerRuntime.bootstrap": async () => ({
          phase: "failed",
          error_code: "boot.schema-drift",
        }),
        "LedgerRuntime.getBootStatus": () => ({
          phase: "failed",
          error_code: "boot.schema-drift",
        }),
      },
    },
  });

  await app.waitFor("id:startup-failure-screen");
  expect(app.shows("id:failure-restore-open")).toBe(false);
  expect(app.shows("id:failure-reset-open")).toBe(true);
});

test("mobile startup failure screen shows diagnostic detail and switches back to another book", async () => {
  resetAllState();
  const base = createMobileMockModules();
  const bookList = [
    { id: "b-default", name: "默认账本", dir: "/tmp/default" },
    { id: "b-demo", name: "演示账本", dir: "/tmp/demo", kind: "demo" },
  ];
  let activeId = "b-demo";
  let phase = "failed";
  const switchedTo: string[] = [];

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 390,
    height: 844,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    modules: {
      "ledger-native": {
        ...base.modules["ledger-native"],
        "LedgerRuntime.bootstrap": async () => ({
          phase,
          error_code: phase === "failed" ? "boot.db-unreadable" : null,
          error_detail: phase === "failed" ? "数据库错误: database disk image is malformed" : null,
        }),
        "LedgerRuntime.getBootStatus": () => ({
          phase,
          error_code: phase === "failed" ? "boot.db-unreadable" : null,
          error_detail: phase === "failed" ? "数据库错误: database disk image is malformed" : null,
        }),
        "LedgerRuntime.restartApp": async () => {
          phase = activeId === "b-default" ? "ready" : "failed";
          return { phase };
        },
        "LedgerBook.listBooks": async () => ({
          books: bookList,
          active_id: activeId,
          mutable: true,
          fallback_reason: null,
        }),
        "LedgerBook.switchBook": async (id: string) => {
          switchedTo.push(id);
          activeId = id;
          return bookList.find((b) => b.id === id);
        },
      },
    },
  });

  await app.waitFor("id:startup-failure-screen");
  await app.waitFor("id:failure-diagnostic-text");
  expect(app.texts("id:failure-diagnostic-text")).toEqual([
    "boot.db-unreadable: 数据库错误: database disk image is malformed",
  ]);
  await app.waitFor("id:failure-switch-book-b-default");
  expect(app.shows("id:failure-switch-book-b-demo")).toBe(false);
  await app.press("id:failure-switch-book-b-default");
  await app.waitFor("id:mobile-shell");
  expect(switchedTo).toEqual(["b-default"]);
});

test("mobile transactions default to 20 per page even when stored desktop pref is 100", async () => {
  resetAllState();
  const base = createMobileMockModules();
  const requestedPageSizes: number[] = [];
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 390,
    height: 844,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    storage: {
      last_route_name: JSON.stringify("transactions"),
      tx_view_prefs: JSON.stringify({ hideInvestmentRelated: false, pageSize: 100 }),
    },
    modules: {
      "ledger-native": {
        ...base.modules["ledger-native"],
        "LedgerTransactions.listTransactions": async (filter: { page_size?: number }) => {
          if (typeof filter?.page_size === "number") {
            requestedPageSizes.push(filter.page_size);
          }
          return {
            items: [...base.txs],
            total: base.txs.length,
            summary: {
              income_net_cents: 0,
              expense_net_cents: 0,
              transfer_cents: 0,
              buy_cents: 0,
              sell_cents: 0,
            },
          };
        },
      },
    },
  });

  await app.waitFor("id:view-transactions");
  await app.waitUntil(() => requestedPageSizes.length > 0);
  expect(requestedPageSizes[0]).toBe(20);
});

test("mobile transaction menus close on escape and suppress global shortcuts on narrow desktop", async () => {
  resetAllState();
  const mock = createMobileMockModules();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 390,
    height: 844,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("transactions") },
    modules: mock.modules,
  });

  await app.waitFor("id:view-transactions");
  await app.waitFor("id:tx-mobile-card-0");

  await app.press("id:tx-mobile-more-0");
  await app.waitFor("id:tx-context-menu");
  await app.keyboard.press("q");
  expect(app.value("id:tx-period-input")).not.toContain("Q");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tx-context-menu"));

  await app.press("id:tx-mobile-fab");
  await app.waitFor("id:tx-mobile-fab-menu");
  const fabRect = app.layout("id:tx-mobile-fab");
  const fabMenuRect = app.layout("id:tx-mobile-fab-menu");
  expect(fabRect).not.toBeNull();
  expect(fabMenuRect).not.toBeNull();
  expect(fabMenuRect!.y + fabMenuRect!.height).toBeLessThanOrEqual(fabRect!.y + 0.5);
  await app.keyboard.press("q");
  expect(app.value("id:tx-period-input")).not.toContain("Q");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tx-mobile-fab-menu"));

  await app.keyboard.press("q");
  await app.waitUntil(() => (app.value("id:tx-period-input") ?? "").includes("Q"));
});

test("toolbars, tabs, pagination bars, and InfoTip stay within 360x780 and 600x900 viewports in English", async () => {
  resetAllState();
  const base = createMobileMockModules();
  const sampleLoan = {
    id: "l1",
    name: "Very Long Mortgage Loan Name For Narrow Viewport Testing",
    debt_account_id: "a1",
    default_payment_account_id: "a2",
    interest_category_id: "c1",
    repayment_method: "equal_payment",
    initial_principal_cents: 100_000_000,
    annual_rate_bps: 380,
    total_periods: 360,
    repayment_day: 15,
    first_repayment_date: "2026-01-15",
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  };
  const modules = {
    "ledger-native": {
      ...base.modules["ledger-native"],
      "LedgerLoan.listLoans": async () => [
        {
          loan: sampleLoan,
          current_annual_rate_bps: 380,
          remaining_principal_cents: 95_000_000,
          next_due_date: "2027-01-15",
          next_planned_payment_cents: 465_000,
          paid_principal_cents: 5_000_000,
          paid_interest_cents: 3_000_000,
          has_anomaly: true,
        },
      ],
      "LedgerLoan.getLoan": async () => ({
        loan: sampleLoan,
        current_annual_rate_bps: 380,
        occurrences: [],
        rate_changes: [],
        prepayments: [],
        reconciliation: {
          anomalous_occurrences: [],
          anomalous_prepayments: [],
          debt_balance_cents: -95_000_000,
          pending_principal_cents: 95_000_000,
          balance_deviation_cents: 0,
          balance_deviates: false,
        },
        remaining_principal_cents: 95_000_000,
      }),
      "LedgerCrossBook.crossBookInvestmentSummary": async () => ({
        target_currency: "CNY",
        converted: true,
        market_value_cents: 15_000_000,
        unrealized_pnl_cents: 1_000_000,
        cumulative_pnl_cents: 1_500_000,
        investable_assets_cents: 20_000_000,
        books: [
          {
            id: "b1",
            name: "Primary Household Long Term Investment Portfolio Book Name",
            status: "included",
          },
        ],
      }),
      "LedgerPension.getPensionProfile": async () => ({
        profile: null,
        recent_monthly_income_reference_cents: 1_500_000,
        recent_monthly_expense_reference_cents: 800_000,
      }),
      "LedgerPension.estimatePension": async () => null,
      "LedgerTransactions.searchTransactions": async () => ({
        items: [],
        total: 0,
        summary: {
          income_net_cents: 0,
          expense_net_cents: 0,
          transfer_cents: 0,
          buy_cents: 0,
          sell_cents: 0,
        },
      }),
    },
  };

  const assertFitsViewport = (id: string, maxWidth: number) => {
    const rect = app.layout(`id:${id}`);
    expect(rect).not.toBeNull();
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(maxWidth + 0.5);
  };

  const app = await open("../App.tsx", {
    locale: "en",
    clock: {},
    platform: "linux",
    width: 360,
    height: 780,
    colorScheme: "light",
    storage: {
      last_route_name: JSON.stringify("dashboard"),
      locale_setting: JSON.stringify("en"),
    },
    modules,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:net-worth-info");
  await app.press("id:net-worth-info");
  await app.waitFor("id:infotip-body-net-worth");
  assertFitsViewport("infotip-body-net-worth", 360);
  await app.keyboard.press("escape");

  await app.waitFor("id:financial-freedom-info");
  await app.press("id:financial-freedom-info");
  await app.waitFor("id:infotip-body-financial-freedom");
  assertFitsViewport("infotip-body-financial-freedom", 360);
  await app.keyboard.press("escape");

  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-item-search");
  await app.press("id:mobile-nav-item-search");
  await app.waitFor("id:view-search");
  expect(app.texts("id:search-prev-page").join(" ")).not.toContain("[");
  expect(app.texts("id:search-next-page").join(" ")).not.toContain("]");
  assertFitsViewport("search-prev-page", 360);
  assertFitsViewport("search-next-page", 360);
  assertFitsViewport("search-total-indicator", 360);

  await app.setViewport(600, 900);
  await app.waitUntil(() => (app.layout("id:view-search")?.width ?? 0) >= 500);
  assertFitsViewport("search-total-indicator", 600);

  await app.setViewport(1200, 760);
  await app.waitFor("id:desktop-shell");
  await app.waitUntil(() => app.texts("id:search-prev-page").join(" ").includes("["));
  expect(app.texts("id:search-next-page").join(" ")).toContain("]");

  await app.setViewport(360, 780);
  await app.waitFor("id:mobile-shell");

  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-item-subscriptions");
  await app.press("id:mobile-nav-item-subscriptions");
  await app.waitFor("id:group-more-view-bookkeeping");
  assertFitsViewport("group-more-view-bookkeeping", 360);
  await app.waitFor("id:scheduled-view-subscriptions");
  assertFitsViewport("scheduled-create-btn", 360);
  expect(app.shows("id:spend-rows")).toBe(false);
  expect(app.shows("id:spend-projected-note")).toBe(false);
  expect(app.shows("id:spend-chart-summary")).toBe(false);

  await app.press("id:more-tab-loans");
  await app.waitFor("id:loans-view");
  await app.waitFor("id:loan-card-l1");
  assertFitsViewport("loan-create-open", 360);
  assertFitsViewport("loan-card-l1", 360);
  assertFitsViewport("loan-open-l1", 360);

  await app.press("id:loan-open-l1");
  await app.waitFor("id:loan-detail-view");
  assertFitsViewport("loan-detail-view", 360);
  assertFitsViewport("loan-back-btn", 360);

  await app.setViewport(600, 900);
  await app.waitUntil(() => (app.layout("id:loan-detail-view")?.width ?? 0) >= 500);
  assertFitsViewport("loan-detail-view", 600);
});

test("pension setup, cross-book summary, and category manager fit within 360x780 and 600x900", async () => {
  resetAllState();
  const base = createMobileMockModules();
  const modules = {
    "ledger-native": {
      ...base.modules["ledger-native"],
      "LedgerCrossBook.crossBookInvestmentSummary": async () => ({
        target_currency: "CNY",
        converted: true,
        market_value_cents: 15_000_000,
        unrealized_pnl_cents: 1_000_000,
        cumulative_pnl_cents: 1_500_000,
        investable_assets_cents: 20_000_000,
        books: [
          {
            id: "b1",
            name: "Primary Household Long Term Investment Portfolio Book Name",
            status: "included",
          },
        ],
      }),
      "LedgerPension.getPensionProfile": async () => ({
        profile: null,
        recent_monthly_income_reference_cents: 1_500_000,
        recent_monthly_expense_reference_cents: 800_000,
      }),
      "LedgerPension.estimatePension": async () => null,
    },
  };

  const assertFits = (app: Awaited<ReturnType<typeof open>>, id: string, maxWidth: number) => {
    const rect = app.layout(`id:${id}`);
    expect(rect).not.toBeNull();
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(maxWidth + 0.5);
  };

  const pensionApp = await open("../App.tsx", {
    locale: "en",
    clock: {},
    platform: "linux",
    width: 360,
    height: 780,
    colorScheme: "light",
    storage: {
      last_route_name: JSON.stringify("pensionSetup"),
      locale_setting: JSON.stringify("en"),
    },
    modules,
  });
  await pensionApp.waitFor("id:pension-setup-wizard");
  assertFits(pensionApp, "pension-setup-wizard", 360);
  assertFits(pensionApp, "pension-wizard-back", 360);
  assertFits(pensionApp, "pension-methodology-btn", 360);
  await pensionApp.setViewport(600, 900);
  await pensionApp.waitUntil(
    () => (pensionApp.layout("id:pension-setup-wizard")?.width ?? 0) >= 500,
  );
  assertFits(pensionApp, "pension-setup-wizard", 600);

  resetAllState();
  const crossBookApp = await open("../App.tsx", {
    locale: "en",
    clock: {},
    platform: "linux",
    width: 360,
    height: 780,
    colorScheme: "light",
    storage: {
      last_route_name: JSON.stringify("cross-book-summary"),
      locale_setting: JSON.stringify("en"),
    },
    modules,
  });
  await crossBookApp.waitFor("id:cross-book-books-card");
  await crossBookApp.waitFor("id:summary-book-b1");
  assertFits(crossBookApp, "cross-book-books-card", 360);
  assertFits(crossBookApp, "cross-book-refresh", 360);
  assertFits(crossBookApp, "summary-book-b1", 360);
  await crossBookApp.setViewport(600, 900);
  await crossBookApp.waitUntil(
    () => (crossBookApp.layout("id:cross-book-books-card")?.width ?? 0) >= 500,
  );
  assertFits(crossBookApp, "cross-book-books-card", 600);
  assertFits(crossBookApp, "summary-book-b1", 600);

  resetAllState();
  const settingsApp = await open("../App.tsx", {
    locale: "en",
    clock: {},
    platform: "linux",
    width: 360,
    height: 780,
    colorScheme: "light",
    storage: {
      last_route_name: JSON.stringify("settings"),
      locale_setting: JSON.stringify("en"),
    },
    modules,
  });
  await settingsApp.waitFor("id:settings-view");
  await settingsApp.press("id:settings-tab-categories");
  await settingsApp.waitFor("id:category-search-input");
  assertFits(settingsApp, "category-search-input", 360);
  await settingsApp.setViewport(600, 900);
  await settingsApp.waitUntil(() => (settingsApp.layout("id:category-manager")?.width ?? 0) >= 500);
  assertFits(settingsApp, "category-search-input", 600);
});

test("ADR-0088 touch targets meet 48px on touch UI, preserve compact desktop and toolbars, and keep mod+enter on narrowed desktop", async () => {
  const assertMinHeight = (app: Awaited<ReturnType<typeof open>>, id: string, minHeight = 48) => {
    const rect = app.layout(`id:${id}`);
    expect(rect).not.toBeNull();
    expect(rect!.height).toBeGreaterThanOrEqual(minHeight - 0.5);
  };
  const assertCompactHeight = (
    app: Awaited<ReturnType<typeof open>>,
    id: string,
    maxHeight = 36,
  ) => {
    const rect = app.layout(`id:${id}`);
    expect(rect).not.toBeNull();
    expect(rect!.height).toBeLessThanOrEqual(maxHeight + 0.5);
  };

  resetAllState();
  const mobileMock = createMobileMockModules();
  const native = mobileMock.modules["ledger-native"] as Record<string, unknown>;
  native["LedgerMerchants.listMerchantTransactionCounts"] = async () => [
    { merchant_id: "m1", transaction_count: 3 },
  ];
  native["LedgerBudget.budgetProgress"] = async () => [
    {
      budget: {
        id: "bg1",
        category_id: "c1",
        period: "monthly",
        amount_cents: 100_000,
        start_date: "2026-01-01",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        version: 1,
        device_id: "dev1",
        is_deleted: false,
      },
      target_cents: 100_000,
      spent_cents: 38_000,
      over_budget: false,
    },
  ];
  native["LedgerScheduled.listScheduledTransactions"] = async () => [
    {
      core: {
        id: "sp1",
        kind: "subscription",
        status: "active",
        account_id: "a1",
        category_id: "c1",
        amount_cents: 9900,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: 15,
        start_date: "2026-01-15",
        note: "Cloud Pro",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        version: 1,
        device_id: "dev1",
        is_deleted: false,
      },
      merchant_id: null,
      policy_id: null,
      total_amount_cents: null,
      total_interest_cents: null,
      total_occurrences: null,
      to_account_id: null,
      failed_occurrences: 0,
      next_pending_occurrence: { scheduled_date: "2027-01-15", amount_cents: 9900 },
      completed_occurrences: 2,
      completed_amount_cents: 19800,
    },
  ];

  const mobileApp = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    colorScheme: "light",
    storage: {
      last_route_name: JSON.stringify("settings"),
      locale_setting: JSON.stringify("zh-Hans"),
    },
    modules: mobileMock.modules,
  });

  await mobileApp.waitFor("id:settings-mobile-list");
  assertMinHeight(mobileApp, "settings-tab-appearance");
  await mobileApp.press("id:settings-tab-appearance");
  await mobileApp.waitFor("id:settings-mobile-back");
  assertMinHeight(mobileApp, "settings-mobile-back");

  await mobileApp.press("id:mobile-menu-btn");
  await mobileApp.waitFor("id:mobile-nav-item-merchants");
  await mobileApp.press("id:mobile-nav-item-merchants");
  await mobileApp.waitFor("id:merchant-mobile-row-m1");
  assertMinHeight(mobileApp, "merchant-mobile-row-m1");
  await mobileApp.press("id:merchant-mobile-row-m1");
  await mobileApp.waitFor("id:merchant-row-actions-dialog");
  assertMinHeight(mobileApp, "merchant-count-link-m1");
  assertMinHeight(mobileApp, "merchant-edit-btn-m1");
  assertMinHeight(mobileApp, "merchant-delete-btn-m1");
  await mobileApp.back();
  await mobileApp.waitUntil(() => !mobileApp.shows("id:merchant-row-actions-dialog"));

  await mobileApp.press("id:mobile-menu-btn");
  await mobileApp.waitFor("id:mobile-nav-item-budget");
  await mobileApp.press("id:mobile-nav-item-budget");
  await mobileApp.waitFor("id:budget-mobile-card-bg1");
  assertMinHeight(mobileApp, "budget-mobile-card-bg1");
  await mobileApp.press("id:budget-mobile-card-bg1");
  await mobileApp.waitFor("id:budget-row-actions-dialog");
  assertMinHeight(mobileApp, "budget-spent-bg1");
  assertMinHeight(mobileApp, "budget-edit-bg1");
  assertMinHeight(mobileApp, "budget-delete-bg1");
  await mobileApp.back();
  await mobileApp.waitUntil(() => !mobileApp.shows("id:budget-row-actions-dialog"));

  await mobileApp.press("id:mobile-menu-btn");
  await mobileApp.waitFor("id:mobile-nav-item-subscriptions");
  await mobileApp.press("id:mobile-nav-item-subscriptions");
  await mobileApp.waitFor("id:scheduled-mobile-row-sp1");
  assertMinHeight(mobileApp, "scheduled-mobile-row-sp1");
  await mobileApp.press("id:scheduled-mobile-row-sp1");
  await mobileApp.waitFor("id:scheduled-detail-btn-sp1");
  assertMinHeight(mobileApp, "scheduled-detail-btn-sp1");
  await mobileApp.back();
  await mobileApp.waitUntil(() => !mobileApp.shows("id:scheduled-detail-btn-sp1"));

  await mobileApp.press("id:mobile-menu-btn");
  await mobileApp.waitFor("id:mobile-nav-item-transactions");
  await mobileApp.press("id:mobile-nav-item-transactions");
  await mobileApp.waitFor("id:tx-mobile-list");
  assertCompactHeight(mobileApp, "tx-mobile-filter-toggle");
  assertCompactHeight(mobileApp, "tx-search-btn");
  assertCompactHeight(mobileApp, "tx-prev-page");
  await mobileApp.press("id:tx-mobile-fab");
  await mobileApp.waitFor("id:tx-fab-create-expense");
  await mobileApp.press("id:tx-fab-create-expense");
  await mobileApp.waitFor("id:tx-form-submit");
  assertMinHeight(mobileApp, "tx-form-cancel");
  assertMinHeight(mobileApp, "tx-form-submit");

  resetAllState();
  const largeTextMock = createMobileMockModules();
  const largeTextApp = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    fontScale: 1.5,
    colorScheme: "light",
    storage: {
      last_route_name: JSON.stringify("settings"),
      locale_setting: JSON.stringify("zh-Hans"),
    },
    modules: largeTextMock.modules,
  });
  await largeTextApp.waitFor("id:settings-mobile-list");
  assertMinHeight(largeTextApp, "settings-tab-appearance");
  await largeTextApp.press("id:settings-tab-appearance");
  await largeTextApp.waitFor("id:settings-mobile-back");
  assertMinHeight(largeTextApp, "settings-mobile-back");
  await largeTextApp.press("id:mobile-menu-btn");
  await largeTextApp.waitFor("id:mobile-nav-item-transactions");
  await largeTextApp.press("id:mobile-nav-item-transactions");
  await largeTextApp.waitFor("id:tx-mobile-fab");
  await largeTextApp.press("id:tx-mobile-fab");
  await largeTextApp.waitFor("id:tx-fab-create-expense");
  await largeTextApp.press("id:tx-fab-create-expense");
  await largeTextApp.waitFor("id:tx-form-submit");
  assertMinHeight(largeTextApp, "tx-form-cancel");
  assertMinHeight(largeTextApp, "tx-form-submit");

  resetAllState();
  const desktopMock = createMobileMockModules();
  const initialCount = desktopMock.txs.length;
  const desktopApp = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 760,
    colorScheme: "light",
    storage: {
      last_route_name: JSON.stringify("transactions"),
      locale_setting: JSON.stringify("zh-Hans"),
    },
    modules: desktopMock.modules,
  });
  await desktopApp.waitFor("id:tx-create-btn");
  await desktopApp.press("id:tx-create-btn");
  await desktopApp.waitFor("id:tx-form-submit");
  assertCompactHeight(desktopApp, "tx-form-cancel");
  assertCompactHeight(desktopApp, "tx-form-submit");
  await desktopApp.press("id:tx-form-cancel");
  await desktopApp.waitUntil(() => !desktopApp.shows("id:tx-form-submit"));

  await desktopApp.setViewport(360, 780);
  await desktopApp.waitFor("id:tx-mobile-fab");
  await desktopApp.press("id:tx-mobile-fab");
  await desktopApp.waitFor("id:tx-fab-create-expense");
  await desktopApp.press("id:tx-fab-create-expense");
  await desktopApp.waitFor("id:tx-form-submit");
  assertMinHeight(desktopApp, "tx-form-cancel");
  assertMinHeight(desktopApp, "tx-form-submit");

  await desktopApp.type("id:tx-form-amount", "42");
  await desktopApp.keyboard.press("ctrl+enter");
  await desktopApp.waitUntil(() => desktopMock.txs.length === initialCount + 1);
});

test("search defaults to 20 rows per page on mobile platforms and after reset", async () => {
  resetAllState();
  const capturedPageSizes: number[] = [];
  const mock = createMobileMockModules();
  const modules = {
    "ledger-native": {
      ...mock.modules["ledger-native"],
      "LedgerTransactions.searchTransactions": async (
        _query: string,
        _page: number,
        pageSize: number,
      ) => {
        capturedPageSizes.push(pageSize);
        return {
          items: [],
          total: 0,
          summary: {
            income_net_cents: 0,
            expense_net_cents: 0,
            transfer_cents: 0,
            buy_cents: 0,
            sell_cents: 0,
          },
        };
      },
    },
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    colorScheme: "light",
    storage: {
      last_route_name: JSON.stringify("transactions"),
      locale_setting: JSON.stringify("zh-Hans"),
    },
    modules,
  });

  await app.waitFor("id:tx-search-btn");
  await app.press("id:tx-search-btn");
  await app.waitFor("id:view-search");
  await app.type("id:search-keyword-input", "咖啡");
  await app.press("id:search-submit-btn");
  await app.waitUntil(() => capturedPageSizes.length >= 1);
  expect(capturedPageSizes[0]).toBe(20);

  await app.press("id:search-reset-btn");
  await app.type("id:search-keyword-input", "餐饮");
  await app.press("id:search-submit-btn");
  await app.waitUntil(() => capturedPageSizes.length >= 2);
  expect(capturedPageSizes[1]).toBe(20);
});

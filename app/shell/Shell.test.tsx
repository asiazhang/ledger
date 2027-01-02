import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { AMOUNT_PRIVACY_MASK } from "../money";
import { resetOverlays } from "../overlayRegistry";
import { resetAppStore } from "../state/appStore";
import { resetBookStore } from "../state/bookStore";
import {
  registerDirtyChecker,
  requestWindowCloseConfirmation,
  resetDesktopState,
  settleWindowCloseConfirm,
} from "../state/desktop";
import { resetEncryptionGateState } from "../state/encryptionGate";
import { isFeatureClosed, resetFeatureToggles, setFeatureClosed } from "../state/featureToggles";
import { resetReferenceStore } from "../state/referenceStore";
import {
  activeGroupMoreId,
  activeNavKey,
  currentRoute,
  currentRouteName,
  goBack,
  navigate,
  pageTitle,
  replaceRoute,
  resetRouter,
  setRouteQuery,
  type RouteName,
} from "../state/router";
import {
  applyMoveBackToSidebar,
  applyMoveIntoMore,
  applySidebarSort,
  isGroupFull,
  resetSidebarOrder,
  sidebarContainment,
  sidebarGroupOrders,
} from "../state/sidebarOrder";
import { resetStorageCache } from "../state/storage";
import { clearAllToasts, dismissNewestToast, showToast, toastCount } from "../state/toast";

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
  resetDesktopState();
  clearAllToasts();
  setLocale("zh-Hans");
}

function createMockModules(opts?: {
  phase?: "ready" | "locked" | "failed";
  errorCode?: string | null;
  passphrase?: string;
  books?: { id: string; name: string; dir: string; kind?: string | null }[];
}) {
  let phase = opts?.phase ?? "ready";
  const secret = opts?.passphrase ?? "s3cr3t";
  const bookList = [...(opts?.books ?? [{ id: "b1", name: "家庭账本", dir: "/tmp/b1" }])];
  let activeId = bookList[0]?.id ?? "b1";

  return {
    "ledger-native": {
      "LedgerRuntime.bootstrap": async () => ({
        phase,
        error_code: opts?.errorCode ?? null,
      }),
      "LedgerRuntime.getBootStatus": () => ({
        phase,
        error_code: opts?.errorCode ?? null,
      }),
      "LedgerRuntime.latestEventSeq": () => 0,
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.restartApp": async () => ({ phase }),
      "LedgerRuntime.resetAfterStartupFailure": async () => {
        phase = "ready";
        return "/tmp/b1/ledger.db.bak";
      },
      "LedgerRuntime.prepareExit": async () => {},
      "LedgerRuntime.logFrontendError": () => {},
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
      "LedgerScheduled.setAutoExecutionEnabled": () => {},
      "LedgerEncryption.getRememberPassphraseSupport": async () => ({
        supported: false,
        mode: "biometry",
      }),
      "LedgerEncryption.unlockEncryption": async (input: string) => {
        if (input !== secret) {
          const err = new Error("口令错误") as Error & { code?: string };
          err.code = "encryption.passphrase-incorrect";
          throw err;
        }
        phase = "ready";
        return { relocated: false };
      },
      "LedgerEncryption.resetAfterForgottenPassphrase": async () => {
        phase = "ready";
        return "/tmp/b1/ledger.db.bak";
      },
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
        { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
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
        {
          id: "c2",
          name: "午餐",
          kind: "expense",
          parent_id: "c1",
          sort_order: 1,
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
        books: [...bookList],
        active_id: activeId,
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerBook.createBook": async (name: string) => {
        const created = { id: `b${bookList.length + 1}`, name, dir: `/tmp/${name}` };
        bookList.push(created);
        return created;
      },
      "LedgerBook.renameBook": async (id: string, name: string) => {
        const target = bookList.find((b) => b.id === id);
        if (target) target.name = name;
        return target ?? { id, name, dir: "/tmp/x" };
      },
      "LedgerBook.removeBook": async (id: string) => {
        const idx = bookList.findIndex((b) => b.id === id);
        if (idx >= 0) bookList.splice(idx, 1);
      },
      "LedgerBook.switchBook": async (id: string) => {
        activeId = id;
        return { id };
      },
      "LedgerReports.dashboardNetWorthSnapshot": async () => ({
        overview: {
          native_currency: "CNY",
          net_worth_cents: 100000,
          accounts_balance_cents: 100000,
          holdings_market_value_cents: 0,
          physical_assets_value_cents: 0,
        },
        balance_sheet: {
          native_currency: "CNY",
          as_of_date: "2026-12-27",
          total_assets_cents: 100000,
          total_liabilities_cents: 0,
          net_worth_cents: 100000,
          accounts_balance_cents: 100000,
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
      "LedgerTransactions.listTransactions": async () => ({
        items: [],
        total: 0,
        summary: {
          income_net_cents: 0,
          expense_net_cents: 12850,
          transfer_cents: 0,
          buy_cents: 0,
          sell_cents: 0,
        },
      }),
      "LedgerBudget.budgetProgress": async () => [],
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
    },
  };
}

test("sidebar ordering, containment, and feature-toggle route guards", () => {
  resetAllState();
  expect(sidebarGroupOrders().bookkeeping).toEqual(["transactions", "accounts", "budget"]);
  applySidebarSort("budget", "top");
  expect(sidebarGroupOrders().bookkeeping).toEqual(["budget", "transactions", "accounts"]);

  expect(isGroupFull(sidebarGroupOrders().assets)).toBe(true);
  applyMoveBackToSidebar("policies");
  expect(sidebarContainment().assets).toContain("policies");

  applyMoveIntoMore("pension");
  expect(isGroupFull(sidebarGroupOrders().assets)).toBe(false);
  expect(sidebarContainment().assets).toContain("pension");
  applyMoveBackToSidebar("policies");
  expect(sidebarGroupOrders().assets).toContain("policies");

  navigate("policies");
  expect(currentRoute().name).toBe("policies");
  applyMoveIntoMore("policies");
  navigate("policies");
  expect(currentRoute().name).toBe("assets-more");
  expect(currentRoute().query?.tab).toBe("policies");
  expect(pageTitle()).toBe("资产 · 保单");

  setFeatureClosed("reports", true);
  expect(isFeatureClosed("reports")).toBe(true);
  navigate("reports");
  expect(currentRoute().name).toBe("dashboard");
  expect(activeNavKey()).toBe("dashboard");
  expect(toastCount()).toBe(1);

  navigate("transactions");
  expect(goBack()).toBe(true);
  expect(currentRoute().name).toBe("dashboard");

  expect("set" in currentRoute).toBe(false);
  expect(currentRouteName()).toBe("dashboard");
  expect(activeGroupMoreId()).toBe(null);

  replaceRoute("scheduled" as RouteName, { focus: "s1", tab: "subscriptions" });
  expect(currentRoute().name).toBe("bookkeeping-more");
  expect(currentRoute().query).toEqual({ focus: "s1", tab: "subscriptions" });
  const stableRoute = currentRoute();
  replaceRoute("scheduled" as RouteName, { tab: "subscriptions", focus: "s1" });
  expect(currentRoute()).toBe(stableRoute);
  replaceRoute({
    name: "scheduled" as RouteName,
    query: { tab: "subscriptions", focus: "s1", extra: undefined as unknown as string },
  });
  expect(currentRoute()).toBe(stableRoute);
  replaceRoute("scheduled" as RouteName, { tab: "loans" });
  expect(currentRoute().name).toBe("bookkeeping-more");
  expect(currentRoute().query).toEqual({ tab: "loans" });
  replaceRoute("installments", { focus: "s1" });
  setRouteQuery({ focus: undefined });
  expect(currentRoute().name).toBe("bookkeeping-more");
  expect(currentRoute().query).toEqual({ tab: "installments" });
  replaceRoute("subscriptions", { focus: "s1" });
  setRouteQuery({ tab: "installments" });
  expect(currentRoute().query).toEqual({ focus: "s1", tab: "installments" });
  setRouteQuery({ focus: undefined });
  expect(currentRoute().query).toEqual({ tab: "installments" });
  replaceRoute({ name: "loanDetail", params: { id: "loan-1" }, query: { tab: "overview" } });
  expect(pageTitle()).toBe("贷款详情");
  setRouteQuery({ tab: "schedule" });
  expect(currentRoute().params).toEqual({ id: "loan-1" });
  expect(currentRoute().query).toEqual({ tab: "schedule" });
  replaceRoute("assets-more", { tab: "policies" });
  expect(activeGroupMoreId()).toBe("assets");
  expect(currentRouteName()).toBe("assets-more");
  clearAllToasts();
});

test("toast manager and dirty window close guard", async () => {
  resetAllState();
  showToast("info", "hello");
  showToast("error", "boom");
  expect(toastCount()).toBe(2);
  dismissNewestToast();
  clearAllToasts();
  expect(toastCount()).toBe(0);

  let dirty = true;
  const unregister = registerDirtyChecker(() => dirty);
  const pending = requestWindowCloseConfirmation();
  settleWindowCloseConfirm(false);
  expect(await pending).toBe(false);

  dirty = false;
  expect(await requestWindowCloseConfirmation()).toBe(true);
  unregister();
});

test("forgot passphrase reset requires typing 重置 before enabling confirm", async () => {
  resetAllState();
  let resetCalls = 0;
  const mockModules = createMockModules({ phase: "locked", passphrase: "ledger-pass" });
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "dark",
    modules: {
      ...mockModules,
      "ledger-native": {
        ...mockModules["ledger-native"],
        "LedgerEncryption.resetAfterForgottenPassphrase": async () => {
          resetCalls += 1;
          return "/tmp/ledger.db.bak";
        },
      },
    },
  });

  await app.waitFor("id:unlock-screen");
  await app.press("id:unlock-forgot-open");
  await app.waitFor("id:unlock-reset-modal");
  expect(app.enabled("id:unlock-reset-confirm")).toBe(false);

  await app.type("id:unlock-reset-confirm-input", "取消");
  expect(app.enabled("id:unlock-reset-confirm")).toBe(false);
  await app.keyboard.press("enter");
  expect(resetCalls).toBe(0);

  await app.press("id:unlock-reset-cancel");
  await app.waitUntil(() => !app.shows("id:unlock-reset-modal"));

  await app.press("id:unlock-forgot-open");
  await app.waitFor("id:unlock-reset-modal");
  expect(app.value("id:unlock-reset-confirm-input")).toBe("");
  expect(app.enabled("id:unlock-reset-confirm")).toBe(false);

  await app.type("id:unlock-reset-confirm-input", "重置");
  await app.waitUntil(() => app.enabled("id:unlock-reset-confirm"));
  await app.press("id:unlock-reset-confirm");
  await app.waitFor("id:desktop-shell");
  expect(resetCalls).toBe(1);
});

test("encrypted unlock flow enters shell, loads reference data, navigates, and enforces shortcut suppression", async () => {
  resetAllState();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "dark",
    modules: createMockModules({ phase: "locked", passphrase: "ledger-pass" }),
  });

  await app.waitFor("id:unlock-screen");
  expect(app.shows("id:desktop-shell")).toBe(false);

  await app.type("id:unlock-passphrase-input", "wrong");
  await app.keyboard.press("q");
  await app.press("id:unlock-submit-btn");
  await app.waitFor("id:unlock-error");
  expect(app.shows("id:desktop-shell")).toBe(false);

  await app.clear("id:unlock-passphrase-input");
  await app.type("id:unlock-passphrase-input", "ledger-pass");
  await app.press("id:unlock-submit-btn");
  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:dashboard-view");
  await app.press("id:nav-item-budget");
  await app.waitFor("id:view-budget");
  expect(app.shows("id:page-title")).toBe(false);
  expect(app.texts("id:book-entry-name")).toEqual(["家庭账本"]);

  await app.press("id:sidebar-collapse-btn");
  await app.waitFor("id:page-title");
  expect(app.texts("id:page-title")).toEqual(["预算"]);
  await app.press("id:sidebar-expand-btn");
  await app.waitUntil(() => !app.shows("id:page-title"));

  await app.press("id:group-more-bookkeeping");
  expect(app.shows("id:group-more-view-bookkeeping")).toBe(true);
  expect(app.shows("id:group-more-full-hint")).toBe(false);
  await app.press("id:more-tab-loans");
  await app.waitFor("id:loans-view");

  await app.press("id:nav-item-transactions");
  await app.waitFor("id:tx-summary-expense");
  await app.press("id:privacy-toggle-btn");
  expect(app.texts("id:tx-summary-expense")).toEqual([AMOUNT_PRIVACY_MASK]);
  await app.press("id:privacy-toggle-btn");
  expect(app.texts("id:tx-summary-expense")).toEqual(["¥128.5"]);

  await app.keyboard.press("q");
  await app.waitUntil(() => (app.value("id:tx-period-input") ?? "").includes("Q"));
  const quarterPeriod = app.value("id:tx-period-input");
  await app.keyboard.press(".");
  await app.waitUntil(() => app.value("id:tx-period-input") !== quarterPeriod);
  const steppedPeriod = app.value("id:tx-period-input");
  await app.keyboard.press("ctrl+shift+p");
  expect(app.texts("id:tx-summary-expense")).toEqual([AMOUNT_PRIVACY_MASK]);
  await app.keyboard.press("ctrl+shift+p");
  expect(app.texts("id:tx-summary-expense")).toEqual(["¥128.5"]);

  await app.press("id:book-entry");
  await app.waitFor("id:book-create-open");
  await app.keyboard.press("y");
  await app.keyboard.press(".");
  expect(app.value("id:tx-period-input")).toBe(steppedPeriod);

  await app.press("id:book-create-open");
  await app.waitFor("id:book-name-modal");
  await app.type("id:book-name-input", "旅行账本");
  await app.press("id:book-name-submit");
  await app.waitUntil(() => !app.shows("id:book-name-modal"));
  await app.waitFor("id:book-entry");
  await app.press("id:book-entry");
  await app.waitFor("text:旅行账本");

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:book-create-open"));

  await app.keyboard.press("/");
  await app.keyboard.press("s");
  expect(app.shows("id:view-search")).toBe(false);
  expect(app.shows("id:tx-summary-expense")).toBe(true);

  expect(app.texts("id:nav-item-search").join(" ")).toContain("Ctrl+F");
  expect(app.texts("id:nav-item-search").join(" ")).not.toContain("Ctrl+8");
  await app.keyboard.press("mod+f");
  await app.waitFor("id:view-search");
  expect(app.shows("id:page-title")).toBe(false);

  await app.keyboard.press("mod+/");
  await app.waitFor("id:shortcuts-help-card");
  expect(app.texts("id:shortcuts-help-card").join(" ")).toContain("Ctrl+F");
  expect(app.texts("id:shortcuts-help-card").join(" ")).not.toContain("Ctrl+8");
  await app.keyboard.press("mod+/");
  await app.waitUntil(() => !app.shows("id:shortcuts-help-card"));

  await app.press("id:shortcuts-help-btn");
  await app.waitFor("id:shortcuts-help-card");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:shortcuts-help-card"));
});

test("startup failure screen adapts channels by error code", async () => {
  resetAllState();
  const driftApp = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    modules: createMockModules({ phase: "failed", errorCode: "boot.schema-drift" }),
  });
  await driftApp.waitFor("id:startup-failure-screen");
  expect(driftApp.texts("id:failure-title")).toEqual(["数据库结构异常"]);
  expect(driftApp.shows("id:failure-restore-open")).toBe(true);
  expect(driftApp.shows("id:failure-reset-open")).toBe(true);

  resetAllState();
  const aheadApp = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    modules: createMockModules({ phase: "failed", errorCode: "boot.schema-ahead" }),
  });
  await aheadApp.waitFor("id:startup-failure-screen");
  expect(aheadApp.texts("id:failure-title")).toEqual(["账本由更新版本的应用创建"]);
  expect(aheadApp.shows("id:failure-upgrade-open")).toBe(true);
  expect(aheadApp.shows("id:failure-reset-open")).toBe(false);
});

test("unified numeric tab shortcuts switch level-1 (1-9) and level-2 (alt+1-9) tabs consistently", async () => {
  resetAllState();
  const base = createMockModules();
  const modules = {
    ...base,
    "ledger-native": {
      ...base["ledger-native"],
      "LedgerMerchants.listMerchantTransactionCounts": async () => ({}),
      "LedgerReports.cashFlowSankey": async () => ({
        inflows: [],
        outflows: [],
        pool_total_cents: 0,
        total_income_cents: 0,
        total_expense_cents: 0,
        surplus_cents: 0,
        deficit_cents: 0,
      }),
      "LedgerReports.fixedVsVariable": async () => ({
        months: [],
        fixed_total_cents: 0,
        variable_total_cents: 0,
        total_net_expense_cents: 0,
        sources: [],
      }),
      "LedgerReports.categoryShares": async () => [],
      "LedgerReports.merchantShares": async () => ({ rows: [], total_cents: 0 }),
      "LedgerReports.accountFlowSummary": async () => ({
        rows: [],
        total_income_cents: 0,
        total_expense_cents: 0,
      }),
      "LedgerReports.spendingRhythm": async () => ({
        days_in_period: 1,
        active_month_count: 1,
        total_net_expense_cents: 0,
        daily_avg_cents: 0,
        monthly_avg_cents: 0,
        peak_date: null,
        peak_amount_cents: 0,
        weekday_rows: [],
        top_expenses: [],
      }),
      "LedgerDataLocation.getDataLocationInfo": async () => ({
        active_dir: "/tmp/ledger",
        configured_dir: null,
        pending_restart: false,
        fallback_reason: null,
      }),
      "LedgerBackup.getAutoBackupState": async () => ({
        enabled: false,
        last_backup_at: null,
        consecutive_failures: 0,
        failure_alerting: false,
      }),
      "LedgerBackup.listBackups": async () => [],
      "LedgerBackup.getBookFingerprint": async () => "fp-test",
      "LedgerBackup.getDeviceId": async () => "dev-test",
      "LedgerRuntime.appBuildInfo": () => ({ version: "0.12.0", commit: "test" }),
      "LedgerRuntime.getUpdateSurface": () => "none",
      "LedgerRuntime.isAutoUpdateEnabled": () => false,
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
    },
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "dark",
    modules,
  });
  await app.waitFor("id:dashboard-view");

  await app.press("id:group-more-bookkeeping");
  await app.waitFor("id:group-more-view-bookkeeping");
  await app.waitFor("id:more-tab-subscriptions");
  await app.waitFor("id:spend-this-month");
  expect(app.shows("id:page-title")).toBe(false);

  await app.keyboard.press("2");
  await app.waitFor("id:scheduled-view-installments");
  expect(app.shows("id:spend-this-month")).toBe(false);
  await app.keyboard.press("3");
  await app.waitFor("id:scheduled-view-transfers");
  await app.keyboard.press("4");
  await app.waitFor("id:loans-view");
  await app.keyboard.press("5");
  await app.waitFor("id:view-merchants");
  await app.keyboard.press("1");
  await app.waitFor("id:spend-this-month");

  await app.press("id:nav-item-reports");
  await app.waitFor("id:reports-tabs");
  await app.keyboard.press("c");
  await app.keyboard.press("b");
  await app.keyboard.press("l");
  expect(app.shows("id:balance-sheet-tab")).toBe(false);
  await app.keyboard.press("3");
  await app.waitFor("id:balance-sheet-tab");
  await app.keyboard.press("1");
  await app.waitUntil(() => !app.shows("id:balance-sheet-tab"));

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.keyboard.press("5");
  await app.waitFor("id:settings-pre-update-backup");
  await app.keyboard.press("8");
  await app.waitFor("id:settings-location-tab");
  await app.waitFor("text:数据存储位置");
});

test("demo book entry creates and resets the demo book", async () => {
  resetAllState();
  const bookList: { id: string; name: string; dir: string; kind?: string | null }[] = [
    { id: "b1", name: "家庭账本", dir: "/tmp/b1" },
  ];
  let createCalls = 0;
  let resetCalls = 0;
  const base = createMockModules();
  const modules = {
    ...base,
    "ledger-native": {
      ...base["ledger-native"],
      "LedgerBook.listBooks": async () => ({
        books: [...bookList],
        active_id: "b1",
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerBook.createDemoBook": async () => {
        createCalls += 1;
        const created = { id: "demo-1", name: "演示账本", dir: "/tmp/demo-1", kind: "demo" };
        bookList.push(created);
        return created;
      },
      "LedgerBook.resetDemoBook": async () => {
        resetCalls += 1;
        return bookList.find((b) => b.kind === "demo");
      },
    },
  };

  const app = await open("../App.tsx", {
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "dark",
    modules,
  });
  await app.waitFor("id:dashboard-view");

  await app.press("id:book-entry");
  await app.waitFor("id:book-demo-btn");
  expect(app.texts("id:book-demo-btn")).toEqual(["创建演示账本"]);
  expect(createCalls).toBe(0);

  await app.press("id:book-demo-btn");
  await app.waitFor("id:book-demo-badge-demo-1");
  expect(app.texts("id:book-demo-badge-demo-1")).toEqual(["演示"]);
  expect(app.texts("id:book-demo-btn")).toEqual(["重置演示账本"]);
  expect(createCalls).toBe(1);

  await app.press("id:book-demo-btn");
  await app.waitFor("id:book-reset-demo-modal");
  expect(resetCalls).toBe(0);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:book-reset-demo-modal"));
  expect(resetCalls).toBe(0);

  await app.press("id:book-demo-btn");
  await app.waitFor("id:book-reset-demo-modal");
  await app.press("id:book-reset-demo-confirm");
  await app.waitUntil(() => resetCalls === 1);
  await app.waitUntil(() => !app.shows("id:book-reset-demo-modal"));
  await app.waitUntil(() => !app.shows("id:book-demo-btn"));
  expect(createCalls).toBe(1);

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-about");
  await app.waitFor("id:settings-demo-book-btn");
  expect(app.texts("id:settings-demo-book-btn")).toEqual(["重置演示账本"]);
  await app.press("id:settings-demo-book-btn");
  await app.waitFor("id:book-reset-demo-modal");
  expect(resetCalls).toBe(1);
  await app.press("id:book-reset-demo-confirm");
  await app.waitUntil(() => resetCalls === 2);
  await app.waitUntil(() => !app.shows("id:book-reset-demo-modal"));
});

test("closing scheduled hides subscriptions, installments, and transfers from sidebar and more button", async () => {
  resetAllState();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "dark",
    modules: createMockModules(),
  });

  await app.waitFor("id:desktop-shell");
  expect(app.shows("id:group-more-bookkeeping")).toBe(true);
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-features");
  await app.waitFor("id:feature-toggle-scheduled");
  await app.press("id:feature-toggle-scheduled");
  expect(app.shows("id:group-more-bookkeeping")).toBe(true);
  await app.press("id:feature-toggle-loans");
  expect(app.shows("id:group-more-bookkeeping")).toBe(true);
  await app.press("id:feature-toggle-merchants");
  await app.waitUntil(() => !app.shows("id:group-more-bookkeeping"));
});

function findLayoutNode(node: any, testID: string): any {
  if (!node) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findLayoutNode(item, testID);
      if (hit) return hit;
    }
    return null;
  }
  if (node.testID === testID) return node;
  for (const child of node.children ?? []) {
    const hit = findLayoutNode(child, testID);
    if (hit) return hit;
  }
  return null;
}

function rectsOverlap(a: any, b: any, tolerance = 0.5): boolean {
  if (!a || !b) return false;
  return (
    a.x < b.x + b.width - tolerance &&
    a.x + a.width > b.x + tolerance &&
    a.y < b.y + b.height - tolerance &&
    a.y + a.height > b.y + tolerance
  );
}

function collectTexts(node: any, out: any[] = []): any[] {
  if (!node) return out;
  if (node.type === "text") out.push(node);
  for (const child of node.children ?? []) collectTexts(child, out);
  return out;
}

function collectSidebarLayoutIssues(sidebar: any, label: string): string[] {
  const issues: string[] = [];
  if (!sidebar?.frame) return [`${label}: missing desktop-sidebar`];
  const sr = sidebar.frame.x + sidebar.frame.width;

  const walk = (node: any) => {
    if (!node?.frame) return;
    const pr = node.frame.x + node.frame.width;
    const pb = node.frame.y + node.frame.height;
    for (const child of node.children ?? []) {
      if (!child?.frame) continue;
      if (child.type === "text") {
        if (
          child.frame.width > node.frame.width + 1 ||
          child.frame.x + child.frame.width > pr + 1.5
        ) {
          issues.push(
            `${label} H:${node.testID ?? node.type}(x=${node.frame.x.toFixed(1)},w=${node.frame.width.toFixed(1)})<text(x=${child.frame.x.toFixed(1)},w=${child.frame.width.toFixed(1)})`,
          );
        }
        if (
          node.frame.height > 0 &&
          (child.frame.height > node.frame.height + 1 ||
            child.frame.y + child.frame.height > pb + 1.5)
        ) {
          issues.push(
            `${label} V:${node.testID ?? node.type}(h=${node.frame.height.toFixed(1)})<text(h=${child.frame.height.toFixed(1)})`,
          );
        }
        if (child.frame.x + child.frame.width > sr + 1.5) {
          issues.push(
            `${label} SB:text(r=${(child.frame.x + child.frame.width).toFixed(1)})>sidebar(r=${sr.toFixed(1)})`,
          );
        }
      }
      walk(child);
    }
  };
  walk(sidebar);

  const privacyBtn = findLayoutNode(sidebar, "privacy-toggle-btn");
  const collapseBtn = findLayoutNode(sidebar, "sidebar-collapse-btn");
  if (!privacyBtn?.frame) issues.push(`${label}: missing privacy-toggle-btn`);
  if (!collapseBtn?.frame) issues.push(`${label}: missing sidebar-collapse-btn`);
  const headerTexts = collectTexts(sidebar.children?.[0]);
  if (headerTexts.length === 0) {
    issues.push(`${label}: missing header title text node`);
  }
  for (const title of headerTexts) {
    if (privacyBtn?.frame && rectsOverlap(title.frame, privacyBtn.frame)) {
      issues.push(
        `${label} OVERLAP:title(r=${(title.frame.x + title.frame.width).toFixed(1)})&privacy(x=${privacyBtn.frame.x.toFixed(1)})`,
      );
    }
    if (collapseBtn?.frame && rectsOverlap(title.frame, collapseBtn.frame)) {
      issues.push(`${label} OVERLAP:title&collapse`);
    }
  }

  const checkTextOverlaps = (texts: any[], tag: string) => {
    for (let i = 0; i < texts.length; i++) {
      for (let j = i + 1; j < texts.length; j++) {
        if (rectsOverlap(texts[i].frame, texts[j].frame)) {
          issues.push(`${label} OVERLAP:${tag}`);
        }
      }
    }
  };

  const rowIds = [
    "nav-item-dashboard",
    "nav-item-transactions",
    "nav-item-accounts",
    "nav-item-budget",
    "nav-item-investments",
    "nav-item-physicalAssets",
    "nav-item-policies",
    "nav-item-pension",
    "nav-item-reports",
    "nav-item-savingsGoals",
    "nav-item-search",
    "nav-item-ai",
    "nav-item-settings",
    "shortcuts-help-btn",
    "book-entry",
  ];
  for (const id of rowIds) {
    const row = findLayoutNode(sidebar, id);
    if (!row) continue;
    checkTextOverlaps(collectTexts(row), id);
  }

  const findParentOf = (node: any, targetID: string): any => {
    for (const child of node?.children ?? []) {
      if (child?.testID === targetID) return node;
      const hit = findParentOf(child, targetID);
      if (hit) return hit;
    }
    return null;
  };
  const groupIds = ["bookkeeping", "assets", "insights"];
  for (const gid of groupIds) {
    const headerRow = findParentOf(sidebar, `group-more-${gid}`);
    if (!headerRow) continue;
    checkTextOverlaps(collectTexts(headerRow), `group-header-${gid}`);
  }

  return issues;
}

test("sidebar header, nav rows, and shortcut hints have no overlap or overflow at enlarged fontScale", async () => {
  const cases = [
    { osLocale: "zh-Hans", setting: "zh-Hans", fontScale: 1.0, expectedWidth: 196 },
    { osLocale: "zh-Hans", setting: "zh-Hans", fontScale: 1.3, expectedWidth: 219 },
    { osLocale: "zh-Hans", setting: "zh-Hans", fontScale: 1.5, expectedWidth: 235 },
    { osLocale: "en", setting: "en", fontScale: 1.0, expectedWidth: 224 },
    { osLocale: "en", setting: "en", fontScale: 1.3, expectedWidth: 269 },
    { osLocale: "en", setting: "en", fontScale: 1.5, expectedWidth: 300 },
    { osLocale: "zh-Hans", setting: "en", fontScale: 1.5, expectedWidth: 300 },
  ] as const;

  const allIssues: string[] = [];
  for (const cfg of cases) {
    resetAllState();
    const app = await open("../App.tsx", {
      locale: cfg.osLocale,
      clock: {},
      platform: "linux",
      width: 1600,
      height: 1000,
      colorScheme: "light",
      fontScale: cfg.fontScale,
      storage: {
        locale_setting: JSON.stringify(cfg.setting),
      },
      modules: createMockModules({
        books: [{ id: "b1", name: "Long Household & Investment Ledger Book", dir: "/tmp/b1" }],
      }),
    });
    await app.waitFor("id:desktop-sidebar");
    await app.waitFor("id:nav-item-dashboard");
    await app.waitFor("id:book-entry-name");
    const sidebar = findLayoutNode(app.layoutTree(), "desktop-sidebar");
    expect(sidebar?.frame?.width).toBe(cfg.expectedWidth);
    const label = `${cfg.osLocale}/${cfg.setting}@${cfg.fontScale}`;
    allIssues.push(...collectSidebarLayoutIssues(sidebar, label));
    if (cfg.osLocale === "zh-Hans" && cfg.setting === "zh-Hans" && cfg.fontScale === 1.5) {
      await app.press("id:sidebar-collapse-btn");
      await app.waitFor("id:sidebar-expand-btn");
      const collapsedSidebar = findLayoutNode(app.layoutTree(), "desktop-sidebar");
      expect(collapsedSidebar?.frame?.width).toBe(56);
    }
  }
  expect(allIssues).toEqual([]);
});

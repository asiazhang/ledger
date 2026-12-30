import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { AMOUNT_PRIVACY_MASK } from "../money";
import { resetOverlays } from "../overlayRegistry";
import { resetAppStore } from "../state/appStore";
import { resetBookStore } from "../state/bookStore";
import { resetCoreDomainState, txFilterPeriod } from "../state/coreDomain";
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
        "LedgerDashboard.dashboardOverview": async () => ({
          native_currency: "CNY",
          net_worth_cents: 120000,
          accounts_balance_cents: 120000,
          holdings_market_value_cents: 0,
          physical_assets_value_cents: 0,
        }),
        "LedgerReports.balanceSheet": async () => ({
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
        }),
        "LedgerReports.netWorthTrend": async () => ({
          native_currency: "CNY",
          granularity: "month",
          points: [],
          missing_price_total: 0,
          missing_fx_total: 0,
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
  txFilterPeriod.set("2026-12");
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
  await app.back();
  await app.waitUntil(() => !app.shows("id:tx-context-menu"));
  expect(app.texts("id:page-title")).toEqual(["交易"]);

  await app.press("id:tx-mobile-fab");
  await app.waitFor("id:tx-mobile-fab-menu");
  await app.back();
  await app.waitUntil(() => !app.shows("id:tx-mobile-fab-menu"));
  expect(app.texts("id:page-title")).toEqual(["交易"]);

  await app.press("id:tx-mobile-fab");
  await app.waitFor("id:tx-fab-create-expense");
  await app.press("id:tx-fab-create-expense");
  await app.waitFor("id:tx-form-dialog");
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

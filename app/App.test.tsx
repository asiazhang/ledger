import { expect, open, test } from "nsh/test";
import {
  LedgerAccounts,
  LedgerEncryption,
  LedgerRuntime,
  LedgerScheduled,
  callNative,
  createCancelToken,
  createLatestWins,
  normalizeNativeError,
} from "./api";
import { parseManualPeriod, msToIsoDate, isoDateToMs } from "./dateUtils";
import { errorCodeOf, errorMessage } from "./errors";
import { setLocale, t } from "nsh/i18n";
import {
  hydrateAppStore,
  localeSetting,
  resetAppStore,
  setLocalePreference,
} from "./state/appStore";
import { saveLocal } from "./state/storage";
import {
  AMOUNT_PRIVACY_MASK,
  amountPrivacyEnabled,
  centsToInputText,
  formatAmount,
  formatAmountFixed,
  formatCentsDisplay,
  formatCentsFixed,
  parseYuanToCents,
} from "./money";
import {
  closeTopOverlay,
  createOverlayToken,
  hasOpenOverlay,
  openOverlayNames,
  resetOverlays,
} from "./overlayRegistry";

function createReadyModules(overrides?: Record<string, unknown>) {
  return {
    "ledger-native": {
      "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.latestEventSeq": () => 0,
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.restartApp": async () => ({ phase: "ready" }),
      "LedgerRuntime.prepareExit": async () => {},
      "LedgerRuntime.logFrontendError": () => {},
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
      "LedgerScheduled.setAutoExecutionEnabled": () => {},
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
      ],
      "LedgerAccounts.listAccounts": async () => [
        { id: "acc-1", name: "现金", type: "cash", currency_code: "CNY", is_archived: false },
      ],
      "LedgerCategories.listCategories": async () => [],
      "LedgerMerchants.listMerchants": async () => [],
      "LedgerInsurer.listInsurers": async () => [],
      "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
      "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      "LedgerBook.listBooks": async () => ({
        books: [{ id: "b1", name: "默认账本", dir: "/tmp/b1" }],
        active_id: "b1",
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerReports.dashboardNetWorthSnapshot": async () => ({
        overview: {
          native_currency: "CNY",
          net_worth_cents: 1285000,
          accounts_balance_cents: 1000000,
          holdings_market_value_cents: 285000,
          physical_assets_value_cents: 0,
        },
        balance_sheet: {
          native_currency: "CNY",
          as_of_date: "2026-12-27",
          total_assets_cents: 1285000,
          total_liabilities_cents: 0,
          net_worth_cents: 1285000,
          accounts_balance_cents: 1000000,
          holdings_market_value_cents: 285000,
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
      "LedgerEncryption.getRememberPassphraseSupport": async () => ({
        supported: false,
        mode: "biometry",
      }),
      ...overrides,
    },
  };
}

test("renders desktop shell, toggles theme reactively, toggles locale and privacy mask", async () => {
  setLocale("zh-Hans");
  const app = await open("./App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "dark",
    modules: createReadyModules(),
  });
  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:net-worth-value");
  expect(app.shows("id:desktop-sidebar")).toBe(true);
  // 侧边栏展开且非子路由时顶栏标题隐藏，折叠后显示（与 Shell.test 预期一致）
  expect(app.shows("id:page-title")).toBe(false);
  await app.press("id:sidebar-collapse-btn");
  await app.waitFor("id:page-title");
  expect(app.texts("id:page-title")).toEqual(["概览"]);
  await app.press("id:sidebar-expand-btn");
  await app.waitUntil(() => !app.shows("id:page-title"));
  expect(app.texts("id:net-worth-value")).toEqual(["¥1,2850"]);

  await app.press("id:privacy-toggle-btn");
  expect(app.texts("id:net-worth-value")).toEqual([AMOUNT_PRIVACY_MASK]);
  await app.press("id:privacy-toggle-btn");
  expect(app.texts("id:net-worth-value")).toEqual(["¥1,2850"]);

  expect(app.shows("id:theme-toggle-btn")).toBe(false);
  expect(app.shows("id:locale-toggle-btn")).toBe(false);
});

test("i18n and error code mapping resolve shared locale messages", () => {
  setLocale("zh-Hans");
  expect(t("common.nav.transactions")).toBe("交易");
  expect(errorCodeOf({ code: "loan.not-found", params: ["L-1"] })).toBe("loan.not-found");
  expect(errorMessage({ code: "loan.not-found", params: ["L-1"] })).toBe("贷款不存在: L-1");
  expect(
    errorMessage({ code: "loan.payment-account-currency-mismatch", params: ["CNY", "USD", "x"] }),
  ).toBe("默认扣款账户币种（CNY）与贷款币种（USD）不一致: x");

  setLocale("en");
  expect(t("common.nav.transactions")).toBe("Transactions");
  expect(errorMessage({ code: "loan.not-found", params: ["L-1"] })).toBe(
    "Loan does not exist: L-1",
  );

  expect(errorMessage({ code: "loan.not-found", params: [] })).toBe("[object Object]");
  expect(errorMessage({ code: "loan.not-found", params: [], message: "fallback" })).toBe(
    "fallback",
  );
  expect(errorMessage({ code: "db.error", message: "no such table: x" })).toBe("no such table: x");
  expect(errorMessage({ code: "parse.error", message: "bad json" })).toBe("bad json");
  expect(errorMessage({ code: "io.error", message: "disk gone" })).toBe("disk gone");
  expect(errorMessage({ code: "loan.unknown-code", params: ["L-1"] })).toBe("[object Object]");
  setLocale("zh-Hans");
});

test("旧语言偏好 zh-CN/en-US 启动时映射为 zh-Hans/en", () => {
  setLocalePreference("en");
  saveLocal("locale_setting", "zh-CN");
  hydrateAppStore();
  expect(localeSetting()).toBe("zh-Hans");
  expect(t("common.nav.transactions")).toBe("交易");

  setLocalePreference("zh-Hans");
  saveLocal("locale_setting", "en-US");
  hydrateAppStore();
  expect(localeSetting()).toBe("en");
  expect(t("common.nav.transactions")).toBe("Transactions");

  setLocalePreference("system");
  expect(localeSetting()).toBe("system");
  resetAppStore();
  expect(localeSetting()).toBe("zh-Hans");
});

test("money utilities preserve integer cents semantics and privacy mask", () => {
  setLocale("zh-Hans");
  amountPrivacyEnabled.set(false);
  expect(formatCentsDisplay(12800)).toBe("¥128");
  expect(formatCentsDisplay(1234500)).toBe("¥1,2345");
  expect(formatCentsFixed(12850)).toBe("¥128.50");
  expect(formatCentsFixed(1234567)).toBe("¥1,2345.67");
  expect(formatCentsFixed(1234567, "¥", "en")).toBe("¥12,345.67");
  expect(centsToInputText(12805)).toBe("128.05");
  expect(parseYuanToCents("¥1,234.56")).toEqual({ ok: true, cents: 123456 });
  expect(parseYuanToCents("1.234").ok).toBe(false);
  expect(
    formatAmount(1234567, {
      code: "CNY",
      name: "人民币",
      symbol: "¥",
      decimal_places: 2,
    }),
  ).toBe("¥1,2345.67");
  expect(
    formatAmountFixed(12850, {
      code: "CNY",
      name: "人民币",
      symbol: "¥",
      decimal_places: 2,
    }),
  ).toBe("¥128.50");
  expect(
    formatAmountFixed(
      12800,
      {
        code: "CNY",
        name: "人民币",
        symbol: "¥",
        decimal_places: 2,
      },
      "en",
    ),
  ).toBe("¥128.00");

  amountPrivacyEnabled.set(true);
  expect(
    formatAmountFixed(12850, {
      code: "CNY",
      name: "人民币",
      symbol: "¥",
      decimal_places: 2,
    }),
  ).toBe(AMOUNT_PRIVACY_MASK);
  expect(
    formatAmount(1234567, {
      code: "CNY",
      name: "人民币",
      symbol: "¥",
      decimal_places: 2,
    }),
  ).toBe(AMOUNT_PRIVACY_MASK);
  expect(formatCentsDisplay(12800)).toBe(AMOUNT_PRIVACY_MASK);
  expect(formatCentsFixed(12850)).toBe(AMOUNT_PRIVACY_MASK);
  amountPrivacyEnabled.set(false);
});

test("dateUtils parses valid and invalid periods", () => {
  expect(parseManualPeriod("date", "2026-12-26")).toEqual({ ok: true, value: "2026-12-26" });
  expect(parseManualPeriod("date", "2026-02-30").ok).toBe(false);
  expect(parseManualPeriod("month", "2026-7")).toEqual({ ok: true, value: "2026-07" });
  expect(parseManualPeriod("quarter", "2026q3")).toEqual({ ok: true, value: "2026-Q3" });
  expect(parseManualPeriod("year", "2026")).toEqual({ ok: true, value: "2026" });
  expect(msToIsoDate(isoDateToMs("2026-12-26"))).toBe("2026-12-26");
});

test("overlayRegistry tracks stack order and top close", () => {
  resetOverlays();
  let closed = "";
  const modal = createOverlayToken("modal", () => {
    closed = "modal";
    modal.set(false);
    return true;
  });
  const pop = createOverlayToken("popover", () => {
    closed = "popover";
    pop.set(false);
    return true;
  });
  expect(hasOpenOverlay()).toBe(false);
  modal.set(true);
  pop.set(true);
  expect(hasOpenOverlay()).toBe(true);
  expect(openOverlayNames()).toEqual(["modal", "popover"]);
  expect(closeTopOverlay()).toBe(true);
  expect(closed).toBe("popover");
  expect(openOverlayNames()).toEqual(["modal"]);
  resetOverlays();
  expect(hasOpenOverlay()).toBe(false);
});

test("nshm api layer supports latest-wins, cancellation, and coded AppError mapping", async () => {
  const cancel = createCancelToken();
  expect(cancel.cancelled()).toBe(false);
  cancel.cancel();
  expect(cancel.cancelled()).toBe(true);

  const lw = createLatestWins();
  let resolveFirst!: (value: string) => void;
  let resolveSecond!: (value: string) => void;
  const firstPromise = lw.run(
    () =>
      new Promise<string>((resolve) => {
        resolveFirst = resolve;
      }),
  );
  const secondPromise = lw.run(
    () =>
      new Promise<string>((resolve) => {
        resolveSecond = resolve;
      }),
  );
  resolveSecond("second");
  resolveFirst("first");
  const [first, second] = await Promise.all([firstPromise, secondPromise]);
  expect(first).toEqual({ stale: true });
  expect(second).toEqual({ stale: false, value: "second" });

  setLocale("zh-Hans");
  const unbooted = await callNative(() => LedgerAccounts.listAccounts());
  expect(unbooted.ok).toBe(false);
  if (!unbooted.ok) {
    expect(unbooted.error.code).toBe("runtime.not-initialized");
    expect(unbooted.error.message).toBe("原生后端尚未初始化，请先调用 bootstrap");
  }
  const supportUnbooted = await callNative(() => LedgerEncryption.getRememberPassphraseSupport());
  expect(supportUnbooted.ok).toBe(false);
  const autoExecUnbooted = await callNative(async () =>
    LedgerScheduled.setAutoExecutionEnabled(false),
  );
  expect(autoExecUnbooted.ok).toBe(false);
  const autoUpdateUnbooted = await callNative(async () =>
    LedgerRuntime.setAutoUpdateEnabled(false),
  );
  expect(autoUpdateUnbooted.ok).toBe(false);

  setLocale("en");
  const normalized = normalizeNativeError({ code: "runtime.not-initialized", message: "fallback" });
  expect(normalized.code).toBe("runtime.not-initialized");
  expect(normalized.message).toBe("Native backend is not initialized; call bootstrap first");
  setLocale("zh-Hans");
  expect(typeof LedgerRuntime.appBuildInfo()).toBe("object");
});

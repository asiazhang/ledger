import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled } from "../../money";
import { resetOverlays } from "../../overlayRegistry";
import { resetAppStore } from "../../state/appStore";
import { resetBookStore } from "../../state/bookStore";
import { resetEncryptionGateState } from "../../state/encryptionGate";
import { resetDashboardSnapshot } from "./useDashboardData";
import { resetFeatureToggles } from "../../state/featureToggles";
import { resetReferenceStore } from "../../state/referenceStore";
import { resetRouter } from "../../state/router";
import { resetSidebarOrder } from "../../state/sidebarOrder";
import { resetStorageCache } from "../../state/storage";
import { clearAllToasts } from "../../state/toast";
import {
  computeBudgetHighlightAggregate,
  computeBudgetMetrics,
  computeFreedomBreakdown,
  computeFreedomNextMilestone,
  computeFreedomProgress,
  computeFreedomStage,
  computeMonthlyMetrics,
  computeNetWorthTrendDelta,
  computeSavingsGoalAggregate,
  computeYearTimeProgress,
  monthRangeOffset,
  recentTrendRange,
  rowStatCardValues,
  signedLinearDomain,
  summarizeScheduled,
} from "./dashboardHelpers";

function resetAllState() {
  resetDashboardSnapshot();
  resetOverlays();
  resetStorageCache();
  resetAppStore();
  resetFeatureToggles();
  resetSidebarOrder();
  resetRouter();
  resetReferenceStore();
  resetBookStore();
  resetEncryptionGateState();
  clearAllToasts();
  amountPrivacyEnabled.set(false);
  setLocale("zh-Hans");
}

function createDashboardModules(overrides?: Record<string, unknown>) {
  const cur = monthRangeOffset(0);
  const prev = monthRangeOffset(-1);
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
      "LedgerEncryption.getRememberPassphraseSupport": async () => ({
        supported: false,
        mode: "biometry",
      }),
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
        { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
      ],
      "LedgerAccounts.listAccounts": async () => [
        { id: "a1", name: "招商储蓄", type: "bank", currency_code: "CNY", is_archived: false },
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
          net_worth_cents: 52000000,
          accounts_balance_cents: 12000000,
          holdings_market_value_cents: 30000000,
          physical_assets_value_cents: 10000000,
        },
        balance_sheet: {
          native_currency: "CNY",
          as_of_date: cur.to,
          total_assets_cents: 56000000,
          total_liabilities_cents: 4000000,
          net_worth_cents: 52000000,
          accounts_balance_cents: 12000000,
          holdings_market_value_cents: 30000000,
          physical_assets_value_cents: 10000000,
          hidden_holdings_native_cents: 0,
          unpriced_holding_count: 0,
          buckets: [],
        },
        net_worth_trend: {
          native_currency: "CNY",
          granularity: "month",
          points: [
            {
              date: "2026-10-31",
              accounts_balance_cents: 10000000,
              holdings_market_value_cents: 26000000,
              physical_assets_value_cents: 10000000,
              net_worth_cents: 46000000,
              missing_price_count: 0,
              missing_fx_count: 0,
              is_current_anchor: false,
            },
            {
              date: "2026-11-30",
              accounts_balance_cents: 11000000,
              holdings_market_value_cents: 28000000,
              physical_assets_value_cents: 10000000,
              net_worth_cents: 49000000,
              missing_price_count: 1,
              missing_fx_count: 0,
              is_current_anchor: false,
            },
            {
              date: cur.to,
              accounts_balance_cents: 12000000,
              holdings_market_value_cents: 30000000,
              physical_assets_value_cents: 10000000,
              net_worth_cents: 52000000,
              missing_price_count: 0,
              missing_fx_count: 0,
              is_current_anchor: true,
            },
          ],
          missing_price_total: 1,
          missing_fx_total: 0,
        },
      }),
      "LedgerReports.monthlySummary": async (_year: number, from?: string | null) => {
        if (from === prev.from) {
          return [
            {
              month: prev.monthKey,
              income_cents: 1500000,
              expense_cents: 600000,
              refund_cents: 50000,
            },
          ];
        }
        return [
          {
            month: cur.monthKey,
            income_cents: 2000000,
            expense_cents: 850000,
            refund_cents: 50000,
          },
        ];
      },
      "LedgerReports.reportDateRange": async () => ({
        min_date: "2026-01-01",
        max_date: cur.to,
      }),
      "LedgerBudget.budgetAnnualSummary": async () => ({
        annual_budget_total_cents: 12000000,
        spent_cents: 9600000,
        over_budget: false,
      }),
      "LedgerBudget.budgetProgress": async () => [
        {
          budget: {
            id: "b-over",
            category_id: "c1",
            period: "monthly",
            amount_cents: 100000,
            start_date: "2026-01-01",
            created_at: "",
            updated_at: "",
            is_deleted: false,
          },
          category_name: "餐饮",
          target_cents: 100000,
          spent_cents: 125000,
          over_budget: true,
        },
        {
          budget: {
            id: "b-warn",
            category_id: "c2",
            period: "yearly",
            amount_cents: 1000000,
            start_date: "2026-01-01",
            created_at: "",
            updated_at: "",
            is_deleted: false,
          },
          category_name: "旅行",
          target_cents: 1000000,
          spent_cents: 850000,
          over_budget: false,
        },
        {
          budget: {
            id: "b-normal",
            category_id: "c3",
            period: "monthly",
            amount_cents: 200000,
            start_date: "2026-01-01",
            created_at: "",
            updated_at: "",
            is_deleted: false,
          },
          category_name: "交通",
          target_cents: 200000,
          spent_cents: 50000,
          over_budget: false,
        },
        {
          budget: {
            id: "b-extra",
            category_id: "c4",
            period: "monthly",
            amount_cents: 150000,
            start_date: "2026-01-01",
            created_at: "",
            updated_at: "",
            is_deleted: false,
          },
          category_name: "日用品",
          target_cents: 150000,
          spent_cents: 10000,
          over_budget: false,
        },
      ],
      "LedgerFinancialFreedom.financialFreedom": async () => ({
        ratio: 42.5,
        numerator_cents: 42000000,
        denominator_cents: 12000000,
        coverage_years: 3.5,
        native_currency: "CNY",
      }),
      "LedgerInvestment.listHoldings": async () => [
        {
          id: "h1",
          account_id: "a1",
          instrument_id: "i1",
          quantity: 100,
          cost_basis_cents: 25000000,
          cost_currency_code: "CNY",
          latest_price_cents: 300000,
          latest_price_currency_code: "CNY",
          latest_nav_date: cur.to,
          market_value_cents: 30000000,
          unrealized_pnl_cents: 5000000,
          native_market_value_cents: 30000000,
          native_unrealized_pnl_cents: 5000000,
          updated_at: cur.to,
        },
        {
          id: "h2",
          account_id: "a1",
          instrument_id: "i2",
          quantity: 50,
          cost_basis_cents: 100000,
          cost_currency_code: "CNY",
          latest_price_cents: null,
          latest_price_currency_code: null,
          latest_nav_date: null,
          market_value_cents: null,
          unrealized_pnl_cents: null,
          native_market_value_cents: null,
          native_unrealized_pnl_cents: null,
          updated_at: cur.to,
        },
      ],
      "LedgerInvestment.listInstruments": async () => ({ items: [], total: 0 }),
      "LedgerInvestment.cumulativePnlNativeTotal": async () => ({
        total_cents: 6200000,
        native_currency: "CNY",
      }),
      "LedgerScheduled.listScheduledTransactions": async () => [
        {
          core: {
            id: "s1",
            kind: "subscription",
            account_id: "a1",
            category_id: null,
            amount_cents: 6800,
            currency_code: "CNY",
            status: "active",
            note: "iCloud+",
            is_deleted: false,
          },
          merchant_id: null,
          policy_id: null,
          total_amount_cents: null,
          total_occurrences: null,
          to_account_id: null,
          failed_occurrences: 1,
          completed_occurrences: 0,
          completed_amount_cents: 0,
          next_pending_occurrence: {
            id: "o1",
            scheduled_date: cur.to,
            amount_cents: 6800,
          },
        },
      ],
      "LedgerScheduled.subscriptionSpendOverview": async () => ({
        native_currency: "CNY",
        this_month_native_cents: 6800,
        this_year_native_cents: 81600,
        months: [],
        rows: [],
        projected_month_native_cents: 6800,
        projected_year_native_cents: 81600,
      }),
      "LedgerSavingsGoal.savingsGoalProgress": async () => [
        {
          goal: {
            id: "g1",
            name: "应急金",
            target_amount_cents: 10000000,
            status: "active",
          },
          saved_cents: 4500000,
          remaining_cents: 5500000,
          achieved: false,
          currency_code: "CNY",
          pace_monthly_cents: null,
          pace_source: null,
          eta_months: null,
          eta_month: null,
          required_monthly_cents: null,
          pace_delta_cents: null,
          unpriced_holdings_count: 0,
          excluded_account_ids: [],
        },
      ],
      ...overrides,
    },
  };
}

test("dashboard helpers compute monthly, budget, freedom, savings, scheduled, and signed domains", () => {
  const monthly = computeMonthlyMetrics(
    { month: "2026-12", income_cents: 2000000, expense_cents: 850000, refund_cents: 50000 },
    { month: "2026-11", income_cents: 1500000, expense_cents: 600000, refund_cents: 50000 },
  );
  expect(monthly.netExpenseCents).toBe(800000);
  expect(monthly.balanceCents).toBe(1200000);
  expect(monthly.incomeDeltaCents).toBe(500000);
  expect(monthly.netExpenseDeltaCents).toBe(250000);
  expect(monthly.balanceDeltaCents).toBe(250000);
  expect(monthly.hasPrevData).toBe(true);

  const budget = computeBudgetMetrics(
    { annual_budget_total_cents: 100000, spent_cents: 125000, over_budget: true },
    false,
  );
  expect(budget.rawPercentage).toBe(125);
  expect(budget.barPercentage).toBe(100);
  expect(budget.overByCents).toBe(25000);

  const maskedBudget = computeBudgetMetrics(
    { annual_budget_total_cents: 100000, spent_cents: 80000, over_budget: false },
    true,
  );
  expect(maskedBudget.barPercentage).toBe(0);

  expect(
    computeFreedomStage({
      ratio: 100,
      numerator_cents: 100,
      denominator_cents: 100,
      coverage_years: 33,
      native_currency: "CNY",
    })?.labelKey,
  ).toBe("dashboard.freedom.stageFree");
  expect(
    computeFreedomProgress(
      {
        ratio: 42.5,
        numerator_cents: 1,
        denominator_cents: 1,
        coverage_years: 10,
        native_currency: "CNY",
      },
      true,
    ),
  ).toBe(0);

  const savings = computeSavingsGoalAggregate([
    {
      goal: { id: "1", status: "active", target_amount_cents: 10000 } as any,
      saved_cents: 2500,
      currency_code: "CNY",
    } as any,
    {
      goal: { id: "2", status: "archived", target_amount_cents: 99999 } as any,
      saved_cents: 99999,
      currency_code: "CNY",
    } as any,
  ]);
  expect(savings.activeCount).toBe(1);
  expect(savings.percent).toBe(25);

  const scheduled = summarizeScheduled(
    [
      {
        core: {
          id: "p1",
          kind: "subscription",
          status: "active",
          is_deleted: false,
          note: "Cloud",
          currency_code: "CNY",
        } as any,
        merchant_id: null,
        policy_id: null,
        total_amount_cents: null,
        total_interest_cents: null,
        total_occurrences: null,
        to_account_id: null,
        failed_occurrences: 2,
        completed_occurrences: 0,
        completed_amount_cents: 0,
        next_pending_occurrence: {
          id: "o1",
          scheduled_date: "2026-12-20",
          amount_cents: 1000,
        } as any,
      },
    ],
    {
      native_currency: "CNY",
      this_month_native_cents: 1000,
      this_year_native_cents: 12000,
      months: [],
      rows: [],
      projected_month_native_cents: 1000,
      projected_year_native_cents: 12000,
    },
    "2026-12-25",
  );
  expect(scheduled.failedCount).toBe(2);
  expect(scheduled.upcoming[0]?.overdueDays).toBe(5);
  expect(scheduled.hasActiveSubscriptions).toBe(true);

  const portfolioMissingFx = rowStatCardValues([
    {
      holdingId: "h1",
      accountId: "a1",
      instrumentId: "i1",
      symbol: null,
      instrumentName: null,
      marketValueCents: 100,
      unrealizedPnlCents: 10,
      nativeMarketValueCents: null,
      nativeUnrealizedPnlCents: null,
      priceChannel: null,
      instrumentType: null,
    },
  ]);
  expect(portfolioMissingFx.marketValue.cents).toBe(null);
  expect(portfolioMissingFx.marketValue.rateMissingCount).toBe(1);

  const [negLo, negHi] = signedLinearDomain([-50000, 120000]);
  expect(negLo).toBeLessThan(-50000);
  expect(negHi).toBeGreaterThan(120000);
});

test("renders full dashboard, masks all sensitive data in privacy mode, and switches light/dark cleanly", async () => {
  resetAllState();
  const baseModules = createDashboardModules()["ledger-native"];
  let listInstrumentsCalls = 0;
  let snapshotCalls = 0;
  let snapshotArgs: Array<{ from: string; to: string }> = [];
  let legacyOverviewCalls = 0;
  let legacySheetCalls = 0;
  let legacyTrendCalls = 0;
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "dark",
    modules: {
      "ledger-native": {
        ...baseModules,
        "LedgerInvestment.listInstruments": async () => {
          listInstrumentsCalls += 1;
          return { items: [], total: 0 };
        },
        "LedgerReports.dashboardNetWorthSnapshot": async (from: string, to: string) => {
          snapshotCalls += 1;
          snapshotArgs.push({ from, to });
          return baseModules["LedgerReports.dashboardNetWorthSnapshot"]();
        },
        "LedgerDashboard.dashboardOverview": async () => {
          legacyOverviewCalls += 1;
          throw new Error("dashboard must not call legacy dashboardOverview");
        },
        "LedgerReports.balanceSheet": async () => {
          legacySheetCalls += 1;
          throw new Error("dashboard must not call legacy balanceSheet");
        },
        "LedgerReports.netWorthTrend": async () => {
          legacyTrendCalls += 1;
          throw new Error("dashboard must not call legacy netWorthTrend");
        },
      },
    },
  });

  await app.waitFor("id:dashboard-view");
  await app.waitFor("id:net-worth-value");
  await app.waitFor("id:net-worth-trend-chart");
  await app.waitFor("id:monthly-income-vs-prev");
  await app.waitFor("id:dashboard-total-market-value-value");
  await app.waitFor("id:dashboard-budget-stage");
  await app.waitFor("id:financial-freedom-stage");
  await app.waitFor("id:dashboard-scheduled-failed-badge");
  await app.waitFor("id:dashboard-savings-percent");
  expect(listInstrumentsCalls).toBe(0);

  expect(snapshotCalls).toBe(1);
  expect(snapshotArgs).toEqual([recentTrendRange()]);
  expect(legacyOverviewCalls).toBe(0);
  expect(legacySheetCalls).toBe(0);
  expect(legacyTrendCalls).toBe(0);

  expect(app.texts("id:net-worth-value")).toEqual(["¥52,0000"]);
  expect(app.shows("id:net-worth-trend-delta")).toBe(true);
  expect(app.texts("id:monthly-card-title")).toEqual([`本月收支 · ${new Date().getMonth() + 1}月`]);
  expect(app.texts("id:monthly-savings-rate-badge")).toEqual(["结余率 60%"]);
  expect(app.texts("id:monthly-income-vs-prev")[0]).toContain("+");
  expect(app.shows("id:investment-count-badge")).toBe(true);
  expect(app.texts("id:net-worth-total-assets")).toEqual(["¥56,0000"]);
  expect(app.texts("id:net-worth-total-liabilities")).toEqual(["¥4,0000"]);
  expect(app.shows("id:net-worth-trend-missing")).toBe(true);
  expect(app.texts("id:monthly-income-value")).toEqual(["¥2,0000"]);
  expect(app.texts("id:monthly-net-expense-value")).toEqual(["¥8000"]);
  expect(app.texts("id:monthly-net-value")).toEqual(["¥1,2000"]);
  expect(app.texts("id:dashboard-total-market-value-value")).toEqual(["¥30,0000"]);
  expect(app.texts("id:dashboard-total-market-value-missing-price")).toEqual([
    "1 只持仓因缺现价未计入。",
  ]);
  expect(app.texts("id:dashboard-budget-percentage")).toEqual(["80%"]);
  expect(app.shows("id:dashboard-budget-year-elapsed")).toBe(true);
  expect(app.shows("id:dashboard-budget-highlights")).toBe(true);
  expect(app.texts("id:dashboard-budget-over-badge")).toEqual(["1 超支"]);
  expect(app.texts("id:dashboard-budget-warning-badge")).toEqual(["1 预警"]);
  expect(app.shows("id:dashboard-budget-item-b-over")).toBe(true);
  expect(app.shows("id:dashboard-budget-item-b-warn")).toBe(true);
  expect(app.shows("id:dashboard-budget-item-b-normal")).toBe(false);
  expect(app.shows("id:dashboard-budget-item-b-extra")).toBe(false);
  expect(app.texts("id:dashboard-budget-more")).toEqual(["还有 2 条预算 ›"]);
  expect(app.shows("id:dashboard-scheduled-failed-alert")).toBe(true);
  expect(app.texts("id:financial-freedom-ratio")).toEqual(["42.5%"]);
  expect(app.texts("id:financial-freedom-numerator")).toEqual(["¥42,0000"]);
  expect(app.texts("id:financial-freedom-target-assets")).toEqual(["· 目标 ¥400,0000"]);
  expect(app.texts("id:financial-freedom-denominator")).toEqual(["月均预算 ¥1,0000"]);
  expect(app.texts("id:financial-freedom-passive-monthly")).toEqual(["¥1050"]);
  expect(app.shows("id:financial-freedom-gap")).toBe(true);
  expect(app.texts("id:dashboard-savings-percent")).toEqual(["45%"]);

  await app.press("id:privacy-toggle-btn");
  await app.waitFor("id:net-worth-trend-masked");
  expect(app.texts("id:net-worth-value")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.shows("id:net-worth-trend-delta")).toBe(false);
  expect(app.shows("id:monthly-savings-rate-badge")).toBe(false);
  expect(app.texts("id:net-worth-total-assets")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.texts("id:net-worth-total-liabilities")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.shows("id:net-worth-trend-chart")).toBe(false);
  expect(app.shows("id:net-worth-trend-missing")).toBe(false);
  expect(app.texts("id:monthly-income-value")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.texts("id:monthly-net-expense-value")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.texts("id:monthly-net-value")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.shows("id:monthly-income-vs-prev")).toBe(false);
  expect(app.texts("id:dashboard-total-market-value-value")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.texts("id:dashboard-budget-percentage")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.shows("id:dashboard-budget-stage")).toBe(false);
  expect(app.shows("id:dashboard-budget-over-badge")).toBe(false);
  expect(app.shows("id:dashboard-budget-warning-badge")).toBe(false);
  expect(app.shows("id:dashboard-budget-remaining")).toBe(false);
  expect(app.shows("id:dashboard-budget-year-elapsed")).toBe(false);
  expect(app.texts("id:financial-freedom-ratio")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.texts("id:financial-freedom-numerator")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.texts("id:financial-freedom-passive-monthly")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.shows("id:financial-freedom-denominator")).toBe(false);
  expect(app.shows("id:financial-freedom-target-assets")).toBe(false);
  expect(app.shows("id:financial-freedom-stage")).toBe(false);
  expect(app.shows("id:financial-freedom-coverage")).toBe(false);
  expect(app.shows("id:financial-freedom-gap")).toBe(false);
  expect(app.texts("id:dashboard-savings-percent")).toEqual([AMOUNT_PRIVACY_MASK]);

  await app.press("id:privacy-toggle-btn");
  await app.waitFor("id:net-worth-trend-chart");
  expect(app.texts("id:net-worth-value")).toEqual(["¥52,0000"]);
  expect(app.texts("id:monthly-card-title")).toEqual([`本月收支 · ${new Date().getMonth() + 1}月`]);

  await app.press("id:net-worth-info");
  await app.waitFor("id:infotip-content-net-worth");
  await app.keyboard.press("escape");

  await app.press("id:monthly-view-transactions");
  await app.waitFor("id:view-transactions");
});

test("empty ledger guide hides dashboard cards, and error retry recovers slots", async () => {
  resetAllState();
  const emptyApp = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    modules: createDashboardModules({
      "LedgerAccounts.listAccounts": async () => [],
      "LedgerReports.reportDateRange": async () => ({ min_date: null, max_date: null }),
    }),
  });
  await emptyApp.waitFor("id:empty-ledger-guide");
  expect(emptyApp.shows("id:net-worth-card")).toBe(false);
  expect(emptyApp.shows("id:dashboard-budget-card")).toBe(false);

  resetAllState();
  const cur = monthRangeOffset(0);
  let snapshotAttempts = 0;
  const retryApp = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 820,
    colorScheme: "light",
    modules: createDashboardModules({
      "LedgerReports.dashboardNetWorthSnapshot": async () => {
        snapshotAttempts += 1;
        if (snapshotAttempts === 1) throw new Error("汇率缺失");
        return {
          overview: {
            native_currency: "CNY",
            net_worth_cents: 1000000,
            accounts_balance_cents: 1000000,
            holdings_market_value_cents: 0,
            physical_assets_value_cents: 0,
          },
          balance_sheet: {
            native_currency: "CNY",
            as_of_date: cur.to,
            total_assets_cents: 1200000,
            total_liabilities_cents: 200000,
            net_worth_cents: 1000000,
            accounts_balance_cents: 1000000,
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
        };
      },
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
    }),
  });

  await retryApp.waitFor("id:net-worth-overview-retry");
  expect(retryApp.shows("id:net-worth-sheet-retry")).toBe(false);
  expect(retryApp.shows("id:net-worth-trend-retry")).toBe(false);
  expect(retryApp.shows("id:net-worth-value")).toBe(false);
  expect(retryApp.shows("id:net-worth-composition")).toBe(false);
  expect(retryApp.shows("id:dashboard-budget-empty-setup")).toBe(true);
  expect(retryApp.shows("id:financial-freedom-zero-hint")).toBe(true);
  expect(retryApp.shows("id:dashboard-savings-goals-card")).toBe(true);

  await retryApp.press("id:net-worth-overview-retry");
  await retryApp.waitFor("id:net-worth-value");
  await retryApp.waitFor("id:net-worth-trend-empty");
  expect(snapshotAttempts).toBe(2);
  expect(retryApp.texts("id:net-worth-value")).toEqual(["¥1,0000"]);
  expect(retryApp.texts("id:net-worth-total-assets")).toEqual(["¥1,2000"]);
  expect(retryApp.texts("id:net-worth-total-liabilities")).toEqual(["¥2000"]);

  await retryApp.press("id:nav-item-settings");
  await retryApp.waitFor("id:settings-tab-features");
  await retryApp.press("id:settings-tab-features");
  await retryApp.waitFor("id:feature-toggle-savingsGoals");
  await retryApp.press("id:feature-toggle-savingsGoals");
  await retryApp.press("id:nav-item-dashboard");
  await retryApp.waitFor("id:dashboard-view");
  expect(retryApp.shows("id:dashboard-savings-goals-card")).toBe(false);
  expect(retryApp.shows("id:dashboard-quick-entry")).toBe(false);
  expect(retryApp.shows("id:dashboard-quick-entry-more")).toBe(false);
});

test("clicking dashboard scheduled upcoming item opens scheduled view without remount loop", async () => {
  resetAllState();
  const cur = monthRangeOffset(0);
  let listCalls = 0;
  let spendCalls = 0;
  let emitEvents: ((batch: { seq: number; events: Array<{ event: string }> }) => void) | null =
    null;
  let eventSeq = 0;

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "dark",
    modules: createDashboardModules({
      "LedgerRuntime.waitEvents": () =>
        new Promise((resolve) => {
          emitEvents = resolve;
        }),
      "LedgerScheduled.listScheduledTransactions": async () => {
        listCalls += 1;
        return [
          {
            core: {
              id: "s1",
              kind: "subscription",
              account_id: "a1",
              category_id: null,
              amount_cents: 6800,
              currency_code: "CNY",
              status: "active",
              note: "iCloud+",
              recurrence_type: "monthly",
              recurrence_interval: 1,
              is_deleted: false,
            },
            merchant_id: null,
            policy_id: null,
            total_amount_cents: null,
            total_occurrences: null,
            to_account_id: null,
            failed_occurrences: 0,
            completed_occurrences: 0,
            completed_amount_cents: 0,
            next_pending_occurrence: {
              id: "o1",
              scheduled_date: cur.to,
              amount_cents: 6800,
            },
          },
          {
            core: {
              id: "i1",
              kind: "installment",
              account_id: "a1",
              category_id: null,
              amount_cents: 10000,
              currency_code: "CNY",
              status: "active",
              note: "Phone Plan",
              recurrence_type: "monthly",
              recurrence_interval: 1,
              is_deleted: false,
            },
            merchant_id: null,
            policy_id: null,
            total_amount_cents: 120000,
            total_occurrences: 12,
            to_account_id: null,
            failed_occurrences: 0,
            completed_occurrences: 3,
            completed_amount_cents: 30000,
            next_pending_occurrence: {
              id: "o2",
              scheduled_date: cur.to,
              amount_cents: 10000,
            },
          },
        ];
      },
      "LedgerScheduled.subscriptionSpendOverview": async () => {
        spendCalls += 1;
        return {
          native_currency: "CNY",
          this_month_native_cents: 6800,
          this_year_native_cents: 81600,
          months: [],
          rows: [],
          projected_month_native_cents: 6800,
          projected_year_native_cents: 81600,
        };
      },
    }),
  });

  await app.waitFor("id:dashboard-scheduled-upcoming-s1");
  const listBeforeClick = listCalls;
  const spendBeforeClick = spendCalls;
  await app.press("id:dashboard-scheduled-upcoming-s1");
  await app.waitFor("id:scheduled-view-subscriptions");
  await app.waitFor("id:spend-this-month");
  await app.waitFor("id:scheduled-plan-detail-modal");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:scheduled-plan-detail-modal"));
  await new Promise((r) => setTimeout(r, 80));

  expect(listCalls - listBeforeClick).toBe(1);
  expect(spendCalls - spendBeforeClick).toBe(1);

  await app.press("id:more-tab-installments");
  await app.waitUntil(() => (app.texts("id:scheduled-create-btn")[0] ?? "").includes("新建分期"));
  await new Promise((r) => setTimeout(r, 50));
  expect(listCalls - listBeforeClick).toBe(2);

  await app.waitUntil(() => emitEvents !== null);
  const resolveEvent = emitEvents! as (batch: {
    seq: number;
    events: Array<{ event: string }>;
  }) => void;
  emitEvents = null;
  eventSeq += 1;
  resolveEvent({ seq: eventSeq, events: [{ event: "ledger:changed" }] });
  await app.waitUntil(() => listCalls - listBeforeClick >= 3);
  await new Promise((r) => setTimeout(r, 50));
  expect(app.texts("id:scheduled-create-btn")[0]).toContain("新建分期");

  await app.press("id:nav-item-dashboard");
  await app.waitFor("id:dashboard-scheduled-upcoming-i1");
  const listBeforeInstallment = listCalls;
  await app.press("id:dashboard-scheduled-upcoming-i1");
  await app.waitFor("id:scheduled-view-installments");
  await app.waitUntil(() => (app.texts("id:scheduled-create-btn")[0] ?? "").includes("新建分期"));
  await new Promise((r) => setTimeout(r, 80));
  expect(listCalls - listBeforeInstallment).toBe(1);
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSnapshot(
  netWorthCents: number,
  options?: {
    accountsBalanceCents?: number;
    holdingsMarketValueCents?: number;
    physicalAssetsValueCents?: number;
    totalAssetsCents?: number;
    totalLiabilitiesCents?: number;
  },
) {
  const cur = monthRangeOffset(0);
  const accountsBalanceCents = options?.accountsBalanceCents ?? netWorthCents;
  const holdingsMarketValueCents = options?.holdingsMarketValueCents ?? 0;
  const physicalAssetsValueCents = options?.physicalAssetsValueCents ?? 0;
  const totalAssetsCents = options?.totalAssetsCents ?? netWorthCents;
  const totalLiabilitiesCents = options?.totalLiabilitiesCents ?? 0;
  return {
    overview: {
      native_currency: "CNY",
      net_worth_cents: netWorthCents,
      accounts_balance_cents: accountsBalanceCents,
      holdings_market_value_cents: holdingsMarketValueCents,
      physical_assets_value_cents: physicalAssetsValueCents,
    },
    balance_sheet: {
      native_currency: "CNY",
      as_of_date: cur.to,
      total_assets_cents: totalAssetsCents,
      total_liabilities_cents: totalLiabilitiesCents,
      net_worth_cents: netWorthCents,
      accounts_balance_cents: accountsBalanceCents,
      holdings_market_value_cents: holdingsMarketValueCents,
      physical_assets_value_cents: physicalAssetsValueCents,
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
  };
}

test("empty-ledger check dispatches ahead of slow reads and does not wait for pending snapshot", async () => {
  resetAllState();
  const dispatchOrder: string[] = [];
  const pendingSnapshot = createDeferred<ReturnType<typeof makeSnapshot>>();

  const base = createDashboardModules();
  const baseNative = base["ledger-native"];

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "dark",
    modules: createDashboardModules({
      "LedgerAccounts.listAccounts": async () => {
        dispatchOrder.push("listAccounts");
        return baseNative["LedgerAccounts.listAccounts"]();
      },
      "LedgerReports.reportDateRange": async () => {
        dispatchOrder.push("reportDateRange");
        return baseNative["LedgerReports.reportDateRange"]();
      },
      "LedgerReports.dashboardNetWorthSnapshot": () => {
        dispatchOrder.push("dashboardNetWorthSnapshot");
        return pendingSnapshot.promise;
      },
      "LedgerReports.monthlySummary": async (year: number, from?: string | null) => {
        dispatchOrder.push("monthlySummary");
        return baseNative["LedgerReports.monthlySummary"](year, from);
      },
      "LedgerBudget.budgetAnnualSummary": async () => {
        dispatchOrder.push("budgetAnnualSummary");
        return baseNative["LedgerBudget.budgetAnnualSummary"]();
      },
      "LedgerFinancialFreedom.financialFreedom": async () => {
        dispatchOrder.push("financialFreedom");
        return baseNative["LedgerFinancialFreedom.financialFreedom"]();
      },
      "LedgerInvestment.listHoldings": async () => {
        dispatchOrder.push("listHoldings");
        return baseNative["LedgerInvestment.listHoldings"]();
      },
      "LedgerScheduled.listScheduledTransactions": async () => {
        dispatchOrder.push("listScheduledTransactions");
        return baseNative["LedgerScheduled.listScheduledTransactions"]();
      },
      "LedgerSavingsGoal.savingsGoalProgress": async () => {
        dispatchOrder.push("savingsGoalProgress");
        return baseNative["LedgerSavingsGoal.savingsGoalProgress"]();
      },
    }),
  });

  await app.waitFor("id:net-worth-skeleton");
  expect(app.shows("id:dashboard-empty-ledger-skeleton")).toBe(false);

  const firstSnapshot = dispatchOrder.indexOf("dashboardNetWorthSnapshot");
  const firstEmptyAccounts = dispatchOrder.indexOf("listAccounts");
  const firstEmptyRange = dispatchOrder.indexOf("reportDateRange");
  expect(firstEmptyAccounts).toBeGreaterThanOrEqual(0);
  expect(firstEmptyRange).toBeGreaterThanOrEqual(0);
  expect(firstEmptyAccounts).toBeLessThan(firstSnapshot);
  expect(firstEmptyRange).toBeLessThan(firstSnapshot);

  pendingSnapshot.resolve(
    makeSnapshot(52000000, {
      accountsBalanceCents: 12000000,
      holdingsMarketValueCents: 30000000,
      physicalAssetsValueCents: 10000000,
      totalAssetsCents: 56000000,
      totalLiabilitiesCents: 4000000,
    }),
  );
  await app.waitFor("id:net-worth-value");
  await app.waitFor("id:net-worth-total-assets");
  await app.waitFor("id:net-worth-trend-empty");
  expect(app.texts("id:net-worth-value")).toEqual(["¥52,0000"]);
});

test("SWR snapshot renders immediately on return, revalidates silently, preserves cold-start null-to-bookId, and transitions cached empty ledger", async () => {
  resetAllState();
  let snapshotCalls = 0;
  let pendingReturnSnapshot: ReturnType<
    typeof createDeferred<ReturnType<typeof makeSnapshot>>
  > | null = null;
  const pendingInitialBooks = createDeferred<{
    books: Array<{ id: string; name: string; dir: string }>;
    active_id: string;
    mutable: boolean;
    fallback_reason: null;
  }>();

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "dark",
    modules: createDashboardModules({
      "LedgerBook.listBooks": () => pendingInitialBooks.promise,
      "LedgerReports.dashboardNetWorthSnapshot": async () => {
        snapshotCalls += 1;
        if (pendingReturnSnapshot) return pendingReturnSnapshot.promise;
        return makeSnapshot(52000000, {
          accountsBalanceCents: 12000000,
          holdingsMarketValueCents: 30000000,
          physicalAssetsValueCents: 10000000,
          totalAssetsCents: 56000000,
          totalLiabilitiesCents: 4000000,
        });
      },
    }),
  });

  await app.waitFor("id:net-worth-value");
  expect(app.texts("id:net-worth-value")).toEqual(["¥52,0000"]);
  pendingInitialBooks.resolve({
    books: [{ id: "b1", name: "默认账本", dir: "/tmp/b1" }],
    active_id: "b1",
    mutable: true,
    fallback_reason: null,
  });
  await app.waitUntil(() => app.texts("id:book-entry-name")[0] === "默认账本");
  const callsBeforeLeave = snapshotCalls;

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");

  pendingReturnSnapshot = createDeferred<ReturnType<typeof makeSnapshot>>();
  await app.press("id:nav-item-dashboard");
  await app.waitFor("id:dashboard-view");
  expect(app.shows("id:dashboard-empty-ledger-skeleton")).toBe(false);
  expect(app.texts("id:net-worth-value")).toEqual(["¥52,0000"]);
  await app.waitUntil(() => snapshotCalls > callsBeforeLeave);

  pendingReturnSnapshot.resolve(
    makeSnapshot(60000000, {
      accountsBalanceCents: 20000000,
      holdingsMarketValueCents: 30000000,
      physicalAssetsValueCents: 10000000,
      totalAssetsCents: 64000000,
      totalLiabilitiesCents: 4000000,
    }),
  );
  await app.waitUntil(() => app.texts("id:net-worth-value")[0] === "¥60,0000");

  resetAllState();
  const cur = monthRangeOffset(0);
  let hasData = false;
  let pendingEmptyCheck: ReturnType<typeof createDeferred<unknown[]>> | null = null;

  const emptyApp = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "light",
    modules: createDashboardModules({
      "LedgerAccounts.listAccounts": async () => {
        if (pendingEmptyCheck) return pendingEmptyCheck.promise;
        return hasData
          ? [{ id: "a1", name: "招商储蓄", type: "bank", currency_code: "CNY", is_archived: false }]
          : [];
      },
      "LedgerReports.reportDateRange": async () => ({
        min_date: hasData ? "2026-01-01" : null,
        max_date: hasData ? cur.to : null,
      }),
    }),
  });

  await emptyApp.waitFor("id:empty-ledger-guide");
  await emptyApp.press("id:nav-item-settings");
  await emptyApp.waitFor("id:settings-view");

  hasData = true;
  pendingEmptyCheck = createDeferred<unknown[]>();
  await emptyApp.press("id:nav-item-dashboard");
  await emptyApp.waitFor("id:dashboard-view");
  expect(emptyApp.shows("id:dashboard-empty-ledger-skeleton")).toBe(false);
  expect(emptyApp.shows("id:empty-ledger-guide")).toBe(true);

  pendingEmptyCheck.resolve([
    { id: "a1", name: "招商储蓄", type: "bank", currency_code: "CNY", is_archived: false },
  ]);
  await emptyApp.waitFor("id:net-worth-value");
  expect(emptyApp.shows("id:empty-ledger-guide")).toBe(false);

  resetAllState();
  let failEmptyCheck = true;
  let pendingEmptyRetry: ReturnType<typeof createDeferred<unknown[]>> | null = null;
  const failEmptyApp = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "light",
    modules: createDashboardModules({
      "LedgerAccounts.listAccounts": async () => {
        if (failEmptyCheck) throw new Error("暂不可用");
        if (pendingEmptyRetry) return pendingEmptyRetry.promise;
        return [];
      },
      "LedgerReports.reportDateRange": async () => ({ min_date: null, max_date: null }),
    }),
  });
  await failEmptyApp.waitFor("id:net-worth-value");
  await failEmptyApp.press("id:nav-item-settings");
  await failEmptyApp.waitFor("id:settings-view");
  failEmptyCheck = false;
  pendingEmptyRetry = createDeferred<unknown[]>();
  await failEmptyApp.press("id:nav-item-dashboard");
  await failEmptyApp.waitFor("id:dashboard-empty-ledger-skeleton");
  expect(failEmptyApp.shows("id:net-worth-value")).toBe(false);
  pendingEmptyRetry.resolve([]);
  await failEmptyApp.waitFor("id:empty-ledger-guide");
});

test("ledger:changed refreshes mounted dashboard and background failure preserves consistent snapshot data", async () => {
  resetAllState();
  let emitEvents: ((batch: { seq: number; events: Array<{ event: string }> }) => void) | null =
    null;
  let eventSeq = 0;
  let netWorthCents = 52000000;
  let failSnapshot = false;

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "dark",
    modules: createDashboardModules({
      "LedgerRuntime.waitEvents": () =>
        new Promise((resolve) => {
          emitEvents = resolve;
        }),
      "LedgerReports.dashboardNetWorthSnapshot": async () => {
        if (failSnapshot) throw new Error("网络异常");
        return makeSnapshot(netWorthCents, {
          accountsBalanceCents: 12000000,
          holdingsMarketValueCents: 30000000,
          physicalAssetsValueCents: netWorthCents - 42000000,
          totalAssetsCents: netWorthCents + 4000000,
          totalLiabilitiesCents: 4000000,
        });
      },
    }),
  });

  await app.waitFor("id:net-worth-value");
  expect(app.texts("id:net-worth-value")).toEqual(["¥52,0000"]);
  expect(app.texts("id:net-worth-total-assets")).toEqual(["¥56,0000"]);

  await app.waitUntil(() => emitEvents !== null);
  netWorthCents = 77000000;
  const resolveEvent = emitEvents! as (batch: {
    seq: number;
    events: Array<{ event: string }>;
  }) => void;
  emitEvents = null;
  eventSeq += 1;
  resolveEvent({ seq: eventSeq, events: [{ event: "ledger:changed" }] });
  await app.waitUntil(() => app.texts("id:net-worth-value")[0] === "¥77,0000");
  expect(app.texts("id:net-worth-total-assets")).toEqual(["¥81,0000"]);

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");

  failSnapshot = true;
  await app.press("id:nav-item-dashboard");
  await app.waitFor("id:net-worth-overview-retry");
  expect(app.shows("id:net-worth-skeleton")).toBe(false);
  expect(app.texts("id:net-worth-value")).toEqual(["¥77,0000"]);
  expect(app.texts("id:net-worth-total-assets")).toEqual(["¥81,0000"]);

  failSnapshot = false;
  netWorthCents = 88000000;
  await app.press("id:net-worth-overview-retry");
  await app.waitUntil(() => app.texts("id:net-worth-value")[0] === "¥88,0000");
  expect(app.texts("id:net-worth-total-assets")).toEqual(["¥92,0000"]);
  expect(app.shows("id:net-worth-overview-retry")).toBe(false);
});

test("switchBook and non-ready gatePhase isolate dashboard snapshot across books and lock", async () => {
  resetAllState();
  const bookA = { id: "b1", name: "账本A", dir: "/tmp/b1" };
  const bookB = { id: "b2", name: "账本B", dir: "/tmp/b2" };
  let activeId = "b1";
  let pendingBookBAccounts: ReturnType<typeof createDeferred<unknown[]>> | null = null;
  let bookBEmpty = true;

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "dark",
    modules: createDashboardModules({
      "LedgerBook.listBooks": async () => ({
        books: [bookA, bookB],
        active_id: activeId,
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerBook.switchBook": async (id: string) => {
        activeId = id;
        return { id };
      },
      "LedgerAccounts.listAccounts": async (includeHidden?: boolean) => {
        if (activeId === "b2") {
          if (pendingBookBAccounts && !includeHidden) return pendingBookBAccounts.promise;
          return bookBEmpty
            ? []
            : [
                {
                  id: "b2a",
                  name: "现金B",
                  type: "cash",
                  currency_code: "CNY",
                  is_archived: false,
                },
              ];
        }
        return [
          { id: "a1", name: "招商储蓄", type: "bank", currency_code: "CNY", is_archived: false },
        ];
      },
      "LedgerReports.reportDateRange": async () => {
        if (activeId === "b2" && bookBEmpty) {
          return { min_date: null, max_date: null };
        }
        return { min_date: "2026-01-01", max_date: monthRangeOffset(0).to };
      },
      "LedgerReports.dashboardNetWorthSnapshot": async () =>
        activeId === "b1"
          ? makeSnapshot(52000000, {
              accountsBalanceCents: 12000000,
              holdingsMarketValueCents: 30000000,
              physicalAssetsValueCents: 10000000,
            })
          : makeSnapshot(1230000),
    }),
  });

  await app.waitFor("id:net-worth-value");
  expect(app.texts("id:net-worth-value")).toEqual(["¥52,0000"]);

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");

  pendingBookBAccounts = createDeferred<unknown[]>();
  await app.press("id:book-entry");
  await app.waitFor("id:book-row-b2");
  await app.press("text:账本B");
  await app.waitFor("id:book-switch-confirm");
  await app.press("id:book-switch-confirm");
  await app.waitUntil(() => activeId === "b2");
  await app.waitUntil(() => !app.shows("id:book-row-b2"));

  await app.press("id:nav-item-dashboard");
  await app.waitFor("id:dashboard-empty-ledger-skeleton");
  expect(app.shows("id:net-worth-value")).toBe(false);

  pendingBookBAccounts.resolve([]);
  await app.waitFor("id:empty-ledger-guide");
  expect(app.shows("id:net-worth-value")).toBe(false);

  bookBEmpty = false;
  pendingBookBAccounts = null;
  await app.press("id:book-entry");
  await app.waitFor("id:book-row-b1");
  await app.press("text:账本A");
  await app.waitFor("id:book-switch-confirm");
  await app.press("id:book-switch-confirm");
  await app.waitFor("id:net-worth-value");
  expect(app.texts("id:net-worth-value")).toEqual(["¥52,0000"]);

  await app.press("id:book-entry");
  await app.waitFor("id:book-row-b2");
  await app.press("text:账本B");
  await app.waitFor("id:book-switch-confirm");
  await app.press("id:book-switch-confirm");
  await app.waitUntil(() => app.texts("id:net-worth-value")[0] === "¥1,2300");
});

test("leaving ready gatePhase clears dashboard snapshot on same book before unlock", async () => {
  resetAllState();
  let bootPhase: "ready" | "locked" = "ready";
  let fileEncrypted = false;
  let pendingAccounts: ReturnType<typeof createDeferred<unknown[]>> | null = null;
  let netWorthCents = 52000000;

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "dark",
    modules: createDashboardModules({
      "LedgerRuntime.getBootStatus": () => ({ phase: bootPhase, error_code: null }),
      "LedgerRuntime.restartApp": async () => {
        bootPhase = "locked";
        return { phase: "locked" };
      },
      "LedgerEncryption.getEncryptionStatus": async () => ({
        locked: bootPhase === "locked",
        file_encrypted: fileEncrypted,
      }),
      "LedgerEncryption.enableEncryption": async () => {
        fileEncrypted = true;
      },
      "LedgerEncryption.unlockEncryption": async () => {
        bootPhase = "ready";
        return { relocated: false };
      },
      "LedgerAccounts.listAccounts": async (includeHidden?: boolean) => {
        if (pendingAccounts && !includeHidden) return pendingAccounts.promise;
        return [
          { id: "a1", name: "招商储蓄", type: "bank", currency_code: "CNY", is_archived: false },
        ];
      },
      "LedgerReports.dashboardNetWorthSnapshot": async () => makeSnapshot(netWorthCents),
    }),
  });

  await app.waitFor("id:net-worth-value");
  expect(app.texts("id:net-worth-value")).toEqual(["¥52,0000"]);

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-tab-encryption");
  await app.press("id:settings-tab-encryption");
  await app.waitFor("id:settings-encryption-passphrase");
  await app.type("id:settings-encryption-passphrase", "Str0ng!Pass#2026");
  await app.type("id:settings-encryption-confirm-passphrase", "Str0ng!Pass#2026");
  await app.press("id:settings-encryption-enable-btn");
  await app.waitFor("id:settings-encryption-enable-confirm-modal-confirm");
  await app.press("id:settings-encryption-enable-confirm-modal-confirm");
  await app.waitFor("id:unlock-screen");

  netWorthCents = 990000;
  pendingAccounts = createDeferred<unknown[]>();
  await app.type("id:unlock-passphrase-input", "Str0ng!Pass#2026");
  await app.press("id:unlock-submit-btn");
  await app.waitFor("id:nav-item-dashboard");
  await app.press("id:nav-item-dashboard");
  await app.waitFor("id:dashboard-empty-ledger-skeleton");
  expect(app.shows("id:net-worth-value")).toBe(false);

  pendingAccounts.resolve([
    { id: "a1", name: "招商储蓄", type: "bank", currency_code: "CNY", is_archived: false },
  ]);
  await app.waitFor("id:net-worth-value");
  expect(app.texts("id:net-worth-value")).toEqual(["¥9900"]);
});

test("dashboard coalesces ledger:changed bursts, skips unrelated scopes, and stops empty probe after non-empty", async () => {
  resetAllState();
  let eventSeq = 0;
  let emitEvents:
    | ((batch: {
        seq: number;
        events: Array<{ seq: number; event: string; payload?: unknown }>;
      }) => void)
    | null = null;
  let snapshotCalls = 0;
  let emptyProbeAccountCalls = 0;
  let emptyProbeRangeCalls = 0;
  let activeBook = "b1";
  let bookBEmpty = true;

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "dark",
    modules: createDashboardModules({
      "LedgerRuntime.latestEventSeq": () => eventSeq,
      "LedgerRuntime.waitEvents": () =>
        new Promise((resolve) => {
          emitEvents = resolve as typeof emitEvents;
        }),
      "LedgerBook.listBooks": async () => ({
        books: [
          { id: "b1", name: "账本A", dir: "/tmp/b1" },
          { id: "b2", name: "账本B", dir: "/tmp/b2" },
        ],
        active_id: activeBook,
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerBook.switchBook": async (id: string) => {
        activeBook = id;
      },
      "LedgerAccounts.listAccounts": async (includeHidden?: boolean) => {
        if (!includeHidden) emptyProbeAccountCalls += 1;
        if (activeBook === "b2" && bookBEmpty) return [];
        return [
          { id: "a1", name: "招商储蓄", type: "bank", currency_code: "CNY", is_archived: false },
        ];
      },
      "LedgerReports.reportDateRange": async () => {
        emptyProbeRangeCalls += 1;
        if (activeBook === "b2" && bookBEmpty) return { min_date: null, max_date: null };
        return { min_date: "2026-01-01", max_date: "2026-12-27" };
      },
      "LedgerReports.dashboardNetWorthSnapshot": async () => {
        snapshotCalls += 1;
        return makeSnapshot(52000000);
      },
    }),
  });

  await app.waitFor("id:net-worth-value");
  await app.waitUntil(() => emitEvents !== null);
  const snapshotAfterMount = snapshotCalls;
  const accountProbeAfterMount = emptyProbeAccountCalls;
  const rangeProbeAfterMount = emptyProbeRangeCalls;
  expect(accountProbeAfterMount).toBe(1);
  expect(rangeProbeAfterMount).toBe(1);

  const emit = async (events: Array<{ event: string; payload?: unknown }>) => {
    await app.waitUntil(() => emitEvents !== null);
    const resolve = emitEvents!;
    emitEvents = null;
    const normalized = events.map((ev) => ({
      seq: ++eventSeq,
      event: ev.event,
      payload: ev.payload,
    }));
    resolve({ seq: eventSeq, events: normalized });
  };

  await emit([{ event: "ledger:changed", payload: { kinds: ["policies"] } }]);
  await new Promise((r) => setTimeout(r, 420));
  expect(snapshotCalls).toBe(snapshotAfterMount);
  expect(emptyProbeAccountCalls).toBe(accountProbeAfterMount);
  expect(emptyProbeRangeCalls).toBe(rangeProbeAfterMount);

  await emit([
    { event: "ledger:changed", payload: { kinds: ["accounts"] } },
    { event: "ledger:changed", payload: { kinds: ["transactions"] } },
    { event: "ledger:changed" },
  ]);
  await app.waitUntil(() => snapshotCalls === snapshotAfterMount + 1);
  await new Promise((r) => setTimeout(r, 420));
  expect(snapshotCalls).toBe(snapshotAfterMount + 1);
  expect(emptyProbeAccountCalls).toBe(accountProbeAfterMount);
  expect(emptyProbeRangeCalls).toBe(rangeProbeAfterMount);

  await app.press("id:book-entry");
  await app.waitFor("id:book-row-b2");
  await app.press("text:账本B");
  await app.waitFor("id:book-switch-confirm");
  await app.press("id:book-switch-confirm");
  await app.waitFor("id:empty-ledger-guide");
  expect(emptyProbeAccountCalls).toBeGreaterThan(accountProbeAfterMount);
  expect(emptyProbeRangeCalls).toBeGreaterThan(rangeProbeAfterMount);
});

test("dashboard savings goals card aligns with scheduled card structure, priority sort, and privacy mask", async () => {
  resetAllState();
  const sampleRows = [
    {
      goal: {
        id: "g-achieved",
        name: "换电脑",
        target_amount_cents: 1000000,
        deadline: "2027-06-01",
        status: "active",
      },
      saved_cents: 1000000,
      remaining_cents: 0,
      achieved: true,
      currency_code: "CNY",
      pace_monthly_cents: null,
      pace_source: null,
      eta_months: null,
      eta_month: null,
      required_monthly_cents: null,
      pace_delta_cents: null,
      unpriced_holdings_count: 2,
      excluded_account_ids: [],
    },
    {
      goal: {
        id: "g-ontrack",
        name: "旅行基金",
        target_amount_cents: 2000000,
        deadline: null,
        status: "active",
      },
      saved_cents: 1000000,
      remaining_cents: 1000000,
      achieved: false,
      currency_code: "CNY",
      pace_monthly_cents: 200000,
      pace_source: "manual",
      eta_months: 5,
      eta_month: "2027-06",
      required_monthly_cents: null,
      pace_delta_cents: null,
      unpriced_holdings_count: 2,
      excluded_account_ids: [],
    },
    {
      goal: {
        id: "g-behind",
        name: "购车首付",
        target_amount_cents: 10000000,
        deadline: "2028-01-01",
        status: "active",
      },
      saved_cents: 3000000,
      remaining_cents: 7000000,
      achieved: false,
      currency_code: "CNY",
      pace_monthly_cents: 300000,
      pace_source: "plan",
      eta_months: 24,
      eta_month: "2029-01",
      required_monthly_cents: 500000,
      pace_delta_cents: -200000,
      unpriced_holdings_count: 0,
      excluded_account_ids: [],
    },
    {
      goal: {
        id: "g-overdue",
        name: "应急金",
        target_amount_cents: 5000000,
        deadline: "2026-01-01",
        status: "active",
      },
      saved_cents: 2000000,
      remaining_cents: 3000000,
      achieved: false,
      currency_code: "CNY",
      pace_monthly_cents: null,
      pace_source: null,
      eta_months: null,
      eta_month: null,
      required_monthly_cents: null,
      pace_delta_cents: null,
      unpriced_holdings_count: 2,
      excluded_account_ids: [],
    },
  ];

  const agg = computeSavingsGoalAggregate(sampleRows as any, "2027-01-02");
  expect(agg.activeCount).toBe(4);
  expect(agg.achievedCount).toBe(1);
  expect(agg.attentionCount).toBe(2);
  expect(agg.remainingCents).toBe(11000000);
  expect(agg.goals.map((g) => g.id)).toEqual(["g-overdue", "g-behind", "g-ontrack", "g-achieved"]);

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createDashboardModules({
      "LedgerSavingsGoal.savingsGoalProgress": async () => sampleRows,
    }),
  });

  await app.waitFor("id:dashboard-savings-active-badge");
  expect(app.texts("id:dashboard-savings-active-badge")).toEqual(["4 进行中"]);
  expect(app.texts("id:dashboard-savings-achieved-badge")).toEqual(["1 已达成"]);
  expect(app.texts("id:dashboard-savings-attention-badge")).toEqual(["2 需关注"]);
  expect(app.shows("id:dashboard-savings-goal-g-overdue")).toBe(true);
  expect(app.shows("id:dashboard-savings-goal-g-behind")).toBe(true);
  expect(app.shows("id:dashboard-savings-goal-g-ontrack")).toBe(true);
  expect(app.shows("id:dashboard-savings-goal-g-achieved")).toBe(false);
  expect(app.texts("id:dashboard-savings-goals-more")).toEqual(["还有 1 个目标 ›"]);

  const behindText = app.texts("id:dashboard-savings-goal-g-behind").join(" ");
  expect(behindText).toContain("节奏偏慢");
  expect(behindText).toContain("差 ¥2000/月");
  expect(behindText).toContain("截止 2028-01-01");

  const onTrackText = app.texts("id:dashboard-savings-goal-g-ontrack").join(" ");
  expect(onTrackText).toContain("2 只持仓缺价");

  await app.press("id:privacy-toggle-btn");
  await app.waitUntil(() => !app.shows("id:dashboard-savings-achieved-badge"));
  expect(app.shows("id:dashboard-savings-attention-badge")).toBe(false);
  expect(app.texts("id:dashboard-savings-saved")).toEqual([AMOUNT_PRIVACY_MASK]);
  expect(app.texts("id:dashboard-savings-percent")).toEqual([AMOUNT_PRIVACY_MASK]);
  const maskedBehindText = app.texts("id:dashboard-savings-goal-g-behind").join(" ");
  expect(maskedBehindText).not.toContain("节奏偏慢");
  expect(maskedBehindText).not.toContain("稳步推进");
  expect(maskedBehindText).not.toContain("/月");
  const maskedOnTrackText = app.texts("id:dashboard-savings-goal-g-ontrack").join(" ");
  expect(maskedOnTrackText).not.toContain("稳步推进");
  expect(maskedOnTrackText).not.toContain("缺价");
});

test("dashboard helpers compute trend delta, year progress, and scheduled defaults; fallback currency and focus work", async () => {
  expect(computeNetWorthTrendDelta([])).toBeNull();
  expect(
    computeNetWorthTrendDelta([
      {
        date: "2026-01-31",
        accounts_balance_cents: 10000,
        holdings_market_value_cents: 0,
        physical_assets_value_cents: 0,
        net_worth_cents: 10000,
        missing_price_count: 0,
        missing_fx_count: 0,
        is_current_anchor: false,
      },
      {
        date: "2026-12-31",
        accounts_balance_cents: 12500,
        holdings_market_value_cents: 0,
        physical_assets_value_cents: 0,
        net_worth_cents: 12500,
        missing_price_count: 0,
        missing_fx_count: 0,
        is_current_anchor: true,
      },
    ]),
  ).toEqual({ deltaCents: 2500, percent: 25 });

  expect(computeYearTimeProgress("2027-01-01")).toBe(0);
  expect(computeYearTimeProgress("2027-12-31")).toBe(100);

  expect(
    computeFreedomNextMilestone({
      ratio: 20,
      numerator_cents: 80000000,
      denominator_cents: 12000000,
      coverage_years: 6.7,
      native_currency: "CNY",
    }),
  ).toEqual({
    targetRatio: 30,
    labelKey: "dashboard.freedom.stageApproaching",
    gapAssetsCents: 40000000,
  });
  expect(
    computeFreedomNextMilestone({
      ratio: 42.5,
      numerator_cents: 170000000,
      denominator_cents: 12000000,
      coverage_years: 14.2,
      native_currency: "CNY",
    }),
  ).toEqual({
    targetRatio: 100,
    labelKey: "dashboard.freedom.stageFree",
    gapAssetsCents: 230000000,
  });
  expect(
    computeFreedomNextMilestone({
      ratio: 100,
      numerator_cents: 400000000,
      denominator_cents: 12000000,
      coverage_years: 33.3,
      native_currency: "CNY",
    }),
  ).toBeNull();

  expect(
    computeFreedomBreakdown({
      ratio: 42.5,
      numerator_cents: 170000000,
      denominator_cents: 12000000,
      coverage_years: 14.2,
      native_currency: "CNY",
    }),
  ).toEqual({
    targetAssetsCents: 400000000,
    passiveMonthlyCents: 425000,
    budgetMonthlyCents: 1000000,
    monthlyGapCents: 575000,
    surplusAssetsCents: 0,
  });

  const budgetAgg = computeBudgetHighlightAggregate([
    {
      budget: {
        id: "b1",
        category_id: "c1",
        period: "monthly",
        amount_cents: 10000,
        start_date: "2026-01-01",
        created_at: "",
        updated_at: "",
        is_deleted: false,
        version: 1,
        device_id: "d1",
      },
      category_name: "正常",
      target_cents: 10000,
      spent_cents: 2000,
      over_budget: false,
      parent_id: null,
      parent_name: null,
      over_allocated_cents: 0,
      unallocated_pool: null,
    },
    {
      budget: {
        id: "b2",
        category_id: "c2",
        period: "monthly",
        amount_cents: 10000,
        start_date: "2026-01-01",
        created_at: "",
        updated_at: "",
        is_deleted: false,
        version: 1,
        device_id: "d1",
      },
      category_name: "预警",
      target_cents: 10000,
      spent_cents: 8500,
      over_budget: false,
      parent_id: null,
      parent_name: null,
      over_allocated_cents: 0,
      unallocated_pool: null,
    },
    {
      budget: {
        id: "b3",
        category_id: "c3",
        period: "yearly",
        amount_cents: 10000,
        start_date: "2026-01-01",
        created_at: "",
        updated_at: "",
        is_deleted: false,
        version: 1,
        device_id: "d1",
      },
      category_name: "超支",
      target_cents: 10000,
      spent_cents: 13000,
      over_budget: true,
      parent_id: null,
      parent_name: null,
      over_allocated_cents: 0,
      unallocated_pool: null,
    },
  ]);
  expect(budgetAgg.overCount).toBe(1);
  expect(budgetAgg.warningCount).toBe(1);
  expect(budgetAgg.items.map((item) => item.id)).toEqual(["b3", "b2", "b1"]);

  const scheduledOnlyInstallment = summarizeScheduled(
    [
      {
        core: {
          id: "inst-1",
          kind: "installment",
          status: "active",
          is_deleted: false,
          account_id: "a1",
          amount_cents: 50000,
          currency_code: "CNY",
          recurrence_type: "monthly",
          recurrence_interval: 1,
          start_date: "2026-01-01",
          end_date: null,
          note: "MacBook 分期",
          created_at: "",
          updated_at: "",
        },
        failed_occurrences: 2,
        next_pending_occurrence: {
          scheduled_date: "2027-01-05",
          amount_cents: 50000,
        },
      } as any,
    ],
    {
      native_currency: "CNY",
      this_month_native_cents: 0,
      this_year_native_cents: 0,
      projected_month_native_cents: 0,
      projected_year_native_cents: 0,
      months: [],
      rows: [],
    },
    "2027-01-02",
  );
  expect(scheduledOnlyInstallment.defaultTab).toBe("installments");
  expect(scheduledOnlyInstallment.firstFailedPlan?.planId).toBe("inst-1");
  expect(scheduledOnlyInstallment.upcoming[0]?.failedCount).toBe(2);

  resetAllState();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 900,
    colorScheme: "light",
    modules: createDashboardModules({
      "LedgerInvestment.cumulativePnlNativeTotal": async () => {
        throw new Error("cumulative failed");
      },
      "LedgerScheduled.listScheduledTransactions": async () => [
        {
          core: {
            id: "inst-focus",
            kind: "installment",
            status: "active",
            is_deleted: false,
            account_id: "a1",
            amount_cents: 50000,
            currency_code: "CNY",
            recurrence_type: "monthly",
            recurrence_interval: 1,
            start_date: "2026-01-01",
            end_date: null,
            note: "手机分期",
            created_at: "",
            updated_at: "",
          },
          total_occurrences: 12,
          completed_occurrences: 2,
          completed_amount_cents: 100000,
          total_amount_cents: 600000,
          failed_occurrences: 1,
          next_pending_occurrence: {
            id: "occ-1",
            scheduled_date: "2027-01-05",
            amount_cents: 50000,
            status: "pending",
          },
        },
      ],
      "LedgerScheduled.getScheduledTransactionDetail": async () => ({
        plan: {
          core: {
            id: "inst-focus",
            kind: "installment",
            status: "active",
            is_deleted: false,
            account_id: "a1",
            amount_cents: 50000,
            currency_code: "CNY",
            recurrence_type: "monthly",
            recurrence_interval: 1,
            start_date: "2026-01-01",
            end_date: null,
            note: "手机分期",
            created_at: "",
            updated_at: "",
          },
          total_occurrences: 12,
          completed_occurrences: 2,
          completed_amount_cents: 100000,
          total_amount_cents: 600000,
          failed_occurrences: 1,
          next_pending_occurrence: null,
        },
        occurrences: [],
      }),
    }),
  });

  await app.waitFor("id:dashboard-total-market-value-value");
  expect(app.texts("id:dashboard-total-market-value-value")).toEqual(["¥30,0000"]);
  await app.waitFor("id:dashboard-scheduled-failed-alert");
  await app.press("id:dashboard-scheduled-failed-alert");
  await app.waitFor("id:scheduled-plan-detail-modal");
});

import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled } from "../../money";
import { resetOverlays } from "../../overlayRegistry";
import {
  axisAmountFormatter,
  axisRateFormatter,
  barEndLabelFormatter,
} from "../../components/plot";
import { resetAppStore } from "../../state/appStore";
import { resetBookStore } from "../../state/bookStore";
import { resetDesktopState } from "../../state/desktop";
import { resetEncryptionGateState } from "../../state/encryptionGate";
import { resetFeatureToggles } from "../../state/featureToggles";
import { resetReferenceStore } from "../../state/referenceStore";
import { resetRouter } from "../../state/router";
import { resetSidebarOrder } from "../../state/sidebarOrder";
import { resetStorageCache } from "../../state/storage";
import { clearAllToasts } from "../../state/toast";
import {
  categoryBars,
  categoryDrilldownBars,
  formatMerchantShare,
  isSankeyNodeDrillable,
  merchantTableRows,
  mergeCategoryBarsWithPrior,
  monthTickLabel,
  niceRateRange,
  niceSignedLinearRange,
  niceSymmetricRange,
} from "./chartHelpers";
import { resetReportsSession } from "./reportsSession";
import { resetReportsSnapshot } from "./reportsSnapshot";
import {
  aggregateMonthlyByYear,
  buildSavingsSeries,
  computeOverallSavings,
  formatPeriodChange,
  formatSavingsRate,
  lookupMonthly,
  lookupYear,
  monthBeforeRange,
  periodChange,
  resolveMonthlyGranularity,
  shiftRangeByYears,
} from "./reportTrends";
import {
  canStepPeriod,
  derivePeriodBoundary,
  matchPreset,
  periodRange,
  periodToPickerValue,
  pickerValueToPeriod,
  presetRange,
  rangeToPeriod,
  stepPeriod,
} from "./timePeriod";
import type { Category } from "../../types";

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
  resetReportsSession();
  resetReportsSnapshot();
  amountPrivacyEnabled.set(false);
  setLocale("zh-Hans");
}

function cat(
  id: string,
  name: string,
  kind: "expense" | "income",
  parent_id: string | null,
  sort_order: number,
): Category {
  return {
    id,
    name,
    kind,
    parent_id,
    sort_order,
    icon: null,
    is_deleted: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
  };
}

const SAMPLE_CATEGORIES: Category[] = [
  cat("c_food", "餐饮美食", "expense", null, 0),
  cat("c_coffee", "咖啡茶饮", "expense", "c_food", 1),
  cat("c_travel", "交通出行", "expense", null, 2),
  cat("c_salary", "工资薪金", "income", null, 0),
];

function createMockReportsBackend(opts?: { failBalanceSheetOnce?: boolean }) {
  let balanceSheetFailing = Boolean(opts?.failBalanceSheetOnce);
  const calls: string[] = [];

  return {
    calls,
    recoverBalanceSheet: () => {
      balanceSheetFailing = false;
    },
    modules: {
      "ledger-native": {
        "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
        "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
        "LedgerRuntime.latestEventSeq": () => 0,
        "LedgerRuntime.waitEvents": () => new Promise(() => {}),
        "LedgerRuntime.prepareExit": async () => {},
        "LedgerRuntime.logFrontendError": () => {},
        "LedgerRuntime.setAutoUpdateEnabled": () => {},
        "LedgerScheduled.setAutoExecutionEnabled": () => {},
        "LedgerCurrencies.listCurrencies": async () => [
          { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
          { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
        ],
        "LedgerAccounts.listAccounts": async () => [
          { id: "a1", name: "招商银行", type: "bank", currency_code: "CNY", is_archived: false },
          {
            id: "a2",
            name: "中信信用卡",
            type: "credit",
            currency_code: "CNY",
            is_archived: false,
          },
        ],
        "LedgerCategories.listCategories": async () => SAMPLE_CATEGORIES,
        "LedgerMerchants.listMerchants": async () => [
          { id: "m1", name: "星巴克", is_deleted: false },
          { id: "m2", name: "山姆会员店", is_deleted: false },
        ],
        "LedgerInsurer.listInsurers": async () => [],
        "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
        "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
        "LedgerBook.listBooks": async () => ({
          active_id: "b1",
          books: [{ id: "b1", name: "家庭账本", dir: "/tmp/b1" }],
        }),
        "LedgerReports.reportDateRange": async () => ({
          min_date: "2024-01-01",
          max_date: "2026-12-31",
        }),
        "LedgerReports.monthlySummary": async (_year: number, from?: string, to?: string) => {
          calls.push(`monthlySummary:${from}:${to}`);
          return [
            {
              month: "2026-01",
              income_cents: 2_500_000,
              expense_cents: 1_100_000,
              refund_cents: 50_000,
            },
            {
              month: "2026-02",
              income_cents: 2_600_000,
              expense_cents: 1_300_000,
              refund_cents: 0,
            },
            {
              month: "2026-03",
              income_cents: 2_400_000,
              expense_cents: 900_000,
              refund_cents: 20_000,
            },
          ];
        },
        "LedgerReports.categoryShares": async (
          kind: string,
          _month: string | null,
          _year: number,
          from?: string,
          to?: string,
        ) => {
          calls.push(`categoryShares:${kind}:${from}:${to}`);
          if (kind === "income") {
            return [
              { category_id: "c_salary", category_name: "工资薪金", amount_cents: 7_500_000 },
            ];
          }
          return [
            { category_id: "c_food", category_name: "餐饮美食", amount_cents: 300_000 },
            { category_id: "c_coffee", category_name: "咖啡茶饮", amount_cents: 150_000 },
            { category_id: "c_travel", category_name: "交通出行", amount_cents: 300_000 },
          ];
        },
        "LedgerReports.merchantShares": async (
          _year: number,
          _from?: string,
          _to?: string,
          topN?: number,
        ) => {
          calls.push(`merchantShares:${topN}`);
          return {
            rows: [
              {
                merchant_id: "m1",
                merchant_name: "星巴克",
                amount_cents: 120_000,
                transaction_count: 8,
              },
              {
                merchant_id: "m2",
                merchant_name: "山姆会员店",
                amount_cents: 380_000,
                transaction_count: 4,
              },
            ],
            total_cents: 500_000,
          };
        },
        "LedgerReports.accountFlowSummary": async () => ({
          rows: [
            {
              account_id: "a1",
              account_name: "招商银行",
              account_type: "bank",
              is_archived: false,
              income_cents: 7_500_000,
              expense_cents: 2_000_000,
              transaction_count: 15,
            },
            {
              account_id: "a2",
              account_name: "旧卡账户",
              account_type: "credit",
              is_archived: true,
              income_cents: 0,
              expense_cents: 1_230_000,
              transaction_count: 6,
            },
          ],
          total_income_cents: 7_500_000,
          total_expense_cents: 3_230_000,
        }),
        "LedgerReports.spendingRhythm": async (_from: string, _to: string, topN?: number) => {
          calls.push(`spendingRhythm:${topN}`);
          return {
            days_in_period: 90,
            active_month_count: 3,
            total_net_expense_cents: 3_230_000,
            daily_avg_cents: 35_888,
            monthly_avg_cents: 1_076_666,
            peak_date: "2026-02-14",
            peak_amount_cents: 280_000,
            weekday_rows: [
              { weekday: 1, amount_cents: 400_000, day_count: 12 },
              { weekday: 2, amount_cents: 350_000, day_count: 12 },
              { weekday: 3, amount_cents: 420_000, day_count: 12 },
              { weekday: 4, amount_cents: 380_000, day_count: 12 },
              { weekday: 5, amount_cents: 580_000, day_count: 12 },
              { weekday: 6, amount_cents: 600_000, day_count: 12 },
              { weekday: 7, amount_cents: 500_000, day_count: 12 },
            ],
            top_expenses: [
              {
                transaction_id: "tx_top_1",
                date: "2026-02-14",
                net_amount_cents: 280_000,
                gross_amount_cents: 280_000,
                refund_cents: 0,
                category_id: "c_food",
                category_name: "餐饮美食",
                merchant_id: "m2",
                merchant_name: "山姆会员店",
                note: "采购",
              },
            ],
          };
        },
        "LedgerReports.cashFlowSankey": async () => ({
          inflows: [
            {
              id: "in_salary",
              side: "inflow",
              node_type: "category",
              category_id: "c_salary",
              label: "工资薪金",
              amount_cents: 7_000_000,
              other_count: 0,
            },
            {
              id: "in_div",
              side: "inflow",
              node_type: "dividend",
              category_id: null,
              label: "分红",
              amount_cents: 500_000,
              other_count: 0,
            },
          ],
          outflows: [
            {
              id: "out_food",
              side: "outflow",
              node_type: "category",
              category_id: "c_food",
              label: "餐饮美食",
              amount_cents: 2_000_000,
              other_count: 0,
            },
            {
              id: "out_surplus",
              side: "outflow",
              node_type: "surplus",
              category_id: null,
              label: "当期结余",
              amount_cents: 5_500_000,
              other_count: 0,
            },
          ],
          pool_total_cents: 7_500_000,
          total_income_cents: 7_500_000,
          total_expense_cents: 2_000_000,
          surplus_cents: 5_500_000,
          deficit_cents: 0,
        }),
        "LedgerReports.fixedVsVariable": async () => ({
          months: [
            {
              month: "2026-01",
              fixed_cents: 300_000,
              variable_cents: 750_000,
              total_cents: 1_050_000,
            },
            {
              month: "2026-02",
              fixed_cents: 300_000,
              variable_cents: 1_000_000,
              total_cents: 1_300_000,
            },
          ],
          fixed_total_cents: 600_000,
          variable_total_cents: 1_750_000,
          total_net_expense_cents: 2_350_000,
          sources: [
            {
              source_kind: "subscription",
              source_id: "sub_1",
              source_name: "云存储订阅",
              category_id: "c_travel",
              category_name: "交通出行",
              merchant_id: "m1",
              merchant_name: "星巴克",
              gross_expense_cents: 60_000,
              refund_cents: 0,
              net_expense_cents: 60_000,
              transaction_count: 2,
            },
          ],
        }),
        "LedgerReports.balanceSheet": async () => {
          if (balanceSheetFailing) {
            throw new Error("模拟汇率缺失");
          }
          return {
            native_currency: "CNY",
            as_of_date: "2026-12-27",
            total_assets_cents: 50_000_000,
            total_liabilities_cents: 5_000_000,
            net_worth_cents: 45_000_000,
            accounts_balance_cents: 20_000_000,
            holdings_market_value_cents: 25_000_000,
            physical_assets_value_cents: 5_000_000,
            hidden_holdings_native_cents: 1_000_000,
            unpriced_holding_count: 2,
            buckets: [
              {
                key: "bank",
                side: "asset",
                total_native_cents: 20_000_000,
                accounts: [
                  {
                    account_id: "a1",
                    account_name: "招商银行",
                    account_type: "bank",
                    currency_code: "CNY",
                    balance_cents: 20_000_000,
                    native_balance_cents: 20_000_000,
                    holdings_native_cents: 0,
                    total_native_cents: 20_000_000,
                    is_archived: false,
                    is_hidden: false,
                    unpriced_holding_count: 0,
                  },
                ],
                physical_assets: [],
              },
              {
                key: "credit",
                side: "liability",
                total_native_cents: -5_000_000,
                accounts: [
                  {
                    account_id: "a2",
                    account_name: "中信信用卡",
                    account_type: "credit",
                    currency_code: "CNY",
                    balance_cents: -5_000_000,
                    native_balance_cents: -5_000_000,
                    holdings_native_cents: 0,
                    total_native_cents: -5_000_000,
                    is_archived: true,
                    is_hidden: false,
                    unpriced_holding_count: 0,
                  },
                ],
                physical_assets: [],
              },
            ],
          };
        },
        "LedgerReports.netWorthTrend": async () => ({
          native_currency: "CNY",
          granularity: "month",
          missing_price_total: 1,
          missing_fx_total: 2,
          points: [
            {
              date: "2026-01-31",
              accounts_balance_cents: 15_000_000,
              holdings_market_value_cents: 20_000_000,
              physical_assets_value_cents: 5_000_000,
              net_worth_cents: 40_000_000,
              missing_price_count: 0,
              missing_fx_count: 0,
              is_current_anchor: false,
            },
            {
              date: "2026-12-27",
              accounts_balance_cents: 20_000_000,
              holdings_market_value_cents: 25_000_000,
              physical_assets_value_cents: 5_000_000,
              net_worth_cents: 45_000_000,
              missing_price_count: 1,
              missing_fx_count: 2,
              is_current_anchor: true,
            },
          ],
        }),
      },
    },
  };
}

test("pure timePeriod, reportTrends, and chartHelpers functions", () => {
  const refDate = new Date(2026, 2, 15);
  expect(presetRange("month", refDate)).toEqual({ from: "2026-03-01", to: "2026-03-31" });
  expect(presetRange("quarter", refDate)).toEqual({ from: "2026-01-01", to: "2026-03-31" });
  expect(presetRange("year", refDate)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  expect(presetRange("lastYear", refDate)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  expect(matchPreset("2026-03-01", "2026-03-31", refDate)).toBe("month");

  const p = rangeToPeriod("2026-01-01", "2026-03-31");
  expect(p).toEqual({ unit: "quarter", year: 2026, index: 0 });
  expect(periodToPickerValue({ unit: "quarter", year: 2026, index: 0 })).toBe("2026-Q1");
  expect(pickerValueToPeriod("quarter", "2026-Q1")).toEqual({
    unit: "quarter",
    year: 2026,
    index: 0,
  });
  expect(stepPeriod({ unit: "quarter", year: 2026, index: 0 }, -1)).toEqual({
    unit: "quarter",
    year: 2025,
    index: 3,
  });
  expect(periodRange({ unit: "month", year: 2024, index: 1 })).toEqual({
    from: "2024-02-01",
    to: "2024-02-29",
  });
  const boundary = derivePeriodBoundary(
    "month",
    { min_date: "2025-12-01", max_date: "2026-04-01" },
    refDate,
  );
  expect(canStepPeriod({ unit: "month", year: 2025, index: 11 }, -1, boundary)).toBe(false);
  expect(canStepPeriod({ unit: "month", year: 2026, index: 2 }, 1, boundary)).toBe(true);

  expect(resolveMonthlyGranularity(12, null)).toBe("month");
  expect(resolveMonthlyGranularity(24, null)).toBe("year");
  expect(resolveMonthlyGranularity(24, "month")).toBe("month");
  expect(shiftRangeByYears({ from: "2024-02-29", to: "2024-02-29" }, -1)).toEqual({
    from: "2023-02-28",
    to: "2023-02-28",
  });
  expect(monthBeforeRange({ from: "2026-01-01", to: "2026-12-31" })).toEqual({
    from: "2025-12-01",
    to: "2025-12-31",
  });
  const rows = [
    { month: "2025-12", income_cents: 1000, expense_cents: 400, refund_cents: 100 },
    { month: "2026-01", income_cents: 2000, expense_cents: 800, refund_cents: 0 },
  ];
  expect(aggregateMonthlyByYear(rows).length).toBe(2);
  expect(
    lookupMonthly([{ rows, range: { from: "2025-12-01", to: "2026-01-31" } }], "2026-01")
      ?.income_cents,
  ).toBe(2000);
  expect(
    lookupYear([{ rows, range: { from: "2025-12-01", to: "2026-01-31" } }], "2025"),
  ).toBeNull();
  const ch = periodChange(1200, 1000);
  expect(formatPeriodChange(ch!, false)).toContain("+20.0%");
  expect(formatPeriodChange(ch!, true)).toBe(`${AMOUNT_PRIVACY_MASK} (↑)`);

  const savings = buildSavingsSeries(rows);
  expect(savings[0].net_surplus_cents).toBe(700);
  expect(computeOverallSavings(rows).net_surplus_cents).toBe(1900);
  expect(formatSavingsRate(50, "—", false)).toBe("50.0%");
  expect(formatSavingsRate(50, "—", true)).toBe(AMOUNT_PRIVACY_MASK);

  const curBars = categoryBars(
    [
      { category_id: "c_food", category_name: "餐饮美食", amount_cents: 300 },
      { category_id: "c_coffee", category_name: "咖啡茶饮", amount_cents: 150 },
      { category_id: "c_travel", category_name: "交通出行", amount_cents: 200 },
    ],
    SAMPLE_CATEGORIES,
  );
  expect(curBars[0].id).toBe("c_food");
  expect(curBars[0].value).toBe(450);
  const drill = categoryDrilldownBars(
    [
      { category_id: "c_food", category_name: "餐饮美食", amount_cents: 300 },
      { category_id: "c_coffee", category_name: "咖啡茶饮", amount_cents: 150 },
    ],
    SAMPLE_CATEGORIES,
    "c_food",
    "餐饮美食（直挂）",
  );
  expect(drill.length).toBe(2);
  expect(mergeCategoryBarsWithPrior(curBars, [{ ...curBars[0], value: 100 }])[0].priorValue).toBe(
    100,
  );
  expect(monthTickLabel("2026-03")).toBe("3");
  expect(formatMerchantShare(4.2)).toBe("4.2%");
  expect(formatMerchantShare(42)).toBe("42%");
  expect(
    merchantTableRows(
      [{ merchant_id: "m1", merchant_name: "A", amount_cents: 50, transaction_count: 1 }],
      100,
    )[0].barPct,
  ).toBe(100);
  expect(
    isSankeyNodeDrillable({
      id: "x",
      side: "inflow",
      node_type: "dividend",
      category_id: null,
      label: "分红",
      amount_cents: 100,
      other_count: 0,
    }),
  ).toBe(true);
  expect(
    isSankeyNodeDrillable({
      id: "s",
      side: "outflow",
      node_type: "surplus",
      category_id: null,
      label: "结余",
      amount_cents: 100,
      other_count: 0,
    }),
  ).toBe(false);
  const [negLo, negHi] = niceSignedLinearRange([-500_000, 1_200_000]);
  expect(negLo).toBeLessThanOrEqual(-500_000);
  expect(negHi).toBeGreaterThanOrEqual(1_200_000);
  const zeroIncomeSavings = buildSavingsSeries([
    { month: "2026-04", income_cents: 0, expense_cents: 500, refund_cents: 0 },
  ]);
  expect(zeroIncomeSavings[0].savings_rate_pct).toBeNull();
  expect(niceSymmetricRange([-10000, 20000])[0]).toBeLessThan(0);
  expect(niceRateRange([-15, 60])).toEqual([-20, 100]);

  const axisFnA = axisAmountFormatter(false);
  const axisFnB = axisAmountFormatter(true);
  expect(axisFnA).not.toBe(axisFnB);
  expect(axisRateFormatter(true)(42.5)).toBe(AMOUNT_PRIVACY_MASK);
  expect(barEndLabelFormatter<{ v: number }>((d) => d.v, 1000, true)({ v: 350 })).toBe(
    `${AMOUNT_PRIVACY_MASK} · 35%`,
  );
});

test("ReportsView overview, breakdown, balance sheet, drilldowns, and privacy mask", async () => {
  resetAllState();
  const mock = createMockReportsBackend();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-reports");
  await app.waitFor("id:view-reports");
  await app.waitFor("id:monthly-card");
  await app.waitFor("id:savings-rate-plot");
  await app.waitFor("id:cash-flow-sankey-plot");
  await app.waitFor("id:fixed-vs-variable-plot");

  expect(app.texts("id:reports-monthly-totals").join(" ")).toContain("收入");
  expect(app.texts("id:savings-rate-overall").join(" ")).toContain("%");

  await app.press("id:monthly-granularity-year");
  await app.waitFor("id:monthly-bar-plot");

  await app.press("id:sankey-node-in_div");
  await app.waitFor("id:view-investments");

  await app.press("id:nav-item-reports");
  await app.waitFor("id:fixed-source-row-sub_1");
  await app.press("id:fixed-source-row-sub_1");
  await app.waitFor("id:view-transactions");

  await app.press("id:nav-item-reports");
  await app.waitFor("id:reports-tab-breakdown");
  await app.press("id:reports-tab-breakdown");
  await app.waitFor("id:category-bar-plot");
  await app.waitFor("id:merchant-table");
  await app.waitFor("id:account-flow-table");
  await app.waitFor("id:rhythm-weekday-plot");

  await app.press("id:category-chip-c_food");
  await app.waitFor("id:category-breadcrumb");
  expect(app.texts("id:breadcrumb-current").join(" ")).toContain("餐饮美食");

  await app.press("id:category-chip-c_coffee");
  await app.waitFor("id:view-transactions");

  await app.press("id:nav-item-reports");
  await app.waitFor("id:category-kind-income");
  await app.press("id:category-kind-income");
  await app.waitFor("id:category-chip-c_salary");

  await app.press("id:merchant-topn-10");
  await app.waitFor("id:merchant-sort-amount");
  const merchantBefore1 = app.layout("id:merchant-row-m1")?.y ?? 0;
  const merchantBefore2 = app.layout("id:merchant-row-m2")?.y ?? 0;
  await app.press("id:merchant-sort-amount");
  if (merchantBefore1 !== merchantBefore2) {
    await app.waitUntil(() => {
      const first = app.layout("id:merchant-row-m1")?.y ?? 0;
      const second = app.layout("id:merchant-row-m2")?.y ?? 0;
      return merchantBefore1 < merchantBefore2 ? first > second : first < second;
    });
  }
  await app.press("id:merchant-sort-amount");
  await app.press("id:merchant-row-m1");
  await app.waitFor("id:view-transactions");

  await app.press("id:nav-item-reports");
  await app.waitFor("id:account-flow-row-a2");
  await app.waitFor("id:account-flow-sort-income");
  await app.press("id:account-flow-sort-income");
  await app.waitUntil(() => app.shows("id:account-flow-row-a2"));
  await app.press("id:account-flow-row-a2");
  await app.waitFor("id:view-transactions");

  await app.press("id:nav-item-reports");
  await app.waitFor("id:rhythm-weekday-avg");
  await app.press("id:rhythm-weekday-avg");
  await app.press("id:rhythm-topn-20");
  await app.press("id:top-expense-row-tx_top_1");
  await app.waitFor("id:view-transactions");

  await app.press("id:nav-item-reports");
  await app.waitFor("id:reports-tab-balanceSheet");
  await app.press("id:reports-tab-balanceSheet");
  await app.waitFor("id:balance-sheet-summary");
  await app.waitFor("id:balance-sheet-hidden-holding-note");
  await app.waitFor("id:balance-sheet-unpriced-notice");
  await app.waitFor("id:net-worth-trend-plot");
  await app.waitFor("id:net-worth-trend-missing-price");
  await app.waitFor("id:net-worth-trend-missing-fx");

  await app.press("id:privacy-toggle-btn");
  await app.waitUntil(() => app.texts("id:balance-sheet-net-worth")[0] === AMOUNT_PRIVACY_MASK);
  expect(app.texts("id:net-worth-anchor-value").join(" ")).toBe(AMOUNT_PRIVACY_MASK);

  await app.press("id:reports-tab-overview");
  await app.waitFor("id:reports-monthly-totals");
  expect(app.texts("id:reports-monthly-totals").join(" ")).toContain(AMOUNT_PRIVACY_MASK);
  expect(app.texts("id:savings-rate-overall").join(" ")).toBe(AMOUNT_PRIVACY_MASK);
  expect(app.texts("id:sankey-summary").join(" ")).toContain(AMOUNT_PRIVACY_MASK);

  await app.press("id:reports-tab-breakdown");
  await app.waitFor("id:category-chip-c_salary");
  const chipText = app.texts("id:category-chip-c_salary").join(" ");
  expect(chipText).toContain(AMOUNT_PRIVACY_MASK);
  expect(chipText).toContain("%");
  expect(app.texts("id:merchant-share").join(" ")).toContain("%");
  expect(app.texts("id:merchant-amount").join(" ")).toContain(AMOUNT_PRIVACY_MASK);
  expect(app.texts("id:account-flow-totals").join(" ")).toContain(AMOUNT_PRIVACY_MASK);
});

test("BalanceSheetTab shows error and recovers on retry", async () => {
  resetAllState();
  const mock = createMockReportsBackend({ failBalanceSheetOnce: true });
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-reports");
  await app.waitFor("id:reports-tab-balanceSheet");
  await app.press("id:reports-tab-balanceSheet");
  await app.waitFor("id:balance-sheet-error");
  expect(app.texts("id:balance-sheet-error").join(" ")).toContain("模拟汇率缺失");

  mock.recoverBalanceSheet();
  await app.press("id:balance-sheet-retry");
  await app.waitFor("id:balance-sheet-summary");
  expect(app.texts("id:balance-sheet-net-worth").join(" ")).toContain("¥");
});

test("ReportsView hides shortcut hints and keeps tabs and quick range within narrow viewports", async () => {
  resetAllState();
  const mock = createMockReportsBackend();
  const app = await open("../../App.tsx", {
    locale: "en",
    clock: {},
    platform: "linux",
    width: 360,
    height: 780,
    storage: { locale_setting: JSON.stringify("en") },
    modules: mock.modules,
  });

  await app.waitFor("id:mobile-shell");
  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-item-reports");
  await app.press("id:mobile-nav-item-reports");
  await app.waitFor("id:view-reports");
  await app.waitFor("id:quick-range");
  await app.waitFor("id:reports-tabs");

  expect(app.texts("id:quick-range-preset-month")).toEqual(["This month"]);
  expect(app.texts("id:quick-range-preset-quarter")).toEqual(["This quarter"]);
  expect(app.texts("id:quick-range-preset-year")).toEqual(["This year"]);
  expect(app.texts("id:quick-range-prev")).toEqual(["‹"]);
  expect(app.texts("id:quick-range-next")).toEqual(["›"]);
  expect(app.texts("id:reports-tabs").join(" ")).not.toContain("h / l");

  const phoneQuickRange = app.layout("id:quick-range");
  const phoneTabs = app.layout("id:reports-tabs");
  const phonePresetLast = app.layout("id:quick-range-preset-lastYear");
  expect(phoneQuickRange).not.toBeNull();
  expect(phoneTabs).not.toBeNull();
  expect(phonePresetLast).not.toBeNull();
  expect(phoneQuickRange!.x + phoneQuickRange!.width).toBeLessThanOrEqual(360);
  expect(phoneTabs!.x + phoneTabs!.width).toBeLessThanOrEqual(360);
  expect(phonePresetLast!.x + phonePresetLast!.width).toBeLessThanOrEqual(360);

  await app.setViewport(600, 900);
  await app.waitUntil(() => (app.layout("id:reports-tabs")?.width ?? 0) >= 500);
  const tabletQuickRange = app.layout("id:quick-range");
  const tabletTabs = app.layout("id:reports-tabs");
  expect(tabletQuickRange!.x + tabletQuickRange!.width).toBeLessThanOrEqual(600);
  expect(tabletTabs!.x + tabletTabs!.width).toBeLessThanOrEqual(600);

  await app.setViewport(1200, 760);
  await app.waitFor("id:desktop-shell");
  await app.waitUntil(() => app.texts("id:quick-range-prev").join(" ").includes(","));
  expect(app.texts("id:quick-range-next").join(" ")).toContain(".");
  expect(app.texts("id:quick-range-preset-month").join(" ")).toContain("This month");
  expect(app.texts("id:quick-range-preset-month").join(" ")).not.toBe("This month");
  expect(app.texts("id:reports-tabs").join(" ")).toContain("h / l");
});

test("CashFlowSankeyPanel degrades to horizontal share bars on 360px phone and restores Sankey on 600px tablet", async () => {
  resetAllState();
  const mock = createMockReportsBackend();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 360,
    height: 780,
    modules: mock.modules,
  });

  await app.waitFor("id:mobile-shell");
  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-item-reports");
  await app.press("id:mobile-nav-item-reports");
  await app.waitFor("id:view-reports");
  await app.waitFor("id:cash-flow-sankey-card");

  await app.waitFor("id:sankey-mobile-bars");
  expect(app.shows("id:cash-flow-sankey-plot")).toBe(false);

  const phoneCard = app.layout("id:cash-flow-sankey-card");
  expect(phoneCard).not.toBe(null);
  expect(phoneCard!.x + phoneCard!.width).toBeLessThanOrEqual(360);

  const phoneBars = app.layout("id:sankey-mobile-bars");
  expect(phoneBars).not.toBe(null);
  expect(phoneBars!.x + phoneBars!.width).toBeLessThanOrEqual(phoneCard!.x + phoneCard!.width);

  const salaryRow = app.layout("id:sankey-node-in_salary");
  expect(salaryRow).not.toBe(null);
  expect(salaryRow!.x + salaryRow!.width).toBeLessThanOrEqual(phoneCard!.x + phoneCard!.width);
  const salaryText = app.texts("id:sankey-node-in_salary").join(" ");
  expect(salaryText).toContain("工资薪金");
  expect(salaryText).toContain("¥");
  expect(salaryText).toContain("%");

  const divRow = app.layout("id:sankey-node-in_div");
  expect(divRow).not.toBe(null);
  expect(divRow!.x + divRow!.width).toBeLessThanOrEqual(360);

  const monthlyPlot = app.layout("id:monthly-bar-plot");
  expect(monthlyPlot).not.toBe(null);
  expect(monthlyPlot!.x + monthlyPlot!.width).toBeLessThanOrEqual(360);
  expect(monthlyPlot!.width).toBeGreaterThanOrEqual(245);

  const savingsPlot = app.layout("id:savings-rate-plot");
  expect(savingsPlot).not.toBe(null);
  expect(savingsPlot!.x + savingsPlot!.width).toBeLessThanOrEqual(360);
  expect(savingsPlot!.width).toBeGreaterThanOrEqual(210);

  const fixedPlot = app.layout("id:fixed-vs-variable-plot");
  expect(fixedPlot).not.toBe(null);
  expect(fixedPlot!.x + fixedPlot!.width).toBeLessThanOrEqual(360);
  expect(fixedPlot!.width).toBeGreaterThanOrEqual(245);

  await app.press("id:mobile-privacy-btn");
  await app.waitUntil(() =>
    app.texts("id:sankey-node-in_salary").join(" ").includes(AMOUNT_PRIVACY_MASK),
  );
  await app.press("id:mobile-privacy-btn");
  await app.waitUntil(() => app.texts("id:sankey-node-in_salary").join(" ").includes("¥"));

  await app.setViewport(600, 900);
  await app.waitFor("id:cash-flow-sankey-plot");
  expect(app.shows("id:sankey-mobile-bars")).toBe(false);

  const tabletCard = app.layout("id:cash-flow-sankey-card");
  expect(tabletCard).not.toBe(null);
  expect(tabletCard!.x + tabletCard!.width).toBeLessThanOrEqual(600);
  const tabletPlot = app.layout("id:cash-flow-sankey-plot");
  expect(tabletPlot).not.toBe(null);
  expect(tabletPlot!.x + tabletPlot!.width).toBeLessThanOrEqual(600);
  expect(tabletPlot!.width).toBeGreaterThanOrEqual(380);

  await app.press("id:sankey-node-in_div");
  await app.waitFor("id:view-investments");

  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-item-reports");
  await app.press("id:mobile-nav-item-reports");
  await app.waitFor("id:reports-tab-breakdown");
  await app.press("id:reports-tab-breakdown");
  await app.waitFor("id:category-bar-plot");

  await app.setViewport(360, 780);
  await app.waitUntil(() => {
    const cat = app.layout("id:category-bar-plot");
    return cat !== null && cat.x + cat.width <= 360;
  });
  const catPhone = app.layout("id:category-bar-plot");
  expect(catPhone!.x + catPhone!.width).toBeLessThanOrEqual(360);
  expect(catPhone!.width).toBeGreaterThanOrEqual(220);
  const rhythmPhone = app.layout("id:rhythm-weekday-plot");
  expect(rhythmPhone).not.toBe(null);
  expect(rhythmPhone!.x + rhythmPhone!.width).toBeLessThanOrEqual(360);
  expect(rhythmPhone!.width).toBeGreaterThanOrEqual(245);

  await app.press("id:reports-tab-balanceSheet");
  await app.waitFor("id:net-worth-trend-plot");
  const nwPhone = app.layout("id:net-worth-trend-plot");
  expect(nwPhone).not.toBe(null);
  expect(nwPhone!.x + nwPhone!.width).toBeLessThanOrEqual(360);
  expect(nwPhone!.width).toBeGreaterThanOrEqual(245);
});

test("hand-written report tables adapt cleanly at 360x780 phone and 600x900 tablet portrait without horizontal overflow", async () => {
  resetAllState();
  const mock = createMockReportsBackend();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-reports");
  await app.waitFor("id:fixed-sources-table");

  const assertFitsViewport = (id: string, maxWidth: number) => {
    const box = app.layout(`id:${id}`);
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(maxWidth + 0.5);
    return box!;
  };

  await app.setViewport(360, 780);
  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:fixed-sources-table");

  assertFitsViewport("fixed-sources-table", 360);
  const fixedRowPhone = assertFitsViewport("fixed-source-row-sub_1", 360);
  expect(fixedRowPhone.height).toBeGreaterThanOrEqual(48);
  expect(app.texts("id:fixed-source-name").join(" ")).toContain("云存储订阅");
  expect(app.texts("id:fixed-source-net").join(" ")).toContain("¥");
  expect(app.shows("id:fixed-sources-header")).toBe(false);

  await app.setViewport(600, 900);
  await app.waitFor("id:fixed-sources-header");
  assertFitsViewport("fixed-sources-table", 600);
  assertFitsViewport("fixed-source-row-sub_1", 600);

  await app.press("id:reports-tab-breakdown");
  await app.waitFor("id:merchant-table");
  await app.waitFor("id:account-flow-table");
  await app.waitFor("id:top-expense-table");

  await app.setViewport(360, 780);
  await app.waitFor("id:merchant-table");
  await app.waitFor("id:account-flow-table");
  await app.waitFor("id:top-expense-table");

  assertFitsViewport("merchant-table", 360);
  const merchantRowPhone = assertFitsViewport("merchant-row-m1", 360);
  expect(merchantRowPhone.height).toBeGreaterThanOrEqual(48);
  expect(app.texts("id:merchant-name").join(" ")).toContain("星巴克");
  expect(app.texts("id:merchant-amount").join(" ")).toContain("¥");
  expect(app.shows("id:merchant-table-header")).toBe(false);

  assertFitsViewport("account-flow-table", 360);
  const accountRowPhone = assertFitsViewport("account-flow-row-a1", 360);
  expect(accountRowPhone.height).toBeGreaterThanOrEqual(48);
  expect(app.texts("id:account-flow-name").join(" ")).toContain("招商银行");
  expect(app.texts("id:account-flow-income").join(" ")).toContain("¥");
  expect(app.shows("id:account-flow-table-header")).toBe(false);

  assertFitsViewport("top-expense-table", 360);
  const topRowPhone = assertFitsViewport("top-expense-row-tx_top_1", 360);
  expect(topRowPhone.height).toBeGreaterThanOrEqual(48);
  expect(app.texts("id:top-expense-amount").join(" ")).toContain("¥");
  expect(app.shows("id:top-expense-table-header")).toBe(false);

  await app.press("id:merchant-row-m1");
  await app.waitFor("id:view-transactions");

  await app.press("id:mobile-back-btn");
  await app.waitFor("id:reports-tab-breakdown");

  await app.setViewport(600, 900);
  await app.waitFor("id:merchant-table-header");
  assertFitsViewport("merchant-table", 600);
  assertFitsViewport("merchant-row-m1", 600);
  assertFitsViewport("account-flow-table", 600);
  assertFitsViewport("account-flow-row-a1", 600);
  assertFitsViewport("top-expense-table", 600);
  assertFitsViewport("top-expense-row-tx_top_1", 600);
});

test("CashFlowSankeyPanel transitions cleanly between 5-node and 3-node reports", async () => {
  resetAllState();
  let sankeyMode: "five" | "three" = "five";
  const mock = createMockReportsBackend();
  const baseSankey = mock.modules["ledger-native"]["LedgerReports.cashFlowSankey"];
  mock.modules["ledger-native"]["LedgerReports.cashFlowSankey"] = async () => {
    if (sankeyMode === "five") {
      return baseSankey();
    }
    return {
      inflows: [
        {
          id: "in_salary",
          side: "inflow",
          node_type: "category",
          category_id: "c_salary",
          label: "工资薪金",
          amount_cents: 5_000_000,
          other_count: 0,
        },
      ],
      outflows: [
        {
          id: "out_food",
          side: "outflow",
          node_type: "category",
          category_id: "c_food",
          label: "餐饮美食",
          amount_cents: 5_000_000,
          other_count: 0,
        },
      ],
      pool_total_cents: 5_000_000,
      total_income_cents: 5_000_000,
      total_expense_cents: 5_000_000,
      surplus_cents: 0,
      deficit_cents: 0,
    };
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-reports");
  await app.waitFor("id:cash-flow-sankey-plot");
  await app.waitFor("id:sankey-node-in_div");

  sankeyMode = "three";
  await app.press("id:quick-range-preset-month");
  await app.waitUntil(() => !app.shows("id:sankey-node-in_div"));
  await app.waitFor("id:cash-flow-sankey-plot");
  expect(app.shows("id:sankey-node-in_salary")).toBe(true);
  expect(app.shows("id:sankey-node-out_food")).toBe(true);

  sankeyMode = "five";
  await app.press("id:quick-range-preset-year");
  await app.waitFor("id:sankey-node-in_div");
  await app.waitFor("id:cash-flow-sankey-plot");
});

test("ReportSlotFrame loading overlay does not shift slot height during period change", async () => {
  resetAllState();
  const mock = createMockReportsBackend();
  const origMonthly = mock.modules["ledger-native"]["LedgerReports.monthlySummary"];
  type MonthlyRows = {
    month: string;
    income_cents: number;
    expense_cents: number;
    refund_cents: number;
  }[];
  const pendingResolvers: Array<(value: MonthlyRows) => void> = [];
  let holdNext = false;
  mock.modules["ledger-native"]["LedgerReports.monthlySummary"] = async (
    year: number,
    from?: string,
    to?: string,
  ) => {
    if (holdNext) {
      return await new Promise<MonthlyRows>((resolve) => {
        pendingResolvers.push(resolve);
      });
    }
    return await origMonthly(year, from, to);
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-reports");
  await app.waitFor("id:cash-flow-sankey-plot");
  await app.waitFor("id:report-slot-monthly");
  await app.waitUntil(() => !app.shows("id:report-slot-loading-monthly"));

  const before = app.layout("id:report-slot-monthly");
  expect(before).not.toBeNull();

  holdNext = true;
  await app.press("id:quick-range-preset-month");
  await app.waitUntil(() => pendingResolvers.length > 0);
  await app.waitFor("id:report-slot-loading-monthly");
  const during = app.layout("id:report-slot-monthly");
  expect(during).not.toBeNull();
  expect(during!.height).toBe(before!.height);

  while (pendingResolvers.length > 0) {
    pendingResolvers.shift()!([]);
  }
  await app.waitUntil(() => !app.shows("id:report-slot-loading-monthly"));
});

test("ReportsView and BalanceSheetTab render SWR snapshots immediately on return and refresh in background", async () => {
  resetAllState();
  const mock = createMockReportsBackend();
  const baseNative = mock.modules["ledger-native"];
  const origMonthly = baseNative["LedgerReports.monthlySummary"];
  const origBalanceSheet = baseNative["LedgerReports.balanceSheet"];
  const origNetWorthTrend = baseNative["LedgerReports.netWorthTrend"];

  let blockReloads = false;
  let monthlyReloads = 0;
  let sheetReloads = 0;
  let trendReloads = 0;
  const monthlyResolvers: Array<() => void> = [];
  const sheetResolvers: Array<() => void> = [];
  const trendResolvers: Array<() => void> = [];

  baseNative["LedgerReports.monthlySummary"] = async (year: number, from?: string, to?: string) => {
    if (blockReloads) {
      monthlyReloads += 1;
      await new Promise<void>((resolve) => {
        monthlyResolvers.push(resolve);
      });
      return [
        {
          month: "2026-01",
          income_cents: 8_800_000,
          expense_cents: 1_000_000,
          refund_cents: 0,
        },
      ];
    }
    return await origMonthly(year, from, to);
  };

  baseNative["LedgerReports.balanceSheet"] = async () => {
    if (blockReloads) {
      sheetReloads += 1;
      await new Promise<void>((resolve) => {
        sheetResolvers.push(resolve);
      });
      const base = await origBalanceSheet();
      return { ...base, net_worth_cents: 99_000_000 };
    }
    return await origBalanceSheet();
  };

  baseNative["LedgerReports.netWorthTrend"] = async () => {
    if (blockReloads) {
      trendReloads += 1;
      await new Promise<void>((resolve) => {
        trendResolvers.push(resolve);
      });
    }
    return await origNetWorthTrend();
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-reports");
  await app.waitFor("id:reports-monthly-totals");
  await app.waitUntil(() => app.texts("id:reports-monthly-totals").join(" ").includes("7,5000"));
  await app.waitFor("id:cash-flow-sankey-plot");

  await app.press("id:reports-tab-balanceSheet");
  await app.waitFor("id:balance-sheet-net-worth");
  expect(app.texts("id:balance-sheet-net-worth").join(" ")).toContain("45,0000");
  await app.waitFor("id:net-worth-trend-plot");

  blockReloads = true;
  await app.press("id:reports-tab-overview");
  await app.waitFor("id:reports-monthly-totals");

  await app.press("id:nav-item-transactions");
  await app.waitFor("id:view-transactions");
  await app.press("id:nav-item-reports");
  await app.waitFor("id:reports-monthly-totals");
  expect(app.texts("id:reports-monthly-totals").join(" ")).toContain("7,5000");
  expect(app.shows("id:report-slot-loading-monthly")).toBe(false);
  await app.waitUntil(() => monthlyReloads >= 3);

  while (monthlyResolvers.length > 0) monthlyResolvers.shift()!();
  await app.waitUntil(() => app.texts("id:reports-monthly-totals").join(" ").includes("8,8000"));

  await app.press("id:reports-tab-balanceSheet");
  await app.waitFor("id:balance-sheet-net-worth");
  expect(app.texts("id:balance-sheet-net-worth").join(" ")).toContain("45,0000");
  await app.waitUntil(() => sheetReloads >= 1 && trendReloads >= 1);

  while (sheetResolvers.length > 0) sheetResolvers.shift()!();
  while (trendResolvers.length > 0) trendResolvers.shift()!();
  await app.waitUntil(() => app.texts("id:balance-sheet-net-worth").join(" ").includes("99,0000"));
});

test("switchBook isolates Reports and Balance Sheet snapshots across books", async () => {
  resetAllState();
  const mock = createMockReportsBackend();
  const baseNative = mock.modules["ledger-native"] as Record<string, unknown>;
  const origMonthly = baseNative["LedgerReports.monthlySummary"] as (
    year: number,
    from?: string,
    to?: string,
  ) => Promise<unknown[]>;
  const origBalanceSheet = baseNative["LedgerReports.balanceSheet"] as () => Promise<
    Record<string, unknown>
  >;

  let activeId = "b1";
  let blockBookB = false;
  const bookBMonthlyResolvers: Array<() => void> = [];
  const bookBSheetResolvers: Array<() => void> = [];

  baseNative["LedgerRuntime.restartApp"] = async () => ({ phase: "ready" });
  baseNative["LedgerBook.listBooks"] = async () => ({
    active_id: activeId,
    books: [
      { id: "b1", name: "账本A", dir: "/tmp/b1" },
      { id: "b2", name: "账本B", dir: "/tmp/b2" },
    ],
    mutable: true,
    fallback_reason: null,
  });
  baseNative["LedgerBook.switchBook"] = async (id: string) => {
    activeId = id;
    return { id };
  };
  baseNative["LedgerReports.monthlySummary"] = async (year: number, from?: string, to?: string) => {
    if (activeId === "b2") {
      if (blockBookB) {
        await new Promise<void>((resolve) => {
          bookBMonthlyResolvers.push(resolve);
        });
      }
      return [
        {
          month: "2026-01",
          income_cents: 1_230_000,
          expense_cents: 400_000,
          refund_cents: 0,
        },
      ];
    }
    return await origMonthly(year, from, to);
  };
  baseNative["LedgerReports.balanceSheet"] = async () => {
    const base = await origBalanceSheet();
    if (activeId === "b2") {
      if (blockBookB) {
        await new Promise<void>((resolve) => {
          bookBSheetResolvers.push(resolve);
        });
      }
      return { ...base, net_worth_cents: 12_340_000 };
    }
    return base;
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-reports");
  await app.waitUntil(() => app.texts("id:reports-monthly-totals").join(" ").includes("7,5000"));
  await app.press("id:reports-tab-balanceSheet");
  await app.waitUntil(() => app.texts("id:balance-sheet-net-worth").join(" ").includes("45,0000"));

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");

  blockBookB = true;
  await app.press("id:book-entry");
  await app.waitFor("id:book-row-b2");
  await app.press("text:账本B");
  await app.waitFor("id:book-switch-confirm");
  await app.press("id:book-switch-confirm");
  await app.waitUntil(() => activeId === "b2");
  await app.waitUntil(() => !app.shows("id:book-row-b2"));

  await app.press("id:nav-item-reports");
  await app.waitFor("id:balance-sheet-tab");
  expect(app.texts("id:balance-sheet-net-worth").join(" ")).not.toContain("45,0000");

  await app.press("id:reports-tab-overview");
  await app.waitFor("id:monthly-card");
  expect(app.texts("id:monthly-card").join(" ")).not.toContain("7,5000");

  blockBookB = false;
  while (bookBMonthlyResolvers.length > 0) bookBMonthlyResolvers.shift()!();
  while (bookBSheetResolvers.length > 0) bookBSheetResolvers.shift()!();
  await app.waitUntil(() => app.texts("id:reports-monthly-totals").join(" ").includes("1,2300"));

  await app.press("id:reports-tab-balanceSheet");
  while (bookBSheetResolvers.length > 0) bookBSheetResolvers.shift()!();
  await app.waitUntil(() => app.texts("id:balance-sheet-net-worth").join(" ").includes("12,3400"));
});

test("leaving ready gatePhase clears Reports snapshot on same book before unlock", async () => {
  resetAllState();
  const mock = createMockReportsBackend();
  const baseNative = mock.modules["ledger-native"] as Record<string, unknown>;
  const origMonthly = baseNative["LedgerReports.monthlySummary"] as (
    year: number,
    from?: string,
    to?: string,
  ) => Promise<unknown[]>;
  let bootPhase: "ready" | "locked" = "ready";
  let fileEncrypted = false;
  let blockMonthly = false;
  const monthlyResolvers: Array<() => void> = [];

  baseNative["LedgerRuntime.getBootStatus"] = () => ({ phase: bootPhase, error_code: null });
  baseNative["LedgerRuntime.restartApp"] = async () => {
    bootPhase = "locked";
    return { phase: "locked" };
  };
  baseNative["LedgerEncryption.getEncryptionStatus"] = async () => ({
    locked: bootPhase === "locked",
    file_encrypted: fileEncrypted,
  });
  baseNative["LedgerEncryption.enableEncryption"] = async () => {
    fileEncrypted = true;
  };
  baseNative["LedgerEncryption.unlockEncryption"] = async () => {
    bootPhase = "ready";
    return { relocated: false };
  };
  baseNative["LedgerReports.monthlySummary"] = async (year: number, from?: string, to?: string) => {
    if (blockMonthly) {
      await new Promise<void>((resolve) => {
        monthlyResolvers.push(resolve);
      });
      return [
        {
          month: "2026-01",
          income_cents: 2_100_000,
          expense_cents: 500_000,
          refund_cents: 0,
        },
      ];
    }
    return await origMonthly(year, from, to);
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-reports");
  await app.waitUntil(() => app.texts("id:reports-monthly-totals").join(" ").includes("7,5000"));

  blockMonthly = true;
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

  await app.type("id:unlock-passphrase-input", "Str0ng!Pass#2026");
  await app.press("id:unlock-submit-btn");
  await app.waitFor("id:nav-item-reports");
  await app.press("id:nav-item-reports");
  await app.waitFor("id:monthly-card");
  expect(app.texts("id:monthly-card").join(" ")).not.toContain("7,5000");

  blockMonthly = false;
  while (monthlyResolvers.length > 0) monthlyResolvers.shift()!();
  await app.waitUntil(() => app.texts("id:reports-monthly-totals").join(" ").includes("2,1000"));
});

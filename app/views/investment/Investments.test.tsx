import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import {
  AMOUNT_PRIVACY_MASK,
  amountPrivacyEnabled,
  formatAmount,
  formatPrice,
  formatQuantity,
  formatRate,
} from "../../money";
import { resetOverlays } from "../../overlayRegistry";
import type {
  Account,
  Holding,
  Instrument,
  InvestmentTransactionRow,
  PortfolioValueTrend,
} from "../../types";
import { resetAppStore } from "../../state/appStore";
import { resetBookStore } from "../../state/bookStore";
import { resetCoreDomainState } from "../../state/coreDomain";
import { resetDesktopState } from "../../state/desktop";
import { resetEncryptionGateState } from "../../state/encryptionGate";
import { resetFeatureToggles } from "../../state/featureToggles";
import { resetReferenceStore } from "../../state/referenceStore";
import { resetRouter } from "../../state/router";
import { resetSidebarOrder } from "../../state/sidebarOrder";
import { resetStorageCache } from "../../state/storage";
import { clearAllToasts } from "../../state/toast";
import {
  filterHoldings,
  formatInstrumentSyncMessage,
  holdingUnitCostPrice,
  holdingUnrealizedPnlRate,
  resetInvestmentsSession,
  sortHoldings,
  summarizeFilteredHoldings,
  toPortfolioRow,
  toTrendChartPoints,
  trendEmptyHint,
  validateFundCode,
} from "./investmentHelpers";

function resetAllState() {
  amountPrivacyEnabled.set(false);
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
  resetCoreDomainState();
  resetInvestmentsSession();
  clearAllToasts();
  setLocale("zh-Hans");
}

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: overrides.id ?? "inv1",
    name: overrides.name ?? "证券账户",
    type: overrides.type ?? "investment",
    currency_code: overrides.currency_code ?? "CNY",
    initial_balance_cents: overrides.initial_balance_cents ?? 0,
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
  };
}

function createInvestmentMock(opts?: {
  trendOverride?: PortfolioValueTrend;
  ledgerTotalOverride?: number;
}) {
  let idSeq = 200;
  const accounts: Account[] = [
    makeAccount({ id: "inv1", name: "招商证券", type: "investment" }),
    makeAccount({ id: "bank1", name: "招行储蓄", type: "bank" }),
  ];

  const instruments: Instrument[] = [
    {
      id: "i1",
      symbol: "600519",
      type: "stock",
      name: "贵州茅台",
      currency_code: "CNY",
      market: "sh",
      created_at: "2026-01-01T00:00:00Z",
      source: "eastmoney",
      price_cents: 15000000,
      invested: true,
      price_channel: "quote",
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
      is_deleted: false,
    },
    {
      id: "i2",
      symbol: "110011",
      type: "fund",
      name: "易方达中小盘",
      currency_code: "CNY",
      market: "unknown",
      created_at: "2026-01-01T00:00:00Z",
      source: "eastmoney",
      price_cents: 45000,
      invested: true,
      price_channel: "fund_nav",
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
      is_deleted: false,
    },
    {
      id: "i3",
      symbol: "MYBOND",
      type: "bond",
      name: "私募债券A",
      currency_code: "CNY",
      market: "unknown",
      created_at: "2026-01-01T00:00:00Z",
      source: "manual",
      price_cents: null,
      invested: true,
      price_channel: "manual",
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
      is_deleted: false,
    },
  ];

  const holdings: Holding[] = [
    {
      id: "h1",
      account_id: "inv1",
      instrument_id: "i1",
      quantity: 100,
      cost_basis_cents: 14000000,
      cost_currency_code: "CNY",
      latest_price_cents: 15000000,
      latest_price_currency_code: "CNY",
      latest_nav_date: "2026-12-20",
      market_value_cents: 15000000,
      unrealized_pnl_cents: 1000000,
      native_market_value_cents: 15000000,
      native_unrealized_pnl_cents: 1000000,
      updated_at: "2026-12-20T00:00:00Z",
    },
    {
      id: "h2",
      account_id: "inv1",
      instrument_id: "i3",
      quantity: 50,
      cost_basis_cents: 500000,
      cost_currency_code: "CNY",
      latest_price_cents: null,
      latest_price_currency_code: null,
      latest_nav_date: null,
      market_value_cents: null,
      unrealized_pnl_cents: null,
      native_market_value_cents: null,
      native_unrealized_pnl_cents: null,
      updated_at: "2026-12-20T00:00:00Z",
    },
  ];

  const ledgerRows: InvestmentTransactionRow[] = [
    {
      id: "itx-buy",
      date: "2026-12-10",
      kind: "buy",
      amount_cents: 1500000,
      account_id: "inv1",
      funding_account_id: null,
      instrument_id: "i1",
      symbol: "600519",
      instrument_name: "贵州茅台",
      instrument_type: "stock",
      trade: { quantity: 10, price_cents: 15000000, fee_cents: 500 },
      convert: null,
      split: null,
      note: "加仓",
      currency_code: "CNY",
      amount_native_cents: 1500000,
      source_order_no: null,
    },
    {
      id: "itx-convert",
      date: "2026-12-11",
      kind: "convert",
      amount_cents: 0,
      account_id: "inv1",
      funding_account_id: null,
      instrument_id: "i2",
      symbol: "110011",
      instrument_name: "易方达中小盘",
      instrument_type: "fund",
      trade: null,
      convert: {
        quantity: 100,
        to_instrument_id: "i1",
        to_symbol: "600519",
        to_quantity: 2,
        out_amount_cents: 45000,
        in_amount_cents: 44800,
      },
      split: null,
      note: "基金转换",
      currency_code: "CNY",
      amount_native_cents: 0,
      source_order_no: null,
    },
    {
      id: "itx-split",
      date: "2026-12-12",
      kind: "split",
      amount_cents: 0,
      account_id: "inv1",
      funding_account_id: null,
      instrument_id: "i1",
      symbol: "600519",
      instrument_name: "贵州茅台",
      instrument_type: "stock",
      trade: null,
      convert: null,
      split: { delta_quantity: 50 },
      note: "送转股",
      currency_code: "CNY",
      amount_native_cents: 0,
      source_order_no: null,
    },
    {
      id: "itx-div",
      date: "2026-12-15",
      kind: "dividend",
      amount_cents: 25000,
      account_id: "inv1",
      funding_account_id: null,
      instrument_id: "i1",
      symbol: "600519",
      instrument_name: "贵州茅台",
      instrument_type: "stock",
      trade: null,
      convert: null,
      split: null,
      note: "现金分红",
      currency_code: "CNY",
      amount_native_cents: 25000,
      source_order_no: null,
    },
  ];

  const createdTrades: Record<string, unknown>[] = [];
  const manualPrices: Record<string, unknown>[] = [];
  const ledgerFilters: Record<string, unknown>[] = [];

  const modules = {
    "ledger-native": {
      "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.latestEventSeq": () => 0,
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.prepareExit": async () => {},
      "LedgerRuntime.logFrontendError": () => {},
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
      "LedgerScheduled.setAutoExecutionEnabled": () => {},
      "LedgerBook.listBooks": async () => ({
        books: [{ id: "b1", name: "主账本", dir: "/tmp/b1" }],
        active_id: "b1",
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
        { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
      ],
      "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
      "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      "LedgerInsurer.listInsurers": async () => [],
      "LedgerCategories.listCategories": async () => [],
      "LedgerMerchants.listMerchants": async () => [],
      "LedgerAccounts.listAccounts": async () => [...accounts],
      "LedgerInvestment.instrumentPriceStaleness": async () => ({
        stale_count: 1,
        threshold_days: 7,
      }),
      "LedgerInvestment.investmentOverview": async () => ({
        native_currency: "CNY",
        investable_assets_cents: 20000000,
        investment_cash_cents: 5000000,
        holdings_market_value_cents: 15000000,
        total_market_value_cents: 15000000,
        unrealized_pnl_cents: 1000000,
        cumulative_pnl_cents: 1500000,
        missing_price_holding_count: 1,
        has_investment_account: true,
      }),
      "LedgerInvestment.portfolioValueTrend": async () =>
        opts?.trendOverride ?? {
          currency_code: "CNY",
          points: [
            { date: "2026-10-05", market_value_cents: 13000000 },
            { date: "2026-11-02", market_value_cents: 14200000 },
            { date: "2026-12-07", market_value_cents: 15000000 },
          ],
        },
      "LedgerInvestment.listHoldings": async () => [...holdings],
      "LedgerInvestment.cumulativePnlNativeTotal": async () => ({
        total_cents: 1500000,
        native_currency: "CNY",
      }),
      "LedgerInvestment.realizedPnlSummary": async () => ({
        by_year: [
          {
            year: "2026",
            native_currency: "CNY",
            realized_pnl_cents: 500000,
            dividend_cents: 25000,
            realized_gain_cents: 525000,
          },
        ],
        by_account: [
          {
            account_id: "inv1",
            account_name: "招商证券",
            native_currency: "CNY",
            realized_pnl_cents: 500000,
            dividend_cents: 25000,
            realized_gain_cents: 525000,
          },
        ],
      }),
      "LedgerInvestment.moneyWeightedReturnSummary": async () => ({
        by_instrument: [
          {
            account_id: "inv1",
            instrument_id: "i1",
            currency_code: "CNY",
            basis: "annualized",
            rate: 0.1234,
          },
        ],
        by_account: [
          {
            account_id: "inv1",
            account_name: "招商证券",
            currency_code: "CNY",
            basis: "cumulative",
            rate: 0.085,
          },
        ],
        total: [
          {
            currency_code: "CNY",
            basis: "annualized",
            rate: 0.112,
          },
        ],
      }),
      "LedgerInvestment.listInstruments": async (filter?: Record<string, unknown>) => {
        let list = instruments.filter((i) => !i.is_deleted);
        if (filter?.only_invested) list = list.filter((i) => i.invested);
        if (typeof filter?.market === "string") {
          list = list.filter((i) => i.market === filter.market);
        }
        if (typeof filter?.search === "string" && filter.search.trim()) {
          const q = filter.search.trim().toLowerCase();
          list = list.filter(
            (i) => i.symbol.toLowerCase().includes(q) || (i.name ?? "").toLowerCase().includes(q),
          );
        }
        return { items: list, total: list.length };
      },
      "LedgerInvestment.addInstrumentByCode": async (market: string, code: string) => {
        if (code === "NOTFOUND") {
          const err = new Error("未找到标的") as Error & { code?: string };
          err.code = "sync.stock-not-found";
          throw err;
        }
        const id = `i${++idSeq}`;
        instruments.push({
          id,
          symbol: code,
          type: "stock",
          name: `股票${code}`,
          currency_code: "CNY",
          market: market as Instrument["market"],
          created_at: "2026-12-20T00:00:00Z",
          source: "eastmoney",
          price_cents: 120000,
          invested: false,
          price_channel: "quote",
          version: 1,
          device_id: "dev1",
          updated_at: "2026-12-20T00:00:00Z",
          is_deleted: false,
        });
        return {
          instrument_id: id,
          symbol: code,
          name: `股票${code}`,
          type: "stock",
          market,
          currency_code: "CNY",
          price_cents: 120000,
          price_date: "2026-12-20",
          price_written: true,
        };
      },
      "LedgerInvestment.addFundByCode": async (code: string) => ({
        instrument_id: `i${++idSeq}`,
        symbol: code,
        name: `基金${code}`,
        fund_class: "混合型",
        nav_cents: 12345,
        nav_date: "2026-12-20",
        price_written: true,
      }),
      "LedgerInvestment.createInstrument": async (input: Record<string, unknown>) => {
        const id = `i${++idSeq}`;
        instruments.push({
          id,
          symbol: String(input.symbol),
          type: input.type as Instrument["type"],
          name: String(input.name ?? ""),
          currency_code: String(input.currency_code ?? "CNY"),
          market: "unknown",
          created_at: "2026-12-20T00:00:00Z",
          source: "manual",
          price_cents: null,
          invested: false,
          price_channel: "manual",
          version: 1,
          device_id: "dev1",
          updated_at: "2026-12-20T00:00:00Z",
          is_deleted: false,
        });
        return id;
      },
      "LedgerInvestment.updateInstrumentManual": async (
        id: string,
        name: string,
        market: string,
      ) => {
        const inst = instruments.find((i) => i.id === id);
        if (inst) {
          inst.name = name;
          inst.market = market as Instrument["market"];
        }
      },
      "LedgerInvestment.deleteInstrument": async (id: string) => {
        const inst = instruments.find((i) => i.id === id);
        if (inst) inst.is_deleted = true;
      },
      "LedgerInvestment.recordManualPrice": async (input: Record<string, unknown>) => {
        manualPrices.push(input);
        const inst = instruments.find((i) => i.id === input.instrument_id);
        if (inst) inst.price_cents = Number(input.price_cents);
        return { history_written: true, current_price_written: true };
      },
      "LedgerInvestment.listInvestmentTransactions": async (filter?: Record<string, unknown>) => {
        ledgerFilters.push({ ...filter });
        let list = [...ledgerRows];
        if (Array.isArray(filter?.kinds) && filter.kinds.length > 0) {
          list = list.filter((r) => (filter.kinds as string[]).includes(r.kind));
        }
        if (typeof filter?.from === "string") {
          list = list.filter((r) => r.date >= (filter.from as string));
        }
        if (typeof filter?.to === "string") {
          list = list.filter((r) => r.date <= (filter.to as string));
        }
        return { items: list, total: opts?.ledgerTotalOverride ?? list.length };
      },
      "LedgerInvestment.getTransactionTrade": async () => ({
        instrument_id: "i1",
        symbol: "600519",
        instrument_name: "贵州茅台",
        instrument_type: "stock",
        quantity: 10,
        price_cents: 15000000,
        fee_cents: 500,
      }),
      "LedgerInvestment.getTransactionConvert": async () => ({
        out_instrument_id: "i2",
        out_symbol: "110011",
        out_instrument_name: "易方达中小盘",
        out_quantity: 100,
        out_amount_cents: 45000,
        in_instrument_id: "i1",
        in_symbol: "600519",
        in_instrument_name: "贵州茅台",
        in_quantity: 2,
        in_amount_cents: 44800,
        fee_cents: 200,
        carried_cost_cents: 44800,
        currency_code: "CNY",
      }),
      "LedgerInvestment.getTransactionSplit": async () => ({
        instrument_id: "i1",
        symbol: "600519",
        instrument_name: "贵州茅台",
        quantity: 50,
      }),
      "LedgerTransactions.createTransaction": async (input: Record<string, unknown>) => {
        createdTrades.push(input);
        return `itx-${++idSeq}`;
      },
      "LedgerTransactions.updateTransaction": async (
        id: string,
        input: Record<string, unknown>,
      ) => {
        const row = ledgerRows.find((r) => r.id === id);
        if (row && typeof input.note !== "undefined") {
          row.note = (input.note as string | null) ?? null;
        }
      },
      "LedgerTransactions.deleteTransaction": async (id: string) => {
        const idx = ledgerRows.findIndex((r) => r.id === id);
        if (idx >= 0) ledgerRows.splice(idx, 1);
      },
      "LedgerSync.syncInstrumentInfo": async () => ({ synced: 1 }),
    },
  };

  return { modules, instruments, createdTrades, manualPrices, ledgerRows, ledgerFilters };
}

test("investment formatting and helpers match money/privacy/trend semantics", () => {
  resetAllState();
  expect(formatRate(0.1)).toBe("+10.00%");
  expect(formatRate(-0.05)).toBe("-5.00%");
  expect(formatRate(0)).toBe("0.00%");
  expect(formatPrice(123450, { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 })).toBe(
    "¥12.345",
  );
  expect(formatQuantity(12.34)).toBe("12.34");
  amountPrivacyEnabled.set(true);
  expect(formatRate(0.1)).toBe(AMOUNT_PRIVACY_MASK);
  expect(formatAmount(1000)).toBe(AMOUNT_PRIVACY_MASK);
  expect(formatPrice(123450)).toBe(AMOUNT_PRIVACY_MASK);
  expect(formatQuantity(10)).toBe(AMOUNT_PRIVACY_MASK);
  amountPrivacyEnabled.set(false);

  expect(validateFundCode("110011")).toBe(true);
  expect(validateFundCode("1100")).toBe(false);
  expect(trendEmptyHint({ state: "running", done: 2, total: 5 })).toContain("2/5");
  expect(trendEmptyHint({ state: "retry_pending" }).length).toBeGreaterThan(0);
  expect(trendEmptyHint({ state: "no_data" }).length).toBeGreaterThan(0);
  expect(toTrendChartPoints([]).length).toBe(0);

  const row = toPortfolioRow(
    {
      id: "h1",
      account_id: "a1",
      instrument_id: "i1",
      quantity: 10,
      cost_basis_cents: 1000,
      cost_currency_code: "CNY",
      latest_price_cents: 12000,
      latest_price_currency_code: "CNY",
      latest_nav_date: "2026-12-01",
      market_value_cents: 1200,
      unrealized_pnl_cents: 200,
      native_market_value_cents: 1200,
      native_unrealized_pnl_cents: 200,
      updated_at: "2026-12-01",
    },
    new Map([["i1", { symbol: "600519", name: "茅台", price_channel: "quote", type: "stock" }]]),
    new Map([["a1", { name: "证券", currency_code: "CNY" }]]),
  );
  expect(filterHoldings([row], { search: "MT", accountId: null }).length).toBe(1);
  expect(sortHoldings([row], { columnKey: "market_value", order: "descend" }).length).toBe(1);
});

test("InvestmentsView covers overview, trend backfill, PnL/XIRR, holdings, ledger details, and instruments", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.waitFor("id:view-investments");
  await app.waitFor("id:price-staleness-alert");
  await app.waitFor("id:overview-investable-assets-value");
  await app.waitFor("id:trend-chart-summary");

  await app.press("id:investments-tab-pnl");
  await app.waitFor("id:realized-pnl-panel");
  await app.waitFor("id:pnl-year-table");
  await app.waitFor("id:pnl-account-table");
  await app.waitFor("id:mwr-table");
  expect(app.texts("id:mwr-account-inv1")[0]).toContain("+8.50%*");

  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-data-table");
  await app.press("id:missing-price-quote-inv1-i3");
  await app.waitFor("id:manual-price-dialog");
  await app.type("id:manual-quote-price", "101.25");
  await app.press("id:submit-manual-quote");
  await app.waitUntil(() => !app.shows("id:manual-price-dialog"));
  expect(mock.manualPrices.length).toBe(1);

  await app.press("id:investments-tab-ledger");
  await app.waitFor("id:investment-ledger-table");
  const ledgerUnitBox = app.layout("id:ledger-unit-month")!;
  const ledgerKindBox = app.layout("id:ledger-kind-buy")!;
  const ledgerAcctBox = app.layout("id:ledger-account-filter")!;
  const ledgerClearBox = app.layout("id:ledger-clear-filters")!;
  const ledgerCreateBox = app.layout("id:ledger-create-buy")!;
  for (const box of [ledgerKindBox, ledgerAcctBox, ledgerClearBox, ledgerCreateBox]) {
    expect(Math.abs(box.y - ledgerUnitBox.y)).toBeLessThanOrEqual(6);
  }
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return last?.page_size === 100 && last?.page === 1;
  });
  expect(app.shows("id:ledger-unit-month")).toBe(true);
  expect(app.shows("id:ledger-unit-quarter")).toBe(true);
  expect(app.shows("id:ledger-unit-year")).toBe(true);
  expect(app.shows("id:ledger-period-input")).toBe(true);
  expect(app.shows("id:ledger-period-clear")).toBe(false);
  expect(app.shows("id:ledger-prev-page")).toBe(true);
  expect(app.shows("id:ledger-next-page")).toBe(true);
  expect(app.shows("id:ledger-page-indicator")).toBe(true);
  expect(app.shows("id:ledger-page-size-20")).toBe(true);
  expect(app.shows("id:ledger-page-size-50")).toBe(true);
  expect(app.shows("id:ledger-page-size-100")).toBe(true);

  if (app.shows("id:toast-success")) {
    await app.press("id:toast-dismiss-toast-1");
    await app.waitUntil(() => !app.shows("id:toast-success"));
  }
  await app.press("id:ledger-page-size-50");
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return last?.page_size === 50 && last?.page === 1;
  });
  await app.press("id:ledger-page-size-20");
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return last?.page_size === 20 && last?.page === 1;
  });

  await app.press("id:ledger-unit-year");
  await app.waitFor("id:ledger-period-clear");
  expect(app.texts("id:ledger-period-clear")[0]).toBe("全部Esc");
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return (
      typeof last?.from === "string" &&
      /^\d{4}-01-01$/.test(last.from) &&
      last.to === `${last.from.slice(0, 4)}-12-31`
    );
  });

  await app.press("id:ledger-unit-quarter");
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return typeof last?.from === "string" && /^\d{4}-(01|04|07|10)-01$/.test(last.from);
  });

  await app.press("id:ledger-unit-month");
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return typeof last?.from === "string" && /^\d{4}-\d{2}-01$/.test(last.from);
  });

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:ledger-period-clear"));
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return last?.from === undefined && last?.to === undefined;
  });

  await app.press("id:ledger-row-more-itx-convert");
  await app.waitFor("id:ledger-context-menu");
  await app.press("id:ledger-menu-detail");
  await app.waitFor("id:convert-detail-body");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-detail-dialog"));

  await app.press("id:ledger-row-more-itx-split");
  await app.waitFor("id:ledger-context-menu");
  await app.press("id:ledger-menu-detail");
  await app.waitFor("id:split-detail-body");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-detail-dialog"));

  await app.press("id:ledger-row-more-itx-div");
  await app.waitFor("id:ledger-context-menu");
  await app.press("id:ledger-menu-detail");
  await app.waitFor("id:dividend-detail-body");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-detail-dialog"));

  await app.press("id:ledger-row-more-itx-buy");
  await app.waitFor("id:ledger-context-menu");
  await app.press("id:ledger-menu-detail");
  await app.waitFor("id:trade-detail-body");
  expect(app.texts("id:trade-detail-body")[0]).toContain("10");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-detail-dialog"));

  await app.press("id:ledger-create-buy");
  await app.waitFor("id:investment-trade-dialog");
  await app.press("id:trade-instrument");
  await app.type("id:trade-instrument", "600519");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.type("id:trade-quantity", "5");
  await app.type("id:trade-price", "1500");
  await app.press("id:trade-submit-btn");
  await app.waitUntil(() => !app.shows("id:investment-trade-dialog"));
  expect(mock.createdTrades.length).toBe(1);
  expect(mock.createdTrades[0]?.kind).toBe("buy");

  await app.press("id:ledger-create-sell");
  await app.waitFor("id:investment-trade-dialog");
  await app.press("id:trade-instrument");
  await app.type("id:trade-instrument", "600519");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.type("id:trade-quantity", "2");
  await app.type("id:trade-price", "1550");
  await app.press("id:trade-submit-btn");
  await app.waitUntil(() => !app.shows("id:investment-trade-dialog"));
  expect(mock.createdTrades.length).toBe(2);
  expect(mock.createdTrades[1]?.kind).toBe("sell");

  await app.press("id:ledger-row-more-itx-buy");
  await app.waitFor("id:ledger-context-menu");
  await app.press("id:ledger-menu-edit");
  await app.waitFor("id:investment-trade-dialog");
  await app.clear("id:trade-note");
  await app.type("id:trade-note", "已编辑买入");
  await app.press("id:trade-submit-btn");
  await app.waitUntil(() => !app.shows("id:investment-trade-dialog"));
  expect(mock.ledgerRows.find((r) => r.id === "itx-buy")?.note).toBe("已编辑买入");

  await app.press("id:ledger-row-more-itx-div");
  await app.waitFor("id:ledger-context-menu");
  await app.press("id:ledger-menu-delete");
  await app.waitFor("id:ledger-delete-dialog");
  await app.press("id:ledger-delete-confirm");
  await app.waitUntil(() => !mock.ledgerRows.some((r) => r.id === "itx-div"));

  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-manage-instruments");
  await app.press("id:holdings-manage-instruments");
  await app.waitFor("id:instruments-manager-modal");
  await app.waitFor("id:instruments-data-table");
  await app.press("id:edit-instrument-MYBOND");
  await app.waitFor("id:edit-instrument-dialog");
  await app.clear("id:edit-instrument-name");
  await app.type("id:edit-instrument-name", "私募债券B");
  await app.press("id:submit-edit-instrument");
  await app.waitUntil(() => !app.shows("id:edit-instrument-dialog"));
  expect(mock.instruments.find((i) => i.id === "i3")?.name).toBe("私募债券B");

  await app.press("id:delete-instrument-MYBOND");
  await app.waitFor("id:delete-instrument-dialog");
  await app.press("id:confirm-delete-instrument");
  await app.waitUntil(() => mock.instruments.find((i) => i.id === "i3")?.is_deleted === true);

  await app.press("id:add-instrument");
  await app.waitFor("id:add-instrument-dialog");
  await app.press("id:add-instrument-market");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.type("id:add-instrument-code", "600036");
  await app.press("id:submit-add-instrument");
  await app.waitUntil(() => !app.shows("id:add-instrument-dialog"));
  expect(mock.instruments.some((i) => i.symbol === "600036")).toBe(true);
});

test("PortfolioTrendPanel displays 3-state backfill empty hint and InvestmentLedgerTab paginates", async () => {
  resetAllState();
  const mock = createInvestmentMock({
    ledgerTotalOverride: 250,
    trendOverride: {
      currency_code: "CNY",
      points: [],
      backfill: { state: "running", done: 3, total: 10 },
    },
  });
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.waitFor("id:trend-empty-backfill");
  expect(app.texts("id:trend-empty-backfill")[0]).toContain("3/10");

  await app.press("id:investments-tab-ledger");
  await app.waitFor("id:investment-ledger-table");
  const ledgerUnitBox = app.layout("id:ledger-unit-month")!;
  const ledgerKindBox = app.layout("id:ledger-kind-buy")!;
  const ledgerAcctBox = app.layout("id:ledger-account-filter")!;
  const ledgerClearBox = app.layout("id:ledger-clear-filters")!;
  const ledgerCreateBox = app.layout("id:ledger-create-buy")!;
  for (const box of [ledgerKindBox, ledgerAcctBox, ledgerClearBox, ledgerCreateBox]) {
    expect(Math.abs(box.y - ledgerUnitBox.y)).toBeLessThanOrEqual(6);
  }
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return last?.page_size === 100 && last?.page === 1;
  });
  await app.waitUntil(() => app.texts("id:ledger-page-indicator")[0] === "第 1 / 3 页");
  await app.keyboard.press("]");
  await app.waitUntil(() => app.texts("id:ledger-page-indicator")[0] === "第 2 / 3 页");
  await app.keyboard.press("[");
  await app.waitUntil(() => app.texts("id:ledger-page-indicator")[0] === "第 1 / 3 页");
  await app.press("id:ledger-page-size-50");
  await app.waitUntil(() => app.texts("id:ledger-page-indicator")[0] === "第 1 / 5 页");

  await app.keyboard.press("b");
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return Array.isArray(last?.kinds) && last.kinds.length === 1 && last.kinds[0] === "buy";
  });
  await app.keyboard.press("escape");
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return last?.kinds === undefined;
  });
  await app.keyboard.press("a");
  await app.waitFor("id:investment-trade-dialog");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-trade-dialog"));
  await app.keyboard.press("shift+a");
  await app.waitFor("id:investment-trade-dialog");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-trade-dialog"));

  await app.press("id:nav-item-dashboard");
  await app.waitFor("id:dashboard-view");
});

test("RealizedPnlPanel dual cards stack at 360x780, fit at 600x900, and sit side-by-side at 1200x760", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.press("id:investments-tab-pnl");
  await app.waitFor("id:pnl-by-year-card");
  await app.waitFor("id:pnl-by-account-card");

  const yearDesktop = app.layout("id:pnl-by-year-card")!;
  const accountDesktop = app.layout("id:pnl-by-account-card")!;
  expect(Math.abs(yearDesktop.y - accountDesktop.y)).toBeLessThanOrEqual(2);
  expect(accountDesktop.x).toBeGreaterThan(yearDesktop.x + yearDesktop.width - 1);

  await app.setViewport(360, 780);
  await app.waitFor("id:mobile-shell");
  await app.waitUntil(() => {
    const yBox = app.layout("id:pnl-by-year-card");
    return Boolean(yBox && yBox.width <= 337);
  });
  const yearPhone = app.layout("id:pnl-by-year-card")!;
  const accountPhone = app.layout("id:pnl-by-account-card")!;
  expect(yearPhone.x).toBeGreaterThanOrEqual(0);
  expect(yearPhone.x + yearPhone.width).toBeLessThanOrEqual(360.5);
  expect(accountPhone.x).toBeGreaterThanOrEqual(0);
  expect(accountPhone.x + accountPhone.width).toBeLessThanOrEqual(360.5);
  expect(accountPhone.y).toBeGreaterThanOrEqual(yearPhone.y + yearPhone.height - 1);

  await app.setViewport(600, 900);
  await app.waitUntil(() => {
    const yBox = app.layout("id:pnl-by-year-card");
    return Boolean(yBox && yBox.width > 360);
  });
  const yearTablet = app.layout("id:pnl-by-year-card")!;
  const accountTablet = app.layout("id:pnl-by-account-card")!;
  expect(yearTablet.x + yearTablet.width).toBeLessThanOrEqual(600.5);
  expect(accountTablet.x + accountTablet.width).toBeLessThanOrEqual(600.5);
});

test("InvestmentLedgerTab uses mobile list at 360x780 and horizontal table at 600x900 on touch", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 1200,
    height: 760,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.press("id:investments-tab-ledger");
  await app.waitFor("id:investment-ledger-table");

  await app.setViewport(360, 780);
  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:ledger-mobile-list");
  expect(app.shows("id:investment-ledger-table")).toBe(false);

  for (const id of [
    "ledger-create-buy",
    "ledger-create-sell",
    "ledger-account-filter",
    "ledger-clear-filters",
    "ledger-mobile-list",
    "ledger-prev-page",
    "ledger-next-page",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }

  await app.press("id:ledger-row-itx-buy");
  await app.waitFor("id:ledger-detail-panel-itx-buy");
  expect(app.shows("id:ledger-edit-itx-buy")).toBe(true);
  expect(app.shows("id:ledger-delete-itx-buy")).toBe(true);
  await app.press("id:ledger-detail-itx-buy");
  await app.waitFor("id:trade-detail-body");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-detail-dialog"));

  await app.setViewport(600, 900);
  await app.waitUntil(() => {
    const box = app.layout("id:investment-ledger-table-scroll");
    return Boolean(box && box.width > 500);
  });
  const tabletScroll = app.layout("id:investment-ledger-table-scroll")!;
  expect(tabletScroll.x).toBeGreaterThanOrEqual(0);
  expect(tabletScroll.x + tabletScroll.width).toBeLessThanOrEqual(600.5);
  const tabletTable = app.layout("id:investment-ledger-table")!;
  expect(tabletTable.width).toBeGreaterThan(tabletScroll.width);

  await app.waitUntil(() => {
    const dateCol = app.layout("id:investment-ledger-table >> text:日期");
    return Boolean(dateCol && !dateCol.clipped && dateCol.x >= 0);
  });
  await app.drag("id:investment-ledger-table-scroll", { x: -450, y: 0 });
  await app.waitUntil(() => {
    const more = app.layout("id:ledger-row-more-itx-buy");
    return Boolean(more && !more.clipped && more.x + more.width <= 600.5);
  });
});

test("HoldingsOverview renders mobile list without horizontal overflow at 360x780 and expands detail", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:mobile-shell");
  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-item-investments");
  await app.press("id:mobile-nav-item-investments");
  await app.waitFor("id:view-investments");
  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-mobile-list");

  expect(app.shows("id:holdings-data-table")).toBe(false);

  for (const id of [
    "holdings-search",
    "holdings-account-filter",
    "holdings-clear-filters",
    "holdings-mobile-list",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }
  expect(app.shows("id:total-market-value")).toBe(false);
  expect(app.shows("id:total-unrealized-pnl")).toBe(false);
  expect(app.shows("id:total-cumulative-pnl")).toBe(false);

  await app.press("id:holding-row-h1");
  await app.waitFor("id:holding-detail-h1");
  expect(app.shows("id:holding-detail-ledger-h1")).toBe(true);

  await app.press("id:holding-detail-ledger-h1");
  await app.waitFor("id:ledger-mobile-list");
});

test("InstrumentBrowser renders mobile list without horizontal overflow at 360x780 and expands actions", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:mobile-shell");
  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-item-investments");
  await app.press("id:mobile-nav-item-investments");
  await app.waitFor("id:view-investments");
  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-manage-instruments");
  expect(app.shows("id:holdings-add-instrument")).toBe(false);
  for (const id of [
    "holdings-guide-btn",
    "holdings-manage-instruments",
    "holdings-sync-instrument-info",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }
  await app.press("id:holdings-manage-instruments");
  await app.waitFor("id:instruments-manager-modal");
  await app.waitFor("id:instruments-mobile-list");

  expect(app.shows("id:instruments-data-table")).toBe(false);

  for (const id of [
    "instruments-search",
    "instruments-market-filter",
    "instruments-type-filter",
    "only-invested-switch",
    "instruments-clear-filters",
    "add-instrument",
    "sync-instrument-info",
    "instruments-mobile-list",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }

  await app.press("id:instrument-row-MYBOND");
  await app.waitFor("id:instrument-detail-MYBOND");
  expect(app.shows("id:quote-MYBOND")).toBe(true);
  expect(app.shows("id:edit-instrument-MYBOND")).toBe(true);
  expect(app.shows("id:delete-instrument-MYBOND")).toBe(true);
});

test("HoldingsOverview renders table before moneyWeightedReturnSummary resolves and backfills MWR", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  let resolveMwr!: (value: unknown) => void;
  const mwrDeferred = new Promise((resolve) => {
    resolveMwr = resolve;
  });
  const modules = {
    ...mock.modules,
    "ledger-native": {
      ...(mock.modules as Record<string, Record<string, unknown>>)["ledger-native"],
      "LedgerInvestment.moneyWeightedReturnSummary": () => mwrDeferred,
    },
  };
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 1280,
    height: 800,
    colorScheme: "light",
    modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.waitFor("id:view-investments");
  await app.press("id:investments-tab-holdings");

  await app.waitFor("id:holdings-data-table");
  await app.waitFor("id:holding-link-i1");

  resolveMwr({
    by_instrument: [
      {
        account_id: "inv1",
        instrument_id: "i1",
        currency_code: "CNY",
        basis: "annualized",
        rate: 0.1234,
      },
    ],
    by_account: [],
    total: [],
  });

  await app.waitFor("id:holdings-data-table >> text:+12.34%");
});

test("InvestmentsView renders cached overview and holdings immediately when switching tabs back", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  let blockReloads = false;
  let overviewCalls = 0;
  let trendCalls = 0;
  let holdingsCalls = 0;
  const resolvers: (() => void)[] = [];
  const hold = (fallback: () => Promise<unknown>) =>
    new Promise<unknown>((resolve) => {
      resolvers.push(() => {
        void fallback().then(resolve);
      });
    });

  const baseNative = (mock.modules as Record<string, Record<string, unknown>>)["ledger-native"];
  const origOverview = baseNative["LedgerInvestment.investmentOverview"] as () => Promise<unknown>;
  const origTrend = baseNative["LedgerInvestment.portfolioValueTrend"] as (
    range: unknown,
  ) => Promise<unknown>;
  const origHoldings = baseNative["LedgerInvestment.listHoldings"] as () => Promise<unknown>;

  const modules = {
    ...mock.modules,
    "ledger-native": {
      ...baseNative,
      "LedgerInvestment.investmentOverview": () => {
        if (blockReloads) {
          overviewCalls += 1;
          return hold(origOverview);
        }
        return origOverview();
      },
      "LedgerInvestment.portfolioValueTrend": (range: unknown) => {
        if (blockReloads) {
          trendCalls += 1;
          return hold(() => origTrend(range));
        }
        return origTrend(range);
      },
      "LedgerInvestment.listHoldings": () => {
        if (blockReloads) {
          holdingsCalls += 1;
          return hold(origHoldings);
        }
        return origHoldings();
      },
    },
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 1280,
    height: 800,
    colorScheme: "light",
    modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.waitFor("id:overview-investable-assets-value");
  await app.waitFor("id:trend-chart-summary");

  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-data-table");

  blockReloads = true;

  await app.press("id:investments-tab-overview");
  await app.waitFor("id:overview-investable-assets-value");
  await app.waitFor("id:trend-chart-summary");
  expect(overviewCalls).toBe(0);
  expect(trendCalls).toBe(0);

  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-data-table");
  expect(holdingsCalls).toBe(0);

  await app.press("id:nav-item-dashboard");
  await app.waitFor("id:dashboard-view");
  await app.press("id:nav-item-investments");
  await app.waitFor("id:holdings-data-table");
  expect(holdingsCalls).toBeGreaterThanOrEqual(1);

  await app.press("id:investments-tab-overview");
  await app.waitFor("id:overview-investable-assets-value");
  await app.waitFor("id:trend-chart-summary");
  expect(overviewCalls).toBeGreaterThanOrEqual(1);
  expect(trendCalls).toBeGreaterThanOrEqual(1);

  for (const r of resolvers) r();
});

test("HoldingsOverview fills desktop viewport height and aligns pagination with ledger tab", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.waitFor("id:view-investments");
  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-data-table");
  await app.waitFor("id:holdings-pagination");

  const viewBox = app.layout("id:view-investments")!;
  const pagBox = app.layout("id:holdings-pagination")!;
  expect(pagBox.y + pagBox.height).toBeGreaterThan(viewBox.y + viewBox.height - 40);

  expect(app.shows("id:holdings-prev-page")).toBe(true);
  expect(app.shows("id:holdings-page-indicator")).toBe(true);
  expect(app.shows("id:holdings-next-page")).toBe(true);
  expect(app.shows("id:holdings-total")).toBe(true);
  expect(app.shows("id:holdings-page-size-20")).toBe(true);
  expect(app.shows("id:holdings-page-size-50")).toBe(true);
  expect(app.shows("id:holdings-page-size-100")).toBe(true);
  await app.press("id:holdings-page-size-50");
  expect(app.texts("id:holdings-page-indicator")[0]).toContain("第 1 / 1 页");

  await app.press("id:sort:quantity");
  await app.waitUntil(
    () => app.layout("id:holding-link-i3")!.y < app.layout("id:holding-link-i1")!.y,
  );
  await app.press("id:sort:quantity");
  await app.waitUntil(
    () => app.layout("id:holding-link-i1")!.y < app.layout("id:holding-link-i3")!.y,
  );
  await app.press("id:sort:quantity");
  await app.waitUntil(
    () => app.layout("id:holding-link-i1")!.y < app.layout("id:holding-link-i3")!.y,
  );

  expect(app.shows("id:sort:mwr")).toBe(true);
  const mwrMap = new Map<string, { rate: number | null }>([
    ["a1|i1", { rate: 0.05 }],
    ["a1|i2", { rate: 0.2 }],
    ["a1|i3", { rate: null }],
  ]);
  const sampleRows = [
    { accountId: "a1", instrumentId: "i1", symbol: "A" },
    { accountId: "a1", instrumentId: "i3", symbol: "C" },
    { accountId: "a1", instrumentId: "i2", symbol: "B" },
  ] as any[];
  expect(
    sortHoldings(sampleRows, { columnKey: "mwr", order: "ascend" }, mwrMap).map((r) => r.symbol),
  ).toEqual(["A", "B", "C"]);
  expect(
    sortHoldings(sampleRows, { columnKey: "mwr", order: "descend" }, mwrMap).map((r) => r.symbol),
  ).toEqual(["B", "A", "C"]);
});

test("InstrumentBrowser debounces search and keeps latest response on out-of-order resolution", async () => {
  resetAllState();
  const baseMock = createInvestmentMock();
  const calls: Array<{ search: string | null; resolve: (value: unknown) => void }> = [];

  const modules = {
    ...baseMock.modules,
    "ledger-native": {
      ...(baseMock.modules as Record<string, Record<string, unknown>>)["ledger-native"],
      "LedgerInvestment.listInstruments": (filter: { search?: string | null }) =>
        new Promise((resolve) => {
          const search = filter?.search ?? null;
          calls.push({ search, resolve });
          if (search === null) {
            resolve({ items: [], total: 0 });
          }
        }),
    },
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 1280,
    height: 800,
    colorScheme: "light",
    modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.waitFor("id:view-investments");
  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-manage-instruments");
  await app.press("id:holdings-manage-instruments");
  await app.waitFor("id:instruments-manager-modal");
  await app.waitFor("id:instruments-search");
  const initialCalls = calls.length;

  await app.type("id:instruments-search", "6");
  await app.type("id:instruments-search", "0");
  await app.type("id:instruments-search", "0");
  expect(calls.length).toBe(initialCalls);

  await app.waitUntil(() => calls.length === initialCalls + 1);
  const firstSearch = calls[initialCalls];
  expect(firstSearch.search).toBe("600");

  await app.type("id:instruments-search", "5");
  await app.type("id:instruments-search", "1");
  await app.type("id:instruments-search", "9");
  await app.waitUntil(() => calls.length === initialCalls + 2);
  const secondSearch = calls[initialCalls + 1];
  expect(secondSearch.search).toBe("600519");

  secondSearch.resolve({
    items: [
      {
        id: "new-1",
        symbol: "600519",
        type: "stock",
        name: "贵州茅台",
        currency_code: "CNY",
        market: "sh",
        created_at: "2026-01-01T00:00:00Z",
        source: "eastmoney",
        price_cents: 15000000,
        invested: true,
        price_channel: "quote",
        version: 1,
        device_id: "dev1",
        updated_at: "2026-01-01T00:00:00Z",
        is_deleted: false,
      },
    ],
    total: 1,
  });
  await app.waitUntil(() =>
    app.texts("id:instruments-data-table").some((t) => t.includes("600519")),
  );

  firstSearch.resolve({
    items: [
      {
        id: "stale-1",
        symbol: "000001",
        type: "stock",
        name: "平安银行",
        currency_code: "CNY",
        market: "sz",
        created_at: "2026-01-01T00:00:00Z",
        source: "eastmoney",
        price_cents: 100000,
        invested: false,
        price_channel: "quote",
        version: 1,
        device_id: "dev1",
        updated_at: "2026-01-01T00:00:00Z",
        is_deleted: false,
      },
    ],
    total: 1,
  });
  await new Promise((r) => setTimeout(r, 80));
  const tableTexts = app.texts("id:instruments-data-table").join(" ");
  expect(tableTexts).toContain("600519");
  expect(tableTexts).not.toContain("000001");
});

test("HoldingsOverview starts moneyWeightedReturnSummary concurrently before listHoldings resolves and caches early MWR", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const baseNative = (mock.modules as Record<string, Record<string, unknown>>)["ledger-native"];
  const origListHoldings = baseNative["LedgerInvestment.listHoldings"] as () => Promise<unknown>;
  let resolveHoldings!: () => void;
  const holdingsGate = new Promise<void>((resolve) => {
    resolveHoldings = resolve;
  });
  let mwrCalledWhileHoldingsPending = false;
  let holdingsPending = false;
  let mwrCalls = 0;

  const modules = {
    ...mock.modules,
    "ledger-native": {
      ...baseNative,
      "LedgerInvestment.listHoldings": async () => {
        holdingsPending = true;
        await holdingsGate;
        holdingsPending = false;
        return await origListHoldings();
      },
      "LedgerInvestment.moneyWeightedReturnSummary": async () => {
        mwrCalls += 1;
        if (holdingsPending) {
          mwrCalledWhileHoldingsPending = true;
        }
        return {
          by_instrument: [
            {
              account_id: "inv1",
              instrument_id: "i1",
              currency_code: "CNY",
              basis: "annualized",
              rate: 0.155,
            },
          ],
          by_account: [],
          total: [],
        };
      },
    },
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 1280,
    height: 800,
    colorScheme: "light",
    modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.waitFor("id:view-investments");
  await app.press("id:investments-tab-holdings");

  await app.waitUntil(() => mwrCalls >= 1);
  expect(mwrCalledWhileHoldingsPending).toBe(true);

  resolveHoldings();
  await app.waitFor("id:holdings-data-table >> text:+15.50%");

  await app.press("id:investments-tab-overview");
  await app.waitFor("id:investment-overview");
  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-data-table >> text:+15.50%");
});

function findLayoutNode(nodes: any[], testID: string): any {
  for (const node of nodes) {
    if (node.testID === testID) return node;
    if (node.children) {
      const hit = findLayoutNode(node.children, testID);
      if (hit) return hit;
    }
  }
  return null;
}

function collectTextOverflows(node: any, out: string[] = []): string[] {
  if (!node || !node.frame) return out;
  const pr = node.frame.x + node.frame.width;
  const pb = node.frame.y + node.frame.height;
  for (const child of node.children ?? []) {
    if (!child || !child.frame) continue;
    if (child.type === "text" && node.frame.height > 0 && node.frame.height <= 44) {
      if (
        child.frame.height > node.frame.height + 1 ||
        child.frame.y + child.frame.height > pb + 1.5
      ) {
        out.push(
          `V:${node.testID ?? node.type}(h=${node.frame.height})<text(h=${child.frame.height})`,
        );
      }
      if (
        node.frame.width > 0 &&
        (child.frame.width > node.frame.width + 1 || child.frame.x + child.frame.width > pr + 1.5)
      ) {
        out.push(
          `H:${node.testID ?? node.type}(w=${node.frame.width})<text(w=${child.frame.width})`,
        );
      }
    }
    collectTextOverflows(child, out);
  }
  return out;
}

test("HoldingsOverview has no text overflow at enlarged fontScale on desktop and mobile", async () => {
  const cases = [
    { locale: "zh-Hans", fontScale: 1.0, width: 1600, height: 900 },
    { locale: "zh-Hans", fontScale: 1.3, width: 1600, height: 900 },
    { locale: "zh-Hans", fontScale: 1.5, width: 1600, height: 900 },
    { locale: "zh-Hans", fontScale: 1.5, width: 1200, height: 760 },
    { locale: "zh-Hans", fontScale: 1.5, width: 390, height: 844 },
    { locale: "en", fontScale: 1.5, width: 1600, height: 900 },
  ] as const;

  for (const cfg of cases) {
    resetAllState();
    const mock = createInvestmentMock();
    const baseNative = (mock.modules as Record<string, Record<string, unknown>>)["ledger-native"];
    const modules = {
      ...mock.modules,
      "ledger-native": {
        ...baseNative,
        "LedgerInvestment.listHoldings": async () => [
          {
            id: "h1",
            account_id: "inv1",
            instrument_id: "i1",
            quantity: 29135.22,
            cost_basis_cents: 5330588,
            cost_currency_code: "CNY",
            latest_price_cents: 19153,
            latest_price_currency_code: "CNY",
            latest_nav_date: "2026-12-30",
            market_value_cents: 5580269,
            unrealized_pnl_cents: -1619098,
            native_market_value_cents: 5580269,
            native_unrealized_pnl_cents: -1619098,
            updated_at: "2026-12-30T00:00:00Z",
          },
          {
            id: "h2",
            account_id: "inv1",
            instrument_id: "i3",
            quantity: 50,
            cost_basis_cents: 500000,
            cost_currency_code: "CNY",
            latest_price_cents: null,
            latest_price_currency_code: null,
            latest_nav_date: null,
            market_value_cents: null,
            unrealized_pnl_cents: null,
            native_market_value_cents: null,
            native_unrealized_pnl_cents: null,
            updated_at: "2026-12-30T00:00:00Z",
          },
        ],
        "LedgerInvestment.moneyWeightedReturnSummary": async () => ({
          by_instrument: [
            {
              account_id: "inv1",
              instrument_id: "i1",
              currency_code: "CNY",
              basis: "cumulative",
              rate: 0.1839,
            },
            {
              account_id: "inv1",
              instrument_id: "i3",
              currency_code: "CNY",
              basis: "annualized",
              rate: null,
            },
          ],
          by_account: [],
          total: [],
        }),
      },
    };
    const app = await open("../../App.tsx", {
      locale: cfg.locale,
      clock: {},
      platform: "linux",
      width: cfg.width,
      height: cfg.height,
      colorScheme: "light",
      fontScale: cfg.fontScale,
      modules,
    });
    if (cfg.width < 600) {
      await app.waitFor("id:mobile-shell");
      await app.press("id:mobile-menu-btn");
      await app.waitFor("id:mobile-nav-item-investments");
      await app.press("id:mobile-nav-item-investments");
    } else {
      await app.waitFor("id:desktop-shell");
      await app.press("id:nav-item-investments");
    }
    await app.waitFor("id:investments-tab-holdings");
    await app.press("id:investments-tab-holdings");
    if (cfg.width >= 600) {
      await app.waitFor("id:holdings-data-table");
      await app.waitFor("id:holding-link-i1");
      if (cfg.locale === "zh-Hans" && cfg.width === 1600) {
        const tree = app.layoutTree();
        const firstLink = findLayoutNode(tree, "holding-link-i1");
        const secondLink = findLayoutNode(tree, "holding-link-i3");
        expect(firstLink).toBeTruthy();
        expect(secondLink).toBeTruthy();
        const expectedRowStep = Math.round(42 * Math.max(1, cfg.fontScale));
        expect(Math.round(Math.abs(secondLink.frame.y - firstLink.frame.y))).toBe(expectedRowStep);
      }
    } else {
      await app.waitFor("id:holdings-mobile-list");
    }
    const view = findLayoutNode(app.layoutTree(), "view-investments");
    expect(collectTextOverflows(view)).toEqual([]);
  }
});

test("Each investment tab renders its own standalone guide button and modal with visible footer on desktop and mobile", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  expect(app.shows("id:investments-guide-btn")).toBe(false);

  expect(app.shows("id:investments-tab-instruments")).toBe(false);
  for (const tab of ["overview", "pnl", "holdings", "ledger"] as const) {
    await app.press(`id:investments-tab-${tab}`);
    await app.waitFor(`id:${tab}-guide-btn`);
    await app.keyboard.press("shift+/");
    await app.waitFor(`id:investment-guide-modal-${tab}`);
    await app.waitFor(`id:investment-guide-${tab}`);
    expect(app.shows(`id:investment-guide-tab-${tab}`)).toBe(false);
    const card = app.layout(`id:investment-guide-modal-card-${tab}`)!;
    const closeBtn = app.layout(`id:investment-guide-footer-close-${tab}`)!;
    expect(closeBtn.y + closeBtn.height).toBeLessThanOrEqual(card.y + card.height + 1);
    expect(closeBtn.y + closeBtn.height).toBeLessThanOrEqual(820.5);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows(`id:investment-guide-modal-${tab}`));
  }

  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-manage-instruments");
  await app.press("id:holdings-manage-instruments");
  await app.waitFor("id:instruments-manager-modal");
  await app.press("id:instruments-guide-btn");
  await app.waitFor("id:investment-guide-modal-instruments");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-instruments"));
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:instruments-manager-modal"));

  await app.setViewport(360, 780);
  await app.waitFor("id:mobile-shell");
  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-guide-btn");
  await app.press("id:holdings-guide-btn");
  await app.waitFor("id:investment-guide-modal-holdings");
  await app.waitFor("id:investment-guide-holdings");
  const mobileClose = app.layout("id:investment-guide-footer-close-holdings")!;
  expect(mobileClose.y + mobileClose.height).toBeLessThanOrEqual(780.5);
  expect(mobileClose.x + mobileClose.width).toBeLessThanOrEqual(360.5);
  await app.press("id:investment-guide-footer-close-holdings");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-holdings"));
});

test("Shift+/ guide modal closes cleanly with Escape without leaving ghost overlays blocking shortcuts", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-data-table");

  await app.keyboard.press("shift+/");
  await app.waitFor("id:investment-guide-modal-holdings");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-holdings"));

  await app.keyboard.press("shift+/");
  await app.waitFor("id:investment-guide-modal-holdings");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-holdings"));

  await app.type("id:holdings-search", "贵州");
  expect(app.texts("id:holdings-search")).toBeTruthy();

  await app.press("id:investments-tab-ledger");
  await app.waitFor("id:investment-ledger-table");
  await app.keyboard.press("shift+/");
  await app.waitFor("id:investment-guide-modal-ledger");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-ledger"));

  await app.keyboard.press("b");
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return Array.isArray(last?.kinds) && last.kinds.length === 1 && last.kinds[0] === "buy";
  });
  await app.keyboard.press("escape");
  await app.keyboard.press("shift+/");
  await app.waitFor("id:investment-guide-modal-ledger");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-ledger"));

  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-search");
  await app.press("id:holdings-guide-btn");
  await app.waitFor("id:investment-guide-modal-holdings");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-holdings"));
  await app.keyboard.press("shift+/");
  await app.waitFor("id:investment-guide-modal-holdings");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-holdings"));
  await app.keyboard.press("1");
  await app.waitFor("id:investment-overview");
  await app.keyboard.press("shift+/");
  await app.waitFor("id:investment-guide-modal-overview");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-overview"));
  await app.keyboard.press("3");
  await app.waitFor("id:holdings-data-table");
});

test("InstrumentBrowser displays price date, stale badges, sync summary, type filter and drills to ledger", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  mock.instruments[0].price_date = "2026-12-20";
  mock.instruments[0].price_stale = true;
  mock.instruments[0].market = "nasdaq";
  mock.instruments[1].price_date = "2026-12-30";
  mock.instruments[1].price_stale = false;

  const listFilters: Array<Record<string, unknown>> = [];
  const origList = (
    mock.modules as Record<string, Record<string, (...args: unknown[]) => unknown>>
  )["ledger-native"]["LedgerInvestment.listInstruments"];
  const modules = {
    ...mock.modules,
    "ledger-native": {
      ...(mock.modules as Record<string, Record<string, unknown>>)["ledger-native"],
      "LedgerInvestment.listInstruments": async (filter?: Record<string, unknown>) => {
        listFilters.push(filter ?? {});
        return origList(filter);
      },
      "LedgerSync.syncInstrumentInfo": async () => ({
        synced: 2,
        skipped: 1,
        message: "ok",
        bulk_degraded: true,
      }),
    },
  };

  expect(
    formatInstrumentSyncMessage({
      synced: 2,
      skipped: 1,
      message: "ok",
      bulk_degraded: true,
    }),
  ).toBe("同步完成：更新 2，跳过 1（已降级、本次较慢）");

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  expect(app.shows("id:investments-tab-instruments")).toBe(false);
  await app.waitFor("id:price-staleness-sync-now");
  await app.press("id:price-staleness-sync-now");
  await app.waitUntil(() =>
    app.texts("id:toast-success").join("").includes("同步完成：更新 2，跳过 1（已降级、本次较慢）"),
  );
  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-manage-instruments");
  await app.press("id:holdings-manage-instruments");
  await app.waitFor("id:instruments-manager-modal");
  await app.waitFor("id:instruments-data-table");

  const modalCardBox = app.layout("id:instruments-manager-modal-card")!;
  expect(modalCardBox.height).toBeGreaterThanOrEqual(600);
  expect(modalCardBox.y + modalCardBox.height).toBeLessThanOrEqual(820.5);
  expect(app.shows("id:instruments-price-source-tip")).toBe(false);

  expect(app.texts("id:instruments-total").join("")).toContain("共 3 条");
  const tableText = app.texts("id:instruments-data-table").join(" ");
  expect(tableText).toContain("2026-12-20");
  expect(tableText).toContain("已过期");
  expect(tableText).toContain("美股 · NASDAQ");

  await app.press("id:instruments-guide-btn");
  await app.waitFor("id:investment-guide-modal-instruments");
  await app.waitUntil(() => app.texts().some((line) => line.includes("价格来源决定现价如何更新")));
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-instruments"));

  await app.press("id:instruments-type-filter");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitUntil(() => listFilters.some((f) => f.type === "stock"));

  await app.press("id:instruments-clear-filters");
  await app.waitUntil(() => listFilters[listFilters.length - 1]?.type === null);

  await app.press("id:instrument-drill-ledger-600519");
  await app.waitUntil(() => !app.shows("id:instruments-manager-modal"));
  await app.waitFor("id:investment-ledger-table");
});

test("HoldingsOverview and instruments manager modal support desktop keyboard shortcuts", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const listFilters: Array<Record<string, unknown>> = [];
  let syncCalls = 0;
  const origList = (
    mock.modules as Record<string, Record<string, (...args: unknown[]) => unknown>>
  )["ledger-native"]["LedgerInvestment.listInstruments"];
  const modules = {
    ...mock.modules,
    "ledger-native": {
      ...(mock.modules as Record<string, Record<string, unknown>>)["ledger-native"],
      "LedgerInvestment.listInstruments": async (filter?: Record<string, unknown>) => {
        listFilters.push(filter ?? {});
        return origList(filter);
      },
      "LedgerSync.syncInstrumentInfo": async () => {
        syncCalls += 1;
        return {
          synced: 1,
          skipped: 0,
          message: "ok",
          bulk_degraded: false,
        };
      },
    },
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-data-table");

  await app.keyboard.press("i");
  await app.waitFor("id:instruments-manager-modal");
  await app.waitFor("id:instruments-data-table");

  await app.keyboard.press("h");
  await app.waitUntil(() => listFilters[listFilters.length - 1]?.only_invested === true);
  await app.keyboard.press("h");
  await app.waitUntil(() => listFilters[listFilters.length - 1]?.only_invested === null);

  await app.keyboard.press("a");
  await app.waitFor("id:add-instrument-dialog");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:add-instrument-dialog"));
  expect(app.shows("id:instruments-manager-modal")).toBe(true);

  await app.keyboard.press("shift+/");
  await app.waitFor("id:investment-guide-modal-instruments");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:investment-guide-modal-instruments"));

  await app.keyboard.press("s");
  await app.waitUntil(() => syncCalls === 1);

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:instruments-manager-modal"));

  await app.keyboard.press("s");
  await app.waitUntil(() => syncCalls === 2);
});

test("HoldingsOverview shows summary bar, unit cost, P&L rate, stale badge, manual quote on priced row, and MWR error retry", async () => {
  expect(holdingUnitCostPrice(14000000, 100)).toBe(14000000);
  expect(holdingUnitCostPrice(1000, 0)).toBeNull();
  const baseRow = toPortfolioRow(
    {
      id: "h-a",
      account_id: "inv1",
      instrument_id: "i1",
      quantity: 100,
      cost_basis_cents: 14000000,
      cost_currency_code: "CNY",
      latest_price_cents: 15000000,
      latest_price_currency_code: "CNY",
      latest_nav_date: "2026-12-20",
      market_value_cents: 15000000,
      unrealized_pnl_cents: 1000000,
      native_market_value_cents: 15000000,
      native_unrealized_pnl_cents: 1000000,
      updated_at: "2026-12-20T00:00:00Z",
    },
    new Map([
      [
        "i1",
        {
          symbol: "600519",
          name: "茅台",
          price_channel: "quote",
          type: "stock",
          price_date: "2026-12-20",
          price_stale: true,
        },
      ],
    ]),
    new Map([["inv1", { name: "招商证券", currency_code: "CNY" }]]),
  );
  expect(holdingUnrealizedPnlRate(baseRow)).toBeCloseTo(1000000 / 14000000, 6);
  expect(
    holdingUnrealizedPnlRate({ ...baseRow, costCurrencyCode: "USD", valueCurrencyCode: "CNY" }),
  ).toBeNull();
  expect(summarizeFilteredHoldings([baseRow])).toEqual({
    count: 1,
    pricedCount: 1,
    missingPriceCount: 0,
    missingRateCount: 0,
    staleCount: 1,
    marketValueNativeCents: 15000000,
    unrealizedPnlNativeCents: 1000000,
  });

  resetAllState();
  const mock = createInvestmentMock();
  mock.instruments[0].price_stale = true;
  const origListHoldings = (
    mock.modules as Record<string, Record<string, (...args: unknown[]) => unknown>>
  )["ledger-native"]["LedgerInvestment.listHoldings"];
  const modules = {
    ...mock.modules,
    "ledger-native": {
      ...(mock.modules as Record<string, Record<string, unknown>>)["ledger-native"],
      "LedgerInvestment.listHoldings": async () => {
        const list = (await origListHoldings()) as Holding[];
        return list.map((h) =>
          h.id === "h2"
            ? {
                ...h,
                latest_price_cents: 100000,
                latest_price_currency_code: "CNY",
                market_value_cents: 500000,
                unrealized_pnl_cents: 0,
                native_market_value_cents: 500000,
                native_unrealized_pnl_cents: 0,
              }
            : h,
        );
      },
      "LedgerInvestment.moneyWeightedReturnSummary": async () => {
        throw new Error("mwr boom");
      },
    },
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.press("id:investments-tab-holdings");
  await app.waitFor("id:holdings-data-table");
  await app.waitFor("id:holdings-mwr-error");

  const summaryText = app.texts("id:holdings-summary-bar").join(" ");
  expect(summaryText).toContain("15,5000.00");
  expect(summaryText).toContain("1,0000.00");
  expect(summaryText).toContain("1 只已过期");

  const tableText = app.texts("id:holdings-data-table").join(" ");
  expect(tableText).toContain("均价");
  expect(tableText).toContain("+7.14%");
  expect(tableText).toContain("已过期");
  expect(app.shows("id:quote-holding-inv1-i3")).toBe(true);
  expect(app.shows("id:holdings-mwr-retry")).toBe(true);

  await app.setViewport(360, 780);
  await app.waitFor("id:holdings-mobile-list");
  expect(app.shows("id:holdings-sort-mwr")).toBe(true);
  await app.press("id:holding-row-h2");
  await app.waitFor("id:holding-detail-h2");
  expect(app.shows("id:quote-holding-inv1-i3")).toBe(true);
});

test("InvestmentLedgerTab stays mounted across tab switches and refreshes lazily when marked dirty", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const origList = (mock.modules as Record<string, Record<string, unknown>>)["ledger-native"][
    "LedgerInvestment.listInvestmentTransactions"
  ] as (
    filter?: Record<string, unknown>,
  ) => Promise<{ items: InvestmentTransactionRow[]; total: number }>;

  let callCount = 0;

  const modules = {
    ...mock.modules,
    "ledger-native": {
      ...(mock.modules as Record<string, Record<string, unknown>>)["ledger-native"],
      "LedgerInvestment.listInvestmentTransactions": async (filter?: Record<string, unknown>) => {
        callCount += 1;
        return origList(filter);
      },
    },
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.press("id:investments-tab-ledger");
  await app.waitFor("id:investment-ledger-table");
  await app.waitUntil(() => app.shows("id:ledger-row-more-itx-buy"));
  expect(callCount).toBe(1);

  await app.press("id:investments-tab-overview");
  await app.waitFor("id:investment-overview");
  expect(app.shows("id:investment-ledger-table")).toBe(false);

  await app.press("id:investments-tab-ledger");
  await app.waitFor("id:investment-ledger-table");
  expect(app.shows("id:ledger-row-more-itx-buy")).toBe(true);
  expect(callCount).toBe(1);

  await app.press("id:ledger-row-more-itx-buy");
  await app.waitFor("id:ledger-context-menu");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:ledger-context-menu"));
});

test("InvestmentLedgerTab invalidates other cached filter snapshots after delete", async () => {
  resetAllState();
  const mock = createInvestmentMock();
  const baseNative = (mock.modules as Record<string, Record<string, unknown>>)["ledger-native"];
  const origList = baseNative["LedgerInvestment.listInvestmentTransactions"] as (
    filter?: Record<string, unknown>,
  ) => Promise<{ items: InvestmentTransactionRow[]; total: number }>;

  let blockAllFilter = false;
  let releaseAllFilter: (() => void) | null = null;

  const modules = {
    ...mock.modules,
    "ledger-native": {
      ...baseNative,
      "LedgerInvestment.listInvestmentTransactions": async (filter?: Record<string, unknown>) => {
        const isAllFilter = !Array.isArray(filter?.kinds) || filter.kinds.length === 0;
        if (blockAllFilter && isAllFilter) {
          await new Promise<void>((resolve) => {
            releaseAllFilter = resolve;
          });
        }
        return origList(filter);
      },
    },
  };

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-investments");
  await app.press("id:investments-tab-ledger");
  await app.waitFor("id:ledger-row-more-itx-buy");

  await app.keyboard.press("b");
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return Array.isArray(last?.kinds) && last.kinds.length === 1 && last.kinds[0] === "buy";
  });
  await app.waitFor("id:ledger-row-more-itx-buy");

  await app.press("id:ledger-row-more-itx-buy");
  await app.waitFor("id:ledger-context-menu");
  await app.press("id:ledger-menu-delete");
  await app.waitFor("id:ledger-delete-dialog");
  await app.press("id:ledger-delete-confirm");
  await app.waitUntil(() => !app.shows("id:ledger-delete-dialog"));
  await app.waitUntil(() => !mock.ledgerRows.some((r) => r.id === "itx-buy"));
  await app.waitUntil(() => !app.shows("id:ledger-row-more-itx-buy"));

  blockAllFilter = true;
  await app.press("id:ledger-clear-filters");
  await app.waitUntil(() => Boolean(releaseAllFilter));
  expect(app.shows("id:ledger-row-more-itx-buy")).toBe(false);

  releaseAllFilter!();
  await app.waitUntil(() => {
    const last = mock.ledgerFilters[mock.ledgerFilters.length - 1];
    return last?.kinds === undefined;
  });
  await app.waitFor("id:ledger-row-more-itx-div");
  expect(app.shows("id:ledger-row-more-itx-buy")).toBe(false);
});

import { beforeEach, describe, expect, it } from "vitest";
import type {
  Account,
  CurrencyCumulativePnl,
  Holding,
  InstrumentListResult,
  InvestmentOverview,
  InvestmentTransactionListResult,
  MoneyWeightedReturnSummary,
  PortfolioValueTrend,
  PriceStaleness,
  RealizedPnlSummary,
  SyncInstrumentInfoResult,
} from "@ledger/types";
import { installMockBackend } from "./index";
import { db } from "./state";
import { invoke } from "./tauri/core";
import { listen } from "./tauri/event";

beforeEach(() => {
  installMockBackend();
});

function captureEvent(event: string): () => number {
  let count = 0;
  void listen(event, () => {
    count++;
  });
  return () => count;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function pushUnpricedHolding(id: string): void {
  db().holdings.push({
    id,
    account_id: "mock-acc-invest",
    instrument_id: "mock-inst-etf",
    quantity: 10,
    cost_basis_cents: 100_000,
    cost_currency_code: "CNY",
    latest_price_cents: null,
    latest_price_currency_code: null,
    latest_nav_date: null,
    market_value_cents: null,
    unrealized_pnl_cents: null,
    native_market_value_cents: null,
    native_unrealized_pnl_cents: null,
    updated_at: "2026-01-01T00:00:00Z",
  });
}

function cumulativeRateOf(holdings: Holding[]): number | null {
  const priced = holdings.filter((h) => h.latest_price_cents !== null);
  const cost = priced.reduce((sum, h) => sum + h.cost_basis_cents, 0);
  const pnl = priced.reduce((sum, h) => sum + (h.unrealized_pnl_cents ?? 0), 0);
  return cost > 0 ? pnl / cost : null;
}

describe("investment_overview：两腿与合计恒等式、缺价计数、has_investment_account", () => {
  it("现金腿 + 持仓市值腿 = 可投资产，累计 = 未实现 + 已实现 + 分红，缺价自建持仓计数递增", async () => {
    const before = await invoke<InvestmentOverview>("investment_overview");
    const holdings = await invoke<Holding[]>("list_holdings");
    const priced = holdings.filter(
      (h) => h.native_market_value_cents !== null && h.native_unrealized_pnl_cents !== null,
    );

    expect(before.holdings_market_value_cents).toBe(
      priced.reduce((sum, h) => sum + (h.native_market_value_cents ?? 0), 0),
    );
    expect(before.unrealized_pnl_cents).toBe(
      priced.reduce((sum, h) => sum + (h.native_unrealized_pnl_cents ?? 0), 0),
    );
    expect(before.investable_assets_cents).toBe(
      before.investment_cash_cents + before.holdings_market_value_cents,
    );
    expect(before.total_market_value_cents).toBe(before.holdings_market_value_cents);

    const realized = await invoke<RealizedPnlSummary>("realized_pnl_summary", { filter: null });
    const realizedGain = realized.by_year.reduce((sum, r) => sum + r.realized_gain_cents, 0);
    expect(before.cumulative_pnl_cents).toBe(before.unrealized_pnl_cents + realizedGain);

    const accounts = await invoke<Account[]>("list_accounts");
    expect(before.has_investment_account).toBe(accounts.some((a) => a.type === "investment"));
    expect(before.native_currency).toBeTruthy();

    pushUnpricedHolding("test-hld-unpriced-overview");
    const after = await invoke<InvestmentOverview>("investment_overview");
    expect(after.missing_price_holding_count).toBe(before.missing_price_holding_count + 1);
    expect(after.holdings_market_value_cents).toBe(before.holdings_market_value_cents);
    expect(after.unrealized_pnl_cents).toBe(before.unrealized_pnl_cents);
  });
});

describe("instrument_price_staleness：本地水位检查答无过期", () => {
  it("计数 0 + 阈值镜像真后端 PRICE_STALE_AFTER_DAYS", async () => {
    const result = await invoke<PriceStaleness>("instrument_price_staleness");
    expect(result).toEqual({ stale_count: 0, threshold_days: 7 });
  });
});

describe("sync_instrument_info：同步统计 + 恰发一次价格失效信号", () => {
  it("有通道标的计入 synced、无通道计入 skipped，计数与列表一致，降级位恒 false", async () => {
    const instruments = await invoke<InstrumentListResult>("list_instruments", { filter: null });
    const synced = instruments.items.filter((i) => i.price_channel !== "none").length;
    const skipped = instruments.items.length - synced;

    const pricesChanged = captureEvent("ledger:prices-changed");
    const ledgerChanged = captureEvent("ledger:changed");
    const result = await invoke<SyncInstrumentInfoResult>("sync_instrument_info");
    expect(result.synced).toBe(synced);
    expect(result.skipped).toBe(skipped);
    expect(result.message).toBe(
      synced + skipped === 0 ? "暂无标的可同步" : `已同步 ${synced} 只，跳过 ${skipped} 只`,
    );
    expect(result.bulk_degraded).toBe(false);
    expect(pricesChanged()).toBe(synced > 0 ? 1 : 0);
    expect(ledgerChanged()).toBe(0);
  });
});

describe("portfolio_value_trend：组合市值周点曲线，区间过滤生效", () => {
  it("无区间返回全量序列按日期升序，区间过滤按响应内日期裁剪（含端点）", async () => {
    const trend = await invoke<PortfolioValueTrend>("portfolio_value_trend", { filter: null });
    expect(trend.points.length).toBeGreaterThan(0);
    const dates = trend.points.map((p) => p.date);
    expect(dates).toEqual([...dates].sort());

    const middle = trend.points[Math.floor(trend.points.length / 2)];

    const fromMiddle = await invoke<PortfolioValueTrend>("portfolio_value_trend", {
      filter: { start_date: middle.date, end_date: null },
    });
    expect(fromMiddle.points.map((p) => p.date)).toEqual(dates.filter((d) => d >= middle.date));
    expect(fromMiddle.points.map((p) => p.date)).toContain(middle.date);

    const toMiddle = await invoke<PortfolioValueTrend>("portfolio_value_trend", {
      filter: { start_date: null, end_date: middle.date },
    });
    expect(toMiddle.points.map((p) => p.date)).toEqual(dates.filter((d) => d <= middle.date));
    expect(toMiddle.points.map((p) => p.date)).toContain(middle.date);

    const window = await invoke<PortfolioValueTrend>("portfolio_value_trend", {
      filter: { start_date: trend.points[0].date, end_date: middle.date },
    });
    expect(window.points.map((p) => p.date)).toEqual(dates.filter((d) => d <= middle.date));
  });
});

describe("realized_pnl_summary：按年 / 按账户恒等式与筛选", () => {
  it("无筛选：每行 gain = realized + dividend，两腿合计在年表与账户表间一致", async () => {
    const summary = await invoke<RealizedPnlSummary>("realized_pnl_summary", { filter: null });

    for (const row of summary.by_year) {
      expect(row.realized_gain_cents).toBe(row.realized_pnl_cents + row.dividend_cents);
    }
    for (const row of summary.by_account) {
      expect(row.realized_gain_cents).toBe(row.realized_pnl_cents + row.dividend_cents);
    }

    const years = summary.by_year.map((r) => r.year);
    expect(years).toEqual([...years].sort());

    const sumBy = (
      rows: typeof summary.by_year,
      key: "realized_pnl_cents" | "dividend_cents" | "realized_gain_cents",
    ) => rows.reduce((sum, r) => sum + r[key], 0);
    expect(sumBy(summary.by_year, "realized_pnl_cents")).toBe(
      sumBy(summary.by_account, "realized_pnl_cents"),
    );
    expect(sumBy(summary.by_year, "dividend_cents")).toBe(
      sumBy(summary.by_account, "dividend_cents"),
    );
    expect(sumBy(summary.by_year, "realized_gain_cents")).toBe(
      sumBy(summary.by_account, "realized_gain_cents"),
    );
  });

  it("账户筛选只留该账户，分红腿与投资交易列表的 dividend 行金额合计一致", async () => {
    const dividends = await invoke<InvestmentTransactionListResult>(
      "list_investment_transactions",
      {
        filter: { kinds: ["dividend"] },
      },
    );
    expect(dividends.items.length).toBeGreaterThan(0);
    const dividendRow = dividends.items[0];

    const filtered = await invoke<RealizedPnlSummary>("realized_pnl_summary", {
      filter: { account_id: dividendRow.account_id, instrument_id: null },
    });
    expect(filtered.by_account.map((r) => r.account_id)).toEqual([dividendRow.account_id]);
    const expectedDividend = dividends.items
      .filter((r) => r.account_id === dividendRow.account_id)
      .reduce((sum, r) => sum + r.amount_cents, 0);
    expect(filtered.by_year.reduce((sum, r) => sum + r.dividend_cents, 0)).toBe(expectedDividend);
  });

  it("标的筛选只留该标的，分红腿与投资交易列表的 dividend 行金额合计一致", async () => {
    const dividends = await invoke<InvestmentTransactionListResult>(
      "list_investment_transactions",
      {
        filter: { kinds: ["dividend"] },
      },
    );
    expect(dividends.items.length).toBeGreaterThan(0);
    const dividendRow = dividends.items[0];

    const filtered = await invoke<RealizedPnlSummary>("realized_pnl_summary", {
      filter: { account_id: null, instrument_id: dividendRow.instrument_id },
    });
    const expectedDividend = dividends.items
      .filter((r) => r.instrument_id === dividendRow.instrument_id)
      .reduce((sum, r) => sum + r.amount_cents, 0);
    expect(filtered.by_year.reduce((sum, r) => sum + r.dividend_cents, 0)).toBe(expectedDividend);
    expect(filtered.by_year.reduce((sum, r) => sum + r.realized_pnl_cents, 0)).toBe(
      filtered.by_account.reduce((sum, r) => sum + r.realized_pnl_cents, 0),
    );
    for (const row of filtered.by_year) {
      expect(row.realized_gain_cents).toBe(row.realized_pnl_cents + row.dividend_cents);
    }
  });
});

describe("cumulative_pnl_summary / cumulative_pnl_native_total：分组与折算单值", () => {
  it("分组按币种升序，CNY 组 = CNY 持仓未实现 + 已实现与分红腿，折算单值 = overview 累计收益", async () => {
    const groups = await invoke<CurrencyCumulativePnl[]>("cumulative_pnl_summary");
    const currencies = groups.map((g) => g.currency_code);
    expect(currencies).toEqual([...currencies].sort());

    const holdings = await invoke<Holding[]>("list_holdings");
    const realized = await invoke<RealizedPnlSummary>("realized_pnl_summary", { filter: null });
    const realizedGain = realized.by_year.reduce((sum, r) => sum + r.realized_gain_cents, 0);
    const cnyUnrealized = holdings
      .filter((h) => h.cost_currency_code === "CNY" && h.unrealized_pnl_cents !== null)
      .reduce((sum, h) => sum + (h.unrealized_pnl_cents ?? 0), 0);
    const cnyGroup = groups.find((g) => g.currency_code === "CNY");
    expect(cnyGroup).toBeDefined();
    expect(cnyGroup!.cumulative_pnl_cents).toBe(cnyUnrealized + realizedGain);

    const total = await invoke<{ total_cents: number; native_currency: string }>(
      "cumulative_pnl_native_total",
    );
    const overview = await invoke<InvestmentOverview>("investment_overview");
    expect(total.total_cents).toBe(overview.cumulative_pnl_cents);
    expect(total.native_currency).toBe(overview.native_currency);
  });

  it("cumulative_pnl_summary 按币种码点序排列（大小写敏感，不受 localeCompare 漂移影响）", async () => {
    for (const [id, code] of [
      ["test-hld-lower", "aUSD"],
      ["test-hld-upper", "BUSD"],
    ] as const) {
      db().holdings.push({
        id,
        account_id: "mock-acc-invest",
        instrument_id: `inst-${id}`,
        quantity: 1,
        cost_basis_cents: 100,
        cost_currency_code: code,
        latest_price_cents: 200,
        latest_price_currency_code: code,
        latest_nav_date: null,
        market_value_cents: 200,
        unrealized_pnl_cents: 100,
        native_market_value_cents: null,
        native_unrealized_pnl_cents: null,
        updated_at: "2026-01-01T00:00:00Z",
      });
    }

    const groups = await invoke<CurrencyCumulativePnl[]>("cumulative_pnl_summary");
    const injected = groups
      .map((g) => g.currency_code)
      .filter((code) => code === "aUSD" || code === "BUSD");
    expect(injected).toEqual(["BUSD", "aUSD"]);
  });

  it("cumulative_pnl_native_total 缺汇率报 fx.rate-missing，非正汇率分别报码化错误，仅反向正汇率可折算", async () => {
    db().holdings.push({
      id: "test-hld-jpy",
      account_id: "mock-acc-invest",
      instrument_id: "inst-jpy",
      quantity: 1,
      cost_basis_cents: 1_000,
      cost_currency_code: "JPY",
      latest_price_cents: 2_000,
      latest_price_currency_code: "JPY",
      latest_nav_date: null,
      market_value_cents: 2_000,
      unrealized_pnl_cents: 1_000,
      native_market_value_cents: null,
      native_unrealized_pnl_cents: null,
      updated_at: "2026-01-01T00:00:00Z",
    });

    await expect(invoke("cumulative_pnl_native_total")).rejects.toMatchObject({
      code: "fx.rate-missing",
      params: ["JPY", "CNY"],
    });

    db().exchangeRates.push({
      id: "test-fx-jpy-cny-zero",
      base_code: "JPY",
      quote_code: "CNY",
      rate: 0,
      priced_at: "2026-12-12",
      source: "manual",
      updated_at: "2026-12-12T00:00:00Z",
      version: 1,
      device_id: "mock",
    });
    await expect(invoke("cumulative_pnl_native_total")).rejects.toMatchObject({
      code: "fx.rate-non-positive",
      params: ["JPY", "CNY", "0"],
    });

    db().exchangeRates = db().exchangeRates.filter((r) => r.id !== "test-fx-jpy-cny-zero");
    db().exchangeRates.push({
      id: "test-fx-cny-jpy-neg",
      base_code: "CNY",
      quote_code: "JPY",
      rate: -20,
      priced_at: "2026-12-12",
      source: "manual",
      updated_at: "2026-12-12T00:00:00Z",
      version: 1,
      device_id: "mock",
    });
    await expect(invoke("cumulative_pnl_native_total")).rejects.toMatchObject({
      code: "fx.reverse-rate-non-positive",
      params: ["CNY", "JPY", "-20"],
    });

    const baseOverview = await invoke<InvestmentOverview>("investment_overview");
    const reverse = db().exchangeRates.find((r) => r.id === "test-fx-cny-jpy-neg")!;
    reverse.rate = 20;
    const total = await invoke<{ total_cents: number; native_currency: string }>(
      "cumulative_pnl_native_total",
    );
    expect(total.total_cents).toBe(baseOverview.cumulative_pnl_cents + 50);
  });
});

describe("money_weighted_return_summary：按持仓实算三面", () => {
  it("by_instrument / by_account / total 与持仓浮盈除成本逐行一致，缺价行不出现", async () => {
    const holdings = await invoke<Holding[]>("list_holdings");
    const priced = holdings.filter((h) => h.latest_price_cents !== null);

    const summary = await invoke<MoneyWeightedReturnSummary>("money_weighted_return_summary", {
      range: null,
    });

    const expectedInstrumentOrder = [...priced]
      .sort(
        (a, b) =>
          compareText(a.account_id, b.account_id) || compareText(a.instrument_id, b.instrument_id),
      )
      .map((r) => `${r.account_id}:${r.instrument_id}`);
    const instrumentPairs = summary.by_instrument.map((r) => `${r.account_id}:${r.instrument_id}`);
    expect(instrumentPairs).toEqual(expectedInstrumentOrder);
    const instrumentIds = summary.by_instrument.map((r) => r.instrument_id);
    expect(new Set(instrumentIds)).toEqual(new Set(priced.map((h) => h.instrument_id)));
    for (const row of summary.by_instrument) {
      const holding = priced.find(
        (h) => h.account_id === row.account_id && h.instrument_id === row.instrument_id,
      );
      expect(holding).toBeDefined();
      expect(row.currency_code).toBe(holding!.cost_currency_code);
      expect(row.basis).toBe("cumulative");
      const expected = cumulativeRateOf([holding!]);
      if (expected === null) {
        expect(row.rate).toBeNull();
      } else {
        expect(row.rate).toBeCloseTo(expected, 12);
      }
    }

    const accounts = await invoke<Account[]>("list_accounts");
    const investmentAccounts = accounts.filter((a) => a.type === "investment");
    expect(new Set(summary.by_account.map((r) => r.account_id))).toEqual(
      new Set(investmentAccounts.map((a) => a.id)),
    );
    for (const row of summary.by_account) {
      expect(row.basis).toBe("cumulative");
      const account = investmentAccounts.find((a) => a.id === row.account_id);
      expect(row.account_name).toBe(account!.name);
      expect(row.currency_code).toBe(account!.currency_code);
      const expected = cumulativeRateOf(holdings.filter((h) => h.account_id === row.account_id));
      if (expected === null) {
        expect(row.rate).toBeNull();
      } else {
        expect(row.rate).toBeCloseTo(expected, 12);
      }
    }

    const currencies = [...new Set(holdings.map((h) => h.cost_currency_code))].sort();
    expect(summary.total.map((r) => r.currency_code)).toEqual(currencies);
    for (const row of summary.total) {
      expect(row.basis).toBe("cumulative");
      const expected = cumulativeRateOf(
        holdings.filter((h) => h.cost_currency_code === row.currency_code),
      );
      if (expected === null) {
        expect(row.rate).toBeNull();
      } else {
        expect(row.rate).toBeCloseTo(expected, 12);
      }
    }

    pushUnpricedHolding("test-hld-unpriced-mwr");
    const after = await invoke<MoneyWeightedReturnSummary>("money_weighted_return_summary", {
      range: null,
    });
    expect(after.by_instrument.map((r) => r.instrument_id)).toEqual(instrumentIds);
  });
});

describe("list_holdings：排序与行内算术", () => {
  it("按（账户, 标的）排序， priced 行市值 = 数量×现价、浮盈 = 市值 − 成本，本位币行 native 直填", async () => {
    const rows = await invoke<Holding[]>("list_holdings");
    const expectedOrder = [...rows]
      .sort(
        (a, b) =>
          compareText(a.account_id, b.account_id) || compareText(a.instrument_id, b.instrument_id),
      )
      .map((r) => r.id);
    expect(rows.map((r) => r.id)).toEqual(expectedOrder);

    const overview = await invoke<InvestmentOverview>("investment_overview");
    for (const row of rows) {
      if (row.latest_price_cents === null) continue;
      expect(row.market_value_cents).toBe(row.quantity * row.latest_price_cents);
      expect(row.unrealized_pnl_cents).toBe((row.market_value_cents ?? 0) - row.cost_basis_cents);
      if (row.cost_currency_code === overview.native_currency) {
        expect(row.native_market_value_cents).toBe(row.market_value_cents);
        expect(row.native_unrealized_pnl_cents).toBe(row.unrealized_pnl_cents);
      }
    }
  });

  it("自建缺价持仓行：价格与市值诸列恒空，数量与成本照登记行回出", async () => {
    pushUnpricedHolding("test-hld-unpriced-list");
    const rows = await invoke<Holding[]>("list_holdings");
    const row = rows.find((r) => r.id === "test-hld-unpriced-list");
    expect(row).toBeDefined();
    expect(row!.quantity).toBe(10);
    expect(row!.cost_basis_cents).toBe(100_000);
    expect(row!.latest_price_cents).toBeNull();
    expect(row!.latest_price_currency_code).toBeNull();
    expect(row!.market_value_cents).toBeNull();
    expect(row!.unrealized_pnl_cents).toBeNull();
    expect(row!.native_market_value_cents).toBeNull();
    expect(row!.native_unrealized_pnl_cents).toBeNull();
  });
});

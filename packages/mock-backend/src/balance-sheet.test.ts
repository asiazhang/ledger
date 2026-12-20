import { beforeEach, describe, expect, it } from "vitest";
import type { BalanceSheetReport, DashboardOverview, NetWorthTrendReport } from "@ledger/types";
import { installMockBackend } from "./index";
import { db } from "./state";
import { invoke } from "./tauri/core";
import { listen } from "./tauri/event";

beforeEach(() => {
  installMockBackend();
});

describe("资产负债表：balance_sheet", () => {
  it("净资产与首页 dashboard_overview 严格相等，且总资产 - 总负债 = 净资产", async () => {
    const [sheet, overview] = await Promise.all([
      invoke<BalanceSheetReport>("balance_sheet"),
      invoke<DashboardOverview>("dashboard_overview"),
    ]);

    expect(sheet.native_currency).toBe(overview.native_currency);
    expect(sheet.accounts_balance_cents).toBe(overview.accounts_balance_cents);
    expect(sheet.holdings_market_value_cents).toBe(overview.holdings_market_value_cents);
    expect(sheet.physical_assets_value_cents).toBe(overview.physical_assets_value_cents);
    expect(sheet.net_worth_cents).toBe(overview.net_worth_cents);
    expect(sheet.total_assets_cents - sheet.total_liabilities_cents).toBe(sheet.net_worth_cents);
  });

  it("归档账户照常计入，多币种账户按汇率折算，负债栏保留真实负号", async () => {
    const sheet = await invoke<BalanceSheetReport>("balance_sheet");
    const bankBucket = sheet.buckets.find((b) => b.key === "bank");
    expect(
      bankBucket?.accounts.some((a) => a.account_id === "mock-acc-bank-old" && a.is_archived),
    ).toBe(true);
    const usd = bankBucket?.accounts.find((a) => a.account_id === "mock-acc-usd");
    expect(usd?.currency_code).toBe("USD");
    expect(usd?.native_balance_cents).toBe(Math.round(200_000 * 7.148));
    const debtBucket = sheet.buckets.find((b) => b.key === "debt");
    expect(debtBucket?.side).toBe("liability");
    expect(debtBucket?.total_native_cents).toBeLessThan(0);
  });

  it("缺汇率整体报错 fail-closed", async () => {
    db().exchangeRates = db().exchangeRates.filter(
      (r) => !(r.base_code === "USD" || r.quote_code === "USD"),
    );
    await expect(invoke("balance_sheet")).rejects.toMatchObject({ code: "fx.rate-missing" });
  });

  it("读命令不发 ledger:changed", async () => {
    let count = 0;
    void listen("ledger:changed", () => {
      count += 1;
    });
    await invoke("balance_sheet");
    await invoke("net_worth_trend", { from: "2026-01-01", to: "2026-12-31" });
    expect(count).toBe(0);
  });
});

describe("历史净资产走势：net_worth_trend", () => {
  it("≤18 个月按月末采样，>18 个月切换季末，终点严格等于首页净资产", async () => {
    const [shortTrend, longTrend, overview] = await Promise.all([
      invoke<NetWorthTrendReport>("net_worth_trend", { from: "2026-01-01", to: "2026-12-31" }),
      invoke<NetWorthTrendReport>("net_worth_trend", { from: "2024-01-01", to: "2026-12-31" }),
      invoke<DashboardOverview>("dashboard_overview"),
    ]);

    expect(shortTrend.granularity).toBe("month");
    expect(longTrend.granularity).toBe("quarter");
    const lastShort = shortTrend.points[shortTrend.points.length - 1];
    expect(lastShort?.is_current_anchor).toBe(true);
    expect(lastShort?.net_worth_cents).toBe(overview.net_worth_cents);
    expect(shortTrend.missing_price_total).toBeGreaterThan(0);
  });

  it("已处置实物资产在处置日前计入、处置日当日及之后退出估值", async () => {
    const trend = await invoke<NetWorthTrendReport>("net_worth_trend", {
      from: "2026-08-01",
      to: "2026-10-31",
    });
    const aug = trend.points.find((p) => p.date === "2026-08-31");
    const sep = trend.points.find((p) => p.date === "2026-09-30");
    expect(aug?.physical_assets_value_cents).toBe(138_000 + 390_000 + 250_000);
    expect(sep?.physical_assets_value_cents).toBe(138_000 + 390_000);
  });
});

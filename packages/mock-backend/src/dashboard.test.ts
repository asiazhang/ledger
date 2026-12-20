import { beforeEach, describe, expect, it } from "vitest";
import type {
  Budget,
  CrossBookInvestmentSummary,
  DashboardOverview,
  FinancialFreedomOverview,
} from "@ledger/types";
import { installMockBackend } from "./index";
import { convertLegToNative } from "./investment_aggregates";
import { invoke } from "./tauri/core";
import { listen } from "./tauri/event";

beforeEach(() => {
  installMockBackend();
});

function captureLedgerChanged(): () => number {
  let count = 0;
  void listen("ledger:changed", () => {
    count++;
  });
  return () => count;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

describe("首页净资产全貌：dashboard_overview（三腿与域页签同源恒等）", () => {
  it("净资产 = 账户腿 + 持仓腿 + 实物腿，且三腿与各自域命令同批响应一致", async () => {
    const [dashboard, balances, overview, assets] = await Promise.all([
      invoke<DashboardOverview>("dashboard_overview"),
      invoke<Array<{ account: { currency_code: string }; balance_cents: number }>>(
        "list_account_balances",
      ),
      invoke<{ holdings_market_value_cents: number }>("investment_overview"),
      invoke<{ holding_total_native_cents: number }>("list_physical_assets", {}),
    ]);

    const accountsSum = balances.reduce(
      (sum, b) => sum + convertLegToNative(b.balance_cents, b.account.currency_code, "CNY"),
      0,
    );
    expect(dashboard.accounts_balance_cents).toBe(accountsSum);
    expect(dashboard.holdings_market_value_cents).toBe(overview.holdings_market_value_cents);
    expect(dashboard.physical_assets_value_cents).toBe(assets.holding_total_native_cents);
    expect(dashboard.net_worth_cents).toBe(
      dashboard.accounts_balance_cents +
        dashboard.holdings_market_value_cents +
        dashboard.physical_assets_value_cents,
    );
    expect(dashboard.native_currency).toBe("CNY");
  });
});

describe("财务自由度：financial_freedom（分子分母由同批响应实测）", () => {
  it("分子 = 投资概览可投资资产；分母 = list_budgets 月预算×12 + 年预算现算", async () => {
    const [freedom, overview, budgets] = await Promise.all([
      invoke<FinancialFreedomOverview>("financial_freedom"),
      invoke<{ investable_assets_cents: number }>("investment_overview"),
      invoke<Budget[]>("list_budgets"),
    ]);

    const denominator = budgets.reduce(
      (sum, b) => sum + (b.period === "monthly" ? b.amount_cents * 12 : b.amount_cents),
      0,
    );
    expect(freedom.numerator_cents).toBe(overview.investable_assets_cents);
    expect(freedom.denominator_cents).toBe(denominator);
    expect(freedom.ratio).toBe(
      denominator === 0 ? 0 : round1(((freedom.numerator_cents * 0.03) / denominator) * 100),
    );
    expect(freedom.coverage_years).toBe(
      denominator === 0 ? 0 : round1(freedom.numerator_cents / denominator),
    );
  });

  it("零分母（未设预算）：ratio 与覆盖年数均答 0，分子不回退", async () => {
    const before = await invoke<FinancialFreedomOverview>("financial_freedom");
    await invoke("delete_budget", { id: "mock-bud-food-monthly" });
    await invoke("delete_budget", { id: "mock-bud-edu-yearly" });
    const freedom = await invoke<FinancialFreedomOverview>("financial_freedom");
    expect(freedom.denominator_cents).toBe(0);
    expect(freedom.ratio).toBe(0);
    expect(freedom.coverage_years).toBe(0);
    expect(freedom.numerator_cents).toBe(before.numerator_cents);
  });
});

describe("跨账本投资汇总：cross_book_investment_summary（与投资概览同源）", () => {
  it("市值/未实现盈亏/可投资资产与投资概览一致；books 单行 included", async () => {
    const [summary, overview] = await Promise.all([
      invoke<CrossBookInvestmentSummary>("cross_book_investment_summary"),
      invoke<{
        holdings_market_value_cents: number;
        unrealized_pnl_cents: number;
        investable_assets_cents: number;
      }>("investment_overview"),
    ]);
    expect(summary.market_value_cents).toBe(overview.holdings_market_value_cents);
    expect(summary.unrealized_pnl_cents).toBe(overview.unrealized_pnl_cents);
    expect(summary.investable_assets_cents).toBe(overview.investable_assets_cents);
    expect(summary.books).toHaveLength(1);
    expect(summary.books[0]?.status).toBe("included");
    expect(summary.target_currency).toBe("CNY");
    expect(summary.converted).toBe(false);
  });
});

describe("纯读契约：全局聚合三命令不发失效信号", () => {
  it("三命令全调用后 ledger:changed 计数恒 0（信号契约只辖写路径）", async () => {
    const changed = captureLedgerChanged();
    await invoke("dashboard_overview");
    await invoke("financial_freedom");
    await invoke("cross_book_investment_summary");
    expect(changed()).toBe(0);
  });
});

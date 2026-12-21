import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { formatAmount } from "@ledger/money";
import type { BalanceSheetReport, NetWorthTrendReport } from "@ledger/types";
import BalanceSheetTab from "@/reports/BalanceSheetTab.vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { makeAccount } from "./factories";

vi.mock("vue-chartjs", async () => {
  const { LineChartStub } = await import("./line-chart-stub");
  return { Line: LineChartStub };
});

const mockSheet: BalanceSheetReport = {
  native_currency: "CNY",
  as_of_date: "2026-12-20",
  total_assets_cents: 150_000,
  total_liabilities_cents: 40_000,
  net_worth_cents: 110_000,
  accounts_balance_cents: 60_000,
  holdings_market_value_cents: 30_000,
  physical_assets_value_cents: 20_000,
  hidden_holdings_native_cents: 10_000,
  unpriced_holding_count: 1,
  buckets: [
    {
      key: "bank",
      side: "asset",
      total_native_cents: 100_000,
      accounts: [
        {
          account_id: "acc-old",
          account_name: "旧储蓄卡",
          account_type: "bank",
          currency_code: "CNY",
          balance_cents: 100_000,
          native_balance_cents: 100_000,
          holdings_native_cents: 0,
          total_native_cents: 100_000,
          is_archived: true,
          is_hidden: false,
          unpriced_holding_count: 0,
        },
      ],
      physical_assets: [],
    },
    {
      key: "investment",
      side: "asset",
      total_native_cents: 30_000,
      accounts: [
        {
          account_id: "acc-hid",
          account_name: "隐藏券商",
          account_type: "investment",
          currency_code: "CNY",
          balance_cents: 0,
          native_balance_cents: 0,
          holdings_native_cents: 30_000,
          total_native_cents: 30_000,
          is_archived: false,
          is_hidden: true,
          unpriced_holding_count: 1,
        },
      ],
      physical_assets: [],
    },
    {
      key: "physical_asset",
      side: "asset",
      total_native_cents: 20_000,
      accounts: [],
      physical_assets: [
        {
          asset_id: "pa-1",
          name: "金条",
          currency_code: "CNY",
          valuation_cents: 20_000,
          valuation_date: "2026-11-01",
          native_valuation_cents: 20_000,
        },
      ],
    },
    {
      key: "debt",
      side: "liability",
      total_native_cents: -40_000,
      accounts: [
        {
          account_id: "acc-debt",
          account_name: "房贷",
          account_type: "debt",
          currency_code: "CNY",
          balance_cents: -40_000,
          native_balance_cents: -40_000,
          holdings_native_cents: 0,
          total_native_cents: -40_000,
          is_archived: false,
          is_hidden: false,
          unpriced_holding_count: 0,
        },
      ],
      physical_assets: [],
    },
  ],
};

const mockTrend: NetWorthTrendReport = {
  native_currency: "CNY",
  granularity: "month",
  points: [
    {
      date: "2026-11-30",
      accounts_balance_cents: 55_000,
      holdings_market_value_cents: 25_000,
      physical_assets_value_cents: 20_000,
      net_worth_cents: 100_000,
      missing_price_count: 1,
      missing_fx_count: 0,
      is_current_anchor: false,
    },
    {
      date: "2026-12-20",
      accounts_balance_cents: 60_000,
      holdings_market_value_cents: 30_000,
      physical_assets_value_cents: 20_000,
      net_worth_cents: 110_000,
      missing_price_count: 0,
      missing_fx_count: 0,
      is_current_anchor: true,
    },
  ],
  missing_price_total: 1,
  missing_fx_total: 0,
};

beforeEach(() => {
  wireInvokeSeam({
    defaults: {
      report_date_range: { min_date: "2026-01-01", max_date: "2026-12-20" },
      balance_sheet: mockSheet,
      net_worth_trend: mockTrend,
    },
  });
});

describe("BalanceSheetTab 资产负债页签", () => {
  it("渲染当前时点资产负债表（含归档/隐藏持仓徽标、未录价提示）与内嵌期间控件的走势图", async () => {
    const wrapper = mount(BalanceSheetTab);
    await flushPromises();

    expect(wrapper.find('[data-testid="balance-sheet-as-of-tag"]').text()).toBe("当前时点");
    const cny = { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 };
    expect(wrapper.find('[data-testid="balance-sheet-total-assets"]').text()).toBe(
      formatAmount(150_000, cny),
    );
    expect(wrapper.find('[data-testid="balance-sheet-total-liabilities"]').text()).toBe(
      formatAmount(40_000, cny),
    );
    expect(wrapper.find('[data-testid="balance-sheet-net-worth"]').text()).toBe(
      formatAmount(110_000, cny),
    );
    expect(wrapper.find('[data-testid="balance-sheet-archived-badge"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="balance-sheet-hidden-badge"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="balance-sheet-hidden-holding-note"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="balance-sheet-unpriced-notice"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="net-worth-trend-range"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="net-worth-trend-missing-price"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="net-worth-trend-chart"]').exists()).toBe(true);
  });

  it("账户名可点下钻：普通账户去交易页、投资账户去投资明细（复用 AccountLink，#2552/#2544）", async () => {
    await wireInvokeSeam({
      defaults: {
        report_date_range: { min_date: "2026-01-01", max_date: "2026-12-20" },
        balance_sheet: mockSheet,
        net_worth_trend: mockTrend,
      },
      overrides: {
        list_accounts: [
          makeAccount({ id: "acc-old", name: "旧储蓄卡", type: "bank" }),
          makeAccount({ id: "acc-hid", name: "隐藏券商", type: "investment" }),
        ],
      },
      refreshReferenceStores: true,
    }).ready;
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/", name: "home", component: { template: "<div />" } },
        { path: "/transactions", name: "transactions", component: { template: "<div />" } },
        { path: "/investments", name: "investments", component: { template: "<div />" } },
      ],
    });
    await router.push({ name: "home" });
    await router.isReady();
    const wrapper = mount(BalanceSheetTab, { global: { plugins: [router] } });
    await flushPromises();

    const bankBtn = wrapper.get(
      '[data-testid="balance-sheet-account-acc-old"] button.account-link',
    );
    expect(bankBtn.text()).toBe("旧储蓄卡");
    await bankBtn.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("transactions");
    expect(router.currentRoute.value.query).toEqual({ account: "acc-old" });

    const invBtn = wrapper.get(
      '[data-testid="balance-sheet-account-acc-hid"] button.account-link',
    );
    expect(invBtn.text()).toBe("隐藏券商");
    await invBtn.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("investments");
    expect(router.currentRoute.value.query).toEqual({ tab: "detail", account: "acc-hid" });
  });

  it("当期缺汇率 fail-closed：仅展示错误提示与重试按钮，不输出残缺合计", async () => {
    wireInvokeSeam({
      defaults: {
        report_date_range: { min_date: "2026-01-01", max_date: "2026-12-20" },
        net_worth_trend: mockTrend,
      },
      overrides: {
        balance_sheet: () => Promise.reject(new Error("未找到 USD -> CNY 的汇率")),
      },
    });
    const wrapper = mount(BalanceSheetTab);
    await flushPromises();

    expect(wrapper.find('[data-testid="balance-sheet-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="balance-sheet-summary"]').exists()).toBe(false);
    expect(mockInvoke).toHaveBeenCalledWith("balance_sheet");
  });
});

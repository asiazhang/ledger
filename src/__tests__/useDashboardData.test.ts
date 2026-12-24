import { beforeEach, describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent } from "vue";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { withSetup } from "@ledger/test-support/mount";
import { registerToastSink } from "@ledger/loadable";
import { useReferenceStore } from "@/stores/reference";
import { useDashboardData } from "@/dashboard/useDashboardData";
import { makeFakeSink, makeFinancialFreedom, makeOverview, resetToastSink } from "./factories";

const mockOverview = makeOverview({ net_worth_cents: 1234567, accounts_balance_cents: 1000000 });
const mockFreedom = makeFinancialFreedom();
const mockBudget = {
  year: 2026,
  annual_budget_total_cents: 1200000,
  spent_cents: 300000,
  remaining_cents: 900000,
  over_budget: false,
  native_currency: "CNY",
};
const mockBalanceSheet = {
  as_of: "2026-12-25",
  native_currency: "CNY",
  total_assets_cents: 2000000,
  total_liabilities_cents: 500000,
  net_worth_cents: 1500000,
  asset_buckets: [],
  liability_buckets: [],
};
const mockTrend = {
  from: "2026-01-01",
  to: "2026-12-25",
  native_currency: "CNY",
  points: [],
};

const now = new Date();
const curMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
const prevMonthKey = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}`;

const BASE_DEFAULTS = {
  dashboard_overview: mockOverview,
  financial_freedom: mockFreedom,
  budget_annual_summary: mockBudget,
  balance_sheet: mockBalanceSheet,
  net_worth_trend: mockTrend,
  monthly_summary: [
    {
      month: prevMonthKey,
      income_cents: 500000,
      expense_cents: 200000,
      refund_cents: 0,
    },
    {
      month: curMonthKey,
      income_cents: 600000,
      expense_cents: 250000,
      refund_cents: 0,
    },
  ],
  list_holdings: [],
  list_instruments: { items: [], total: 0, page: 1, page_size: 500 },
  cumulative_pnl_native_total: { total_cents: 0, native_currency: "CNY" },
  list_scheduled_transactions: [],
  subscription_spend_overview: {
    this_month_native_cents: 0,
    projected_month_native_cents: 0,
    native_currency: "CNY",
  },
  savings_goal_progress: [],
  list_accounts: [{ id: "acc-1" }],
  report_date_range: { min_date: "2026-01-01", max_date: "2026-12-25" },
};

const Host = defineComponent({
  setup() {
    return { data: useDashboardData() };
  },
  template: "<div />",
});

beforeEach(async () => {
  wireInvokeSeam({ defaults: BASE_DEFAULTS });
  resetToastSink();
  const store = useReferenceStore();
  await store.refresh();
  mockInvoke.mockClear();
});

describe("useDashboardData 概览数据生命周期收口（issue #2612）", () => {
  it("挂载即并行首跑且不重复触发 usePortfolioOverview 的 list_holdings", async () => {
    const sink = makeFakeSink();
    registerToastSink(sink);
    const wrapper = mount(Host);
    await flushPromises();

    const { overview, freedom, budget, monthly, prevMonth, sheet, emptyLedger } = wrapper.vm.data;
    expect(overview.loading).toBe(false);
    expect(overview.error).toBeNull();
    expect(overview.data).toEqual(mockOverview);
    expect(freedom.data).toEqual(mockFreedom);
    expect(budget.data).toEqual(mockBudget);
    expect(monthly.loaded).toBe(true);
    expect(prevMonth.hasData).toBe(true);
    expect(sheet.data).toEqual(mockBalanceSheet);
    expect(emptyLedger.resolved).toBe(true);
    expect(emptyLedger.isEmpty).toBe(false);

    const holdingCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_holdings");
    expect(holdingCalls).toHaveLength(1);
    expect(sink.error).not.toHaveBeenCalled();
  });

  it("overview 报错时兜底为空、触发 toast，非 Error 字符串也可兜底", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        dashboard_overview: () => Promise.reject(new Error("缺少 USD→CNY 汇率，无法折算")),
      },
    });
    const sink = makeFakeSink();
    registerToastSink(sink);
    const { overview } = withSetup(() => useDashboardData());
    await overview.refresh();
    expect(overview.loading).toBe(false);
    expect(overview.data).toBeNull();
    expect(overview.error).toBe("缺少 USD→CNY 汇率，无法折算");
    expect(sink.error).toHaveBeenCalledWith("缺少 USD→CNY 汇率，无法折算");

    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: { dashboard_overview: () => Promise.reject("缺汇率") },
    });
    await overview.refresh();
    expect(overview.error).toBe("缺汇率");
  });

  it("overview / freedom / budget 成功后再次报错保留旧值并可重试恢复", async () => {
    const { overview, freedom, budget } = withSetup(() => useDashboardData());
    await Promise.all([overview.refresh(), freedom.refresh(), budget.refresh()]);
    expect(overview.data).toEqual(mockOverview);
    expect(freedom.data).toEqual(mockFreedom);
    expect(budget.data).toEqual(mockBudget);

    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        dashboard_overview: () => Promise.reject(new Error("缺少 HKD→CNY 汇率")),
        financial_freedom: () => Promise.reject("缺汇率"),
        budget_annual_summary: () => Promise.reject(new Error("预算读取失败")),
      },
    });
    await Promise.all([overview.refresh(), freedom.refresh(), budget.refresh()]);
    expect(overview.data).toEqual(mockOverview);
    expect(overview.error).toBe("缺少 HKD→CNY 汇率");
    expect(freedom.data).toEqual(mockFreedom);
    expect(freedom.error).toBe("缺汇率");
    expect(budget.data).toEqual(mockBudget);
    expect(budget.error).toBe("预算读取失败");

    wireInvokeSeam({ defaults: BASE_DEFAULTS });
    await Promise.all([overview.refresh(), freedom.refresh(), budget.refresh()]);
    expect(overview.error).toBeNull();
    expect(freedom.error).toBeNull();
    expect(budget.error).toBeNull();
  });

  it("sheet 与 prevMonth 保持 silent 且失败时清空旧值（fail-closed）", async () => {
    const sink = makeFakeSink();
    registerToastSink(sink);
    const { sheet, prevMonth } = withSetup(() => useDashboardData());
    await Promise.all([sheet.refresh(), prevMonth.refresh()]);
    expect(sheet.data).toEqual(mockBalanceSheet);
    expect(prevMonth.hasData).toBe(true);

    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        balance_sheet: () => Promise.reject(new Error("缺少 USD→CNY 汇率")),
        monthly_summary: () => Promise.reject(new Error("月汇总失败")),
      },
    });
    await Promise.all([sheet.refresh(), prevMonth.refresh()]);
    expect(sheet.data).toBeNull();
    expect(sheet.error).toBe("缺少 USD→CNY 汇率");
    expect(prevMonth.data).toBeNull();
    expect(prevMonth.hasData).toBe(false);
    expect(prevMonth.error).toBe("月汇总失败");
    expect(sink.error).not.toHaveBeenCalled();

    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        monthly_summary: () => [],
      },
    });
    await prevMonth.refresh();
    expect(prevMonth.error).toBeNull();
    expect(prevMonth.data).toBeNull();
    expect(prevMonth.hasData).toBe(false);
  });

  it("emptyLedger 走 silent UseLoadable：报错不弹 toast 且回落为非空账本", async () => {
    const sink = makeFakeSink();
    registerToastSink(sink);
    const { emptyLedger } = withSetup(() => useDashboardData());
    await flushPromises();
    sink.error.mockClear();

    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_accounts: () => Promise.reject(new Error("网络错误")),
      },
    });
    await emptyLedger.refresh();
    expect(emptyLedger.resolved).toBe(true);
    expect(emptyLedger.isEmpty).toBe(false);
    expect(sink.error).not.toHaveBeenCalled();

    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_accounts: () => [],
        report_date_range: () => ({ min_date: null, max_date: null }),
      },
    });
    await emptyLedger.refresh();
    expect(emptyLedger.resolved).toBe(true);
    expect(emptyLedger.isEmpty).toBe(true);
  });

  it("emptyLedger 过期请求晚于新请求启动时不会提前将 resolved 置为 true", async () => {
    const deferreds: Array<{ resolve: (v: unknown) => void; reject: (r?: unknown) => void }> = [];

    wireInvokeSeam({
      defaults: {
        ...BASE_DEFAULTS,
        report_date_range: { min_date: null, max_date: null },
      },
      overrides: {
        list_accounts: () =>
          new Promise((resolve, reject) => {
            deferreds.push({ resolve, reject });
          }),
      },
    });

    const { emptyLedger } = withSetup(() => useDashboardData());
    const second = emptyLedger.refresh();
    expect(deferreds).toHaveLength(2);

    deferreds[0]!.reject(new Error("stale error"));
    await flushPromises();
    expect(emptyLedger.resolved).toBe(false);

    deferreds[1]!.resolve([]);
    await second;
    expect(emptyLedger.resolved).toBe(true);
    expect(emptyLedger.isEmpty).toBe(true);
  });

  it("refreshAll 触发全部 11 路数据刷新", async () => {
    const { refreshAll } = withSetup(() => useDashboardData());
    mockInvoke.mockClear();
    await refreshAll();

    const called = new Set(mockInvoke.mock.calls.map(([cmd]) => cmd));
    for (const cmd of [
      "dashboard_overview",
      "monthly_summary",
      "balance_sheet",
      "net_worth_trend",
      "budget_annual_summary",
      "financial_freedom",
      "list_holdings",
      "list_scheduled_transactions",
      "savings_goal_progress",
      "list_accounts",
      "report_date_range",
    ]) {
      expect(called.has(cmd)).toBe(true);
    }
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  mockInvoke,
  wireInvokeSeam,
  type InvokeSeamOverride,
} from "@ledger/test-support/invoke-mock";
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { findButton, probeColor } from "@ledger/test-support/dom";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { hoverTipText } from "@ledger/test-support/tooltip";
import { nextTick } from "vue";
import { applyLocale } from "@ledger/i18n";
import DashboardView from "@/views/DashboardView.vue";
import TransactionForm from "@/transaction/TransactionForm.vue";
import { amountPrivacyEnabled, formatAmount } from "@ledger/money";
import { useReferenceStore } from "@/stores/reference";
import { useAppStore } from "@/stores/app";
import { pnlSemanticColor } from "@ledger/theme/semantic-colors";
import { NButton, NCard, NGrid, NModal, NProgress } from "naive-ui";
import { accentColor } from "@ledger/theme/overrides";
import {
  makeAccount,
  makeFinancialFreedom,
  makeHolding,
  makeOverview,
  makeSavingsGoal,
  makeSavingsGoalProgress,
  mockHoldings,
  mockInstruments,
} from "./factories";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import type { ScheduledTransactionWithExt, SubscriptionSpendOverview } from "@ledger/types";

const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));
vi.mock("vue-chartjs", async () => {
  const { LineChartStub } = await import("./line-chart-stub");
  return { Line: LineChartStub };
});
import type { Account, Currency, MonthlySummary } from "@ledger/types";

const mockCurrencies: Currency[] = [
  { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
  { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
];

const [cny] = mockCurrencies;

const mockAccounts: Account[] = [
  {
    id: "acc-1",
    name: "现金",
    type: "cash",
    currency_code: "CNY",
    initial_balance_cents: 10000,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    is_hidden: false,
    is_archived: false,
  },
];

const mockOverview = makeOverview();

let mockMonthlySummary: MonthlySummary[] = [];

function setCurrentMonthSummary(summary: Omit<MonthlySummary, "month">) {
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  mockMonthlySummary = [{ month: monthKey, ...summary }];
}

const BASE_DEFAULTS = {
  list_holdings: mockHoldings,
  list_instruments: { items: mockInstruments, total: mockInstruments.length },
  cumulative_pnl_native_total: { total_cents: 48000, native_currency: "CNY" },
  dashboard_overview: mockOverview,
  financial_freedom: makeFinancialFreedom(),
  budget_annual_summary: {
    annual_budget_total_cents: 1_200_000,
    spent_cents: 300_000,
    over_budget: false,
  },
  balance_sheet: {
    native_currency: "CNY",
    as_of_date: "2026-12-20",
    total_assets_cents: 150_000,
    total_liabilities_cents: 26_544,
    net_worth_cents: 123_456,
    accounts_balance_cents: 100_000,
    holdings_market_value_cents: 23_456,
    physical_assets_value_cents: 0,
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
        accounts_balance_cents: 80_000,
        holdings_market_value_cents: 20_000,
        physical_assets_value_cents: 0,
        net_worth_cents: 100_000,
        missing_price_count: 1,
        missing_fx_count: 1,
        is_current_anchor: false,
      },
      {
        date: "2026-11-30",
        accounts_balance_cents: 90_000,
        holdings_market_value_cents: 20_000,
        physical_assets_value_cents: 0,
        net_worth_cents: 110_000,
        missing_price_count: 1,
        missing_fx_count: 0,
        is_current_anchor: false,
      },
      {
        date: "2026-12-20",
        accounts_balance_cents: 100_000,
        holdings_market_value_cents: 23_456,
        physical_assets_value_cents: 0,
        net_worth_cents: 123_456,
        missing_price_count: 0,
        missing_fx_count: 0,
        is_current_anchor: true,
      },
    ],
    missing_price_total: 2,
    missing_fx_total: 1,
  },
  list_scheduled_transactions: [] as ScheduledTransactionWithExt[],
  get_scheduled_transaction_detail: {
    core: { currency_code: "CNY" },
    pending_occurrences: [],
    occurrences: [],
    completed_occurrences: 0,
    completed_amount_cents: 0,
  },
  subscription_spend_overview: {
    native_currency: "CNY",
    this_month_native_cents: 0,
    this_year_native_cents: 0,
    months: [],
    rows: [],
    projected_month_native_cents: 0,
    projected_year_native_cents: 0,
  } as SubscriptionSpendOverview,
  savings_goal_progress: [],
};

const BASE_OVERRIDES = {
  list_currencies: mockCurrencies,
  list_categories: [],
  monthly_summary: () => mockMonthlySummary,
};

beforeEach(async () => {
  pushMock.mockClear();
  mockMonthlySummary = [];
  wireInvokeSeam({ defaults: BASE_DEFAULTS, overrides: BASE_OVERRIDES });
  const store = useReferenceStore();
  await store.refresh();
});

async function mountView() {
  const wrapper = mount(DashboardView);
  await flushPromises();
  return wrapper;
}

describe("DashboardView 界面语言切换（issue #342 / #351）", () => {
  it("en-US 下卡片标题与标签渲染英文文案，切回 zh-CN 恢复中文", async () => {
    try {
      await applyLocale("en-US");
      await nextTick();
      const wrapper = await mountView();
      const text = wrapper.text();
      expect(text).toContain("Net Worth");
      expect(text).toContain("This Month");
      expect(text).toContain("Income");
      expect(text).toContain("Net Expense");
      expect(wrapper.find('[data-testid="investment-overview-card"]').text()).toContain(
        "Total Market Value",
      );
      expect(wrapper.find('[data-testid="investment-overview-card"]').text()).toContain(
        "Holding P&L",
      );
      expect(wrapper.find('[data-testid="dashboard-total-cumulative-pnl"]').text()).toContain(
        "Cumulative P&L",
      );
      expect(wrapper.find('[data-testid="financial-freedom-card"]').text()).toContain(
        "Financial Freedom",
      );
      expect(wrapper.find('[data-testid="financial-freedom-stage"]').text()).toContain(
        "Accumulating",
      );
      expect(wrapper.find('[data-testid="financial-freedom-card"]').text()).not.toContain("积累期");
    } finally {
      await applyLocale("zh-CN");
      await nextTick();
    }
  });
});

describe("DashboardView 净资产总览卡（issue #143）", () => {
  it("首页顶部呈现净资产总览卡：本位币单一主数字", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="net-worth-card"]');
    expect(card.exists()).toBe(true);
    expect(card.text()).toContain("净资产");
    expect(card.text()).toContain(formatAmount(123456, cny));
    expect(card.find('[data-testid="net-worth-info"]').exists()).toBe(true);
  });

  it("卡内下钻：点「查看账户明细」跳账户页（总览屏唯一动作）", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="net-worth-card"]');
    const action = card.find('[data-testid="net-worth-view-accounts"]');
    expect(action.exists()).toBe(true);
    await action.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "accounts" });
  });

  it("命令报错（如缺汇率）时卡片显示提示文案而非空数字或崩溃", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        dashboard_overview: () => Promise.reject(new Error("缺少 USD→CNY 汇率，无法折算")),
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="net-worth-card"]');
    expect(card.text()).toContain("净资产");
    expect(card.text()).toContain("缺少 USD→CNY 汇率，无法折算");
    expect(card.text()).not.toContain(formatAmount(0, cny));
  });
});

describe("DashboardView 投资概览卡（issue #145）", () => {
  it("有持仓时展示总市值、持仓收益与累计收益，无行情行不以零计入", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="investment-overview-card"]');
    expect(card.exists()).toBe(true);
    expect(card.text()).toContain("总市值");
    expect(card.text()).toContain(formatAmount(150000, cny));
    expect(card.find('[data-testid="dashboard-total-unrealized-pnl-value"]').text()).toBe(
      formatAmount(30000, cny),
    );
    expect(card.find('[data-testid="dashboard-total-unrealized-pnl-missing-price"]').text()).toBe(
      "1 只持仓因缺现价未计入。",
    );
    expect(card.find('[data-testid="dashboard-total-cumulative-pnl"]').text()).toBe(
      `累计收益${formatAmount(48000, cny)}`,
    );
    expect(card.text()).not.toContain(formatAmount(0, cny));
    expect(card.text()).not.toContain("未实现盈亏");
  });

  it("投资概览三卡：盈亏两卡按符号着盈亏涨跌色、市值卡不着色，三卡各带口径说明", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="investment-overview-card"]');
    const theme = useAppStore().theme;
    const inlineColors = (testId: string) =>
      card
        .findAll(`[data-testid="${testId}-value"] span[style]`)
        .map((s) => (s.element as HTMLElement).style.color);
    expect(inlineColors("dashboard-total-market-value")).toEqual([]);
    expect(inlineColors("dashboard-total-unrealized-pnl")).toEqual([
      probeColor(pnlSemanticColor(30000, theme)),
    ]);
    expect(inlineColors("dashboard-total-cumulative-pnl")).toEqual([
      probeColor(pnlSemanticColor(48000, theme)),
    ]);
    expect(card.findAll(".n-statistic-value")).toHaveLength(3);
    for (const id of [
      "dashboard-total-market-value",
      "dashboard-total-unrealized-pnl",
      "dashboard-total-cumulative-pnl",
    ]) {
      expect(card.find(`[data-testid="${id}-info"]`).exists(), id).toBe(true);
    }
    const tip = await hoverTipText(
      card.find('[data-testid="dashboard-total-cumulative-pnl-info"]'),
    );
    expect(tip).toContain("累计分红");
  });

  it("投资概览卡口径说明挂 wholeLedger 作用域句（与持仓页 filtered 变体分家，issue #1369）", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="investment-overview-card"]');
    const tip = await hoverTipText(card.find('[data-testid="dashboard-total-market-value-info"]'));
    expect(tip).toContain("覆盖全账本的持仓");
    expect(tip).not.toContain("随当前搜索与账户过滤收窄");
    wrapper.unmount();
  });

  it("多币种持仓折本位币单值：不再分组拼接，累计收益同单值（issue #1797）", async () => {
    const usdAccount = makeAccount({ id: "acc-2", name: "美股账户", currency_code: "USD" });
    const usdHolding = makeHolding({
      id: "h-3",
      instrument_id: "inst-2",
      account_id: "acc-2",
      cost_currency_code: "USD",
      latest_price_cents: 3000,
      latest_price_currency_code: "USD",
      market_value_cents: 3000,
      unrealized_pnl_cents: -500,
      native_market_value_cents: 21000,
      native_unrealized_pnl_cents: -3500,
    });
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_holdings: [mockHoldings[0], usdHolding],
        list_accounts: [mockAccounts[0], usdAccount],
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="investment-overview-card"]');
    expect(card.find('[data-testid="dashboard-total-market-value-value"]').text()).toBe(
      formatAmount(171000, cny),
    );
    expect(card.find('[data-testid="dashboard-total-unrealized-pnl-value"]').text()).toBe(
      formatAmount(26500, cny),
    );
    expect(card.find('[data-testid="dashboard-total-cumulative-pnl-value"]').text()).toBe(
      formatAmount(48000, cny),
    );
    expect(card.text()).not.toContain(" / ");
  });

  it("已投资标的超前端取数上限时卡上提示映射可能不完整（issue #2317）", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_instruments: { items: mockInstruments, total: 501 },
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="investment-overview-card"]');
    expect(card.find('[data-testid="dashboard-investment-mapping-truncated"]').text()).toContain(
      "映射可能不完整",
    );
  });

  it("未超限时投资概览卡不显示映射不完整提示（issue #2317）", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="investment-overview-card"]');
    expect(card.find('[data-testid="dashboard-investment-mapping-truncated"]').exists()).toBe(
      false,
    );
  });

  it("无任何持仓时卡片保留，空态占位而非统计数字", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_holdings: [],
        list_instruments: { items: [], total: 0 },
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="investment-overview-card"]');
    expect(card.exists()).toBe(true);
    expect(card.text()).toContain("暂无持仓");
    expect(card.text()).not.toContain("总市值");
  });

  it("有持仓但全部无行情时空值分支：合计统计降级为「-」并标注缺价计数", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_holdings: [mockHoldings[1]],
        list_instruments: { items: [mockInstruments[1]], total: 1 },
        cumulative_pnl_native_total: { total_cents: 0, native_currency: "CNY" },
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="investment-overview-card"]');
    expect(card.exists()).toBe(true);
    expect(card.text()).toContain("总市值");
    expect(card.find('[data-testid="dashboard-total-market-value-value"]').text()).toBe("-");
    expect(card.find('[data-testid="dashboard-total-unrealized-pnl-value"]').text()).toBe("-");
    expect(card.find('[data-testid="dashboard-total-market-value-missing-price"]').text()).toBe(
      "1 只持仓因缺现价未计入。",
    );
    expect(card.find('[data-testid="dashboard-total-cumulative-pnl-value"]').text()).toBe(
      formatAmount(0, cny),
    );
  });
});

describe("DashboardView 本年度预算卡（年度汇总口径）", () => {
  it("展示年度预算总额与本年已支、正常态标签与 25% 进度；位于投资概览之后、自由度之前", async () => {
    const wrapper = await mountView();
    const ids = wrapper.findAll('[data-testid$="-card"]').map((w) => w.attributes("data-testid"));
    const budgetIdx = ids.indexOf("dashboard-budget-card");
    expect(budgetIdx).toBeGreaterThan(ids.indexOf("investment-overview-card"));
    expect(budgetIdx).toBeLessThan(ids.indexOf("financial-freedom-card"));

    const card = wrapper.find('[data-testid="dashboard-budget-card"]');
    expect(card.find('[data-testid="dashboard-budget-total"]').text()).toBe(
      formatAmount(1_200_000, cny),
    );
    expect(card.find('[data-testid="dashboard-budget-spent"]').text()).toBe(
      formatAmount(300_000, cny),
    );
    expect(card.find('[data-testid="dashboard-budget-stage"]').text()).toBe("正常");
    const bar = card.findComponent(NProgress);
    expect(bar.props("percentage")).toBe(25);
    expect(bar.props("status")).toBe("default");
    expect(card.text()).toContain("月预算按 ×12 年化计入总额");
  });

  it("预算卡标题区可下钻去预算页（#2302）", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-budget-card"]');
    const link = card.find('[data-testid="dashboard-budget-link"]');
    expect(link.exists()).toBe(true);
    expect(link.text()).toContain("查看预算");
    await link.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "budget" });
  });

  it("超标时标签转已超标、进度条转错误色", async () => {
    wireInvokeSeam({
      defaults: {
        ...BASE_DEFAULTS,
        budget_annual_summary: {
          annual_budget_total_cents: 1_000_000,
          spent_cents: 1_500_000,
          over_budget: true,
        },
      },
      overrides: BASE_OVERRIDES,
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-budget-card"]');
    expect(card.find('[data-testid="dashboard-budget-stage"]').text()).toBe("已超标");
    expect(card.findComponent(NProgress).props("status")).toBe("error");
    expect(card.findComponent(NProgress).props("percentage")).toBe(100);
  });

  it("命令报错时卡内警告而非半截数字（重试即再取）", async () => {
    const retry = vi.fn(() => Promise.reject(new Error("本年预算汇总读取失败")));
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: { ...BASE_OVERRIDES, budget_annual_summary: retry },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-budget-card"]');
    expect(card.text()).toContain("本年预算汇总读取失败");
    expect(card.find('[data-testid="dashboard-budget-total"]').exists()).toBe(false);
  });
});

describe("DashboardView 财务自由度卡（issue #344）", () => {
  it("卡片位于投资概览卡之后（末位）", async () => {
    const wrapper = await mountView();
    const ids = wrapper.findAll('[data-testid$="-card"]').map((w) => w.attributes("data-testid"));
    const freedomIdx = ids.indexOf("financial-freedom-card");
    expect(freedomIdx).toBeGreaterThan(ids.indexOf("investment-overview-card"));
  });

  it("展示大字百分比、进度条、分子/分母金额、覆盖年数与阶段标签", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="financial-freedom-card"]');
    expect(card.find('[data-testid="financial-freedom-ratio"]').text()).toBe("7.5%");
    expect(card.find('[data-testid="financial-freedom-stage"]').text()).toBe("积累期");
    expect(card.text()).toContain(`可投资资产 ${formatAmount(500000, cny)}`);
    expect(card.text()).toContain(`年度预算总额 ${formatAmount(2000000, cny)}`);
    expect(card.text()).toContain("可覆盖 0.3 年");
    const bar = card.findComponent(NProgress);
    expect(bar.props("percentage")).toBe(7.5);
    expect(bar.props("status")).not.toBe("success");
  });

  it("阶段标签三档边界：<30% 积累期 / 30–100% 接近自由 / ≥100% 财务自由", async () => {
    const stageOf = async (ratio: number) => {
      wireInvokeSeam({
        defaults: BASE_DEFAULTS,
        overrides: { ...BASE_OVERRIDES, financial_freedom: makeFinancialFreedom({ ratio }) },
      });
      const wrapper = await mountView();
      return wrapper.find('[data-testid="financial-freedom-stage"]').text();
    };
    expect(await stageOf(29.9)).toBe("积累期");
    expect(await stageOf(30)).toBe("接近自由");
    expect(await stageOf(99.9)).toBe("接近自由");
    expect(await stageOf(100)).toBe("财务自由");
  });

  it("≥100% 进度条封顶 100；>100% 百分比原文呈现", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: { ...BASE_OVERRIDES, financial_freedom: makeFinancialFreedom({ ratio: 150 }) },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="financial-freedom-card"]');
    expect(card.find('[data-testid="financial-freedom-ratio"]').text()).toBe("150%");
    const bar = card.findComponent(NProgress);
    expect(bar.props("status")).toBe("default");
    expect(bar.props("percentage")).toBe(100);
  });

  it("零分母（未设预算）仅显示轻量提示、不回退实际支出（#2518 同行去重：主按钮留给预算卡）", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        financial_freedom: makeFinancialFreedom({
          ratio: 0,
          denominator_cents: 0,
          coverage_years: 0,
        }),
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="financial-freedom-card"]');
    expect(card.text()).toContain("设置预算后解锁财务自由度");
    expect(card.text()).not.toContain("%");
    expect(card.text()).not.toContain(cny.symbol);
    expect(card.findComponent(NProgress).exists()).toBe(false);
    expect(findButton(card, "去设置预算", { exact: true })).toBeFalsy();
    expect(
      card
        .findAllComponents(NButton)
        .filter((b: VueWrapper<InstanceType<typeof NButton>>) => b.props("type") === "primary"),
    ).toHaveLength(0);
  });

  it("零资产显示 0%（起点清晰可见而非功能消失）", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        financial_freedom: makeFinancialFreedom({ ratio: 0, numerator_cents: 0 }),
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="financial-freedom-card"]');
    expect(card.find('[data-testid="financial-freedom-ratio"]').text()).toBe("0%");
    expect(card.find('[data-testid="financial-freedom-stage"]').text()).toBe("积累期");
  });

  it("缺汇率时卡内警告提示，可重试恢复", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        financial_freedom: () => Promise.reject(new Error("缺少 USD→CNY 汇率，无法折算")),
      },
    });
    const wrapper = await mountView();
    let card = wrapper.find('[data-testid="financial-freedom-card"]');
    expect(card.text()).toContain("缺少 USD→CNY 汇率，无法折算");
    expect(card.text()).not.toContain("%");

    wireInvokeSeam({ defaults: BASE_DEFAULTS, overrides: BASE_OVERRIDES });
    const retry = findButton(card, "重试", { exact: true });
    expect(retry).toBeTruthy();
    await retry!.trigger("click");
    await flushPromises();
    card = wrapper.find('[data-testid="financial-freedom-card"]');
    expect(card.find('[data-testid="financial-freedom-ratio"]').text()).toBe("7.5%");
  });
});

describe("DashboardView 财务自由度卡计算口径提示（tooltip）", () => {
  it("标题旁信息图标悬停展示计算口径：公式、分子/分母构成与 3% 提取率", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="financial-freedom-card"]');
    const trigger = card.find('[data-testid="financial-freedom-info"]');
    expect(trigger.exists()).toBe(true);
    expect(document.body.textContent).not.toContain("安全提取率");

    const text = await hoverTipText(trigger);
    expect(text).toContain("可投资资产 × 3% ÷ 年度预算总额");
    expect(text).toContain("持仓市值 + 投资账户余额");
    expect(text).toContain("月度预算 × 12 + 年度预算");
    expect(text).toContain("安全提取率");
  });
});

describe("DashboardView 快速记账与最近交易移除（issue #141）", () => {
  it("不再渲染快速记账表单（TransactionForm）", async () => {
    const wrapper = await mountView();
    expect(wrapper.findComponent(TransactionForm).exists()).toBe(false);
    expect(wrapper.text()).not.toContain("快速记账");
  });

  it("不再渲染最近交易列表", async () => {
    const wrapper = await mountView();
    expect(wrapper.text()).not.toContain("最近交易");
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "list_transactions")).toBe(false);
  });

  it("不再渲染逐账户余额卡片（逐账户明细归账户页，首页只呈现聚合全貌）", async () => {
    const wrapper = await mountView();
    expect(wrapper.text()).not.toContain("现金");
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "list_account_balances")).toBe(false);
  });
});

describe("DashboardView 本月收支卡（issue #144）", () => {
  it("三格口径：收入=净收入、净支出=毛支出−退款、结余=收入−净支出", async () => {
    setCurrentMonthSummary({ income_cents: 100000, expense_cents: 80000, refund_cents: 5000 });
    const wrapper = await mountView();
    const text = wrapper.text();
    expect(text).toContain("本月收支");
    expect(text).toContain(`收入${formatAmount(100000, cny)}`);
    expect(text).toContain(`净支出${formatAmount(75000, cny)}`);
    expect(text).toContain(`结余${formatAmount(25000, cny)}`);
  });

  it("净支出与预算消耗、分类占比口径一致（退款冲减而非单列）", async () => {
    setCurrentMonthSummary({ income_cents: 0, expense_cents: 12345, refund_cents: 2345 });
    const wrapper = await mountView();
    expect(wrapper.text()).toContain(`净支出${formatAmount(10000, cny)}`);
  });

  it("按月区间直取：只请求当月 from/to，结果与整年取数后 find 当月等价（issue #2317）", async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const monthKey = `${year}-${String(month).padStart(2, "0")}`;
    const prevKey =
      month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
    const allRows: MonthlySummary[] = [
      { month: prevKey, income_cents: 111, expense_cents: 222, refund_cents: 3 },
      { month: monthKey, income_cents: 100000, expense_cents: 80000, refund_cents: 5000 },
    ];
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        monthly_summary: (args?: { from?: string | null; to?: string | null }) => {
          if (args?.from && args?.to) {
            return allRows.filter(
              (r) => `${r.month}-01` >= args.from! && r.month <= args.to!.slice(0, 7),
            );
          }
          return allRows;
        },
      },
    });
    const wrapper = await mountView();
    const text = wrapper.text();
    expect(text).toContain(`收入${formatAmount(100000, cny)}`);
    expect(text).toContain(`净支出${formatAmount(75000, cny)}`);
    expect(text).toContain(`结余${formatAmount(25000, cny)}`);
    const monthlyCall = mockInvoke.mock.calls.find(([cmd]) => cmd === "monthly_summary");
    const lastDay = new Date(year, month, 0).getDate();
    expect(monthlyCall![1]).toMatchObject({
      from: `${monthKey}-01`,
      to: `${monthKey}-${String(lastDay).padStart(2, "0")}`,
    });
  });

  it("当月无交易行时三格显示 0", async () => {
    mockMonthlySummary = [
      { month: "1999-01", income_cents: 999, expense_cents: 888, refund_cents: 7 },
    ];
    const wrapper = await mountView();
    expect(wrapper.text()).toContain(
      `收入${formatAmount(0, cny)}净支出${formatAmount(0, cny)}结余${formatAmount(0, cny)}`,
    );
    expect(wrapper.text()).not.toContain("净支出已抵减本月退款；收入不含卖出回款。");
  });
});

describe("DashboardView 移动档（issue #847 / ADR-0088 决策 11 票⑦，词汇表「窗口分级」）", () => {
  it("手机档栅格单列化：总览两卡、本月收支三格、投资概览三格、预算+自由度均单列（断点口径接窗口分级常量，不自立断点）", async () => {
    setFakeMedia({ width: 390 });
    const wrapper = await mountView();
    const grids = wrapper.findAllComponents(NGrid);
    expect(grids.length).toBe(5);
    expect(grids[0].props("cols")).toBe(1);
    expect(grids[1].props("cols")).toBe(1);
    expect(grids[2].props("cols")).toBe(1);
    expect(grids[3].props("cols")).toBe(1);
    expect(grids[4].props("cols")).toBe(1);
  });

  it('桌面档栅格：总览两卡两列、本月收支三列、投资概览三列（列数纯数字——具名断点写法在 responsive="self" 下会静默退成 1 列）', async () => {
    const wrapper = await mountView();
    const grids = wrapper.findAllComponents(NGrid);
    expect(grids.length).toBe(5);
    expect(grids[0].props("cols")).toBe(2);
    expect(grids[1].props("cols")).toBe(3);
    expect(grids[2].props("cols")).toBe(3);
    expect(grids[3].props("cols")).toBe(2);
    expect(grids[4].props("cols")).toBe(2);
  });

  it("平板竖屏栅格（issue #2390）：总览两卡两列、投资概览三列；本月收支卡已收窄为半幅，内层三格仍单列；预算+自由度并排两列", async () => {
    setFakeMedia({ width: 768 });
    const wrapper = await mountView();
    const grids = wrapper.findAllComponents(NGrid);
    expect(grids.length).toBe(5);
    expect(grids[0].props("cols")).toBe(2);
    expect(grids[1].props("cols")).toBe(1);
    expect(grids[2].props("cols")).toBe(3);
    expect(grids[3].props("cols")).toBe(2);
    expect(grids[4].props("cols")).toBe(2);
  });

  it("跨断点缩窗实时切列（单列 ⇄ 两列 / 三列）", async () => {
    const wrapper = await mountView();
    expect(wrapper.findAllComponents(NGrid)[1].props("cols")).toBe(3);
    expect(wrapper.findAllComponents(NGrid)[3].props("cols")).toBe(2);
    setFakeMedia({ width: 390 });
    await flushPromises();
    expect(wrapper.findAllComponents(NGrid)[0].props("cols")).toBe(1);
    expect(wrapper.findAllComponents(NGrid)[1].props("cols")).toBe(1);
    expect(wrapper.findAllComponents(NGrid)[3].props("cols")).toBe(1);
    expect(wrapper.findAllComponents(NGrid)[4].props("cols")).toBe(1);
    setFakeMedia({ width: 768 });
    await flushPromises();
    expect(wrapper.findAllComponents(NGrid)[0].props("cols")).toBe(2);
    expect(wrapper.findAllComponents(NGrid)[1].props("cols")).toBe(1);
    expect(wrapper.findAllComponents(NGrid)[2].props("cols")).toBe(3);
    expect(wrapper.findAllComponents(NGrid)[3].props("cols")).toBe(2);
    expect(wrapper.findAllComponents(NGrid)[4].props("cols")).toBe(2);
    setFakeMedia({ width: 1280 });
    await flushPromises();
    expect(wrapper.findAllComponents(NGrid)[0].props("cols")).toBe(2);
    expect(wrapper.findAllComponents(NGrid)[1].props("cols")).toBe(3);
    expect(wrapper.findAllComponents(NGrid)[3].props("cols")).toBe(2);
    expect(wrapper.findAllComponents(NGrid)[4].props("cols")).toBe(2);
  });

  it("移动档触控轴：自由度口径说明点按可达（气泡全文）；指针轴点击无气泡（行为不变）", async () => {
    setFakeMedia({ width: 390, hover: "none", pointer: "coarse" });
    const touch = await mountView();
    const trigger = touch.find('[data-testid="financial-freedom-info"]');
    expect(trigger.exists()).toBe(true);
    expect(trigger.classes()).toContain("touch-hit-area");
    expect((trigger.element as HTMLElement).style.getPropertyValue("--touch-hit-inset")).toBe(
      "-10px -10px",
    );
    expect(document.body.querySelector(".n-popover")).toBeNull();
    await trigger.trigger("click");
    await flushPromises();
    const popover = document.body.querySelector(".n-popover");
    expect(popover).not.toBeNull();
    expect(popover!.textContent).toContain("可投资资产 × 3% ÷ 年度预算总额");
    expect(popover!.textContent).toContain("安全提取率");
    touch.unmount();

    setFakeMedia({ hover: "hover", pointer: "fine" });
    const pointer = await mountView();
    await pointer.find('[data-testid="financial-freedom-info"]').trigger("click");
    await flushPromises();
    expect(document.body.querySelector(".n-popover")).toBeNull();
  });

  it("移动档：金额隐私模式生效（掩码替换各金额，栅格单列不回归）", async () => {
    setFakeMedia({ width: 390 });
    setCurrentMonthSummary({ income_cents: 100000, expense_cents: 80000, refund_cents: 5000 });
    const wrapper = await mountView();
    expect(wrapper.findAllComponents(NGrid)[0].props("cols")).toBe(1);
    const netWorthText = formatAmount(123456, cny);
    expect(wrapper.text()).toContain(netWorthText);
    amountPrivacyEnabled.value = true;
    await nextTick();
    const text = wrapper.text();
    expect(text).toContain("••••");
    expect(text).not.toContain(cny.symbol);
    expect(text).not.toContain(netWorthText);
    amountPrivacyEnabled.value = false;
    await nextTick();
    expect(wrapper.text()).toContain(netWorthText);
  });
});

describe("DashboardView 金额隐私模式（issue #567 仪表盘面核查：无 canvas 图表，数字卡全走格式化接缝）", () => {
  it("开启后各金额卡显示掩码、币种符号一同隐藏，绝对量级比率（自由度）一同掩码（#2316 清单收口）", async () => {
    setCurrentMonthSummary({ income_cents: 100000, expense_cents: 80000, refund_cents: 5000 });
    const wrapper = await mountView();
    const netWorthText = formatAmount(123456, cny);
    expect(wrapper.text()).toContain(netWorthText);

    amountPrivacyEnabled.value = true;
    await nextTick();

    const text = wrapper.text();
    expect(text).toContain("••••");
    expect(text).not.toContain(cny.symbol);
    expect(text).not.toContain(netWorthText);
    expect(wrapper.find('[data-testid="financial-freedom-ratio"]').text()).toBe("••••");
    expect(wrapper.find('[data-testid="financial-freedom-stage"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="financial-freedom-card"]').text()).not.toContain(
      "可覆盖 0.3 年",
    );

    amountPrivacyEnabled.value = false;
    await nextTick();
    expect(wrapper.text()).toContain(netWorthText);
  });
});

describe("DashboardView 空账本首次落点引导（issue #2312）", () => {
  function wireEmptyLedger(
    accounts: Account[],
    range: { min_date: string | null; max_date: string | null },
  ) {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_accounts: () => Promise.resolve(accounts),
        report_date_range: () => Promise.resolve(range),
      },
    });
  }

  it("无账户且无交易：概览顶部单卡引导，「先建账户 / 记第一笔」为第一屏主动作", async () => {
    wireEmptyLedger([], { min_date: null, max_date: null });
    const wrapper = await mountView();
    const guide = wrapper.find('[data-testid="empty-ledger-guide"]');
    expect(guide.exists()).toBe(true);
    const firstTestId = wrapper.findAll("[data-testid]")[0].attributes("data-testid");
    expect(firstTestId).toBe("empty-ledger-guide");
    expect(guide.text()).toContain("先建账户");
    expect(guide.text()).toContain("记第一笔");

    await guide.find('[data-testid="empty-guide-create-account"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "accounts" });
    pushMock.mockClear();
    await guide.find('[data-testid="empty-guide-create-transaction"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "transactions" });
  });

  it("解析完成前不渲染引导卡与任何卡片/快捷入口（无闪烁），解析后空账本落引导卡", async () => {
    let resolveAccounts: (value: Account[]) => void = () => {};
    const accountsPromise = new Promise<Account[]>((resolve) => {
      resolveAccounts = resolve;
    });
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_accounts: () => accountsPromise,
        report_date_range: () => Promise.resolve({ min_date: null, max_date: null }),
      },
    });
    const wrapper = mount(DashboardView);
    await flushPromises();
    expect(wrapper.find('[data-testid="dashboard-empty-ledger-skeleton"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="empty-ledger-guide"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="net-worth-card"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="dashboard-quick-entry"]').exists()).toBe(false);
    resolveAccounts([]);
    await flushPromises();
    expect(wrapper.find('[data-testid="empty-ledger-guide"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="dashboard-empty-ledger-skeleton"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("已有账户但无交易：不是空账本，不显示引导卡", async () => {
    wireEmptyLedger(mockAccounts, { min_date: null, max_date: null });
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="empty-ledger-guide"]').exists()).toBe(false);
  });

  it("已有交易：不显示引导卡", async () => {
    wireEmptyLedger([], { min_date: "2026-01-01", max_date: "2026-01-02" });
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="empty-ledger-guide"]').exists()).toBe(false);
  });
});

describe("DashboardView 本月收支口径与汇率对比（#2308）", () => {
  it("本月收支卡正文不再常驻重复口径短句，口径只在 header ⓘ 内", async () => {
    setCurrentMonthSummary({ income_cents: 100000, expense_cents: 80000, refund_cents: 5000 });
    const wrapper = await mountView();
    expect(wrapper.text()).not.toContain("净支出已抵减本月退款；收入不含卖出回款");
    const trigger = wrapper.find('[data-testid="monthly-info"]');
    expect(trigger.exists()).toBe(true);
    const tip = await hoverTipText(trigger);
    expect(tip).toContain("净支出 = 本月支出 − 本月退款");
  });

  it("净资产说明补最新同步汇率与历史报表交易时汇率对比句", async () => {
    const wrapper = await mountView();
    const tip = await hoverTipText(wrapper.find('[data-testid="net-worth-info"]'));
    expect(tip).toContain("最新同步汇率");
    expect(tip).toContain("交易时汇率");
  });
});

describe("DashboardView 布局与视觉规范（#2516 / ADR-0150）", () => {
  it("根容器左对齐 max-width 1200px：不居中（无 auto 横向外边距）", async () => {
    const wrapper = await mountView();
    const root = wrapper.element as HTMLElement;
    expect(root.style.maxWidth).toBe("1200px");
    expect(root.style.marginLeft).not.toBe("auto");
    expect(root.style.marginRight).not.toBe("auto");
  });

  it("七张卡均具备统一 header 骨架（每卡渲染 n-card-header）", async () => {
    const wrapper = await mountView();
    const cards = wrapper.findAllComponents(NCard);
    expect(cards.length).toBe(7);
    for (const card of cards) {
      expect(card.find(".n-card-header").exists()).toBe(true);
    }
    const titles = cards.map((c) => c.find(".n-card-header").text());
    expect(titles.some((t) => t.includes("净资产"))).toBe(true);
    expect(titles.some((t) => t.includes("本月收支"))).toBe(true);
    expect(titles.some((t) => t.includes("投资概览"))).toBe(true);
    expect(titles.some((t) => t.includes("本年度预算"))).toBe(true);
    expect(titles.some((t) => t.includes("财务自由度"))).toBe(true);
    expect(titles.some((t) => t.includes("定时计划"))).toBe(true);
    expect(titles.some((t) => t.includes("攒钱目标"))).toBe(true);
  });

  it("预算卡双数字自然紧排（非 space-between）、均 20px 且带 tabular-nums", async () => {
    const wrapper = await mountView();
    const numbers = wrapper.find('[data-testid="dashboard-budget-numbers"]');
    expect(numbers.exists()).toBe(true);
    expect((numbers.element as HTMLElement).style.justifyContent).toBe("flex-start");
    for (const id of ["dashboard-budget-total", "dashboard-budget-spent"]) {
      const el = wrapper.find(`[data-testid="${id}"]`);
      expect(el.classes()).toContain("tabular-nums");
      expect((el.element as HTMLElement).style.fontSize).toBe("20px");
    }
  });

  it("正常态预算与自由度进度条均为品牌琥珀色、非 success；月度三格中性无内联语义色", async () => {
    setCurrentMonthSummary({ income_cents: 100000, expense_cents: 80000, refund_cents: 5000 });
    const wrapper = await mountView();
    const accent = accentColor(useAppStore().theme).base;
    const budgetBar = wrapper
      .find('[data-testid="dashboard-budget-card"]')
      .findComponent(NProgress);
    expect(budgetBar.props("color")).toBe(accent);
    expect(budgetBar.props("status")).not.toBe("success");
    const freedomBar = wrapper
      .find('[data-testid="financial-freedom-card"]')
      .findComponent(NProgress);
    expect(freedomBar.props("color")).toBe(accent);
    expect(freedomBar.props("status")).not.toBe("success");
    for (const id of ["monthly-income-value", "monthly-net-expense-value", "monthly-net-value"]) {
      const el = wrapper.find(`[data-testid="${id}"]`);
      expect(el.exists(), id).toBe(true);
      expect(el.classes()).toContain("tabular-nums");
      expect((el.element as HTMLElement).style.fontSize).toBe("20px");
      expect((el.element as HTMLElement).style.color).toBe("");
    }
  });
});

describe("DashboardView 定时计划提醒与储蓄目标聚合卡（#2521 / ADR-0150 决策 7）", () => {
  function makeScheduled(
    id: string,
    kind: ScheduledTransactionWithExt["core"]["kind"],
    status: ScheduledTransactionWithExt["core"]["status"],
  ): ScheduledTransactionWithExt {
    return {
      core: {
        id,
        kind,
        status,
        account_id: "acc-1",
        category_id: null,
        amount_cents: 10000,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: 1,
        start_date: "2026-01-01",
        note: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        version: 1,
        device_id: "test",
        is_deleted: false,
      },
      merchant_id: null,
      policy_id: null,
      total_amount_cents: null,
      total_occurrences: null,
      to_account_id: null,
      failed_occurrences: 0,
    };
  }

  const spendOverview: SubscriptionSpendOverview = {
    native_currency: "CNY",
    this_month_native_cents: 15000,
    this_year_native_cents: 90000,
    months: [],
    rows: [],
    projected_month_native_cents: 20000,
    projected_year_native_cents: 240000,
  };

  const scheduledRows = [
    makeScheduled("s1", "subscription", "active"),
    makeScheduled("s2", "subscription", "active"),
    makeScheduled("s3", "installment", "active"),
    makeScheduled("s4", "subscription", "paused"),
  ];

  const savingsRows = [
    makeSavingsGoalProgress({
      goal: makeSavingsGoal({ id: "g1", name: "甲目标", target_amount_cents: 500000 }),
      saved_cents: 200000,
    }),
    makeSavingsGoalProgress({
      goal: makeSavingsGoal({ id: "g2", name: "乙目标", target_amount_cents: 500000 }),
      saved_cents: 100000,
    }),
    makeSavingsGoalProgress({
      goal: makeSavingsGoal({
        id: "g3",
        name: "丙目标",
        target_amount_cents: 9000000,
        status: "archived",
      }),
      saved_cents: 9000000,
    }),
  ];

  function wireNewCards(
    scheduled: InvokeSeamOverride,
    overview: InvokeSeamOverride,
    savings: InvokeSeamOverride,
  ) {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_scheduled_transactions: scheduled,
        subscription_spend_overview: overview,
        savings_goal_progress: savings,
      },
    });
  }

  it("定时计划卡：仅活跃计划计数与类型分布、预计每月与本月金额，下钻去定时计划页", async () => {
    wireNewCards(scheduledRows, spendOverview, savingsRows);
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-scheduled-card"]');
    expect(card.exists()).toBe(true);
    expect(card.text()).toContain("3 个活跃计划");
    expect(card.text()).toContain("订阅 2");
    expect(card.text()).toContain("分期 1");
    expect(card.text()).toContain("订阅 2 · 分期 1");
    expect(card.text()).not.toContain("订阅 2分期 1");
    expect(card.find('[data-testid="dashboard-scheduled-failed-badge"]').exists()).toBe(false);
    expect(card.find('[data-testid="dashboard-scheduled-projected"]').text()).toBe(
      formatAmount(20000, cny),
    );
    expect(card.find('[data-testid="dashboard-scheduled-this-month"]').text()).toContain(
      formatAmount(15000, cny),
    );
    expect(card.text()).toContain("订阅预计每月");
    expect(card.text()).toContain("订阅本月");
    expect(card.find('[data-testid="dashboard-scheduled-upcoming-empty"]').exists()).toBe(true);
    const link = card.find('[data-testid="dashboard-scheduled-link"]');
    expect(link.text()).toContain("查看计划");
    await link.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "scheduled" });
  });

  it("定时计划卡：未来 30 天内最近到期逐计划展示（日期/备注/金额），窗口外与单计划失败不影响其余", async () => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const dayKey = (offset: number) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    const rows = [
      makeScheduled("s1", "subscription", "active"),
      makeScheduled("s2", "subscription", "active"),
      makeScheduled("s3", "installment", "active"),
    ];
    rows[0].core.note = "宽带费";
    const occ = (planId: string, date: string, amount: number) => ({
      id: `occ-${planId}-${date}`,
      scheduled_transaction_id: planId,
      scheduled_date: date,
      status: "pending" as const,
      transaction_id: null,
      amount_cents: amount,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
    });
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_scheduled_transactions: rows,
        subscription_spend_overview: spendOverview,
        savings_goal_progress: savingsRows,
        get_scheduled_transaction_detail: (args?: Record<string, unknown>) => {
          const id = String(args?.id);
          const plan = rows.find((r) => r.core.id === id);
          if (id === "s3") return Promise.reject(new Error("详情读取失败"));
          const pending =
            id === "s1"
              ? [occ("s1", dayKey(5), 12300), occ("s1", dayKey(40), 12300)]
              : [occ("s2", dayKey(40), 9900)];
          return {
            core: plan?.core,
            extension: { scheduled_transaction_id: id, merchant_id: null, policy_id: null },
            pending_occurrences: pending,
            occurrences: pending,
            completed_occurrences: 0,
            completed_amount_cents: 0,
          };
        },
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-scheduled-card"]');
    const upcoming = card.findAll('[data-testid="dashboard-scheduled-upcoming"]');
    expect(upcoming).toHaveLength(1);
    expect(upcoming[0].text()).toContain(dayKey(5));
    expect(upcoming[0].text()).toContain("宽带费");
    expect(upcoming[0].text()).toContain(formatAmount(12300, cny));
    expect(card.find('[data-testid="dashboard-scheduled-upcoming-empty"]').exists()).toBe(false);
  });

  it("定时计划卡：已逾期未执行期次纳入置顶并错误色标注，失败期次红标聚合透出（#2569）", async () => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const dayKey = (offset: number) => {
      const now = new Date();
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    const overduePlan = {
      ...makeScheduled("ov1", "subscription", "active"),
      failed_occurrences: 2,
    };
    overduePlan.core.note = "逾期宽带";
    const futurePlan = {
      ...makeScheduled("fu1", "installment", "active"),
      failed_occurrences: 1,
    };
    futurePlan.core.note = "未来分期";
    const pausedFailed = {
      ...makeScheduled("pf1", "subscription", "paused"),
      failed_occurrences: 5,
    };
    const rows = [futurePlan, overduePlan, pausedFailed];
    const occ = (planId: string, date: string, amount: number) => ({
      id: `occ-${planId}-${date}`,
      scheduled_transaction_id: planId,
      scheduled_date: date,
      status: "pending" as const,
      transaction_id: null,
      amount_cents: amount,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
    });
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_scheduled_transactions: rows,
        subscription_spend_overview: spendOverview,
        savings_goal_progress: savingsRows,
        get_scheduled_transaction_detail: (args?: Record<string, unknown>) => {
          const id = String(args?.id);
          const plan = rows.find((r) => r.core.id === id);
          const pending =
            id === "ov1" ? [occ("ov1", dayKey(-4), 8800)] : [occ("fu1", dayKey(6), 12000)];
          return {
            core: plan?.core,
            extension: { scheduled_transaction_id: id, merchant_id: null, policy_id: null },
            pending_occurrences: pending,
            occurrences: pending,
            completed_occurrences: 0,
            completed_amount_cents: 0,
          };
        },
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-scheduled-card"]');
    expect(card.text()).toContain("已逾期与未来 30 天到期");
    expect(card.find('[data-testid="dashboard-scheduled-failed-badge"]').text()).toBe("3 期失败");
    const upcoming = card.findAll('[data-testid="dashboard-scheduled-upcoming"]');
    expect(upcoming).toHaveLength(2);
    expect(upcoming[0].text()).toContain("逾期宽带");
    expect(upcoming[0].text()).toContain("已逾期 4 天");
    expect(upcoming[0].attributes("data-overdue")).toBe("true");
    expect(upcoming[1].text()).toContain("未来分期");
    expect(upcoming[1].attributes("data-overdue")).toBeUndefined();
  });

  it("概览到期项可点击直达计划详情（focus+tab 深链，#2571 低11）", async () => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const dayKey = (offset: number) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    const rows = [makeScheduled("s1", "subscription", "active")];
    rows[0].core.note = "宽带费";
    const occ = {
      id: "occ-s1",
      scheduled_transaction_id: "s1",
      scheduled_date: dayKey(5),
      status: "pending" as const,
      transaction_id: null,
      amount_cents: 12300,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
    };
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_scheduled_transactions: rows,
        subscription_spend_overview: spendOverview,
        savings_goal_progress: savingsRows,
        get_scheduled_transaction_detail: () => ({
          core: rows[0].core,
          extension: { scheduled_transaction_id: "s1", merchant_id: null, policy_id: null },
          pending_occurrences: [occ],
          occurrences: [occ],
          completed_occurrences: 0,
          completed_amount_cents: 0,
        }),
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-scheduled-card"]');
    const upcoming = card.findAll('[data-testid="dashboard-scheduled-upcoming"]');
    expect(upcoming).toHaveLength(1);
    pushMock.mockClear();
    await upcoming[0].trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "scheduled",
      query: { focus: "s1", tab: "subscriptions" },
    });
  });

  it("无活跃订阅时不醒目展示 ¥0 推算主数字（#2571 低11）", async () => {
    const onlyInstallment = [makeScheduled("i1", "installment", "active")];
    wireNewCards(onlyInstallment, spendOverview, savingsRows);
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-scheduled-card"]');
    expect(card.find('[data-testid="dashboard-scheduled-projected"]').exists()).toBe(false);
  });

  it("定时计划卡无活跃计划时简洁空态，不渲染金额数字", async () => {
    wireNewCards([], spendOverview, savingsRows);
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-scheduled-card"]');
    expect(card.text()).toContain("暂无活跃定时计划");
    expect(card.find('[data-testid="dashboard-scheduled-projected"]').exists()).toBe(false);
  });

  it("定时计划卡报错时警告且不渲染半截金额，common.retry 重试可恢复", async () => {
    wireNewCards(scheduledRows, () => Promise.reject(new Error("定时计划读取失败")), savingsRows);
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-scheduled-card"]');
    expect(card.text()).toContain("定时计划读取失败");
    expect(card.find('[data-testid="dashboard-scheduled-projected"]').exists()).toBe(false);
    wireNewCards(scheduledRows, spendOverview, savingsRows);
    const retry = findButton(card, "重试", { exact: true });
    expect(retry).toBeTruthy();
    await retry!.trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="dashboard-scheduled-projected"]').text()).toBe(
      formatAmount(20000, cny),
    );
  });

  it("储蓄目标卡：仅活跃目标聚合已存/目标与百分比琥珀进度条，不展开逐目标明细，下钻去储蓄目标页", async () => {
    wireNewCards(scheduledRows, spendOverview, savingsRows);
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-savings-goals-card"]');
    expect(card.exists()).toBe(true);
    expect(card.find('[data-testid="dashboard-savings-percent"]').text()).toBe("30%");
    expect(card.find('[data-testid="dashboard-savings-saved"]').text()).toContain(
      formatAmount(300000, cny),
    );
    expect(card.find('[data-testid="dashboard-savings-target"]').text()).toContain(
      formatAmount(1000000, cny),
    );
    expect(card.text()).toContain("2 个进行中目标");
    expect(card.text()).not.toContain("甲目标");
    expect(card.text()).not.toContain("乙目标");
    expect(card.text()).not.toContain("丙目标");
    const bar = card.findComponent(NProgress);
    expect(bar.props("percentage")).toBe(30);
    expect(bar.props("color")).toBe(accentColor(useAppStore().theme).base);
    expect(bar.props("status")).not.toBe("success");
    const link = card.find('[data-testid="dashboard-savings-goals-link"]');
    expect(link.text()).toContain("查看目标");
    await link.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "savingsGoals" });
  });

  it("储蓄目标卡已存为负时进度条百分比钳制为 0（编号 8）", async () => {
    wireNewCards(scheduledRows, spendOverview, [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "gneg", target_amount_cents: 500000 }),
        saved_cents: -100000,
      }),
    ]);
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-savings-goals-card"]');
    expect(card.findComponent(NProgress).props("percentage")).toBe(0);
  });

  it("储蓄目标卡无活跃目标时简洁空态，不渲染进度条", async () => {
    wireNewCards(scheduledRows, spendOverview, []);
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-savings-goals-card"]');
    expect(card.text()).toContain("暂无进行中攒钱目标");
    expect(card.findComponent(NProgress).exists()).toBe(false);
  });

  it("储蓄目标卡报错时警告且不渲染半截数字，common.retry 重试可恢复", async () => {
    wireNewCards(scheduledRows, spendOverview, () => Promise.reject(new Error("储蓄目标读取失败")));
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-savings-goals-card"]');
    expect(card.text()).toContain("储蓄目标读取失败");
    expect(card.find('[data-testid="dashboard-savings-percent"]').exists()).toBe(false);
    wireNewCards(scheduledRows, spendOverview, savingsRows);
    const retry = findButton(card, "重试", { exact: true });
    expect(retry).toBeTruthy();
    await retry!.trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="dashboard-savings-percent"]').text()).toBe("30%");
  });

  it("隐私模式：两卡金额与目标百分比全部脱敏、进度条清零", async () => {
    wireNewCards(scheduledRows, spendOverview, savingsRows);
    const wrapper = await mountView();
    const projectedText = formatAmount(20000, cny);
    const savedText = formatAmount(300000, cny);
    const targetText = formatAmount(1000000, cny);
    amountPrivacyEnabled.value = true;
    await nextTick();
    try {
      const scheduledCard = wrapper.find('[data-testid="dashboard-scheduled-card"]');
      const savingsCard = wrapper.find('[data-testid="dashboard-savings-goals-card"]');
      expect(scheduledCard.text()).not.toContain(cny.symbol);
      expect(scheduledCard.text()).not.toContain(projectedText);
      expect(scheduledCard.find('[data-testid="dashboard-scheduled-projected"]').text()).toBe(
        "••••",
      );
      expect(savingsCard.find('[data-testid="dashboard-savings-percent"]').text()).toBe("••••");
      expect(savingsCard.text()).not.toContain(savedText);
      expect(savingsCard.text()).not.toContain(targetText);
      expect(savingsCard.findComponent(NProgress).props("percentage")).toBe(0);
    } finally {
      amountPrivacyEnabled.value = false;
      await nextTick();
    }
  });

  it("功能开关关闭 savingsGoals 时储蓄目标卡隐藏，定时计划卡不受影响（负向接线）", async () => {
    wireNewCards(scheduledRows, spendOverview, savingsRows);
    const store = useFeatureToggleStore();
    store.setFeatureClosed("savingsGoals", true);
    try {
      expect(store.isFeatureClosed("savingsGoals")).toBe(true);
      const wrapper = await mountView();
      expect(wrapper.find('[data-testid="dashboard-savings-goals-card"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="dashboard-scheduled-card"]').exists()).toBe(true);
      wrapper.unmount();
    } finally {
      store.setFeatureClosed("savingsGoals", false);
    }
  });
});

describe("DashboardView 下钻入口、动态时间上下文与预算摘要补全（#2517 / ADR-0150 决策 5）", () => {
  it("四张单一来源卡的 header-extra 下钻按钮均呈现「查看… ›」并跳转各自目标页", async () => {
    const wrapper = await mountView();
    const drills = [
      "net-worth-view-accounts",
      "monthly-view-transactions",
      "investment-view-investments",
      "dashboard-budget-link",
    ];
    for (const testId of drills) {
      const button = wrapper.find(`[data-testid="${testId}"]`);
      expect(button.exists(), testId).toBe(true);
      expect(button.text(), testId).toContain("查看");
      expect(button.text(), testId).toContain("›");
      const headerExtra = button.element.closest(".n-card-header__extra");
      expect(headerExtra, testId).not.toBeNull();
    }
    await wrapper.find('[data-testid="net-worth-view-accounts"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "accounts" });
    pushMock.mockClear();
    await wrapper.find('[data-testid="investment-view-investments"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "investments" });
    pushMock.mockClear();
    await wrapper.find('[data-testid="dashboard-budget-link"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "budget" });
  });

  it("六张卡 header-extra 下钻按钮触控轴命中区外扩 ≥48px、指针轴不挂（ADR-0088）", async () => {
    const drillIds = [
      "net-worth-view-accounts",
      "monthly-view-transactions",
      "investment-view-investments",
      "dashboard-budget-link",
      "dashboard-scheduled-link",
      "dashboard-savings-goals-link",
    ];
    setFakeMedia({ width: 390, hover: "none", pointer: "coarse" });
    try {
      const touch = await mountView();
      for (const testId of drillIds) {
        const button = touch.find(`[data-testid="${testId}"]`);
        expect(button.exists(), testId).toBe(true);
        expect(button.classes(), testId).toContain("touch-hit-area");
        expect(
          (button.element as HTMLElement).style.getPropertyValue("--touch-hit-inset"),
          testId,
        ).toBe("-10px -10px");
      }
      touch.unmount();
    } finally {
      setFakeMedia({ hover: "hover", pointer: "fine" });
    }
    const pointer = await mountView();
    for (const testId of drillIds) {
      expect(pointer.find(`[data-testid="${testId}"]`).classes(), testId).not.toContain(
        "touch-hit-area",
      );
    }
  });

  it("本月收支下钻携带当月 dateFrom/dateTo 跳交易页（删除任一参数即红）", async () => {
    const wrapper = await mountView();
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const monthKey = `${year}-${String(month).padStart(2, "0")}`;
    const lastDay = new Date(year, month, 0).getDate();
    await wrapper.find('[data-testid="monthly-view-transactions"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: {
        dateFrom: `${monthKey}-01`,
        dateTo: `${monthKey}-${String(lastDay).padStart(2, "0")}`,
      },
    });
  });

  it("财务自由度有数据时 header-extra 无下钻链接（仅阶段标签）", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="financial-freedom-card"]');
    const headerExtra = card.element.querySelector(".n-card-header__extra");
    expect(headerExtra).not.toBeNull();
    expect(headerExtra!.textContent).not.toContain("查看");
    expect(headerExtra!.textContent).not.toContain("›");
    expect(card.find('[data-testid="financial-freedom-stage"]').exists()).toBe(true);
  });

  it("动态时间上下文：本月收支标题带当前月份、本年度预算标题带当前年份（zh-CN）", async () => {
    const wrapper = await mountView();
    const now = new Date();
    const cards = wrapper.findAllComponents(NCard);
    const monthlyHeader = cards
      .map((c) => c.find(".n-card-header"))
      .find((h) => h.exists() && h.text().includes("本月收支"));
    expect(monthlyHeader).toBeTruthy();
    expect(monthlyHeader!.text()).toContain(`本月收支 · ${now.getMonth() + 1}月`);
    const budgetCard = wrapper.find('[data-testid="dashboard-budget-card"]');
    expect(budgetCard.find(".n-card-header").text()).toContain(`本年度预算 · ${now.getFullYear()}`);
  });

  it("动态时间上下文 en-US：月份用英文短名、年份数字准确（不破坏预算页标题键）", async () => {
    try {
      await applyLocale("en-US");
      await nextTick();
      const wrapper = await mountView();
      const now = new Date();
      const monthShort = new Intl.DateTimeFormat("en-US", { month: "short" }).format(now);
      const cards = wrapper.findAllComponents(NCard);
      const monthlyHeader = cards
        .map((c) => c.find(".n-card-header"))
        .find((h) => h.exists() && h.text().includes("This Month"));
      expect(monthlyHeader).toBeTruthy();
      expect(monthlyHeader!.text()).toContain(`This Month · ${monthShort}`);
      const budgetCard = wrapper.find('[data-testid="dashboard-budget-card"]');
      expect(budgetCard.find(".n-card-header").text()).toContain(
        `This Year's Budget · ${now.getFullYear()}`,
      );
    } finally {
      await applyLocale("zh-CN");
      await nextTick();
    }
  });

  it("预算卡补回剩余金额行与小号百分比读数（正常态）", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-budget-card"]');
    expect(card.find('[data-testid="dashboard-budget-remaining"]').text()).toBe(
      `还剩 ${formatAmount(900_000, cny)}`,
    );
    expect(card.find('[data-testid="dashboard-budget-percentage"]').text()).toBe("25%");
    expect(card.findComponent(NProgress).props("percentage")).toBe(25);
  });

  it("预算卡超标时已超金额如实呈现、百分比超 100% 原文显示而进度条夹紧 100%", async () => {
    wireInvokeSeam({
      defaults: {
        ...BASE_DEFAULTS,
        budget_annual_summary: {
          annual_budget_total_cents: 1_000_000,
          spent_cents: 1_500_000,
          over_budget: true,
        },
      },
      overrides: BASE_OVERRIDES,
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="dashboard-budget-card"]');
    expect(card.find('[data-testid="dashboard-budget-remaining"]').text()).toBe(
      `已超 ${formatAmount(500_000, cny)}`,
    );
    expect(card.find('[data-testid="dashboard-budget-percentage"]').text()).toBe("150%");
    expect(card.findComponent(NProgress).props("percentage")).toBe(100);
  });
});

describe("DashboardView 常驻「记一笔」快捷入口（#2519）", () => {
  const entryOf = (wrapper: Awaited<ReturnType<typeof mountView>>) =>
    wrapper.find('[data-testid="dashboard-quick-entry"]');
  const callCount = (cmd: string) =>
    mockInvoke.mock.calls.filter(([called]) => called === cmd).length;

  async function openQuickEntry(wrapper: Awaited<ReturnType<typeof mountView>>) {
    await entryOf(wrapper).trigger("click");
    await flushPromises();
  }

  it("桌面档可见常驻入口（热区 ≥48px），点击直接打开既有支出创建流", async () => {
    setFakeMedia({ width: 1280 });
    const wrapper = await mountView();
    const entry = entryOf(wrapper);
    expect(entry.exists()).toBe(true);
    expect(entry.text()).toContain("记一笔");
    expect((entry.element as HTMLElement).style.minHeight).toBe("48px");
    expect(wrapper.findComponent(TransactionForm).exists()).toBe(false);
    await openQuickEntry(wrapper);
    expect(wrapper.findComponent(NModal).props("show")).toBe(true);
    expect(wrapper.findComponent(NModal).props("title")).toBe("记一笔 · 支出");
    const form = wrapper.findComponent(TransactionForm);
    expect(form.exists()).toBe(true);
    expect(form.props("kind")).toBe("expense");
  });

  it("移动触控档同样可见同一入口，点击打开既有创建流", async () => {
    setFakeMedia({ width: 390, hover: "none", pointer: "coarse" });
    const wrapper = await mountView();
    const entry = entryOf(wrapper);
    expect(entry.exists()).toBe(true);
    expect(entry.text()).toContain("记一笔");
    expect((entry.element as HTMLElement).style.minHeight).toBe("48px");
    await openQuickEntry(wrapper);
    expect(wrapper.findComponent(NModal).props("show")).toBe(true);
    expect(wrapper.findComponent(TransactionForm).props("kind")).toBe("expense");
  });

  it("入口下拉为既有创建闭集：收入/转账 + 借贷两向，点转账打开转账创建流", async () => {
    setFakeMedia({ width: 1280 });
    const wrapper = await mountView();
    await wrapper.find('[data-testid="dashboard-quick-entry-more"]').trigger("click");
    await flushPromises();
    const labels = [...document.body.querySelectorAll(".n-dropdown-option-body__label")].map(
      (el) => el.textContent ?? "",
    );
    expect(labels).toEqual(["支出", "收入", "转账", "借出", "借入"]);
    const item = [...document.body.querySelectorAll(".n-dropdown-option")].find(
      (el) => el.textContent?.trim() === "转账",
    );
    expect(item).toBeDefined();
    (item!.querySelector(".n-dropdown-option-body") as HTMLElement).click();
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(true);
    expect(wrapper.findComponent(NModal).props("title")).toBe("记一笔 · 转账");
    expect(wrapper.findComponent(TransactionForm).props("kind")).toBe("transfer");
  });

  it("空账本态不渲染快捷入口（引导卡保持单一主 CTA）", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_accounts: () => Promise.resolve([]),
        report_date_range: () => Promise.resolve({ min_date: null, max_date: null }),
      },
    });
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="empty-ledger-guide"]').exists()).toBe(true);
    expect(entryOf(wrapper).exists()).toBe(false);
    expect(wrapper.findComponent(TransactionForm).exists()).toBe(false);
  });

  it("创建成功后关闭弹窗并原地刷新概览全部数据（不依赖切页）", async () => {
    setFakeMedia({ width: 1280 });
    const wrapper = await mountView();
    await openQuickEntry(wrapper);
    mockInvoke.mockClear();
    wrapper.findComponent(TransactionForm).vm.$emit("created");
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(false);
    expect(wrapper.findComponent(TransactionForm).exists()).toBe(false);
    for (const cmd of [
      "dashboard_overview",
      "monthly_summary",
      "budget_annual_summary",
      "financial_freedom",
      "list_holdings",
      "list_accounts",
      "report_date_range",
      "list_scheduled_transactions",
      "subscription_spend_overview",
      "savings_goal_progress",
    ]) {
      expect(callCount(cmd), cmd).toBeGreaterThanOrEqual(1);
    }
  });

  it("仅关闭弹窗（取消）不触发任何刷新或写入，账本状态不变", async () => {
    setFakeMedia({ width: 1280 });
    const wrapper = await mountView();
    await openQuickEntry(wrapper);
    mockInvoke.mockClear();
    wrapper.findComponent(NModal).vm.$emit("update:show", false);
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(false);
    expect(wrapper.findComponent(TransactionForm).exists()).toBe(false);
    expect(mockInvoke.mock.calls).toHaveLength(0);
    expect(callCount("create_transaction")).toBe(0);
  });
});

describe("DashboardView 边界状态一致性（#2518 / ADR-0150 决策 6）", () => {
  it("金额隐私开启后预算卡与自由度卡均无状态标签、进度条清零、差值与百分比脱敏", async () => {
    const wrapper = await mountView();
    const remainingText = formatAmount(900_000, cny);
    amountPrivacyEnabled.value = true;
    await nextTick();
    try {
      const budgetCard = wrapper.find('[data-testid="dashboard-budget-card"]');
      expect(budgetCard.find('[data-testid="dashboard-budget-stage"]').exists()).toBe(false);
      expect(budgetCard.findComponent(NProgress).props("percentage")).toBe(0);
      expect(budgetCard.find('[data-testid="dashboard-budget-percentage"]').text()).toBe("••••");
      expect(budgetCard.find('[data-testid="dashboard-budget-remaining"]').exists()).toBe(false);
      expect(budgetCard.text()).not.toContain("25%");
      expect(budgetCard.text()).not.toContain(remainingText);
      expect(budgetCard.text()).not.toContain("正常");
      expect(budgetCard.text()).not.toContain("还剩");
      const freedomCard = wrapper.find('[data-testid="financial-freedom-card"]');
      expect(freedomCard.find('[data-testid="financial-freedom-stage"]').exists()).toBe(false);
      expect(freedomCard.findComponent(NProgress).props("percentage")).toBe(0);
      expect(freedomCard.find('[data-testid="financial-freedom-ratio"]').text()).toBe("••••");
    } finally {
      amountPrivacyEnabled.value = false;
      await nextTick();
    }
  });

  it("空账本时仅渲染引导卡，下方五张卡与快捷入口均不渲染", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        list_accounts: () => Promise.resolve([]),
        report_date_range: () => Promise.resolve({ min_date: null, max_date: null }),
      },
    });
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="empty-ledger-guide"]').exists()).toBe(true);
    expect(wrapper.findAllComponents(NCard)).toHaveLength(1);
    for (const testId of [
      "net-worth-card",
      "investment-overview-card",
      "dashboard-budget-card",
      "financial-freedom-card",
      "dashboard-quick-entry",
    ]) {
      expect(wrapper.find(`[data-testid="${testId}"]`).exists(), testId).toBe(false);
    }
  });

  it("零预算时预算卡为引导空态（无 ¥0/正常标签/百分比条）且主按钮跳转预算页；自由度卡仅轻量提示无主按钮", async () => {
    wireInvokeSeam({
      defaults: {
        ...BASE_DEFAULTS,
        budget_annual_summary: {
          annual_budget_total_cents: 0,
          spent_cents: 0,
          over_budget: false,
        },
        financial_freedom: makeFinancialFreedom({
          ratio: 0,
          denominator_cents: 0,
          coverage_years: 0,
        }),
      },
      overrides: BASE_OVERRIDES,
    });
    const wrapper = await mountView();
    const budgetCard = wrapper.find('[data-testid="dashboard-budget-card"]');
    expect(budgetCard.exists()).toBe(true);
    expect(budgetCard.text()).not.toContain(formatAmount(0, cny));
    expect(budgetCard.find('[data-testid="dashboard-budget-stage"]').exists()).toBe(false);
    expect(budgetCard.find('[data-testid="dashboard-budget-percentage"]').exists()).toBe(false);
    expect(budgetCard.find('[data-testid="dashboard-budget-remaining"]').exists()).toBe(false);
    expect(budgetCard.findComponent(NProgress).exists()).toBe(false);
    const setup = budgetCard.find('[data-testid="dashboard-budget-empty-setup"]');
    expect(setup.exists()).toBe(true);
    expect(setup.text()).toContain("去设置预算");
    expect(setup.classes()).toContain("n-button--primary-type");
    await setup.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "budget" });
    const freedomCard = wrapper.find('[data-testid="financial-freedom-card"]');
    expect(freedomCard.text()).toContain("设置预算后解锁财务自由度");
    expect(findButton(freedomCard, "去设置预算", { exact: true })).toBeFalsy();
    const primaryButtons = freedomCard
      .findAllComponents(NButton)
      .filter((b: VueWrapper<InstanceType<typeof NButton>>) => b.props("type") === "primary");
    expect(primaryButtons).toHaveLength(0);
  });

  it("首次加载（数据未回填）时七张卡各有骨架占位，回填后占位消失", async () => {
    const skeletonIds = [
      "net-worth-skeleton",
      "monthly-skeleton",
      "investment-skeleton",
      "dashboard-budget-skeleton",
      "financial-freedom-skeleton",
      "dashboard-scheduled-skeleton",
      "dashboard-savings-goals-skeleton",
    ];
    const pending = () => new Promise<never>(() => {});
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        dashboard_overview: pending,
        monthly_summary: pending,
        list_holdings: pending,
        budget_annual_summary: pending,
        financial_freedom: pending,
        list_scheduled_transactions: pending,
        subscription_spend_overview: pending,
        savings_goal_progress: pending,
      },
    });
    const loadingWrapper = mount(DashboardView);
    await flushPromises();
    for (const testId of skeletonIds) {
      expect(loadingWrapper.find(`[data-testid="${testId}"]`).exists(), testId).toBe(true);
    }
    loadingWrapper.unmount();
    wireInvokeSeam({ defaults: BASE_DEFAULTS, overrides: BASE_OVERRIDES });
    const wrapper = await mountView();
    for (const testId of skeletonIds) {
      expect(wrapper.find(`[data-testid="${testId}"]`).exists(), testId).toBe(false);
    }
    expect(wrapper.find('[data-testid="net-worth-card"]').text()).toContain(
      formatAmount(123456, cny),
    );
  });

  it("预算卡报错时显示警告且重试按钮点击后重新取数恢复数字", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        budget_annual_summary: () => Promise.reject(new Error("本年预算汇总读取失败")),
      },
    });
    const wrapper = await mountView();
    let card = wrapper.find('[data-testid="dashboard-budget-card"]');
    expect(card.text()).toContain("本年预算汇总读取失败");
    const callsBefore = mockInvoke.mock.calls.filter(
      ([cmd]) => cmd === "budget_annual_summary",
    ).length;
    wireInvokeSeam({ defaults: BASE_DEFAULTS, overrides: BASE_OVERRIDES });
    const retry = findButton(card, "重试", { exact: true });
    expect(retry).toBeTruthy();
    await retry!.trigger("click");
    await flushPromises();
    const callsAfter = mockInvoke.mock.calls.filter(
      ([cmd]) => cmd === "budget_annual_summary",
    ).length;
    expect(callsAfter).toBeGreaterThan(callsBefore);
    card = wrapper.find('[data-testid="dashboard-budget-card"]');
    expect(card.find('[data-testid="dashboard-budget-total"]').text()).toBe(
      formatAmount(1_200_000, cny),
    );
  });
});

describe("DashboardView 净资产构成与迷你走势（#2520）", () => {
  const trendCallArgs = () =>
    mockInvoke.mock.calls.find(([cmd]) => cmd === "net_worth_trend")?.[1] as
      | { from?: string; to?: string }
      | undefined;

  function monthRangeOf(date: Date) {
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const monthKey = `${year}-${String(month).padStart(2, "0")}`;
    const lastDay = new Date(year, month, 0).getDate();
    return {
      monthKey,
      from: `${monthKey}-01`,
      to: `${monthKey}-${String(lastDay).padStart(2, "0")}`,
    };
  }

  function wireMonthlyWithPrev(
    current: Omit<MonthlySummary, "month">,
    prev: Omit<MonthlySummary, "month"> | null,
  ) {
    const now = new Date();
    const cur = monthRangeOf(now);
    const prevRange = monthRangeOf(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        monthly_summary: (args?: { from?: string | null; to?: string | null }) => {
          if (args?.from === prevRange.from && args?.to === prevRange.to) {
            return prev ? [{ month: prevRange.monthKey, ...prev }] : [];
          }
          return [{ month: cur.monthKey, ...current }];
        },
      },
    });
    return { cur, prevRange };
  }

  it("净资产卡按 balance_sheet 两腿展示总资产/总负债（tabular-nums），并渲染近期迷你走势与缺料标注", async () => {
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="net-worth-card"]');
    const assets = card.find('[data-testid="net-worth-total-assets"]');
    const liabilities = card.find('[data-testid="net-worth-total-liabilities"]');
    expect(assets.text()).toBe(formatAmount(150_000, cny));
    expect(liabilities.text()).toBe(formatAmount(26_544, cny));
    expect(card.text()).toContain("总资产");
    expect(card.text()).toContain("总负债");
    for (const el of [assets, liabilities]) {
      expect(el.classes()).toContain("tabular-nums");
    }
    expect(card.find('[data-testid="net-worth-trend-chart"]').exists()).toBe(true);
    const missing = card.find('[data-testid="net-worth-trend-missing"]');
    expect(missing.exists()).toBe(true);
    expect(missing.text()).toContain("缺价 2");
    expect(missing.text()).toContain("缺汇率 1");
  });

  it("迷你走势按近 12 个月窗口取数：from 为 11 个月前月初、to 为今天", async () => {
    await mountView();
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const fromDate = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    expect(trendCallArgs()).toEqual({
      from: `${fromDate.getFullYear()}-${pad(fromDate.getMonth() + 1)}-01`,
      to: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    });
  });

  it("balance_sheet 报错（缺汇率 fail-closed）时两腿不显示半截数字，卡内警告可重试恢复", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        balance_sheet: () => Promise.reject(new Error("缺少 USD→CNY 汇率，无法折算")),
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="net-worth-card"]');
    expect(card.find('[data-testid="net-worth-total-assets"]').exists()).toBe(false);
    expect(card.find('[data-testid="net-worth-total-liabilities"]').exists()).toBe(false);
    expect(card.text()).toContain("缺少 USD→CNY 汇率，无法折算");
    expect(card.text()).not.toContain(formatAmount(150_000, cny));

    wireInvokeSeam({ defaults: BASE_DEFAULTS, overrides: BASE_OVERRIDES });
    await card.find('[data-testid="net-worth-sheet-retry"]').trigger("click");
    await flushPromises();
    expect(card.find('[data-testid="net-worth-total-assets"]').text()).toBe(
      formatAmount(150_000, cny),
    );
  });

  it("走势无采样点时迷你走势区优雅空态，净资产两腿不受影响", async () => {
    wireInvokeSeam({
      defaults: {
        ...BASE_DEFAULTS,
        net_worth_trend: {
          native_currency: "CNY",
          granularity: "month",
          points: [],
          missing_price_total: 0,
          missing_fx_total: 0,
        },
      },
      overrides: BASE_OVERRIDES,
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="net-worth-card"]');
    expect(card.find('[data-testid="net-worth-trend-empty"]').exists()).toBe(true);
    expect(card.find('[data-testid="net-worth-trend-chart"]').exists()).toBe(false);
    expect(card.find('[data-testid="net-worth-total-assets"]').text()).toBe(
      formatAmount(150_000, cny),
    );
  });

  it("走势加载中且无数据时迷你走势区骨架占位（预留高度），不渲染图表", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        net_worth_trend: () => new Promise<never>(() => {}),
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="net-worth-card"]');
    expect(card.find('[data-testid="net-worth-trend-skeleton"]').exists()).toBe(true);
    expect(card.find('[data-testid="net-worth-trend-chart"]').exists()).toBe(false);
  });

  it("走势取数失败时迷你走势区警告可重试，两腿数字保留", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        ...BASE_OVERRIDES,
        net_worth_trend: () => Promise.reject(new Error("走势读取失败")),
      },
    });
    const wrapper = await mountView();
    const card = wrapper.find('[data-testid="net-worth-card"]');
    expect(card.find('[data-testid="net-worth-trend-chart"]').exists()).toBe(false);
    expect(card.find('[data-testid="net-worth-total-assets"]').text()).toBe(
      formatAmount(150_000, cny),
    );
    wireInvokeSeam({ defaults: BASE_DEFAULTS, overrides: BASE_OVERRIDES });
    await card.find('[data-testid="net-worth-trend-retry"]').trigger("click");
    await flushPromises();
    expect(card.find('[data-testid="net-worth-trend-chart"]').exists()).toBe(true);
  });

  it("本月收支补较上月差值：收入/净支出/结余差值正确且中性色（无红绿），上月另行一次取数", async () => {
    const { cur, prevRange } = wireMonthlyWithPrev(
      { income_cents: 100_000, expense_cents: 80_000, refund_cents: 5_000 },
      { income_cents: 120_000, expense_cents: 60_000, refund_cents: 5_000 },
    );
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="monthly-income-vs-prev"]').text()).toBe(
      `较上月 ${formatAmount(-20_000, cny)}`,
    );
    expect(wrapper.find('[data-testid="monthly-net-expense-vs-prev"]').text()).toBe(
      `较上月 ${formatAmount(20_000, cny)}`,
    );
    expect(wrapper.find('[data-testid="monthly-net-vs-prev"]').text()).toBe(
      `较上月 ${formatAmount(-40_000, cny)}`,
    );
    for (const id of [
      "monthly-income-vs-prev",
      "monthly-net-expense-vs-prev",
      "monthly-net-vs-prev",
    ]) {
      const el = wrapper.find(`[data-testid="${id}"]`);
      expect(el.exists(), id).toBe(true);
      expect(el.classes(), id).toContain("tabular-nums");
      expect((el.element as HTMLElement).style.color, id).toBe("");
    }
    const monthlyCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "monthly_summary");
    expect(monthlyCalls[0][1]).toMatchObject({ from: cur.from, to: cur.to });
    expect(monthlyCalls).toContainEqual([
      "monthly_summary",
      expect.objectContaining({ from: prevRange.from, to: prevRange.to }),
    ]);
  });

  it("上月无数据行或全零行时不渲染环比行", async () => {
    wireMonthlyWithPrev(
      { income_cents: 100_000, expense_cents: 80_000, refund_cents: 5_000 },
      null,
    );
    const noRow = await mountView();
    expect(noRow.find('[data-testid="monthly-income-vs-prev"]').exists()).toBe(false);
    expect(noRow.find('[data-testid="monthly-net-vs-prev"]').exists()).toBe(false);
    noRow.unmount();

    wireMonthlyWithPrev(
      { income_cents: 100_000, expense_cents: 80_000, refund_cents: 5_000 },
      { income_cents: 0, expense_cents: 0, refund_cents: 0 },
    );
    const zeroRow = await mountView();
    expect(zeroRow.find('[data-testid="monthly-income-vs-prev"]').exists()).toBe(false);
    expect(zeroRow.find('[data-testid="monthly-net-vs-prev"]').exists()).toBe(false);
  });

  it("隐私开启时两腿掩码、迷你走势隐藏图表仅占位掩码、环比隐藏，图表 tooltip 与轴刻度回调恒掩码", async () => {
    wireMonthlyWithPrev(
      { income_cents: 100_000, expense_cents: 80_000, refund_cents: 5_000 },
      { income_cents: 80_000, expense_cents: 60_000, refund_cents: 5_000 },
    );
    const wrapper = await mountView();
    const line = wrapper.findComponent({ name: "Line" });
    expect(line.exists()).toBe(true);
    const options = line.props("options") as {
      scales?: { y?: { ticks?: { callback?: unknown } } };
      plugins?: { tooltip?: { callbacks?: { label?: unknown } } };
    };
    const tick = options.scales?.y?.ticks?.callback as (v: number | string) => string;
    const label = options.plugins?.tooltip?.callbacks?.label as (ctx: unknown) => string;
    const item = { dataset: { label: "净资产" }, raw: 123_456 };
    expect(typeof tick).toBe("function");
    expect(tick(123_456)).toBe("1234.56");
    expect(label(item)).toBe("净资产: ¥1234.56");
    expect(wrapper.find('[data-testid="monthly-income-vs-prev"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="net-worth-trend-missing"]').exists()).toBe(true);
    const assetsText = formatAmount(150_000, cny);

    amountPrivacyEnabled.value = true;
    await nextTick();
    const card = wrapper.find('[data-testid="net-worth-card"]');
    expect(card.find('[data-testid="net-worth-total-assets"]').text()).toBe("••••");
    expect(card.find('[data-testid="net-worth-total-liabilities"]').text()).toBe("••••");
    expect(card.find('[data-testid="net-worth-trend-chart"]').exists()).toBe(false);
    expect(card.find('[data-testid="net-worth-trend-masked"]').exists()).toBe(true);
    expect(card.find('[data-testid="net-worth-trend-missing"]').exists()).toBe(false);
    expect(card.text()).not.toContain(assetsText);
    expect(tick(123_456)).toBe("••••");
    expect(label(item)).toBe("净资产: ••••");
    expect(wrapper.find('[data-testid="monthly-income-vs-prev"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("较上月");
    amountPrivacyEnabled.value = false;
    await nextTick();
  });
});

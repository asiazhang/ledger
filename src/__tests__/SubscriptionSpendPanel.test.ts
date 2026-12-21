import { describe, it, expect, vi, beforeEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { useReferenceStore } from "@/stores/reference";
import SubscriptionSpendPanel from "@/scheduled/SubscriptionSpendPanel.vue";
import { formatAmount } from "@ledger/money";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import type { SubscriptionSpendOverview, SubscriptionSpendRow } from "@ledger/types";

const cny = refCurrencies[0];

vi.mock("vue-chartjs", async () => {
  const { BarChartStub } = await import("./line-chart-stub");
  return { Bar: BarChartStub };
});

function lastMonths(endMonth: string, n: number): string[] {
  const [y, m] = endMonth.split("-").map(Number);
  const months: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const total = y * 12 + (m - 1) - i;
    months.push(
      `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`,
    );
  }
  return months;
}

function makeRow(
  partial: Partial<SubscriptionSpendRow> & { plan_id: string },
): SubscriptionSpendRow {
  return {
    note: null,
    merchant_name: null,
    status: "active",
    amount_cents: 3000,
    currency_code: "CNY",
    this_month_native_cents: 0,
    this_year_native_cents: 0,
    ...partial,
  };
}

const overview: SubscriptionSpendOverview = {
  native_currency: "CNY",
  this_month_native_cents: 3000,
  this_year_native_cents: 64800,
  projected_month_native_cents: 4030,
  projected_year_native_cents: 48360,
  months: lastMonths("2026-03", 12).map((month) => ({
    month,
    native_cents: month === "2026-01" ? 34800 : month === "2026-03" ? 3000 : 0,
  })),
  rows: [
    makeRow({
      plan_id: "sub-1",
      note: "视频会员",
      this_month_native_cents: 3000,
      this_year_native_cents: 3000,
    }),
    makeRow({
      plan_id: "sub-2",
      note: "已退订服务",
      status: "cancelled",
      this_month_native_cents: 0,
      this_year_native_cents: 61800,
    }),
  ],
};

beforeEach(async () => {
  wireInvokeSeam({
    overrides: {
      subscription_spend_overview: () => Promise.resolve(overview),
    },
  });
  const store = useReferenceStore();
  await store.refresh();
});

function chartPayload(wrapper: ReturnType<typeof mount>): {
  labels: string[];
  datasets: { data: number[]; backgroundColor?: string }[];
} {
  const el = wrapper.get('[data-testid="bar-chart"]');
  return JSON.parse(el.text());
}

describe("SubscriptionSpendPanel 订阅花费双口径（issue #160/#161）", () => {
  it("渲染本月/本年实际花费汇总（本位币）", async () => {
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    expect(wrapper.get('[data-testid="spend-this-month"]').text()).toBe(formatAmount(3000, cny));
    expect(wrapper.get('[data-testid="spend-this-year"]').text()).toBe(formatAmount(64800, cny));
    expect(wrapper.text()).toContain("单位：CNY（本位币）· 不摊销");
  });

  it("渲染折算月/年推算成本（只统计进行中订阅，纯展示口径）", async () => {
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    expect(wrapper.get('[data-testid="spend-projected-month"]').text()).toBe(
      formatAmount(4030, cny),
    );
    expect(wrapper.get('[data-testid="spend-projected-year"]').text()).toBe(
      formatAmount(48360, cny),
    );
    expect(wrapper.text()).toContain("推算：只计进行中的计划");
  });

  it("趋势图渲染过去 12 个月逐月序列（含无扣款月补 0）", async () => {
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    const payload = chartPayload(wrapper);
    expect(payload.labels).toEqual(lastMonths("2026-03", 12));
    expect(payload.labels).toHaveLength(12);
    expect(payload.datasets[0].data).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 34800, 0, 3000]);
  });

  it("柱色为 info 蓝 α0.55（issue #2265）", async () => {
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    expect(chartPayload(wrapper).datasets[0].backgroundColor).toBe("rgba(32, 128, 240, 0.55)");
  });

  it("逐订阅行渲染含已取消计划（历史花费如实保留）", async () => {
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    const table = wrapper.get('[data-testid="spend-rows"]');
    expect(table.text()).toContain("视频会员");
    expect(table.text()).toContain("已退订服务");
    expect(table.text()).toContain("已取消");
    expect(table.text()).toContain(formatAmount(61800, cny));
  });

  it("进行中且今年花费为 0 标「今年无执行记录」中性徽标；取消/有花费不标（#2325）", async () => {
    wireInvokeSeam({
      overrides: {
        subscription_spend_overview: () =>
          Promise.resolve({
            ...overview,
            rows: [
              makeRow({
                plan_id: "idle-active",
                note: "闲置订阅",
                status: "active",
                this_year_native_cents: 0,
              }),
              makeRow({
                plan_id: "used-active",
                note: "在用订阅",
                status: "active",
                this_year_native_cents: 1200,
              }),
              makeRow({
                plan_id: "idle-cancelled",
                note: "已退订闲置",
                status: "cancelled",
                this_year_native_cents: 0,
              }),
            ],
          }),
      },
    });
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    const table = wrapper.get('[data-testid="spend-rows"]');
    expect(table.text()).toContain("今年无执行记录");
    expect(table.text().match(/今年无执行记录/g)).toHaveLength(1);
    const idleRow = table.findAll("tr").find((r) => r.text().includes("闲置订阅"))!;
    expect(idleRow.text()).toContain("今年无执行记录");
    const usedRow = table.findAll("tr").find((r) => r.text().includes("在用订阅"))!;
    expect(usedRow.text()).not.toContain("今年无执行记录");
    const cancelledRow = table.findAll("tr").find((r) => r.text().includes("已退订闲置"))!;
    expect(cancelledRow.text()).not.toContain("今年无执行记录");
  });

  it("命令失败（如缺汇率中文错误上抛）时显示失败态，不静默混算", async () => {
    wireInvokeSeam({
      overrides: {
        subscription_spend_overview: () => Promise.reject(new Error("缺少 USD 兑 CNY 汇率")),
      },
    });
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    expect(wrapper.find('[data-testid="spend-failed"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="spend-this-month"]').exists()).toBe(false);
  });

  it("折算旁说明周期系数与只计进行中计划（#2308）", async () => {
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    expect(wrapper.text()).toContain("52/12");
    expect(wrapper.text()).toContain("只计进行中的计划");
  });
});

describe("SubscriptionSpendPanel 推算弱化与状态语义色（#2303）", () => {
  it("推算组数值带弱化类（灰字），实际组不带；明细状态为语义标签", async () => {
    const { NTag } = await import("naive-ui");
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    expect(wrapper.get('[data-testid="spend-projected-month"]').classes()).toContain(
      "spend-stat-value--projected",
    );
    expect(wrapper.get('[data-testid="spend-projected-year"]').classes()).toContain(
      "spend-stat-value--projected",
    );
    expect(wrapper.get('[data-testid="spend-this-month"]').classes()).not.toContain(
      "spend-stat-value--projected",
    );
    const cancelledTag = wrapper.findAllComponents(NTag).find((tag) => tag.text() === "已取消");
    expect(cancelledTag).toBeDefined();
    expect(cancelledTag!.props("type")).toBe("default");
  });
});

describe("订阅支出图文本替代（#2316）", () => {
  beforeEach(() => {
    wireInvokeSeam({ overrides: { subscription_spend_overview: overview } });
  });

  it("柱状图容器有 aria-label 且指向下方表格", async () => {
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    const summary = wrapper.find('[data-testid="spend-chart-summary"]');
    expect(summary.exists()).toBe(true);
    expect(summary.attributes("aria-label")).toBeTruthy();
    expect(wrapper.find('[data-testid="spend-rows"]').exists()).toBe(true);
  });
});

describe("SubscriptionSpendPanel 图表接线与失败重试（#2571 中1/中2）", () => {
  it("chartOptions 接入 soft 色板与 SOFT_TOOLTIP，Y 轴回调带币种符号（删除接线即红）", async () => {
    const { softChartColors } = await import("@ledger/theme/chart-style");
    const { useAppStore } = await import("@/stores/app");
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    const bar = wrapper.findComponent({ name: "Bar" });
    const options = bar.props("options") as {
      color: string;
      plugins: { tooltip: { cornerRadius: number; padding: number } };
      scales: {
        x: { ticks: { color: string }; grid: { display: boolean } };
        y: {
          grid: { color: string };
          ticks: { color: string; callback: (v: number | string) => string };
        };
      };
    };
    const soft = softChartColors(useAppStore().theme);
    expect(options.color).toBe(soft.ticks);
    expect(options.scales.y.grid.color).toBe(soft.grid);
    expect(options.scales.y.ticks.color).toBe(soft.ticks);
    expect(options.scales.x.grid.display).toBe(false);
    expect(options.plugins.tooltip.cornerRadius).toBe(8);
    expect(options.scales.y.ticks.callback(3000)).toBe(formatAmount(3000, cny));
    const payload = chartPayload(wrapper);
    expect(payload.datasets[0].backgroundColor).toBeDefined();
  });

  it("推算说明独立成行（不在 48px 并排容器内）、KPI 等宽数字", async () => {
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    const note = wrapper.get('[data-testid="spend-projected-note"]');
    expect(note.text()).toContain("只计进行中的计划");
    expect(wrapper.get('[data-testid="spend-this-month"]').classes()).toContain("tabular-nums");
    expect(wrapper.get('[data-testid="spend-projected-year"]').classes()).toContain("tabular-nums");
  });

  it("加载失败显示重试钮，恢复后点击重试可出数据（删除接线即红）", async () => {
    wireInvokeSeam({
      overrides: {
        subscription_spend_overview: () => Promise.reject(new Error("缺少 USD 兑 CNY 汇率")),
      },
    });
    const wrapper = mount(SubscriptionSpendPanel);
    await flushPromises();
    expect(wrapper.find('[data-testid="spend-retry"]').exists()).toBe(true);
    wireInvokeSeam({
      overrides: {
        subscription_spend_overview: () => Promise.resolve(overview),
      },
    });
    await wrapper.get('[data-testid="spend-retry"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="spend-failed"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="spend-this-month"]').text()).toBe(formatAmount(3000, cny));
  });
});

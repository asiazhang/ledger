import { describe, expect, it, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { amountPrivacyEnabled, AMOUNT_PRIVACY_MASK } from "@ledger/money";
import type { CashFlowSankeyReport, FixedVsVariableReport } from "@ledger/types";
import CashFlowSankeyPanel from "@/reports/CashFlowSankeyPanel.vue";
import FixedVsVariablePanel from "@/reports/FixedVsVariablePanel.vue";
import { buildSankeyLayout } from "@/reports/sankey-layout";

vi.mock("vue-chartjs", async () => {
  const { BarChartStubWithOptions } = await import("./line-chart-stub");
  return { Bar: BarChartStubWithOptions };
});

const sampleSankey: CashFlowSankeyReport = {
  inflows: [
    {
      id: "in:cat:salary",
      side: "inflow",
      node_type: "category",
      category_id: "cat-salary",
      label: "工资",
      amount_cents: 100_000,
      other_count: 0,
    },
    {
      id: "in:dividend",
      side: "inflow",
      node_type: "dividend",
      category_id: null,
      label: "分红",
      amount_cents: 10_000,
      other_count: 0,
    },
  ],
  outflows: [
    {
      id: "out:cat:food",
      side: "outflow",
      node_type: "category",
      category_id: "cat-food",
      label: "餐饮",
      amount_cents: 40_000,
      other_count: 0,
    },
    {
      id: "outflow-other",
      side: "outflow",
      node_type: "other",
      category_id: null,
      label: "其他",
      amount_cents: 20_000,
      other_count: 2,
    },
    {
      id: "surplus",
      side: "outflow",
      node_type: "surplus",
      category_id: null,
      label: "当期结余",
      amount_cents: 50_000,
      other_count: 0,
    },
  ],
  pool_total_cents: 110_000,
  total_income_cents: 110_000,
  total_expense_cents: 60_000,
  surplus_cents: 50_000,
  deficit_cents: 0,
};

const sampleFixed: FixedVsVariableReport = {
  months: [{ month: "2026-03", fixed_cents: 42_900, variable_cents: 57_100, total_cents: 100_000 }],
  fixed_total_cents: 42_900,
  variable_total_cents: 57_100,
  total_net_expense_cents: 100_000,
  sources: [
    {
      source_kind: "policy",
      source_id: "pol-1",
      source_name: "车险",
      category_id: "cat-insurance",
      category_name: "保险",
      merchant_id: null,
      merchant_name: null,
      gross_expense_cents: 46_100,
      refund_cents: 3_200,
      net_expense_cents: 42_900,
      transaction_count: 2,
    },
  ],
};

afterEach(() => {
  amountPrivacyEnabled.value = false;
  setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
});

describe("CashFlowSankeyPanel", () => {
  it("桌面端渲染 SVG 桑基图，分类与分红节点可下钻，汇总与结余节点不可下钻", async () => {
    setActivePinia(createPinia());
    setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
    const wrapper = mount(CashFlowSankeyPanel, { props: { report: sampleSankey } });

    expect(wrapper.find('[data-testid="cash-flow-sankey-svg"]').exists()).toBe(true);
    const layout = buildSankeyLayout(sampleSankey);
    const amountByNodeId = new Map(
      [...sampleSankey.inflows, ...sampleSankey.outflows].map((n) => [n.id, n.amount_cents]),
    );
    expect(layout.links).toHaveLength(sampleSankey.inflows.length + sampleSankey.outflows.length);
    for (const link of layout.links) {
      expect(link.amount_cents).toBe(amountByNodeId.get(link.nodeId));
      const coords = link.d.match(/-?\d+(\.\d+)?/g) ?? [];
      expect(coords.length).toBeGreaterThan(0);
      expect(coords.every((c) => Number.isFinite(Number(c)))).toBe(true);
    }
    for (const side of ["inflow", "outflow"] as const) {
      const sideLinks = layout.links.filter((l) => l.side === side);
      expect(sideLinks.reduce((s, l) => s + l.amount_cents, 0)).toBe(sampleSankey.pool_total_cents);
      expect(sideLinks.reduce((s, l) => s + l.sharePct, 0)).toBeCloseTo(100, 6);
    }
    for (const column of [layout.inflows, layout.outflows]) {
      expect(column.reduce((s, n) => s + n.h, 0)).toBeCloseTo(layout.pool.h, 6);
      for (let i = 0; i < column.length; i += 1) {
        const node = column[i]!;
        expect(node.y).toBeGreaterThanOrEqual(0);
        expect(node.y + node.h).toBeLessThanOrEqual(layout.height);
        if (i > 0) {
          expect(node.y).toBeGreaterThanOrEqual(column[i - 1]!.y + column[i - 1]!.h);
        }
      }
    }

    await wrapper.find('[data-testid="sankey-node-out:cat:food"]').trigger("click");
    expect(wrapper.emitted("drilldown")?.[0]?.[0]).toMatchObject({ category_id: "cat-food" });

    await wrapper.find('[data-testid="sankey-node-in:dividend"]').trigger("click");
    expect(wrapper.emitted("drilldown")?.[1]?.[0]).toMatchObject({ node_type: "dividend" });

    await wrapper.find('[data-testid="sankey-node-surplus"]').trigger("click");
    await wrapper.find('[data-testid="sankey-node-outflow-other"]').trigger("click");
    expect(wrapper.emitted("drilldown")).toHaveLength(2);
  });

  it("窄屏档回退为简洁占比条并支持金额隐私脱敏", async () => {
    setActivePinia(createPinia());
    setFakeMedia({ width: 390, hover: "none", pointer: "coarse" });
    const wrapper = mount(CashFlowSankeyPanel, { props: { report: sampleSankey } });
    amountPrivacyEnabled.value = true;
    await wrapper.vm.$nextTick();

    expect(wrapper.find('[data-testid="sankey-mobile-bars"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="sankey-summary"]').text()).toContain(AMOUNT_PRIVACY_MASK);
  });
});

describe("FixedVsVariablePanel", () => {
  it("渲染固定占比与来源标签，隐私模式脱敏占比", async () => {
    setActivePinia(createPinia());
    setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
    const wrapper = mount(FixedVsVariablePanel, {
      props: { report: sampleFixed },
    });

    expect(wrapper.find('[data-testid="fixed-share-ratio"]').text()).toBe("42.9%");
    await wrapper.find('[data-testid="fixed-source-row"]').trigger("click");
    expect(wrapper.emitted("drilldown")?.[0]?.[0]).toMatchObject({
      source_kind: "policy",
      source_id: "pol-1",
    });

    amountPrivacyEnabled.value = true;
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="fixed-share-ratio"]').text()).toBe(AMOUNT_PRIVACY_MASK);
  });
});

import { describe, expect, it } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { NDataTable } from "naive-ui";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { mountFlushed } from "@ledger/test-support/mount";
import ScheduledPlanPane from "@/scheduled/ScheduledPlanPane.vue";
import { SCHEDULED_PANE_CARD_CLASS } from "@/scheduled/scheduled-pane-card.css";

const BASE_PROPS = {
  title: "测试清单",
  createLabel: "新建计划",
  testIdPrefix: "demo",
  loading: false,
  error: null,
  statusFilter: "active" as const,
  statusFilterOptions: [
    { key: "active" as const, label: "进行中 (0)", count: 0 },
    { key: "paused" as const, label: "已暂停 (0)", count: 0 },
  ],
  rows: [],
  columns: [{ title: "备注", key: "note" }],
};

describe("ScheduledPlanPane 共享面板契约（#2606）", () => {
  it("viewport 模式挂载 viewport-table-view 与桌面 flex-height", async () => {
    setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
    const wrapper = await mountFlushed(ScheduledPlanPane, {
      props: { ...BASE_PROPS, layout: "viewport" },
    });
    expect(wrapper.find(".viewport-table-view").exists()).toBe(true);
    expect(wrapper.find(`.${SCHEDULED_PANE_CARD_CLASS}`).exists()).toBe(true);
    expect(wrapper.findComponent(NDataTable).props("flexHeight")).toBe(true);
  });

  it("flow 模式不挂载 viewport-table-view 且禁用 flex-height（避免挤压订阅花费面板）", async () => {
    setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
    const wrapper = await mountFlushed(ScheduledPlanPane, {
      props: { ...BASE_PROPS, layout: "flow" },
    });
    expect(wrapper.find(".viewport-table-view").exists()).toBe(false);
    expect(wrapper.find(`.${SCHEDULED_PANE_CARD_CLASS}`).exists()).toBe(true);
    expect(wrapper.findComponent(NDataTable).props("flexHeight")).toBe(false);
  });

  it("挂载即触发 load；筛选/新建/错误重试事件接线准确", async () => {
    const wrapper = await mountFlushed(ScheduledPlanPane, {
      props: { ...BASE_PROPS, error: "读取失败" },
    });
    expect(wrapper.emitted("load")?.length).toBe(1);

    await wrapper.find('[data-testid="filter-paused"]').trigger("click");
    expect(wrapper.emitted("statusFilterChange")).toEqual([["paused"]]);

    await wrapper.find('[data-testid="demo-create-open"]').trigger("click");
    expect(wrapper.emitted("create")?.length).toBe(1);

    expect(wrapper.find('[data-testid="demo-list-error"]').text()).toContain("读取失败");
    await wrapper.find('[data-testid="demo-list-retry"]').trigger("click");
    await flushPromises();
    expect(wrapper.emitted("load")?.length).toBe(2);
  });
});

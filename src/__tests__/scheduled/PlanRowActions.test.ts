import { describe, it, expect, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { NPopconfirm } from "naive-ui";
import PlanRowActions from "@/scheduled/PlanRowActions.vue";
import type { ScheduledPlanRowAction } from "@ledger/scheduled-plan-list";

function makeAction(
  over: Partial<ScheduledPlanRowAction> & { key: ScheduledPlanRowAction["key"] },
): ScheduledPlanRowAction {
  return {
    label: "标签",
    available: true,
    confirm: null,
    run: vi.fn(),
    ...over,
  };
}

describe("PlanRowActions 共享行操作渲染组件", () => {
  it("锚点命名 op-${key}-${rowId}：可用的描述符渲染为按钮，锚点与既有测试断言兼容", () => {
    const run = vi.fn();
    const wrapper = mount(PlanRowActions, {
      props: {
        rowId: "a1",
        actions: [
          makeAction({ key: "detail", label: "期次", run }),
          makeAction({ key: "pause", label: "暂停", run }),
        ],
      },
    });
    expect(wrapper.find('[data-testid="op-detail-a1"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="op-pause-a1"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("期次");
    expect(wrapper.text()).toContain("暂停");
    wrapper.find('[data-testid="op-detail-a1"]').trigger("click");
    expect(run).toHaveBeenCalled();
  });

  it("确认分支：confirm 非空经 AppPopconfirm 二次确认，确认后走 run", async () => {
    const run = vi.fn();
    const wrapper = mount(PlanRowActions, {
      props: {
        rowId: "a1",
        actions: [makeAction({ key: "cancel", label: "取消", confirm: "确认取消？", run })],
      },
    });
    await wrapper.findComponent(NPopconfirm).find('[data-testid="op-cancel-a1"]').trigger("click");
    await flushPromises();
    const positive = document.body.querySelector(".n-popconfirm .n-button--primary-type");
    expect(positive).not.toBeNull();
    (positive as HTMLButtonElement).click();
    await flushPromises();
    expect(run).toHaveBeenCalled();
  });

  it("空占位：全不可用（或空数组）渲染「—」", () => {
    const wrapper = mount(PlanRowActions, {
      props: {
        rowId: "a1",
        actions: [makeAction({ key: "cancel", available: false })],
      },
    });
    expect(wrapper.text()).toBe("—");
    expect(wrapper.find('[data-testid="op-cancel-a1"]').exists()).toBe(false);
  });
});

describe("PlanRowActions 移动档变体（issue #2385：行操作收进 ⋯ 菜单）", () => {
  async function openMenu(wrapper: ReturnType<typeof mount>) {
    await wrapper.find('[data-testid="row-menu-a1"]').trigger("click");
    await flushPromises();
  }

  function menuOption(key: string) {
    const el = document.body.querySelector(`[data-testid="op-${key}-a1"]`);
    expect(el, `菜单应含 ${key} 项`).not.toBeNull();
    return el!.querySelector(".n-dropdown-option-body") ?? el!;
  }

  it("mobile：仅一个 ⋯ 触发钮（≥48px 触控目标），动作全收进菜单且按锚点命名", async () => {
    const run = vi.fn();
    const wrapper = mount(PlanRowActions, {
      props: {
        rowId: "a1",
        mobile: true,
        actions: [
          makeAction({ key: "detail", label: "期次", run }),
          makeAction({ key: "pause", label: "暂停", run }),
        ],
      },
    });
    const trigger = wrapper.find('[data-testid="row-menu-a1"]');
    expect(trigger.exists()).toBe(true);
    expect(trigger.text()).toContain("⋯");
    const el = trigger.element as HTMLElement;
    expect(el.style.minWidth).toBe("48px");
    expect(el.style.minHeight).toBe("48px");
    expect(wrapper.find(".n-space").exists()).toBe(false);
    await openMenu(wrapper);
    expect(menuOption("detail").textContent).toContain("期次");
    expect(menuOption("pause").textContent).toContain("暂停");
    (menuOption("detail") as HTMLElement).click();
    await flushPromises();
    expect(run).toHaveBeenCalled();
  });

  it("mobile：确认分支——菜单选中确认项后经 AppPopconfirm 二次确认才 run", async () => {
    const run = vi.fn();
    const wrapper = mount(PlanRowActions, {
      props: {
        rowId: "a1",
        mobile: true,
        actions: [makeAction({ key: "cancel", label: "取消", confirm: "确认取消？", run })],
      },
    });
    await openMenu(wrapper);
    (menuOption("cancel") as HTMLElement).click();
    await flushPromises();
    expect(run).not.toHaveBeenCalled();
    const positive = document.body.querySelector(".n-popconfirm .n-button--primary-type");
    expect(positive).not.toBeNull();
    (positive as HTMLButtonElement).click();
    await flushPromises();
    expect(run).toHaveBeenCalled();
  });

  it("mobile：空占位与桌面同款「—」", () => {
    const wrapper = mount(PlanRowActions, {
      props: {
        rowId: "a1",
        mobile: true,
        actions: [makeAction({ key: "cancel", available: false })],
      },
    });
    expect(wrapper.text()).toBe("—");
    expect(wrapper.find('[data-testid="row-menu-a1"]').exists()).toBe(false);
  });

  it("桌面缺省（不传 mobile）：横排 tiny 按钮一字不变（回归红线）", () => {
    const wrapper = mount(PlanRowActions, {
      props: {
        rowId: "a1",
        actions: [makeAction({ key: "detail", label: "期次" })],
      },
    });
    const container = wrapper.find(".n-space").element as HTMLElement;
    expect(container.style.flexDirection).not.toBe("column");
    const el = wrapper.find('[data-testid="op-detail-a1"]').element as HTMLElement;
    expect(el.style.minWidth).toBe("");
    expect(el.style.minHeight).toBe("");
  });
});

import { makeTxn, mountMobile, mountView, pushMock, setTxnDb } from "./common";
import { describe, it, expect, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { NTooltip } from "naive-ui";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import InfoTip from "@/components/InfoTip.vue";

describe("TransactionsView 工具栏主次分组与搜索入口（issue #2499）", () => {
  beforeEach(() => {
    setTxnDb([makeTxn(1, "acc-1", { date: "2026-01-15" })]);
  });

  it("桌面工具栏搜索按钮跳转搜索页", async () => {
    const wrapper = await mountView();
    await wrapper.get('[data-testid="tx-search-button"]').trigger("click");
    await flushPromises();
    expect(pushMock).toHaveBeenLastCalledWith({ name: "search" });
  });

  it("移动工具栏搜索按钮跳转搜索页且行提示在帮助气泡内", async () => {
    const wrapper = await mountMobile();
    await wrapper.get('[data-testid="tx-search-button"]').trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({ name: "search" });
    expect(wrapper.find('[data-testid="transactions-row-hint"]').exists()).toBe(false);
    expect(wrapper.findComponent(InfoTip).props("text")).toContain("点卡片");
  });

  it("指针轴「记一笔」主按钮带 a 快捷键提示、触控轴不展示", async () => {
    setFakeMedia({ hover: "hover", pointer: "fine" });
    const pointer = await mountView();
    expect(pointer.get('[data-testid="tx-create-button"]').text()).toContain("记一笔");
    const shortcutTips = pointer
      .findAllComponents(NTooltip)
      .filter((tip) => tip.find('[data-testid="tx-create-button"]').exists());
    expect(shortcutTips).toHaveLength(1);
    const slotText = (shortcutTips[0].vm.$slots.default?.() ?? [])
      .map((n) => String(n.children ?? ""))
      .join("");
    expect(slotText).toContain("快捷键 a");

    setFakeMedia({ hover: "none", pointer: "coarse" });
    const touch = await mountView();
    expect(touch.get('[data-testid="tx-create-button"]').text()).toContain("记一笔");
    expect(
      touch
        .findAllComponents(NTooltip)
        .some((tip) => tip.find('[data-testid="tx-create-button"]').exists()),
    ).toBe(false);
  });
});

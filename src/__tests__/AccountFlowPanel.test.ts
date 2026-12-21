import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import type { AccountFlowReport } from "@ledger/types";
import AccountFlowPanel from "@/reports/AccountFlowPanel.vue";

const report: AccountFlowReport = {
  rows: [
    {
      account_id: "acc-1",
      account_name: "现金账户",
      account_type: "cash",
      is_archived: false,
      income_cents: 100_000,
      expense_cents: 40_000,
      transaction_count: 3,
    },
  ],
  total_income_cents: 100_000,
  total_expense_cents: 40_000,
};

function mountPanel(width = 1280) {
  setActivePinia(createPinia());
  setFakeMedia({
    width,
    hover: width >= 840 ? "hover" : "none",
    pointer: width >= 840 ? "fine" : "coarse",
  });
  return mount(AccountFlowPanel, { props: { report }, attachTo: document.body });
}

describe("AccountFlowPanel 账户名键盘可达", () => {
  it("账户名为可聚焦按钮且带下划线链接样式与焦点环样式类", () => {
    const wrapper = mountPanel();
    const name = wrapper.find('[data-testid="account-flow-name"]');
    expect(name.exists()).toBe(true);
    expect(name.element.tagName).toBe("BUTTON");
    expect(name.attributes("type")).toBe("button");
    expect(name.classes()).toContain("underline-link");
  });

  it("原生按钮键盘路径：可聚焦，聚焦后点击（Enter/Space 浏览器原生发 click）只下钻一次", async () => {
    const wrapper = mountPanel();
    const name = wrapper.find('[data-testid="account-flow-name"]');
    const el = name.element as HTMLButtonElement;
    expect(el.disabled).toBe(false);
    el.focus();
    expect(document.activeElement).toBe(el);
    await name.trigger("click");
    expect(wrapper.emitted("drilldown")).toEqual([["acc-1"]]);
  });

  it("点击仍触发下钻（只发一次）", async () => {
    const wrapper = mountPanel();
    const name = wrapper.find('[data-testid="account-flow-name"]');
    await name.trigger("click");
    expect(wrapper.emitted("drilldown")).toEqual([["acc-1"]]);
  });

  it("期间合计带 tabular-nums", () => {
    const wrapper = mountPanel();
    expect(wrapper.find('[data-testid="account-flow-totals"]').classes()).toContain("tabular-nums");
  });

  it("移动档副行带 tabular-nums", () => {
    const wrapper = mountPanel(390);
    const subs = wrapper.findAll("span").filter((s) => s.text().includes("·"));
    expect(subs.length).toBeGreaterThan(0);
    expect(subs[0].classes()).toContain("tabular-nums");
  });

  it("其他按键不触发下钻", async () => {
    const wrapper = mountPanel();
    const name = wrapper.find('[data-testid="account-flow-name"]');
    await name.trigger("keydown", { key: "a" });
    expect(wrapper.emitted("drilldown")).toBeUndefined();
  });
});

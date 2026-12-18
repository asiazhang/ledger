import { describe, it, expect } from "vitest";
import { mockInvoke, wireInvokeSeam, lastInvokeArgs } from "@ledger/test-support/invoke-mock";
import { findBodyButtonByTestId } from "@ledger/test-support/dom";
import { mount, flushPromises } from "@vue/test-utils";
import { NSelect } from "naive-ui";
import BaseCurrencySettings from "@/settings/BaseCurrencySettings.vue";

function mountCard() {
  return mount(BaseCurrencySettings);
}

describe("BaseCurrencySettings.vue — 本位币基准（账本级设置，issue #858）", () => {
  it("渲染本位币基准卡片与同步提示", () => {
    wireInvokeSeam({ defaults: { get_base_currency: { code: "CNY" } } });
    const wrapper = mountCard();
    expect(wrapper.text()).toContain("本位币基准");
    expect(wrapper.text()).toContain("同步");
  });

  it("hint 明示切换不改原币金额、只改折算基准与展示口径（#2310）", () => {
    wireInvokeSeam({ defaults: { get_base_currency: { code: "CNY" } } });
    const wrapper = mountCard();
    expect(wrapper.text()).toContain("不改原币金额");
    expect(wrapper.text()).toContain("只改折算基准");
  });

  it("挂载经 get_base_currency 读回显（不走 localStorage）", async () => {
    wireInvokeSeam({ defaults: { get_base_currency: { code: "USD" } } });
    const wrapper = mountCard();
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([c]) => c === "get_base_currency")).toBe(true);
    expect(wrapper.findComponent(NSelect).props("value")).toBe("USD");
  });

  it("加载完成前选择器禁用并呈加载态，不显示假默认值", async () => {
    let resolveLoad!: (v: { code: string }) => void;
    wireInvokeSeam({
      overrides: {
        get_base_currency: () =>
          new Promise<{ code: string }>((resolve) => {
            resolveLoad = resolve;
          }),
      },
    });
    const wrapper = mountCard();
    const select = wrapper.findComponent(NSelect);
    expect(select.props("disabled")).toBe(true);
    expect(select.props("loading")).toBe(true);
    expect(select.props("value")).toBe("");
    resolveLoad({ code: "USD" });
    await flushPromises();
    expect(wrapper.findComponent(NSelect).props("value")).toBe("USD");
    expect(wrapper.findComponent(NSelect).props("disabled")).toBe(false);
  });

  it("读取失败：选择器保持禁用（空值不启用），不出现可切换的假状态", async () => {
    wireInvokeSeam({
      overrides: {
        get_base_currency: () => Promise.reject(new Error("boom")),
      },
    });
    const wrapper = mountCard();
    await flushPromises();
    const select = wrapper.findComponent(NSelect);
    expect(select.props("value")).toBe("");
    expect(select.props("disabled")).toBe(true);
  });

  it("切换基准先弹确认：未确认不调 set_base_currency，确认后调并以返回值回写", async () => {
    wireInvokeSeam({
      defaults: { get_base_currency: { code: "CNY" } },
      overrides: { set_base_currency: { code: "EUR" } },
    });
    const wrapper = mountCard();
    await flushPromises();
    wrapper.findComponent(NSelect).vm.$emit("update:value", "EUR");
    await flushPromises();
    expect(mockInvoke).not.toHaveBeenCalledWith("set_base_currency", expect.anything());
    expect(document.body.textContent).toContain("CNY");
    expect(document.body.textContent).toContain("EUR");
    await findBodyButtonByTestId("danger-confirm")!.trigger("click");
    await flushPromises();
    expect(lastInvokeArgs("set_base_currency")).toEqual({ code: "EUR" });
    expect(wrapper.findComponent(NSelect).props("value")).toBe("EUR");
  });

  it("取消切换确认：不调 set_base_currency，选择器仍为原基准", async () => {
    wireInvokeSeam({
      defaults: { get_base_currency: { code: "CNY" } },
      overrides: { set_base_currency: { code: "EUR" } },
    });
    const wrapper = mountCard();
    await flushPromises();
    wrapper.findComponent(NSelect).vm.$emit("update:value", "EUR");
    await flushPromises();
    await findBodyButtonByTestId("danger-cancel")!.trigger("click");
    await flushPromises();
    expect(mockInvoke).not.toHaveBeenCalledWith("set_base_currency", expect.anything());
    expect(wrapper.findComponent(NSelect).props("value")).toBe("CNY");
  });
});

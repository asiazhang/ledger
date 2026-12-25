import { describe, it, expect, vi, beforeEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { mount, flushPromises } from "@vue/test-utils";
import MerchantLink from "@/merchants/MerchantLink.vue";
import { useAppStore } from "@/stores/app";

const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

beforeEach(async () => {
  pushMock.mockReset();
  await wireInvokeSeam({ refreshReferenceStores: true }).ready;
});

describe("MerchantLink 商户名下钻（issue #191）强调色（issue #1268）", () => {
  it("暗色主题（默认）：主题强调色琥珀 + hover 变量亮琥珀", async () => {
    useAppStore().setTheme("dark");
    const wrapper = mount(MerchantLink, { props: { merchantId: "mch-1" } });
    await flushPromises();
    const style = wrapper.find("button").attributes("style");
    expect(style).toContain("rgb(245, 158, 11)");
    expect(style).toContain("--accent-hover: #FBBF24");
    expect(style).toContain("--hover-overlay: rgba(255, 255, 255, 0.06)");
  });

  it("亮色主题：强调色切同色相加深版（#B45309 / hover #92400E）", async () => {
    useAppStore().setTheme("light");
    const wrapper = mount(MerchantLink, { props: { merchantId: "mch-1" } });
    await flushPromises();
    const style = wrapper.find("button").attributes("style");
    expect(style).toContain("rgb(180, 83, 9)");
    expect(style).toContain("--accent-hover: #92400E");
    expect(style).toContain("--hover-overlay: rgba(0, 0, 0, 0.06)");
  });

  it("未知商户 id 渲染纯文本「-」，无按钮、无强调色", async () => {
    const wrapper = mount(MerchantLink, { props: { merchantId: "ghost-mch" } });
    await flushPromises();
    expect(wrapper.find("button").exists()).toBe(false);
    expect(wrapper.find("span").text()).toBe("-");
  });

  it("触控轴挂 touch-hit-area 外扩热区，指针轴不挂", async () => {
    setFakeMedia({ hover: "none", pointer: "coarse" });
    const touchWrapper = mount(MerchantLink, { props: { merchantId: "mch-1" } });
    await flushPromises();
    const touchBtn = touchWrapper.find("button.merchant-link");
    expect(touchBtn.classes()).toContain("touch-hit-area");
    expect(touchBtn.attributes("style")).toContain("--touch-hit-inset: -13px -14px");

    setFakeMedia({ hover: "hover", pointer: "fine" });
    const pointerWrapper = mount(MerchantLink, { props: { merchantId: "mch-1" } });
    await flushPromises();
    const pointerBtn = pointerWrapper.find("button.merchant-link");
    expect(pointerBtn.classes()).not.toContain("touch-hit-area");
  });
});

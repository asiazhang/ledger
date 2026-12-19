import { describe, it, expect, afterEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import App from "@/App.vue";
import { routes } from "@/router";
import { useSidebarOrderStore } from "@/stores/sidebar-order";
import { resetOverlays, hasOpenOverlay } from "@ledger/ui-kit/overlayRegistry";
import { useAppStore } from "@/stores/app";

async function mountApp() {
  wireInvokeSeam({ defaults: { get_boot_status: { phase: "ready", error_code: null } } });
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push("/dashboard");
  await router.isReady();
  const wrapper = mount(App, { global: { plugins: [router], stubs: { RouterView: true } } });
  await flushPromises();
  return { wrapper, router };
}

describe("App 壳触控交互轴（issue #843，宽度轴桌面档 × 输入轴两态）", () => {
  afterEach(() => {
    useSidebarOrderStore().resetSidebarOrder();
    resetOverlays();
    localStorage.removeItem("view_state:sidebar_collapsed");
  });

  it("桌面档 + 触控轴（平板横屏）：侧栏照常，键位提示退役（无 ⌘/⌃）", async () => {
    setFakeMedia({ width: 900, hover: "none", pointer: "coarse" });
    const { wrapper } = await mountApp();
    expect(wrapper.find(".n-layout-sider").exists()).toBe(true);
    expect(wrapper.find(".mobile-top-bar").exists()).toBe(false);
    const siderText = wrapper.find(".n-layout-sider").text();
    expect(siderText).toContain("概览");
    expect(siderText).not.toMatch(/[⌘⌃]/);
    expect(wrapper.find(".brand-privacy-btn").exists()).toBe(true);
    expect(wrapper.find(".sider-collapse-trigger").exists()).toBe(true);
    expect(wrapper.find(".book-entry").exists()).toBe(true);
  });

  it("桌面档 + 指针轴：键位提示照渲染（行为不变，两轴对比）", async () => {
    setFakeMedia({ width: 900, hover: "hover", pointer: "fine" });
    const { wrapper } = await mountApp();
    const siderText = wrapper.find(".n-layout-sider").text();
    expect(siderText).toContain("⌃1");
    expect(siderText).toContain("⌃,");
  });

  it("移动档（360）：顶栏右侧隐私按钮可达，开抽屉见关闭按钮与底部账本入口", async () => {
    setFakeMedia({ width: 360 });
    const { wrapper } = await mountApp();
    expect(wrapper.find(".mobile-top-bar").exists()).toBe(true);
    const eye = wrapper.find('[data-testid="mobile-privacy-btn"]');
    expect(eye.exists()).toBe(true);

    const store = useAppStore();
    const before = store.amountPrivacyEnabled;
    await eye.trigger("click");
    expect(store.amountPrivacyEnabled).toBe(!before);

    await wrapper.find(".mobile-hamburger").trigger("click");
    await flushPromises();
    expect(hasOpenOverlay()).toBe(true);
    expect(document.querySelector('[data-testid="mobile-drawer-close"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="book-entry"]')).not.toBeNull();

    (document.querySelector('[data-testid="mobile-drawer-close"]') as HTMLElement).click();
    await flushPromises();
    expect(hasOpenOverlay()).toBe(false);
    wrapper.unmount();
  });

  it("桌面折叠态：账本浮标旁有隐私浮标且可切换", async () => {
    localStorage.setItem("view_state:sidebar_collapsed", "true");
    setFakeMedia({ width: 900, hover: "hover", pointer: "fine" });
    const { wrapper } = await mountApp();
    const floatBtn = wrapper.find('[data-testid="amount-privacy-float"]');
    expect(floatBtn.exists()).toBe(true);
    expect(wrapper.find('[data-testid="book-entry-float"]').exists()).toBe(true);

    const store = useAppStore();
    const before = store.amountPrivacyEnabled;
    await floatBtn.trigger("click");
    expect(store.amountPrivacyEnabled).toBe(!before);
    wrapper.unmount();
  });

  it("运行中换轴实时切换：指针轴渲染提示 → 切触控轴即退役 → 切回即恢复", async () => {
    setFakeMedia({ width: 900, hover: "hover", pointer: "fine" });
    const { wrapper } = await mountApp();
    expect(wrapper.find(".n-layout-sider").text()).toMatch(/⌃/);

    setFakeMedia({ hover: "none", pointer: "coarse" });
    await flushPromises();
    expect(wrapper.find(".n-layout-sider").text()).not.toMatch(/[⌘⌃]/);

    setFakeMedia({ hover: "hover", pointer: "fine" });
    await flushPromises();
    expect(wrapper.find(".n-layout-sider").text()).toMatch(/⌃/);
  });
});

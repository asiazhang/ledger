import { describe, it, expect, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import { NConfigProvider } from "naive-ui";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { resetOverlays, hasOpenOverlay } from "@ledger/ui-kit/overlayRegistry";
import MobileNavShell from "@/components/MobileNavShell.vue";
import { routes } from "@/router";

afterEach(() => resetOverlays());

async function mountShell() {
  setFakeMedia({ width: 360 });
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push("/dashboard");
  await router.isReady();
  const Host = defineComponent({
    setup() {
      return () =>
        h(
          MobileNavShell,
          { menuOptions: [], title: "概览" },
          {
            brand: () => h("div", { class: "drawer-brand-slot" }, "brand"),
            topbarEnd: () =>
              h("button", { "data-testid": "topbar-end-slot", type: "button" }, "eye"),
            footer: () => h("div", { "data-testid": "drawer-footer-slot" }, "book-entry"),
            default: () => h(RouterView),
          },
        );
    },
  });
  const wrapper = mount(NConfigProvider, {
    slots: { default: () => h(Host) },
    global: { plugins: [router] },
  });
  await flushPromises();
  return { wrapper, router };
}

describe("移动导航壳（issue #2313）", () => {
  it("顶栏右侧渲染 topbarEnd 插槽（隐私按钮落点）", async () => {
    const { wrapper } = await mountShell();
    expect(wrapper.find(".mobile-top-bar-end").exists()).toBe(true);
    expect(wrapper.find('[data-testid="topbar-end-slot"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("抽屉头部关闭按钮可关抽屉，底部 footer 插槽（账本入口落点）在关闭前可达", async () => {
    const { wrapper } = await mountShell();
    await wrapper.find(".mobile-hamburger").trigger("click");
    await flushPromises();
    expect(hasOpenOverlay()).toBe(true);
    const closeBtn = document.querySelector('[data-testid="mobile-drawer-close"]');
    expect(closeBtn).not.toBeNull();
    expect(document.querySelector('[data-testid="drawer-footer-slot"]')).not.toBeNull();

    (closeBtn as HTMLElement).click();
    await flushPromises();
    expect(hasOpenOverlay()).toBe(false);
    wrapper.unmount();
  });
});

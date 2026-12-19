import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import App from "@/App.vue";
import { routes } from "@/router";
import { useEncryptionGate } from "@/backup/useEncryptionGate";

beforeEach(() => {
  const gate = useEncryptionGate();
  gate.locked.value = null;
  gate.bootFailed.value = false;
  gate.bootErrorCode.value = null;
});

afterEach(() => {
  vi.useRealTimers();
  const gate = useEncryptionGate();
  gate.locked.value = null;
  gate.bootFailed.value = false;
});

describe("App 启动探测占位（issue #2312）", () => {
  it("locked===null 探测期渲染居中加载提示而非全空，探测未决时主界面不挂载", async () => {
    vi.useFakeTimers();
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => new Promise(() => {}),
      },
    });
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push("/dashboard");
    await router.isReady();
    const wrapper = mount(App, { global: { plugins: [router], stubs: { RouterView: true } } });
    await flushPromises();
    expect(wrapper.find(".startup-loading").exists()).toBe(true);
    expect(wrapper.text()).toContain("正在启动");
    expect(wrapper.find(".n-layout-sider").exists()).toBe(false);
  });
});

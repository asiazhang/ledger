import { describe, it, expect, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { NDialogProvider } from "naive-ui";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import {
  captureBackHandler,
  captureBackRegistration,
  mockOnBackButtonPress,
  mockWindowDestroy,
} from "@ledger/test-support/back-mock";
import { useSystemBack } from "@/composables/useSystemBack";
import {
  createOverlayToken,
  hasOpenOverlay,
  openOverlayNames,
  resetOverlays,
} from "@ledger/ui-kit/overlayRegistry";
import { useAppDialog } from "@/composables/useAppDialog";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { routes } from "@/router";
import { registerDirtyFormGuard, resetDirtyForms } from "@ledger/ui-kit/dirtyFormRegistry";
import { clickDialogButton, dialogText } from "@ledger/test-support/dom";

afterEach(() => {
  resetOverlays();
  resetDirtyForms();
});

async function mountBackHost() {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push("/dashboard");
  await router.isReady();
  const Host = defineComponent({
    setup() {
      useSystemBack();
      return () => h("div", "host");
    },
  });
  const wrapper = mount(NDialogProvider, {
    slots: { default: () => h(Host) },
    global: { plugins: [router] },
  });
  await flushPromises();
  return { wrapper, router };
}

describe("注册面：挂载即注册，不按窗口分级", () => {
  it("桌面档（默认 1280）注册返回监听", async () => {
    await mountBackHost();
    expect(mockOnBackButtonPress).toHaveBeenCalledTimes(1);
  });

  it("平板横屏（1024 + 触控轴）触发返回 → 关栈顶弹层", async () => {
    setFakeMedia({ width: 1024, pointer: "coarse", hover: "none" });
    const destroy = mockWindowDestroy();
    const triggerBack = captureBackHandler();
    const { wrapper, router } = await mountBackHost();
    const requestClose = vi.fn(() => {
      token.set(false);
      return true;
    });
    const token = createOverlayToken("modal", requestClose);
    token.set(true);
    await router.push("/transactions");

    triggerBack({ canGoBack: true });

    expect(mockOnBackButtonPress).toHaveBeenCalledTimes(1);
    expect(requestClose).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.name).toBe("transactions");
    expect(destroy).not.toHaveBeenCalled();
    expect(hasOpenOverlay()).toBe(false);
    wrapper.unmount();
  });

  it("移动档（<840）注册返回监听", async () => {
    setFakeMedia({ width: 839 });
    await mountBackHost();
    expect(mockOnBackButtonPress).toHaveBeenCalledTimes(1);
  });

  it("跨断点换档（839 → 1280）：不撤销已注册监听", async () => {
    setFakeMedia({ width: 839 });
    const read = captureBackRegistration();
    const { wrapper } = await mountBackHost();
    const registration = read();
    expect(registration).not.toBeNull();
    setFakeMedia({ width: 1280 });
    await flushPromises();
    expect(registration!.unregister).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("卸载时撤销注册", async () => {
    setFakeMedia({ width: 839 });
    const read = captureBackRegistration();
    const { wrapper } = await mountBackHost();
    const registration = read();
    expect(registration).not.toBeNull();
    wrapper.unmount();
    await flushPromises();
    expect(registration!.unregister).toHaveBeenCalled();
  });
});

describe("语义三段", () => {
  it("有弹层 → 关最上层：路由不动、不交还系统", async () => {
    setFakeMedia({ width: 839 });
    const destroy = mockWindowDestroy();
    const triggerBack = captureBackHandler();
    const { wrapper, router } = await mountBackHost();
    const requestClose = vi.fn(() => {
      token.set(false);
      return true;
    });
    const token = createOverlayToken("modal", requestClose);
    token.set(true);
    await router.push("/transactions");

    triggerBack({ canGoBack: true });

    expect(requestClose).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.name).toBe("transactions");
    expect(destroy).not.toHaveBeenCalled();
    expect(hasOpenOverlay()).toBe(false);
    wrapper.unmount();
  });

  it("无弹层 + 可回退 → 路由回退", async () => {
    setFakeMedia({ width: 839 });
    const destroy = mockWindowDestroy();
    const triggerBack = captureBackHandler();
    const { wrapper, router } = await mountBackHost();
    await router.push("/transactions");

    triggerBack({ canGoBack: true });
    await flushPromises();

    expect(router.currentRoute.value.name).toBe("dashboard");
    expect(destroy).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("无弹层 + 栈底（canGoBack=false）+ 不在概览 → 先回概览，不销毁窗口", async () => {
    setFakeMedia({ width: 839 });
    const destroy = mockWindowDestroy();
    const triggerBack = captureBackHandler();
    const { wrapper, router } = await mountBackHost();
    await router.push("/transactions");

    triggerBack({ canGoBack: false });
    await flushPromises();

    expect(router.currentRoute.value.name).toBe("dashboard");
    expect(destroy).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("在概览页 → 退应用前确认：取消则留页不销毁", async () => {
    setFakeMedia({ width: 839 });
    const destroy = mockWindowDestroy();
    const triggerBack = captureBackHandler();
    const { wrapper, router } = await mountBackHost();
    expect(router.currentRoute.value.name).toBe("dashboard");

    triggerBack({ canGoBack: false });
    await flushPromises();
    expect(dialogText()).toContain("退出应用");
    expect(destroy).not.toHaveBeenCalled();

    await clickDialogButton("取消");
    await flushPromises();
    expect(destroy).not.toHaveBeenCalled();
    expect(router.currentRoute.value.name).toBe("dashboard");
    wrapper.unmount();
  });

  it("在概览页 → 退应用前确认：确认则销毁窗口", async () => {
    setFakeMedia({ width: 839 });
    const destroy = mockWindowDestroy();
    const triggerBack = captureBackHandler();
    const { wrapper } = await mountBackHost();

    triggerBack({ canGoBack: false });
    await vi.waitFor(() => expect(dialogText()).toContain("退出应用"));
    await clickDialogButton("退出");
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
    wrapper.unmount();
  });

  it("栈顶不可关（closeTopOverlay 返回 false）→ 不吞返回：继续回概览", async () => {
    setFakeMedia({ width: 839 });
    const destroy = mockWindowDestroy();
    const triggerBack = captureBackHandler();
    const { wrapper, router } = await mountBackHost();
    const token = createOverlayToken("modal");
    token.set(true);
    await router.push("/transactions");

    triggerBack({ canGoBack: true });
    await flushPromises();

    expect(router.currentRoute.value.name).toBe("dashboard");
    expect(destroy).not.toHaveBeenCalled();
    expect(hasOpenOverlay()).toBe(true);
    token.set(false);
    wrapper.unmount();
  });

  it("脏表单登记在案 → 返回先确认：取消留页且弹层不关，确认才关弹层（删除确认接线即红）", async () => {
    setFakeMedia({ width: 839 });
    const destroy = mockWindowDestroy();
    const triggerBack = captureBackHandler();
    const { wrapper, router } = await mountBackHost();
    const unregister = registerDirtyFormGuard(() => true);
    const requestClose = vi.fn(() => {
      token.set(false);
      return true;
    });
    const token = createOverlayToken("modal", requestClose);
    token.set(true);
    await router.push("/transactions");

    triggerBack({ canGoBack: true });
    await flushPromises();
    expect(dialogText()).toContain("放弃未保存的修改");
    expect(requestClose).not.toHaveBeenCalled();
    expect(hasOpenOverlay()).toBe(true);

    await clickDialogButton("继续编辑");
    await flushPromises();
    expect(requestClose).not.toHaveBeenCalled();
    expect(router.currentRoute.value.name).toBe("transactions");
    expect(hasOpenOverlay()).toBe(true);

    triggerBack({ canGoBack: true });
    await vi.waitFor(() => expect(dialogText()).toContain("放弃未保存的修改"));
    await clickDialogButton("放弃修改并返回");
    await vi.waitFor(() => expect(requestClose).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(openOverlayNames()).not.toContain("modal"));
    expect(router.currentRoute.value.name).toBe("transactions");
    expect(destroy).not.toHaveBeenCalled();
    unregister();
    wrapper.unmount();
  });
});

describe("多弹层叠开按序逐层关（验收用例，issue #845）", () => {
  it("弹窗 + 命令式确认框叠开：返回先关确认框再关弹窗，按注册表栈序", async () => {
    setFakeMedia({ width: 839 });
    const destroy = mockWindowDestroy();
    const triggerBack = captureBackHandler();
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push("/dashboard");
    await router.isReady();

    const Host = defineComponent({
      setup() {
        useSystemBack();
        const dialog = useAppDialog();
        const showModal = ref(false);
        return () => [
          h(
            AppModal,
            { show: showModal.value, "onUpdate:show": (v: boolean) => (showModal.value = v) },
            { default: () => h("div", "modal-body") },
          ),
          h("button", { class: "open-modal", onClick: () => (showModal.value = true) }, "modal"),
          h(
            "button",
            {
              class: "open-dialog",
              onClick: () => dialog.warning({ title: "确认", content: "c" }),
            },
            "dialog",
          ),
        ];
      },
    });
    const wrapper = mount(NDialogProvider, {
      slots: { default: () => h(Host) },
      global: { plugins: [router] },
    });
    await flushPromises();
    expect(hasOpenOverlay()).toBe(false);

    await wrapper.find(".open-modal").trigger("click");
    await flushPromises();
    await wrapper.find(".open-dialog").trigger("click");
    await flushPromises();
    expect(openOverlayNames()).toEqual(["modal", "dialog"]);

    triggerBack({ canGoBack: true });
    await flushPromises();
    expect(openOverlayNames()).toEqual(["modal"]);

    triggerBack({ canGoBack: true });
    await flushPromises();
    expect(hasOpenOverlay()).toBe(false);
    expect(destroy).not.toHaveBeenCalled();
  });
});

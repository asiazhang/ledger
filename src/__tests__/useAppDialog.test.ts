import { describe, it, expect } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { NDialogProvider } from "naive-ui";
import { defineComponent, h, nextTick } from "vue";
import { closeTopOverlay, hasOpenOverlay } from "@ledger/ui-kit/overlayRegistry";
import { useAppDialog } from "@/composables/useAppDialog";
import { useWindowGuard } from "@/composables/useWindowGuard";

describe("封装关闭通道（closeTopOverlay 消费面，issue #845）", () => {
  it("useAppDialog：closeTopOverlay 走 destroy()（删除确认等命令式对话框）", async () => {
    const Host = defineComponent({
      setup() {
        const dialog = useAppDialog();
        useWindowGuard();
        return () =>
          h("button", { onClick: () => dialog.warning({ title: "t", content: "c" }) }, "del");
      },
    });
    const wrapper = mount(NDialogProvider, { slots: { default: () => h(Host) } });
    await wrapper.find("button").trigger("click");
    expect(hasOpenOverlay()).toBe(true);

    expect(closeTopOverlay()).toBe(true);
    expect(hasOpenOverlay()).toBe(false);
  });
});

describe("弹窗键盘可达（issue #2328）", () => {
  async function mountHost() {
    const Host = defineComponent({
      setup() {
        const dialog = useAppDialog();
        useWindowGuard();
        return () =>
          h(
            "button",
            {
              class: "open-dialog",
              onClick: () =>
                dialog.warning({
                  title: "删除",
                  content: "确认删除？",
                  positiveText: "删除",
                  negativeText: "取消",
                  maskClosable: false,
                }),
            },
            "del",
          );
      },
    });
    const wrapper = mount(NDialogProvider, {
      slots: { default: () => h(Host) },
      attachTo: document.body,
      global: { stubs: { transition: false } },
    });
    const trigger = wrapper.find(".open-dialog").element as HTMLElement;
    trigger.focus();
    await wrapper.find(".open-dialog").trigger("click");
    await flushPromises();
    await nextTick();
    return { wrapper, trigger };
  }

  it("初始焦点落在取消键", async () => {
    const { wrapper, trigger } = await mountHost();
    expect(document.activeElement).not.toBe(trigger);
    expect(document.activeElement?.textContent).toContain("取消");
    wrapper.unmount();
    document.body.innerHTML = "";
  });

  it("Esc 关闭对话框且焦点回触发按钮", async () => {
    const { wrapper, trigger } = await mountHost();
    expect(hasOpenOverlay()).toBe(true);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }),
    );
    await flushPromises();
    await nextTick();
    expect(hasOpenOverlay()).toBe(false);
    expect(document.activeElement).toBe(trigger);
    wrapper.unmount();
    document.body.innerHTML = "";
  });
});

import { describe, it, expect, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, nextTick, ref } from "vue";
import AppModal from "../AppModal.vue";
import AppDangerConfirmModal from "../AppDangerConfirmModal.vue";
import { MOBILE_CARD_CLASS } from "../app-modal.css.ts";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { parseCalcTerms } from "@ledger/test-support/style-value";
import { hasOpenOverlay, openOverlayNames, resetOverlays } from "../overlayRegistry";
import { hasDirtyForm, resetDirtyForms } from "../dirtyFormRegistry";
import { NModal } from "naive-ui";

function findMask(): HTMLElement {
  const el = document.body.querySelector(".n-modal-mask");
  expect(el, ".n-modal-mask 应存在").not.toBeNull();
  return el as HTMLElement;
}

async function pressReleaseOnMask(): Promise<void> {
  const mask = findMask();
  mask.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  mask.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  mask.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await flushPromises();
}

function findCard(): HTMLElement {
  const el = document.body.querySelector(".n-card");
  expect(el, ".n-card 应存在").not.toBeNull();
  return el as HTMLElement;
}

function mountModal(extraProps: Record<string, unknown> = {}) {
  const onUpdateShow = vi.fn();
  const wrapper = mount(AppModal, {
    props: {
      show: true,
      title: "契约弹窗",
      preset: "card",
      "onUpdate:show": onUpdateShow,
      ...extraProps,
    },
    slots: { default: '<div class="app-modal-marker">内容</div>' },
  });
  return { wrapper, onUpdateShow };
}

describe("AppModal（issue #251 弹层关闭语义收口）", () => {
  it("默认点遮罩不关闭：遮罩「按下-抬起」事件序列后不触发 update:show", async () => {
    const { onUpdateShow } = mountModal();
    await flushPromises();

    expect(document.body.querySelector(".app-modal-marker")).not.toBeNull();

    await pressReleaseOnMask();
    expect(onUpdateShow).not.toHaveBeenCalled();
  });

  it("mask-closable 透传为 true 时遮罩点击照常关闭（显式逃逸门）", async () => {
    const { onUpdateShow } = mountModal({ maskClosable: true });
    await flushPromises();

    await pressReleaseOnMask();
    expect(onUpdateShow).toHaveBeenCalledWith(false);
  });

  it("✕ 关闭路径照常触发关闭（closable 透传）", async () => {
    const { onUpdateShow } = mountModal({ closable: true });
    await flushPromises();

    const closeBtn = document.body.querySelector(".n-base-close");
    expect(closeBtn, "✕ 关闭按钮应存在").not.toBeNull();
    (closeBtn as HTMLElement).click();
    await flushPromises();

    expect(onUpdateShow).toHaveBeenCalledWith(false);
  });
});

describe("AppModal 卡牌弹窗视觉规范（issue #631 cardSize 分档与默认无边框）", () => {
  it.each([
    ["sm", "420px"],
    ["md", "480px"],
    ["lg", "560px"],
  ])("cardSize=%s 等价产出宽度 %s", async (cardSize, width) => {
    mountModal({ cardSize });
    await flushPromises();

    expect(findCard().style.width).toBe(width);
  });

  it("未传 cardSize 时不注入宽度：既有调用点的 style 宽度原样生效", async () => {
    mountModal({ style: "width: 440px" });
    await flushPromises();

    expect(findCard().style.width).toBe("440px");
  });

  it("cardSize 与调用方显式 style 并存时显式 style 胜出（向后兼容护栏）", async () => {
    mountModal({ cardSize: "md", style: "width: 440px" });
    await flushPromises();

    expect(findCard().style.width).toBe("440px");
  });

  it("默认无边框：未传 bordered 的卡片弹窗不渲染边框", async () => {
    mountModal();
    await flushPromises();

    expect(findCard().classList.contains("n-card--bordered")).toBe(false);
  });

  it("显式 bordered=true 逃逸门：边框照常渲染", async () => {
    mountModal({ bordered: true });
    await flushPromises();

    expect(findCard().classList.contains("n-card--bordered")).toBe(true);
  });
});

describe("AppModal 弹窗移动档（issue #844 / ADR-0088 决策 8 全屏化分支）", () => {
  it.each(["sm", "md", "lg"] as const)(
    "移动档近全屏卡片：cardSize=%s 三档宽度不生效，改挂移动钩子类与视口计算尺寸",
    async (cardSize) => {
      setFakeMedia({ width: 390 });
      mountModal({ cardSize });
      await flushPromises();

      const card = findCard();
      expect(card.classList.contains(MOBILE_CARD_CLASS)).toBe(true);
      expect(parseCalcTerms(card.style.width)).toEqual({ vw: 100, px: -32 });
      expect(card.style.height).toContain("100dvh");
    },
  );

  it("移动档未声明 cardSize 同样全屏化（移动档以全屏化为唯一形态）", async () => {
    setFakeMedia({ width: 390 });
    mountModal();
    await flushPromises();

    expect(findCard().classList.contains(MOBILE_CARD_CLASS)).toBe(true);
    expect(parseCalcTerms(findCard().style.width)).toEqual({ vw: 100, px: -32 });
  });

  it("桌面档不带移动钩子类，cardSize 宽度照常（sm/md/lg 排版不变）", async () => {
    mountModal({ cardSize: "md" });
    await flushPromises();

    expect(findCard().classList.contains(MOBILE_CARD_CLASS)).toBe(false);
    expect(findCard().style.width).toBe("480px");
  });

  it("缩窗实时换档：桌面 480px → 移动全屏 → 回桌面恢复 480px", async () => {
    mountModal({ cardSize: "md" });
    await flushPromises();
    expect(findCard().style.width).toBe("480px");

    setFakeMedia({ width: 390 });
    await nextTick();
    expect(findCard().classList.contains(MOBILE_CARD_CLASS)).toBe(true);
    expect(parseCalcTerms(findCard().style.width)).toEqual({ vw: 100, px: -32 });

    setFakeMedia({ width: 1280 });
    await nextTick();
    expect(findCard().classList.contains(MOBILE_CARD_CLASS)).toBe(false);
    expect(findCard().style.width).toBe("480px");
  });

  it("移动档遮罩点击仍一律不关（弹层关闭语义零变化）", async () => {
    setFakeMedia({ width: 390 });
    const { onUpdateShow } = mountModal();
    await flushPromises();

    await pressReleaseOnMask();
    expect(onUpdateShow).not.toHaveBeenCalled();
  });

  it("移动档标题栏 ✕ 照常关闭", async () => {
    setFakeMedia({ width: 390 });
    const { onUpdateShow } = mountModal({ closable: true });
    await flushPromises();

    const closeBtn = document.body.querySelector(".n-base-close");
    expect(closeBtn, "✕ 关闭按钮应存在").not.toBeNull();
    (closeBtn as HTMLElement).click();
    await flushPromises();

    expect(onUpdateShow).toHaveBeenCalledWith(false);
  });

  it("移动档 ESC 照常关闭（弹层库默认行为，关闭通道零变化）", async () => {
    setFakeMedia({ width: 390 });
    const { onUpdateShow } = mountModal();
    await flushPromises();

    document.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", bubbles: true }));
    await flushPromises();

    expect(onUpdateShow).toHaveBeenCalledWith(false);
  });

  it("移动档开/关上报弹层注册表照常（快捷键抑制不回归）", async () => {
    setFakeMedia({ width: 390 });
    resetOverlays();
    const wrapper = mount(
      defineComponent({
        components: { AppModal },
        setup() {
          const show = ref(true);
          return { show };
        },
        template: `
          <AppModal :show="show" title="契约弹窗" preset="card">
            <div class="app-modal-marker">内容</div>
          </AppModal>
        `,
      }),
    );
    await flushPromises();

    expect(hasOpenOverlay()).toBe(true);
    expect(openOverlayNames()).toContain("modal");

    (wrapper.vm as unknown as { show: boolean }).show = false;
    await flushPromises();
    expect(hasOpenOverlay()).toBe(false);
  });
});

describe("AppModal 平板竖屏档（issue #2390：600–839 居中自适应卡片）", () => {
  it.each([
    ["sm", "420px"],
    ["md", "480px"],
    ["lg", "560px"],
  ] as const)("平板竖屏卡片宽度按 cardSize=%s 以 min() 收口", async (cardSize, width) => {
    setFakeMedia({ width: 768 });
    mountModal({ cardSize });
    await flushPromises();

    const card = findCard();
    expect(card.classList.contains(MOBILE_CARD_CLASS)).toBe(true);
    expect(card.style.width).toBe(`min(${width}, -32px + 100vw)`);
    expect(card.style.height).toBe("auto");
    expect(card.style.maxHeight).toContain("100dvh");
  });

  it("平板竖屏未声明 cardSize 时以 560px 为上限", async () => {
    setFakeMedia({ width: 768 });
    mountModal();
    await flushPromises();

    expect(findCard().style.width).toBe("min(560px, -32px + 100vw)");
    expect(findCard().style.height).toBe("auto");
  });

  it("600px 恰为平板下限、599px 仍全屏化", async () => {
    setFakeMedia({ width: 600 });
    const at600 = mountModal({ cardSize: "md" });
    await flushPromises();
    expect(findCard().style.width).toBe("min(480px, -32px + 100vw)");
    at600.wrapper.unmount();
    document.body.innerHTML = "";

    setFakeMedia({ width: 599 });
    mountModal({ cardSize: "md" });
    await flushPromises();
    expect(parseCalcTerms(findCard().style.width)).toEqual({ vw: 100, px: -32 });
    expect(findCard().style.height).toContain("100dvh");
  });

  it("平板竖屏遮罩点击仍一律不关", async () => {
    setFakeMedia({ width: 768 });
    const { onUpdateShow } = mountModal();
    await flushPromises();

    await pressReleaseOnMask();
    expect(onUpdateShow).not.toHaveBeenCalled();
  });
});

describe("代表性弹窗移动档挂载（issue #844 验收：调用点零改动自动获得全屏化）", () => {
  it("确认框族（AppDangerConfirmModal）移动档呈全屏化结构", async () => {
    setFakeMedia({ width: 390 });
    mount(AppDangerConfirmModal, {
      props: {
        level: "warning",
        show: true,
        title: "危险确认",
        confirmText: "确认",
        cancelText: "取消",
        onConfirm: () => {},
        onCancel: () => {},
      },
    });
    await flushPromises();

    const card = findCard();
    expect(card.classList.contains(MOBILE_CARD_CLASS)).toBe(true);
    expect(parseCalcTerms(card.style.width)).toEqual({ vw: 100, px: -32 });
    expect(document.body.querySelector('[data-testid="danger-confirm"]')).not.toBeNull();
  });
});

describe("AppModal 焦点与可达名（issue #2328）", () => {
  it("默认 display-directive=if：未写该属性的站点开模态时才挂载内容", async () => {
    const { wrapper } = mountModal();
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("displayDirective")).toBe("if");
  });

  it("对话框可达名称：role=dialog 的 aria-labelledby 指向渲染出的标题元素", async () => {
    mountModal();
    await flushPromises();
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog, "dialog 元素应存在").not.toBeNull();
    const labelId = dialog?.getAttribute("aria-labelledby");
    expect(labelId, "aria-labelledby 应存在").toBeTruthy();
    expect(document.getElementById(labelId as string)?.textContent).toContain("契约弹窗");
  });

  it("closeOnEsc=false 时 Esc 不关闭", async () => {
    const { onUpdateShow } = mountModal({ closeOnEsc: false });
    await flushPromises();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }),
    );
    await flushPromises();
    expect(onUpdateShow).not.toHaveBeenCalled();
  });

  it("dirty 时 Esc 经 onConfirmDiscard：拒绝则不关，同意才关", async () => {
    const reject = mountModal({ isDirty: true, onConfirmDiscard: () => false });
    await flushPromises();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }),
    );
    await flushPromises();
    expect(reject.onUpdateShow).not.toHaveBeenCalled();
    reject.wrapper.unmount();
    document.body.innerHTML = "";

    const accept = mountModal({ isDirty: () => true, onConfirmDiscard: () => true });
    await flushPromises();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }),
    );
    await flushPromises();
    expect(accept.onUpdateShow).toHaveBeenCalledWith(false);
  });

  it("开→Esc 关后焦点回到触发按钮", async () => {
    const Host = defineComponent({
      components: { AppModal },
      setup() {
        const show = ref(false);
        return { show };
      },
      template: `
        <button class="trigger-btn" @click="show = true">打开</button>
        <AppModal v-model:show="show" title="焦点弹窗" preset="card">
          <div class="focus-marker">内容</div>
        </AppModal>
      `,
    });
    const wrapper = mount(Host, { attachTo: document.body });
    const trigger = document.body.querySelector(".trigger-btn") as HTMLElement;
    expect(trigger).not.toBeNull();
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    trigger.click();
    await flushPromises();
    expect(document.body.querySelector(".focus-marker")).not.toBeNull();
    expect(document.activeElement).not.toBe(trigger);

    document.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }),
    );
    await flushPromises();
    await nextTick();
    expect(document.activeElement).toBe(trigger);
    wrapper.unmount();
    document.body.innerHTML = "";
  });

  it("snapshotDirtyGuard=true：追踪自身弹窗字段变化，关窗与卸载自动注销，不误绑其他顶层弹窗", async () => {
    resetDirtyForms();
    const Host = defineComponent({
      components: { AppModal },
      setup() {
        const showForm = ref(true);
        const showConfirm = ref(false);
        return { showForm, showConfirm };
      },
      template: `
        <AppModal v-model:show="showForm" title="表单弹窗" preset="card" :snapshot-dirty-guard="true">
          <input class="form-input" value="初始" />
        </AppModal>
        <AppModal v-model:show="showConfirm" title="确认弹窗" preset="card">
          <input class="confirm-input" value="确认框" />
        </AppModal>
      `,
    });
    const wrapper = mount(Host, { attachTo: document.body });
    await flushPromises();
    await new Promise((r) => setTimeout(r, 0));
    expect(hasDirtyForm()).toBe(false);

    (wrapper.vm as { showConfirm: boolean }).showConfirm = true;
    await flushPromises();
    await new Promise((r) => setTimeout(r, 0));

    const formInput = document.body.querySelector(".form-input") as HTMLInputElement;
    formInput.value = "已修改";
    expect(hasDirtyForm()).toBe(true);

    (wrapper.vm as { showForm: boolean }).showForm = false;
    await flushPromises();
    expect(hasDirtyForm()).toBe(false);

    (wrapper.vm as { showForm: boolean }).showForm = true;
    await flushPromises();
    await new Promise((r) => setTimeout(r, 0));
    const reopenedInput = document.body.querySelector(".form-input") as HTMLInputElement;
    reopenedInput.value = "卸载前修改";
    expect(hasDirtyForm()).toBe(true);

    wrapper.unmount();
    expect(hasDirtyForm()).toBe(false);
    document.body.innerHTML = "";
  });
});

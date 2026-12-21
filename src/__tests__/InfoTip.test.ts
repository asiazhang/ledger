import { describe, it, expect } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { h } from "vue";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { clickTipText, hoverTipText, tipOpen } from "@ledger/test-support/tooltip";
import InfoTip from "@/components/InfoTip.vue";

describe("InfoTip 域无关说明触发器", () => {
  it("桌面：默认 ⓘ 按钮带 aria-label 与 testId，hover 出已翻译文本", async () => {
    const wrapper = mount(InfoTip, {
      props: { text: "已存为专属账户余额", ariaLabel: "推算说明", testId: "projection" },
    });
    const trigger = wrapper.find('[data-testid="projection-info"]');
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes("aria-label")).toBe("推算说明");
    expect(trigger.classes()).not.toContain("touch-hit-area");
    expect(await hoverTipText(trigger)).toBe("已存为专属账户余额");
  });

  it("未给 ariaLabel 与 testId 时不渲染对应属性", () => {
    const wrapper = mount(InfoTip, { props: { text: "说明文本" } });
    const trigger = wrapper.find("button");
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes("aria-label")).toBeUndefined();
    expect(trigger.attributes("data-testid")).toBeUndefined();
  });

  it("触控：默认按钮放大命中区，点按经 AppPopover 弹出", async () => {
    setFakeMedia({ hover: "none", pointer: "coarse" });
    const wrapper = mount(InfoTip, {
      props: { text: "已存为专属账户余额", ariaLabel: "推算说明", testId: "projection" },
    });
    await flushPromises();
    const trigger = wrapper.find('[data-testid="projection-info"]');
    expect(trigger.classes()).toContain("touch-hit-area");
    expect((trigger.element as HTMLElement).style.getPropertyValue("--touch-hit-inset")).toBe(
      "-10px -10px",
    );
    expect(trigger.attributes("aria-label")).toBe("推算说明");
    expect(tipOpen()).toBe(false);
    expect(await clickTipText(trigger)).toBe("已存为专属账户余额");
  });

  it("多行 lines：桌面 hover 与触控点按均展示全部行", async () => {
    const lines = ["第一行说明", "第二行说明", "第三行说明"];
    const desktop = mount(InfoTip, {
      props: { lines, ariaLabel: "多行说明", testId: "multiline" },
    });
    const desktopTrigger = desktop.find('[data-testid="multiline-info"]');
    expect(desktopTrigger.exists()).toBe(true);
    const hovered = await hoverTipText(desktopTrigger);
    for (const line of lines) expect(hovered).toContain(line);
    desktop.unmount();

    setFakeMedia({ hover: "none", pointer: "coarse" });
    const touch = mount(InfoTip, {
      props: { lines, ariaLabel: "多行说明", testId: "multiline" },
    });
    await flushPromises();
    const touchTrigger = touch.find('[data-testid="multiline-info"]');
    expect(touchTrigger.classes()).toContain("touch-hit-area");
    const clicked = await clickTipText(touchTrigger);
    for (const line of lines) expect(clicked).toContain(line);
    touch.unmount();
  });

  it("自定义插槽沿用同一双形态：桌面 hover、触控点按既有元素", async () => {
    const mountCustom = () =>
      mount(InfoTip, {
        props: { text: "自定义触发说明" },
        slots: {
          default: ({ isTouch }: { isTouch: boolean }) =>
            h(
              "span",
              {
                "data-testid": "custom-trigger",
                "data-touch": String(isTouch),
                role: isTouch ? "button" : undefined,
                "aria-label": isTouch ? "自定义说明，自定义触发说明" : undefined,
              },
              "自定义",
            ),
        },
      });
    const desktop = mountCustom();
    const desktopTrigger = desktop.find('[data-testid="custom-trigger"]');
    expect(desktopTrigger.attributes("data-touch")).toBe("false");
    expect(await hoverTipText(desktopTrigger)).toBe("自定义触发说明");
    desktop.unmount();

    setFakeMedia({ hover: "none", pointer: "coarse" });
    const touch = mountCustom();
    await flushPromises();
    const touchTrigger = touch.find('[data-testid="custom-trigger"]');
    expect(touchTrigger.attributes("data-touch")).toBe("true");
    expect(touchTrigger.attributes("role")).toBe("button");
    expect(await clickTipText(touchTrigger)).toBe("自定义触发说明");
    touch.unmount();
  });
});

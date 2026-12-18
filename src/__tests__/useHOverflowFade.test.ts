import { describe, it, expect } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { useHOverflowFade } from "@/composables/useHOverflowFade";
import { H_OVERFLOW_FADE_CLASS } from "@/components/h-scroll-hint.css.ts";

function stubMetrics(el: HTMLElement, scrollWidth: number, clientWidth: number) {
  Object.defineProperty(el, "scrollWidth", { configurable: true, get: () => scrollWidth });
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => clientWidth });
}

const Harness = defineComponent({
  setup() {
    const { setHost, fadeClass } = useHOverflowFade();
    return () =>
      h("div", { ref: setHost, class: fadeClass.value }, [
        h("div", { "data-testid": "scroller", style: "overflow-x:auto" }),
      ]);
  },
});

describe("useHOverflowFade 右侧渐隐信号（issue #2389）", () => {
  it("可横滚且未至最右端时 fadeClass 激活，滚至最右端取消", async () => {
    const wrapper = mount(Harness);
    const scroller = wrapper.get('[data-testid="scroller"]').element as HTMLElement;
    stubMetrics(scroller, 500, 200);
    Object.defineProperty(scroller, "scrollLeft", {
      configurable: true,
      writable: true,
      value: 0,
    });
    window.dispatchEvent(new Event("resize"));
    await flushPromises();
    expect(wrapper.classes()).toContain(H_OVERFLOW_FADE_CLASS);

    scroller.scrollLeft = 300;
    scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
    await flushPromises();
    expect(wrapper.classes()).not.toContain(H_OVERFLOW_FADE_CLASS);
  });

  it("内容不溢出时 fadeClass 不激活", async () => {
    const wrapper = mount(Harness);
    const scroller = wrapper.get('[data-testid="scroller"]').element as HTMLElement;
    stubMetrics(scroller, 200, 200);
    window.dispatchEvent(new Event("resize"));
    await flushPromises();
    expect(wrapper.classes()).not.toContain(H_OVERFLOW_FADE_CLASS);
  });
});

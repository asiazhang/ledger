import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { H_OVERFLOW_FADE_CLASS } from "@/components/h-scroll-hint.css.ts";

interface HostInstance {
  $el?: HTMLElement;
}

export function useHOverflowFade(targetSelector?: string) {
  const hostRef = ref<HostInstance | HTMLElement | null>(null);
  const showFade = shallowRef(false);

  const fadeClass = computed(() => (showFade.value ? H_OVERFLOW_FADE_CLASS : undefined));

  function setHost(el: unknown) {
    hostRef.value = (el as HostInstance | HTMLElement | null) ?? null;
    update();
  }

  function hostEl(): HTMLElement | null {
    const value = hostRef.value;
    if (!value) return null;
    return value instanceof HTMLElement ? value : (value.$el ?? null);
  }

  function isScrollableX(el: Element): boolean {
    return el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0;
  }

  function findScrollable(): HTMLElement | null {
    const root = hostEl();
    if (!root) return null;
    if (targetSelector) {
      const target = root.querySelector(targetSelector);
      if (!target) return null;
      if (isScrollableX(target)) return target as HTMLElement;
      return (
        ([...target.querySelectorAll("*")].find(isScrollableX) as HTMLElement | undefined) ?? null
      );
    }
    if (isScrollableX(root)) return root;
    return ([...root.querySelectorAll("*")].find(isScrollableX) as HTMLElement | undefined) ?? null;
  }

  function update() {
    const el = findScrollable();
    showFade.value = el !== null && Math.abs(el.scrollLeft) + el.clientWidth < el.scrollWidth - 1;
  }

  let resizeObserver: ResizeObserver | null = null;
  let mutationObserver: MutationObserver | null = null;

  onMounted(() => {
    const root = hostEl();
    if (!root) return;
    root.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", update, { passive: true });
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => update());
      resizeObserver.observe(root);
    }
    if (typeof MutationObserver !== "undefined") {
      mutationObserver = new MutationObserver(() => update());
      mutationObserver.observe(root, { childList: true, subtree: true });
    }
    update();
  });

  onBeforeUnmount(() => {
    hostEl()?.removeEventListener("scroll", update, { capture: true });
    window.removeEventListener("resize", update);
    resizeObserver?.disconnect();
    mutationObserver?.disconnect();
  });

  return { hostRef, setHost, showFade, fadeClass, update };
}

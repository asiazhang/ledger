import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { H_OVERFLOW_FADE_CLASS } from "@/components/h-scroll-hint.css.ts";

interface HostInstance {
  $el?: HTMLElement;
}

export function useHOverflowFade(targetSelector?: string) {
  const hostRef = ref<HostInstance | HTMLElement | null>(null);
  const showFade = shallowRef(false);

  const fadeClass = computed(() => (showFade.value ? H_OVERFLOW_FADE_CLASS : undefined));

  let boundRoot: HTMLElement | null = null;
  let resizeListening = false;
  let resizeObserver: ResizeObserver | null = null;
  let mutationObserver: MutationObserver | null = null;

  function resolveEl(value: HostInstance | HTMLElement | null): HTMLElement | null {
    if (!value) return null;
    const el = value instanceof HTMLElement ? value : value.$el;
    return el instanceof HTMLElement ? el : null;
  }

  function hostEl(): HTMLElement | null {
    return resolveEl(hostRef.value);
  }

  function unbindRoot() {
    if (boundRoot) {
      boundRoot.removeEventListener("scroll", update, { capture: true });
      boundRoot = null;
    }
    resizeObserver?.disconnect();
    resizeObserver = null;
    mutationObserver?.disconnect();
    mutationObserver = null;
  }

  function bindRoot(root: HTMLElement | null) {
    if (root === boundRoot) return;
    unbindRoot();
    if (!root) return;
    boundRoot = root;
    root.addEventListener("scroll", update, { capture: true, passive: true });
    if (!resizeListening) {
      window.addEventListener("resize", update, { passive: true });
      resizeListening = true;
    }
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => update());
      resizeObserver.observe(root);
    }
    if (typeof MutationObserver !== "undefined") {
      mutationObserver = new MutationObserver(() => update());
      mutationObserver.observe(root, { childList: true, subtree: true });
    }
  }

  function setHost(el: unknown) {
    hostRef.value = (el as HostInstance | HTMLElement | null) ?? null;
    bindRoot(hostEl());
    update();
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

  onMounted(() => {
    bindRoot(hostEl());
    update();
  });

  onBeforeUnmount(() => {
    unbindRoot();
    if (resizeListening) {
      window.removeEventListener("resize", update);
      resizeListening = false;
    }
  });

  return { hostRef, setHost, showFade, fadeClass, update };
}

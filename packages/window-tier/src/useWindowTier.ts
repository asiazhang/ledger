import { computed, onScopeDispose, ref } from "vue";
import type { ComputedRef, Ref } from "vue";

export const WINDOW_TIER_BREAKPOINT_PX = 840;

export const TABLET_PORTRAIT_MIN_WIDTH_PX = 600;

const DESKTOP_TIER_QUERY = `(min-width: ${WINDOW_TIER_BREAKPOINT_PX}px)`;

const TABLET_PORTRAIT_QUERY = `(min-width: ${TABLET_PORTRAIT_MIN_WIDTH_PX}px) and (max-width: ${WINDOW_TIER_BREAKPOINT_PX - 1}px)`;

export type WindowTier = "desktop" | "mobile";

function useMatchMedia(query: string): Ref<boolean> {
  const mql = window.matchMedia(query);
  const matches = ref(mql.matches);
  const onChange = (event: MediaQueryListEvent): void => {
    matches.value = event.matches;
  };
  mql.addEventListener("change", onChange);
  onScopeDispose(() => mql.removeEventListener("change", onChange));
  return matches;
}

export function useWindowTier(): ComputedRef<WindowTier> {
  const isDesktop = useMatchMedia(DESKTOP_TIER_QUERY);
  return computed<WindowTier>(() => (isDesktop.value ? "desktop" : "mobile"));
}

export function useIsTabletPortraitTier(): Ref<boolean> {
  return useMatchMedia(TABLET_PORTRAIT_QUERY);
}

export function useIsPhoneTier(): ComputedRef<boolean> {
  const tabletPortrait = useIsTabletPortraitTier();
  const tier = useWindowTier();
  return computed(() => tier.value === "mobile" && !tabletPortrait.value);
}

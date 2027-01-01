import { keyboardFrame, platform, safeArea, windowSize } from "nsh";
import { isAvailable as isDesktopAvailable } from "nsh/desktop";
import type { ViewStyle } from "nsh";
import type { RouteName } from "./router";

export const MOBILE_BREAKPOINT_PX = 840;
export const TABLET_PORTRAIT_MIN_WIDTH_PX = 600;

export const DESKTOP_ONLY_ROUTES: ReadonlySet<RouteName> = new Set(["ai"]);

export function isMobileTier(): boolean {
  return windowSize().width < MOBILE_BREAKPOINT_PX;
}

export function isPhoneTier(): boolean {
  return windowSize().width < TABLET_PORTRAIT_MIN_WIDTH_PX;
}

export function isTabletPortraitTier(): boolean {
  const width = windowSize().width;
  return width >= TABLET_PORTRAIT_MIN_WIDTH_PX && width < MOBILE_BREAKPOINT_PX;
}

export function isTouchUi(): boolean {
  return !platform.desktop || isMobileTier();
}

export function touchControlHeight(compactClass: string): string {
  return isTouchUi() ? "min-h-12 py-1" : compactClass;
}

export function showShortcutHints(): boolean {
  return platform.desktop && !isMobileTier();
}

export function isDesktopOnlyRoute(name: RouteName): boolean {
  return !isDesktopAvailable && DESKTOP_ONLY_ROUTES.has(name);
}

function effectiveBottomInset(): number {
  const insets = safeArea();
  const kbHeight = Math.max(0, keyboardFrame().height);
  return Math.max(insets.bottom, kbHeight);
}

export function safeAreaPaddingStyle(): ViewStyle {
  const insets = safeArea();
  return {
    paddingTop: insets.top,
    paddingBottom: effectiveBottomInset(),
    paddingLeft: insets.left,
    paddingRight: insets.right,
  };
}

export function keyboardBottomOffset(extra = 0): number {
  return effectiveBottomInset() + extra;
}

export function modalCardClass(desktopWidthClass = ""): string {
  if (isPhoneTier()) {
    return "w-full rounded-none border-0 bg-card shadow-none overflow-hidden";
  }
  if (isTabletPortraitTier()) {
    return "w-full rounded-[12px] border border-border bg-card shadow-2xl overflow-hidden";
  }
  const widthPart = desktopWidthClass ? `${desktopWidthClass} ` : "";
  return `${widthPart}rounded-[12px] border border-border bg-card shadow-2xl overflow-hidden`;
}

export function modalCardStyle(desktopMaxWidth: number, desktopMaxHeight?: number): ViewStyle {
  const size = windowSize();
  const insets = safeArea();
  const bottom = effectiveBottomInset();
  if (size.width < TABLET_PORTRAIT_MIN_WIDTH_PX) {
    return {
      width: size.width,
      height: size.height,
      maxHeight: size.height,
      paddingTop: insets.top,
      paddingBottom: bottom,
    };
  }
  if (size.width < MOBILE_BREAKPOINT_PX) {
    const maxWidth = Math.max(320, Math.min(desktopMaxWidth, size.width - 32));
    const maxHeight = Math.max(240, size.height - bottom - 48);
    return { width: maxWidth, maxHeight };
  }
  const style: ViewStyle = { width: desktopMaxWidth };
  if (desktopMaxHeight !== undefined) {
    style.maxHeight = desktopMaxHeight;
  }
  return style;
}

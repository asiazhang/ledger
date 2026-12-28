import { keymap, platform, signal } from "nsh";
import { closeTopOverlay, hasOpenOverlay } from "../../overlayRegistry";
import { toggleAmountPrivacy } from "./appStore";
import { closedFeatures } from "./featureToggles";
import { navigate, type RouteName } from "./router";
import {
  FIRST_VIEW,
  LAST_VIEW,
  PENULTIMATE_VIEW,
  SIDEBAR_GROUPS,
  sidebarGroupOrders,
  type SidebarGroupId,
  type SidebarGroupOrders,
} from "./sidebarOrder";

export type PeriodGranularity = "month" | "quarter" | "year";
export type PeriodStepDirection = "prev" | "next";
export type PaginationDirection = "prev" | "next";

export interface ViewShortcut {
  name: string;
  key: string | null;
}

const LEAD_KEY = "`";
const GROUP_KEY_BANDS: Record<SidebarGroupId, readonly string[]> = {
  bookkeeping: ["1", "2", "3"],
  assets: ["4", "5", "6"],
  insights: ["7", "8", "9"],
};
const PENULTIMATE_KEY = "0";
const LAST_KEY = ",";
export const PRIVACY_TOGGLE_SHORTCUT = "mod+shift+p";

export function deriveViewShortcuts(
  orders: SidebarGroupOrders,
  closedList: readonly string[] = [],
): ViewShortcut[] {
  const closed = new Set(closedList);
  const shortcuts: ViewShortcut[] = [{ name: FIRST_VIEW, key: LEAD_KEY }];
  for (const g of SIDEBAR_GROUPS) {
    const band = GROUP_KEY_BANDS[g.id];
    orders[g.id].forEach((name, i) => {
      if (closed.has(name)) return;
      shortcuts.push({ name, key: band[i] ?? null });
    });
  }
  shortcuts.push({ name: PENULTIMATE_VIEW, key: PENULTIMATE_KEY });
  shortcuts.push({ name: LAST_VIEW, key: LAST_KEY });
  return shortcuts;
}

export function shortcutHintForKey(key: string): string {
  try {
    return keymap.label(`mod+${key}`);
  } catch {
    return `^${key}`;
  }
}

export const activeGranularity = signal<PeriodGranularity>("month");
export const periodOffset = signal(0);
export const pageIndex = signal(1);
export const lastShortcutAction = signal<string | null>(null);

const granularityListeners = new Set<(g: PeriodGranularity) => void>();
const periodStepListeners = new Set<(dir: PeriodStepDirection) => void>();
const paginationListeners = new Set<(dir: PaginationDirection) => void>();
const searchFocusListeners = new Set<() => void>();

export function onGranularityShortcut(handler: (g: PeriodGranularity) => void): () => void {
  granularityListeners.add(handler);
  return () => {
    granularityListeners.delete(handler);
  };
}

export function onPeriodStepShortcut(handler: (dir: PeriodStepDirection) => void): () => void {
  periodStepListeners.add(handler);
  return () => {
    periodStepListeners.delete(handler);
  };
}

export function onPaginationShortcut(handler: (dir: PaginationDirection) => void): () => void {
  paginationListeners.add(handler);
  return () => {
    paginationListeners.delete(handler);
  };
}

export function onSearchFocusShortcut(handler: () => void): () => void {
  searchFocusListeners.add(handler);
  return () => {
    searchFocusListeners.delete(handler);
  };
}

export function triggerGranularity(g: PeriodGranularity): void {
  activeGranularity.set(g);
  lastShortcutAction.set(`granularity:${g}`);
  for (const listener of granularityListeners) listener(g);
}

export function triggerPeriodStep(dir: PeriodStepDirection): void {
  periodOffset.set(periodOffset() + (dir === "next" ? 1 : -1));
  lastShortcutAction.set(`period:${dir}`);
  for (const listener of periodStepListeners) listener(dir);
}

export function triggerPagination(dir: PaginationDirection): void {
  const next = dir === "next" ? pageIndex() + 1 : Math.max(1, pageIndex() - 1);
  pageIndex.set(next);
  lastShortcutAction.set(`page:${dir}`);
  for (const listener of paginationListeners) listener(dir);
}

export function triggerSearchShortcut(): void {
  lastShortcutAction.set("search");
  if (searchFocusListeners.size > 0) {
    for (const listener of searchFocusListeners) listener();
    return;
  }
  navigate("search");
}

function guardUnlockedAndNoOverlay(isInteractive: () => boolean, action: () => void): void {
  if (!isInteractive()) return;
  if (hasOpenOverlay()) return;
  action();
}

export function registerGlobalShortcuts(isInteractive: () => boolean): () => void {
  const unbinds: (() => void)[] = [];

  unbinds.push(
    keymap.bind("escape", () => {
      if (hasOpenOverlay()) {
        lastShortcutAction.set("escape");
        closeTopOverlay();
      }
    }),
  );

  if (!platform.desktop) {
    return () => {
      for (const unbind of unbinds) unbind();
    };
  }

  unbinds.push(
    keymap.bind(
      PRIVACY_TOGGLE_SHORTCUT,
      () => {
        guardUnlockedAndNoOverlay(isInteractive, () => {
          toggleAmountPrivacy();
          lastShortcutAction.set("privacy");
        });
      },
      { when: "notEditing" },
    ),
  );

  const viewKeys = [
    LEAD_KEY,
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    PENULTIMATE_KEY,
    LAST_KEY,
  ];
  for (const key of viewKeys) {
    unbinds.push(
      keymap.bind(
        `mod+${key}`,
        () => {
          guardUnlockedAndNoOverlay(isInteractive, () => {
            const match = deriveViewShortcuts(sidebarGroupOrders(), closedFeatures()).find(
              (s) => s.key === key,
            );
            if (!match) return;
            lastShortcutAction.set(`nav:${match.name}`);
            navigate(match.name as RouteName);
          });
        },
        { when: "notEditing" },
      ),
    );
  }

  unbinds.push(
    keymap.bind(
      {
        m: () => {
          guardUnlockedAndNoOverlay(isInteractive, () => triggerGranularity("month"));
        },
        q: () => {
          guardUnlockedAndNoOverlay(isInteractive, () => triggerGranularity("quarter"));
        },
        y: () => {
          guardUnlockedAndNoOverlay(isInteractive, () => triggerGranularity("year"));
        },
        "[": () => {
          guardUnlockedAndNoOverlay(isInteractive, () => triggerPagination("prev"));
        },
        "]": () => {
          guardUnlockedAndNoOverlay(isInteractive, () => triggerPagination("next"));
        },
        ",": () => {
          guardUnlockedAndNoOverlay(isInteractive, () => triggerPeriodStep("prev"));
        },
        ".": () => {
          guardUnlockedAndNoOverlay(isInteractive, () => triggerPeriodStep("next"));
        },
        "/": () => {
          guardUnlockedAndNoOverlay(isInteractive, () => triggerSearchShortcut());
        },
      },
      { when: "notEditing" },
    ),
  );

  return () => {
    for (const unbind of unbinds) unbind();
  };
}

export function resetShortcutState(): void {
  activeGranularity.set("month");
  periodOffset.set(0);
  pageIndex.set(1);
  lastShortcutAction.set(null);
}

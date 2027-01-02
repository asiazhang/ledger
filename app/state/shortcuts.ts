import { keymap, platform, signal } from "nsh";
import { closeTopOverlay, hasOpenOverlay } from "../overlayRegistry";
import {
  resetTextScalePreference,
  stepTextScale,
  toggleAmountPrivacy,
  toggleSidebarCollapsed,
} from "./appStore";
import { closedFeatures } from "./featureToggles";
import { isViewRouteActive, navigate, type RouteName } from "./router";
import {
  FIRST_VIEW,
  LAST_VIEW,
  PENULTIMATE_VIEW,
  SIDEBAR_GROUPS,
  sidebarGroupOrders,
  type SidebarGroupId,
  type SidebarGroupOrders,
} from "./sidebarOrder";

export type TabShortcutLevel = 1 | 2;

const TAB_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

export interface ViewShortcut {
  name: string;
  key: string | null;
}

export interface ViewShortcutOptions {
  view?: RouteName;
  when?: () => boolean;
}

export type ViewShortcutBindings = Record<string, () => void>;

const LEAD_KEY = "`";
const GROUP_KEY_BANDS: Record<SidebarGroupId, readonly string[]> = {
  bookkeeping: ["1", "2", "3"],
  assets: ["4", "5", "6"],
  insights: ["7", "8", "9"],
};
const PENULTIMATE_KEY = "0";
const LAST_KEY = ",";
export const PRIVACY_TOGGLE_SHORTCUT = "mod+shift+p";
export const PRIVACY_TOGGLE_ALT_SHORTCUT = "ctrl+h";
export const SIDEBAR_TOGGLE_SHORTCUT = "mod+b";
export const TEXT_SCALE_INCREASE_SHORTCUT = "mod+=";
export const TEXT_SCALE_INCREASE_ALT_SHORTCUT = "mod+plus";
export const TEXT_SCALE_DECREASE_SHORTCUT = "mod+-";
export const TEXT_SCALE_RESET_SHORTCUT = "mod+shift+0";
export const GUIDE_SHORTCUT = "shift+/";
export const GUIDE_SHORTCUT_HINT = "?";
const SEARCH_KEY = "f";
export const SEARCH_SHORTCUT = `mod+${SEARCH_KEY}`;
export const SHORTCUTS_HELP_SHORTCUT = "mod+/";

export const shortcutsHelpOpen = signal(false);

export function openShortcutsHelp(): void {
  shortcutsHelpOpen.set(true);
}

export function closeShortcutsHelp(): void {
  shortcutsHelpOpen.set(false);
}

export function toggleShortcutsHelp(): void {
  shortcutsHelpOpen.set(!shortcutsHelpOpen());
}

export function shortcutLabel(keystroke: string, fallback = keystroke): string {
  try {
    return keymap.label(keystroke);
  } catch {
    return fallback;
  }
}

export function searchShortcutHint(): string {
  return shortcutLabel(SEARCH_SHORTCUT, "Ctrl+F");
}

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
      shortcuts.push({ name, key: name === "search" ? SEARCH_KEY : (band[i] ?? null) });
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

export function tabShortcutHint(level: TabShortcutLevel, index: number): string | null {
  const key = TAB_KEYS[index];
  if (!key) return null;
  if (level === 1) return key;
  try {
    return keymap.label(`alt+${key}`);
  } catch {
    return `Alt+${key}`;
  }
}

export function tabShortcutBindings(
  level: TabShortcutLevel,
  handler: (index: number) => void,
): ViewShortcutBindings {
  const bindings: ViewShortcutBindings = {};
  for (let i = 0; i < TAB_KEYS.length; i++) {
    const key = level === 1 ? TAB_KEYS[i] : `alt+${TAB_KEYS[i]}`;
    bindings[key] = () => {
      handler(i);
    };
  }
  return bindings;
}

interface ScopedShortcutEntry {
  isActive: () => boolean;
  run: () => void;
}

const scopedEscapeEntries: ScopedShortcutEntry[] = [];
let scopedEscapeUnbind: (() => void) | null = null;

function registerScopedEscape(entry: ScopedShortcutEntry): () => void {
  scopedEscapeEntries.push(entry);
  if (!scopedEscapeUnbind) {
    scopedEscapeUnbind = keymap.bind(
      "escape",
      () => {
        if (hasOpenOverlay()) {
          closeTopOverlay();
          return;
        }
        for (let i = scopedEscapeEntries.length - 1; i >= 0; i -= 1) {
          const item = scopedEscapeEntries[i]!;
          if (item.isActive()) {
            item.run();
            return;
          }
        }
      },
      { overFocused: true, when: "always" },
    );
  }
  return () => {
    const idx = scopedEscapeEntries.indexOf(entry);
    if (idx >= 0) scopedEscapeEntries.splice(idx, 1);
    if (scopedEscapeEntries.length === 0 && scopedEscapeUnbind) {
      scopedEscapeUnbind();
      scopedEscapeUnbind = null;
    }
  };
}

const scopedKeyRegistries = new Map<
  string,
  { entries: ScopedShortcutEntry[]; unbind: () => void }
>();

function registerScopedKey(keystroke: string, entry: ScopedShortcutEntry): () => void {
  let bucket = scopedKeyRegistries.get(keystroke);
  if (!bucket) {
    const entries: ScopedShortcutEntry[] = [];
    const unbind = keymap.bind(
      {
        [keystroke]: () => {
          if (hasOpenOverlay()) return;
          for (let i = entries.length - 1; i >= 0; i -= 1) {
            const item = entries[i]!;
            if (item.isActive()) {
              item.run();
              return;
            }
          }
        },
      },
      { when: "notEditing" },
    );
    bucket = { entries, unbind };
    scopedKeyRegistries.set(keystroke, bucket);
  }
  bucket.entries.push(entry);
  return () => {
    const current = scopedKeyRegistries.get(keystroke);
    if (!current) return;
    const idx = current.entries.indexOf(entry);
    if (idx >= 0) current.entries.splice(idx, 1);
    if (current.entries.length === 0) {
      current.unbind();
      scopedKeyRegistries.delete(keystroke);
    }
  };
}

export function bindViewShortcuts(
  bindings: ViewShortcutBindings,
  options: ViewShortcutOptions = {},
): () => void {
  const unbinds: (() => void)[] = [];
  const { escape: escapeHandler, ...desktopBindings } = bindings;

  const isActive = (): boolean => {
    if (options.view && !isViewRouteActive(options.view, options.view)) return false;
    if (options.when && !options.when()) return false;
    return true;
  };

  if (escapeHandler) {
    unbinds.push(registerScopedEscape({ isActive, run: escapeHandler }));
  }

  if (!platform.desktop) {
    return () => {
      for (const unbind of unbinds) unbind();
    };
  }

  for (const [keystroke, handler] of Object.entries(desktopBindings)) {
    unbinds.push(registerScopedKey(keystroke, { isActive, run: handler }));
  }

  return () => {
    for (const unbind of unbinds) unbind();
  };
}

function guardUnlockedAndNoOverlay(isInteractive: () => boolean, action: () => void): void {
  if (!isInteractive()) return;
  if (hasOpenOverlay()) return;
  action();
}

export function registerGlobalShortcuts(isInteractive: () => boolean): () => void {
  const unbinds: (() => void)[] = [];

  unbinds.push(
    keymap.bind(
      "escape",
      () => {
        if (hasOpenOverlay()) {
          closeTopOverlay();
        }
      },
      { overFocused: true, when: "always" },
    ),
  );

  if (!platform.desktop) {
    return () => {
      for (const unbind of unbinds) unbind();
    };
  }

  const runPrivacyToggle = () => {
    guardUnlockedAndNoOverlay(isInteractive, () => {
      toggleAmountPrivacy();
    });
  };
  const runTextScaleIncrease = () => {
    guardUnlockedAndNoOverlay(isInteractive, () => {
      stepTextScale("increase");
    });
  };

  const globalBindings: Record<string, () => void> = {
    [PRIVACY_TOGGLE_SHORTCUT]: runPrivacyToggle,
    [PRIVACY_TOGGLE_ALT_SHORTCUT]: runPrivacyToggle,
    [SIDEBAR_TOGGLE_SHORTCUT]: () => {
      guardUnlockedAndNoOverlay(isInteractive, () => {
        toggleSidebarCollapsed();
      });
    },
    [TEXT_SCALE_INCREASE_SHORTCUT]: runTextScaleIncrease,
    [TEXT_SCALE_INCREASE_ALT_SHORTCUT]: runTextScaleIncrease,
    [TEXT_SCALE_DECREASE_SHORTCUT]: () => {
      guardUnlockedAndNoOverlay(isInteractive, () => {
        stepTextScale("decrease");
      });
    },
    [TEXT_SCALE_RESET_SHORTCUT]: () => {
      guardUnlockedAndNoOverlay(isInteractive, () => {
        resetTextScalePreference();
      });
    },
    [SEARCH_SHORTCUT]: () => {
      guardUnlockedAndNoOverlay(isInteractive, () => {
        navigate("search");
      });
    },
    [SHORTCUTS_HELP_SHORTCUT]: () => {
      if (shortcutsHelpOpen()) {
        closeShortcutsHelp();
        return;
      }
      guardUnlockedAndNoOverlay(isInteractive, () => {
        openShortcutsHelp();
      });
    },
  };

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
    globalBindings[`mod+${key}`] = () => {
      guardUnlockedAndNoOverlay(isInteractive, () => {
        const match = deriveViewShortcuts(sidebarGroupOrders(), closedFeatures()).find(
          (s) => s.key === key,
        );
        if (!match) return;
        navigate(match.name as RouteName);
      });
    };
  }

  unbinds.push(keymap.bind(globalBindings, { when: "notEditing" }));

  return () => {
    for (const unbind of unbinds) unbind();
  };
}

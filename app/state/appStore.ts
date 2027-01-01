import { fontScale, locale, setColorScheme, setFontScale, signal } from "nsh";
import { setLocale as setI18nLocale } from "nsh/i18n";
import { LedgerRuntime, LedgerScheduled } from "../api";
import { amountPrivacyEnabled } from "../money";
import {
  applyNshThemePreset,
  getThemePreset,
  isDarkColorScheme,
  isDarkThemePresetId,
  isThemePresetId,
  type DarkThemePresetId,
  type ThemePresetId,
} from "../theme";
import { loadLocal, saveLocal } from "./storage";

export type LocaleSetting = "zh-Hans" | "en" | "system";

export function normalizeLocaleSetting(value: unknown): LocaleSetting | null {
  if (value === "zh-Hans" || value === "zh-CN") return "zh-Hans";
  if (value === "en" || value === "en-US") return "en";
  if (value === "system") return "system";
  return null;
}

export type TextScaleSetting = "system" | "100" | "115" | "130" | "150";

export interface TextScaleOptionDef {
  id: TextScaleSetting;
  scale: number | null;
}

export const TEXT_SCALE_OPTIONS: readonly TextScaleOptionDef[] = [
  { id: "system", scale: null },
  { id: "100", scale: 1.0 },
  { id: "115", scale: 1.15 },
  { id: "130", scale: 1.3 },
  { id: "150", scale: 1.5 },
] as const;

const TEXT_SCALE_SET = new Set<string>(TEXT_SCALE_OPTIONS.map((item) => item.id));
const FIXED_TEXT_SCALE_STEPS = TEXT_SCALE_OPTIONS.filter(
  (item): item is { id: TextScaleSetting; scale: number } => item.scale !== null,
);

export function normalizeTextScaleSetting(value: unknown): TextScaleSetting | null {
  if (typeof value === "string" && TEXT_SCALE_SET.has(value)) {
    return value as TextScaleSetting;
  }
  return null;
}

const APPEARANCE_KEY = "appearance";
const LAST_DARK_THEME_KEY = "last_dark_theme";
const TEXT_SCALE_KEY = "text_scale";
const LOCALE_KEY = "locale_setting";
const PRIVACY_KEY = "amount_privacy_enabled";
const SIDEBAR_COLLAPSED_KEY = "sidebar_collapsed";
const REMEMBER_PASSPHRASE_KEY = "remember_passphrase";
const BACKUP_DIR_KEY = "backup_dir";
const BACKUP_MAX_COUNT_KEY = "backup_max_count";
const AUTO_EXECUTION_KEY = "auto_execution_enabled";
const AUTO_UPDATE_KEY = "auto_update_enabled";
const UPDATE_REMINDED_VERSION_KEY = "update_reminded_version";
const UPDATE_SEEN_VERSION_KEY = "update_seen_version";
const UPDATE_POST_INSTALL_KEY = "update_post_install";
const DEFAULT_CURRENCY_KEY = "default_currency";

export interface UpdatePostInstallInfo {
  version: string;
  notes: string | null;
}

export const themePreference = signal<ThemePresetId>("system");
export const lastDarkTheme = signal<DarkThemePresetId>("dark");
export const textScaleSetting = signal<TextScaleSetting>("system");
export const localeSetting = signal<LocaleSetting>("zh-Hans");
export const sidebarCollapsed = signal(false);
export const rememberPassphrase = signal(false);
export const backupDir = signal("");
export const backupMaxCount = signal(30);
export const autoExecutionEnabled = signal(false);
export const autoUpdateEnabled = signal(true);
export const updateRemindedVersion = signal<string | null>(null);
export const updateSeenVersion = signal<string | null>(null);
export const updatePostInstall = signal<UpdatePostInstallInfo | null>(null);
export const defaultCurrency = signal("CNY");

function resolveLocale(setting: LocaleSetting): string | null {
  if (setting === "system") {
    return null;
  }
  return setting;
}

function applyThemeSelection(next: ThemePresetId): void {
  const preset = getThemePreset(next);
  themePreference.set(preset.id);
  applyNshThemePreset(preset.id);
  setColorScheme(preset.colorScheme);
}

function applyTextScaleSelection(next: TextScaleSetting): void {
  textScaleSetting.set(next);
  const option = TEXT_SCALE_OPTIONS.find((item) => item.id === next);
  setFontScale(option && option.scale !== null ? option.scale : "system");
}

export function hydrateAppStore(): void {
  const savedLastDark = loadLocal<unknown>(LAST_DARK_THEME_KEY, null);
  if (isDarkThemePresetId(savedLastDark)) {
    lastDarkTheme.set(savedLastDark);
  }
  const savedTheme = loadLocal<unknown>(APPEARANCE_KEY, null);
  if (isThemePresetId(savedTheme)) {
    if (isDarkThemePresetId(savedTheme)) {
      lastDarkTheme.set(savedTheme);
    }
    applyThemeSelection(savedTheme);
  } else {
    applyThemeSelection("system");
  }
  const savedTextScale = normalizeTextScaleSetting(loadLocal<unknown>(TEXT_SCALE_KEY, null));
  applyTextScaleSelection(savedTextScale ?? "system");
  const savedLocale = normalizeLocaleSetting(loadLocal<unknown>(LOCALE_KEY, null));
  if (savedLocale !== null) {
    localeSetting.set(savedLocale);
    setI18nLocale(resolveLocale(savedLocale));
  } else {
    setI18nLocale(resolveLocale(localeSetting()));
  }
  amountPrivacyEnabled.set(loadLocal<boolean>(PRIVACY_KEY, false));
  sidebarCollapsed.set(loadLocal<boolean>(SIDEBAR_COLLAPSED_KEY, false));
  rememberPassphrase.set(loadLocal<boolean>(REMEMBER_PASSPHRASE_KEY, false));
  backupDir.set(loadLocal<string>(BACKUP_DIR_KEY, ""));
  backupMaxCount.set(loadLocal<number>(BACKUP_MAX_COUNT_KEY, 30));
  autoExecutionEnabled.set(loadLocal<boolean>(AUTO_EXECUTION_KEY, false));
  autoUpdateEnabled.set(loadLocal<boolean>(AUTO_UPDATE_KEY, true));
  const savedReminded = loadLocal<unknown>(UPDATE_REMINDED_VERSION_KEY, null);
  updateRemindedVersion.set(
    typeof savedReminded === "string" && savedReminded ? savedReminded : null,
  );
  const savedSeen = loadLocal<unknown>(UPDATE_SEEN_VERSION_KEY, null);
  updateSeenVersion.set(typeof savedSeen === "string" && savedSeen ? savedSeen : null);
  const savedPostInstall = loadLocal<unknown>(UPDATE_POST_INSTALL_KEY, null);
  if (
    savedPostInstall &&
    typeof savedPostInstall === "object" &&
    typeof (savedPostInstall as { version?: unknown }).version === "string" &&
    (savedPostInstall as { version: string }).version
  ) {
    const rawNotes = (savedPostInstall as { notes?: unknown }).notes;
    updatePostInstall.set({
      version: (savedPostInstall as { version: string }).version,
      notes: typeof rawNotes === "string" ? rawNotes : null,
    });
  } else {
    updatePostInstall.set(null);
  }
  defaultCurrency.set(loadLocal<string>(DEFAULT_CURRENCY_KEY, "CNY"));
}

export function setThemePreference(next: ThemePresetId): void {
  if (isDarkThemePresetId(next)) {
    lastDarkTheme.set(next);
    saveLocal(LAST_DARK_THEME_KEY, next);
  }
  applyThemeSelection(next);
  saveLocal(APPEARANCE_KEY, next);
}

export function toggleTheme(): void {
  const current = themePreference();
  if (current === "system") {
    setThemePreference(isDarkColorScheme() ? "light" : "dark");
    return;
  }
  if (current === "light") {
    setThemePreference(lastDarkTheme());
    return;
  }
  setThemePreference("light");
}

export function setTextScalePreference(next: TextScaleSetting): void {
  applyTextScaleSelection(next);
  saveLocal(TEXT_SCALE_KEY, next);
}

export function resetTextScalePreference(): void {
  setTextScalePreference("system");
}

export function stepTextScale(direction: "increase" | "decrease"): TextScaleSetting {
  const current = textScaleSetting();
  const currentOption = FIXED_TEXT_SCALE_STEPS.find((item) => item.id === current);
  const effectiveScale = currentOption ? currentOption.scale : fontScale();
  const eps = 1e-4;
  let next: TextScaleSetting;
  if (direction === "increase") {
    const higher = FIXED_TEXT_SCALE_STEPS.find((item) => item.scale > effectiveScale + eps);
    next = higher ? higher.id : FIXED_TEXT_SCALE_STEPS[FIXED_TEXT_SCALE_STEPS.length - 1].id;
  } else {
    let lower: { id: TextScaleSetting; scale: number } | null = null;
    for (const item of FIXED_TEXT_SCALE_STEPS) {
      if (item.scale < effectiveScale - eps) lower = item;
    }
    next = lower ? lower.id : FIXED_TEXT_SCALE_STEPS[0].id;
  }
  setTextScalePreference(next);
  return next;
}

export function setLocalePreference(next: LocaleSetting): void {
  localeSetting.set(next);
  setI18nLocale(resolveLocale(next));
  saveLocal(LOCALE_KEY, next);
}

export function toggleLocale(): void {
  setLocalePreference(locale().startsWith("zh") ? "en" : "zh-Hans");
}

export function setAmountPrivacy(enabled: boolean): void {
  amountPrivacyEnabled.set(enabled);
  saveLocal(PRIVACY_KEY, enabled);
}

export function toggleAmountPrivacy(): void {
  setAmountPrivacy(!amountPrivacyEnabled());
}

export function setSidebarCollapsed(collapsed: boolean): void {
  sidebarCollapsed.set(collapsed);
  saveLocal(SIDEBAR_COLLAPSED_KEY, collapsed);
}

export function toggleSidebarCollapsed(): void {
  setSidebarCollapsed(!sidebarCollapsed());
}

export function setRememberPassphrase(enabled: boolean): void {
  rememberPassphrase.set(enabled);
  saveLocal(REMEMBER_PASSPHRASE_KEY, enabled);
}

export function setBackupDir(dir: string): void {
  backupDir.set(dir);
  saveLocal(BACKUP_DIR_KEY, dir);
}

export function setBackupMaxCount(count: number): void {
  backupMaxCount.set(count);
  saveLocal(BACKUP_MAX_COUNT_KEY, count);
}

export function setAutoExecutionEnabled(enabled: boolean): void {
  autoExecutionEnabled.set(enabled);
  saveLocal(AUTO_EXECUTION_KEY, enabled);
  try {
    LedgerScheduled.setAutoExecutionEnabled(enabled);
  } catch {}
}

export function setAutoUpdateEnabled(enabled: boolean): void {
  autoUpdateEnabled.set(enabled);
  saveLocal(AUTO_UPDATE_KEY, enabled);
  try {
    LedgerRuntime.setAutoUpdateEnabled(enabled);
  } catch {}
}

export function markUpdateReminded(version: string): void {
  updateRemindedVersion.set(version);
  saveLocal(UPDATE_REMINDED_VERSION_KEY, version);
}

export function saveUpdatePostInstall(info: UpdatePostInstallInfo | null): void {
  updatePostInstall.set(info);
  saveLocal(UPDATE_POST_INSTALL_KEY, info);
}

export function markUpdateSeen(version: string): void {
  updateSeenVersion.set(version);
  updatePostInstall.set(null);
  saveLocal(UPDATE_SEEN_VERSION_KEY, version);
  saveLocal(UPDATE_POST_INSTALL_KEY, null);
}

export function setDefaultCurrency(code: string): void {
  defaultCurrency.set(code);
  saveLocal(DEFAULT_CURRENCY_KEY, code);
}

export function resetAppStore(): void {
  themePreference.set("system");
  lastDarkTheme.set("dark");
  textScaleSetting.set("system");
  setFontScale("system");
  localeSetting.set("zh-Hans");
  setI18nLocale("zh-Hans");
  amountPrivacyEnabled.set(false);
  sidebarCollapsed.set(false);
  rememberPassphrase.set(false);
  backupDir.set("");
  backupMaxCount.set(30);
  autoExecutionEnabled.set(false);
  autoUpdateEnabled.set(true);
  updateRemindedVersion.set(null);
  updateSeenVersion.set(null);
  updatePostInstall.set(null);
  defaultCurrency.set("CNY");
}

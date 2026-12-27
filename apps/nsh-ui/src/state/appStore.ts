import { setColorScheme, signal } from "nsh";
import { LedgerRuntime, LedgerScheduled } from "../../api";
import {
  currentLocale,
  setLocale as setI18nLocale,
  type Locale,
  type LocaleSetting,
} from "../../i18n";
import { amountPrivacyEnabled } from "../../money";
import type { Theme } from "../../theme";
import { loadLocal, saveLocal } from "./storage";

const APPEARANCE_KEY = "appearance";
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

export const themePreference = signal<Theme>("dark");
export const localeSetting = signal<LocaleSetting>("zh-CN");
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

function resolveLocale(setting: LocaleSetting): Locale {
  if (setting === "system") {
    return currentLocale();
  }
  return setting;
}

export function hydrateAppStore(): void {
  const savedTheme = loadLocal<Theme | null>(APPEARANCE_KEY, null);
  if (savedTheme === "light" || savedTheme === "dark") {
    themePreference.set(savedTheme);
    setColorScheme(savedTheme);
  }
  const savedLocale = loadLocal<LocaleSetting | null>(LOCALE_KEY, null);
  if (savedLocale === "zh-CN" || savedLocale === "en-US" || savedLocale === "system") {
    localeSetting.set(savedLocale);
    setI18nLocale(resolveLocale(savedLocale));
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

export function setThemePreference(next: Theme): void {
  themePreference.set(next);
  setColorScheme(next);
  saveLocal(APPEARANCE_KEY, next);
}

export function toggleTheme(): void {
  setThemePreference(themePreference() === "dark" ? "light" : "dark");
}

export function setLocalePreference(next: LocaleSetting): void {
  localeSetting.set(next);
  setI18nLocale(resolveLocale(next));
  saveLocal(LOCALE_KEY, next);
}

export function toggleLocale(): void {
  setLocalePreference(currentLocale() === "zh-CN" ? "en-US" : "zh-CN");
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
  themePreference.set("dark");
  localeSetting.set("zh-CN");
  setI18nLocale("zh-CN");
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

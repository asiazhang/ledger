import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { isAvailable as isDesktopAvailable } from "nsh/desktop";
import { t } from "nsh/i18n";
import { LedgerRuntime, LedgerSettings, LedgerSync } from "../../api";
import { ActionIcon, Field, SingleSelect } from "../../components";
import { amountPrivacyEnabled } from "../../money";
import {
  autoExecutionEnabled,
  autoUpdateEnabled,
  defaultCurrency,
  localeSetting,
  type LocaleSetting,
  setAmountPrivacy,
  setAutoExecutionEnabled,
  setAutoUpdateEnabled,
  setDefaultCurrency,
  setLocalePreference,
} from "../../state/appStore";
import {
  checkUpdatesManually,
  confirmInstallAndRestart,
  initAppUpdate,
  openUpdateReleasePage,
  reopenUpdateFlow,
  startUpdateDownload,
  updateDownloadPercent,
  updateFlowError,
  updateInstalling,
  updateInstallOnQuitPending,
  updateManualCheck,
  updateModalOpen,
  updateStage,
  updateSurface,
  updateVersion,
} from "../../state/appUpdate";
import {
  activeBook,
  createDemoBook,
  demoBook,
  demoBusy,
  refreshBooks,
  resetDemoBook,
} from "../../state/bookStore";
import { reportAppError } from "../../state/desktop";
import { CLOSABLE_FEATURES, isFeatureClosed, setFeatureClosed } from "../../state/featureToggles";
import {
  baseCurrency,
  currencies,
  logLevel,
  refreshReferenceKinds,
} from "../../state/referenceStore";
import { isMobileTier, showShortcutHints } from "../../state/responsive";
import { currentRoute, currentRouteName, replaceRoute } from "../../state/router";
import { onTabShortcut, tabShortcutHint } from "../../state/shortcuts";
import { toastSuccess } from "../../state/toast";
import type { AppBuildInfo } from "../../types";
import { CategoryManagerPanel } from "../categories/CategoryManager";
import { FeatureIcon } from "./FeatureIcon";
import { SettingsAiTab } from "./SettingsAiTab";
import { SettingsBackupTab } from "./SettingsBackupTab";
import { SettingsLocationSection, SettingsRepairSection } from "./SettingsDataTab";
import { SettingsEncryptionTab } from "./SettingsEncryptionTab";
import { SettingScopeBadge, SettingsSwitch } from "./SettingsSwitch";
import { SettingsSyncTab } from "./SettingsSyncTab";
import { ThemePickerGrid } from "./ThemePickerGrid";

type SettingsTab =
  | "appearance"
  | "currency"
  | "features"
  | "categories"
  | "backup"
  | "sync"
  | "encryption"
  | "location"
  | "repair"
  | "ai"
  | "about";

type SettingsGroupId = "preferences" | "reference" | "data" | "system";

const SETTINGS_GROUPS: readonly { id: SettingsGroupId; tabs: readonly SettingsTab[] }[] = [
  { id: "preferences", tabs: ["appearance", "currency", "features"] },
  { id: "reference", tabs: ["categories"] },
  { id: "data", tabs: ["backup", "sync", "encryption", "location", "repair"] },
  { id: "system", tabs: ["ai", "about"] },
];

const ALL_TABS: readonly SettingsTab[] = SETTINGS_GROUPS.flatMap((g) => g.tabs);

const LEGACY_TAB_ALIASES: Record<string, SettingsTab> = {
  general: "appearance",
  currencies: "currency",
  scheduled: "features",
  data: "backup",
};

export function normalizeSettingsTab(raw: unknown): SettingsTab | null {
  if (typeof raw !== "string") return null;
  if ((ALL_TABS as readonly string[]).includes(raw)) return raw as SettingsTab;
  return LEGACY_TAB_ALIASES[raw] ?? null;
}

function SettingsSectionHeader(props: { tab: SettingsTab }) {
  return (
    <View class="gap-0.5">
      <Text class="text-[16px] font-semibold text-foreground">
        {t(`settings.tabs.${props.tab}`)}
      </Text>
      <Text class="text-[12px] leading-[1.5] text-muted-foreground">
        {t(`settings.descriptions.${props.tab}`)}
      </Text>
    </View>
  );
}

export function SettingsView() {
  const fxSyncing = signal(false);
  const fxStatus = signal<string | null>(null);
  const buildInfo = signal<AppBuildInfo | null>(null);
  const featureGridWidth = signal(0);
  const mobileDetailOpen = signal(normalizeSettingsTab(currentRoute().query?.tab) !== null);

  const isTabVisible = (tab: SettingsTab): boolean => {
    if (tab === "ai" && !isDesktopAvailable) return false;
    return true;
  };

  const visibleGroups = () =>
    SETTINGS_GROUPS.map((group) => ({
      id: group.id,
      tabs: group.tabs.filter(isTabVisible),
    })).filter((group) => group.tabs.length > 0);

  const visibleTabs = () => ALL_TABS.filter(isTabVisible);

  const activeTab = (): SettingsTab => {
    const normalized = normalizeSettingsTab(currentRoute().query?.tab);
    if (normalized && isTabVisible(normalized)) return normalized;
    return "appearance";
  };

  const showAutoExecRow = () => !(isFeatureClosed("scheduled") && isFeatureClosed("loans"));

  const featureCardWidth = () => {
    const w = featureGridWidth();
    if (w <= 0) return undefined;
    const gap = 12;
    const cols = w >= 960 ? 3 : w >= 520 ? 2 : 1;
    return Math.floor((w - gap * (cols - 1)) / cols);
  };

  const setTab = (tab: SettingsTab) => {
    replaceRoute("settings", { tab });
    if (isMobileTier()) {
      mobileDetailOpen.set(true);
    }
  };

  let disposed = false;
  const offTabShortcut = onTabShortcut(1, (index) => {
    if (currentRouteName() !== "settings") return;
    const target = visibleTabs()[index];
    if (target) setTab(target);
  });
  cleanup(() => {
    disposed = true;
    offTabShortcut();
  });

  void refreshBooks();
  try {
    const raw = LedgerRuntime.appBuildInfo();
    if (raw instanceof Promise) {
      void raw
        .then((resolved) => {
          if (!disposed && resolved && typeof resolved === "object") {
            buildInfo.set(resolved as AppBuildInfo);
          }
        })
        .catch(() => {});
    } else if (raw && typeof raw === "object") {
      buildInfo.set(raw as AppBuildInfo);
    }
  } catch {}
  queueMicrotask(() => {
    if (updateSurface() === null) {
      void initAppUpdate();
    }
  });

  const currencyItems = () =>
    currencies().map((c) => ({ value: c.code, title: `${c.code} · ${c.name}` }));

  const localeItems = () => [
    { value: "zh-Hans", title: t("common.language.zh") },
    { value: "en", title: t("common.language.en") },
    { value: "system", title: t("common.language.followSystem") },
  ];

  const logLevelItems = () => [
    { value: "error", title: t("settings.logs.error") },
    { value: "warn", title: t("settings.logs.warn") },
    { value: "info", title: t("settings.logs.info") },
    { value: "debug", title: t("settings.logs.debug") },
  ];

  const handleDemoBook = async () => {
    if (demoBusy()) return;
    if (demoBook() === null) {
      await createDemoBook();
    } else {
      await resetDemoBook();
    }
  };

  const handleChangeBaseCurrency = async (code: string) => {
    try {
      await LedgerSettings.setBaseCurrency(code);
      await refreshReferenceKinds(["settings"]);
      toastSuccess(t("settings.appearance.baseCurrency"));
    } catch (err) {
      reportAppError(err);
    }
  };

  const handleChangeLogLevel = async (level: string) => {
    try {
      await LedgerSettings.setLogLevel(level);
      await refreshReferenceKinds(["settings"]);
      toastSuccess(t("settings.logs.label"));
    } catch (err) {
      reportAppError(err);
    }
  };

  const handleSyncFx = async () => {
    if (fxSyncing()) return;
    fxSyncing.set(true);
    fxStatus.set(null);
    try {
      await LedgerSync.syncExchangeRates();
      fxStatus.set(t("settings.fxSync.action"));
      toastSuccess(t("settings.fxSync.action"));
    } catch (err) {
      fxStatus.set(reportAppError(err));
    } finally {
      fxSyncing.set(false);
    }
  };

  const tabShortcutFor = (tab: SettingsTab): string | null => {
    const idx = visibleTabs().indexOf(tab);
    return idx >= 0 ? tabShortcutHint(1, idx) : null;
  };

  const renderDetailContent = () => (
    <View class="flex-1 min-w-0 min-h-0">
      <If when={activeTab() === "categories"}>
        <View class="flex-1 min-h-0 gap-3">
          <SettingsSectionHeader tab="categories" />
          <View class="flex-1 min-h-0">
            <CategoryManagerPanel />
          </View>
        </View>
      </If>

      <If when={activeTab() !== "categories"}>
        <Scroll class="flex-1 min-h-0">
          <View class="w-full max-w-[780px] gap-3.5 pb-6">
            <SettingsSectionHeader tab={activeTab()} />

            <If when={activeTab() === "appearance"}>
              <View class="gap-3">
                <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
                  <View class="flex-row items-center justify-between gap-2">
                    <View class="flex-row items-center gap-2">
                      <Text class="text-[14px] font-semibold text-foreground">
                        {t("settings.appearance.card")}
                      </Text>
                      <SettingScopeBadge scope="device" />
                    </View>
                  </View>
                  <ThemePickerGrid />
                </View>

                <View class="rounded-[12px] border border-border bg-card overflow-hidden">
                  <View class="p-4 flex-row flex-wrap items-center justify-between gap-3">
                    <View class="flex-row items-center gap-2">
                      <Text class="text-[13px] font-medium text-foreground">
                        {t("common.language.label")}
                      </Text>
                      <SettingScopeBadge scope="device" />
                    </View>
                    <View class="w-[180px]">
                      <SingleSelect
                        name="settings-locale"
                        triggerTestID="settings-locale-select"
                        value={localeSetting}
                        items={localeItems()}
                        onChange={(v) => setLocalePreference(v as LocaleSetting)}
                      />
                    </View>
                  </View>

                  <View class="p-4 border-t border-border/60 flex-row items-center justify-between gap-3">
                    <View class="flex-row items-center gap-2 flex-1 min-w-0">
                      <Text class="text-[13px] font-medium text-foreground">
                        {t("common.amountPrivacy.hide")}
                      </Text>
                      <SettingScopeBadge scope="device" />
                    </View>
                    <SettingsSwitch
                      testID="settings-privacy-switch"
                      checked={amountPrivacyEnabled}
                      accessibilityLabel={t("common.amountPrivacy.hide")}
                      onChange={(next) => setAmountPrivacy(next)}
                    />
                  </View>
                </View>
              </View>
            </If>

            <If when={activeTab() === "currency"}>
              <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
                <View class="flex-row flex-wrap gap-3">
                  <View class="w-[240px] gap-1">
                    <View class="flex-row items-center gap-1.5">
                      <Text class="text-[12px] font-medium text-muted-foreground">
                        {t("settings.appearance.baseCurrency")}
                      </Text>
                      <SettingScopeBadge scope="book" />
                    </View>
                    <SingleSelect
                      name="settings-base-currency"
                      value={baseCurrency}
                      items={currencyItems()}
                      onChange={(v) => {
                        void handleChangeBaseCurrency(v);
                      }}
                    />
                  </View>
                  <View class="w-[240px] gap-1">
                    <View class="flex-row items-center gap-1.5">
                      <Text class="text-[12px] font-medium text-muted-foreground">
                        {t("settings.appearance.displayCurrency")}
                      </Text>
                      <SettingScopeBadge scope="device" />
                    </View>
                    <SingleSelect
                      name="settings-display-currency"
                      value={defaultCurrency}
                      items={currencyItems()}
                      onChange={(v) => setDefaultCurrency(v)}
                    />
                  </View>
                </View>
                <View class="flex-row flex-wrap items-center gap-3 pt-3 border-t border-border/60">
                  <Button
                    testID="settings-sync-fx-btn"
                    class="h-8 px-3 rounded-[8px] bg-primary flex-row items-center justify-center gap-1.5"
                    disabled={fxSyncing()}
                    onPress={() => {
                      void handleSyncFx();
                    }}
                  >
                    <ActionIcon name="refresh" tone="onPrimary" size={13} />
                    <Text class="text-[12px] text-primary-foreground">
                      {fxSyncing() ? t("settings.logs.loading") : t("settings.fxSync.action")}
                    </Text>
                  </Button>
                  <If when={fxStatus() !== null}>
                    <Text class="text-[12px] text-muted-foreground">{fxStatus()}</Text>
                  </If>
                </View>
              </View>
            </If>

            <If when={activeTab() === "features"}>
              <View class="gap-3">
                <If when={showAutoExecRow()}>
                  <View
                    testID="settings-auto-exec-card"
                    class="rounded-[12px] border border-border bg-card p-4 flex-row items-center justify-between gap-3"
                  >
                    <View class="gap-0.5 flex-1 min-w-0">
                      <View class="flex-row items-center gap-2 flex-wrap">
                        <Text class="text-[13px] font-semibold text-foreground">
                          {t("settings.scheduled.title")}
                        </Text>
                        <SettingScopeBadge scope="device" />
                      </View>
                      <Text class="text-[12px] text-muted-foreground">
                        {t("settings.scheduled.switchLabel")}
                      </Text>
                    </View>
                    <SettingsSwitch
                      testID="settings-auto-exec-switch"
                      checked={autoExecutionEnabled}
                      accessibilityLabel={t("settings.scheduled.title")}
                      onChange={(next) => setAutoExecutionEnabled(next)}
                    />
                  </View>
                </If>

                <View testID="settings-features-card" class="gap-3">
                  <View class="rounded-[12px] border border-border bg-card px-4 py-3 gap-1">
                    <View class="flex-row items-center gap-2">
                      <Text class="text-[14px] font-semibold text-foreground">
                        {t("settings.features.title")}
                      </Text>
                      <SettingScopeBadge scope="device" />
                    </View>
                    <Text class="text-[12px] text-muted-foreground">
                      {t("settings.features.intro")}
                    </Text>
                  </View>
                  <View
                    class="flex-row flex-wrap gap-3 items-stretch"
                    onLayout={(e) => {
                      const w = Math.floor(e.bounds.size.width);
                      if (w > 0 && w !== featureGridWidth()) featureGridWidth.set(w);
                    }}
                  >
                    <Each of={CLOSABLE_FEATURES} key={(id) => id}>
                      {(id) => {
                        const enabled = () => !isFeatureClosed(id());
                        return (
                          <View
                            class={`rounded-[12px] border p-4 gap-2 ${
                              enabled() ? "border-border bg-card" : "border-border/60 bg-card/60"
                            }`}
                            style={
                              featureCardWidth() !== undefined
                                ? { width: featureCardWidth() }
                                : { minWidth: 220, flexGrow: 1 }
                            }
                          >
                            <View class="flex-row items-start justify-between gap-3">
                              <View class="flex-row items-center gap-3 flex-1 min-w-0">
                                <FeatureIcon id={id} enabled={enabled} />
                                <Text
                                  class={`text-[14px] font-semibold truncate ${
                                    enabled() ? "text-foreground" : "text-muted-foreground"
                                  }`}
                                >
                                  {t(`common.nav.${id()}`)}
                                </Text>
                              </View>
                              <View class="shrink-0 pt-1">
                                <SettingsSwitch
                                  testID={`feature-toggle-${id()}`}
                                  checked={enabled}
                                  accessibilityLabel={t(`common.nav.${id()}`)}
                                  onChange={(next) => setFeatureClosed(id(), !next)}
                                />
                              </View>
                            </View>
                            <Text class="text-[12px] leading-[1.5] text-muted-foreground">
                              {t(`settings.features.descriptions.${id()}`)}
                            </Text>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </View>
              </View>
            </If>

            <If when={activeTab() === "backup"}>
              <SettingsBackupTab />
            </If>

            <If when={activeTab() === "sync"}>
              <SettingsSyncTab />
            </If>

            <If when={activeTab() === "encryption"}>
              <SettingsEncryptionTab />
            </If>

            <If when={activeTab() === "location"}>
              <SettingsLocationSection />
            </If>

            <If when={activeTab() === "repair"}>
              <SettingsRepairSection />
            </If>

            <If when={activeTab() === "ai" && isDesktopAvailable}>
              <SettingsAiTab />
            </If>

            <If when={activeTab() === "about"}>
              <View class="gap-3">
                <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
                  <Text class="text-[14px] font-semibold text-foreground">
                    {t("common.app.name")}
                  </Text>
                  <Text testID="update-current-version" class="text-[12px] text-muted-foreground">
                    {`${t("settings.update.currentVersion")}${
                      buildInfo()
                        ? `${buildInfo()!.version ?? ""}${
                            buildInfo()!.commit ? ` (${buildInfo()!.commit})` : ""
                          }`
                        : "0.12.0"
                    }`}
                  </Text>

                  <If when={updateSurface() === "release-page"}>
                    <View class="gap-2 pt-2 border-t border-border/60">
                      <Text class="text-[12px] text-muted-foreground">
                        {t("settings.update.releasePageOnly")}
                      </Text>
                      <View class="flex-row items-center gap-2">
                        <Button
                          testID="update-open-release-page"
                          class="h-8 px-3 rounded-[8px] border border-border bg-card items-center justify-center"
                          onPress={() => {
                            void openUpdateReleasePage();
                          }}
                        >
                          <Text class="text-[12px] text-foreground">
                            {t("settings.update.openReleasePage")}
                          </Text>
                        </Button>
                      </View>
                    </View>
                  </If>

                  <If when={updateSurface() === "updater"}>
                    <View class="gap-2.5 pt-2 border-t border-border/60">
                      <Text class="text-[13px] font-medium text-foreground">
                        {t("settings.update.cardTitle")}
                      </Text>
                      <View class="flex-row flex-wrap items-center gap-2">
                        <Button
                          testID="update-check-btn"
                          disabled={updateManualCheck().kind === "checking"}
                          class="h-8 px-3 rounded-[8px] border border-border bg-card flex-row items-center justify-center gap-1.5"
                          onPress={() => {
                            void checkUpdatesManually();
                          }}
                        >
                          <ActionIcon name="refresh" tone="foreground" size={13} />
                          <Text class="text-[12px] text-foreground">
                            {t("settings.update.checkNow")}
                          </Text>
                        </Button>
                        <If when={updateManualCheck().kind === "latest"}>
                          <Text
                            testID="update-check-latest"
                            class="text-[12px] text-muted-foreground"
                          >
                            {t("settings.update.upToDate")}
                          </Text>
                        </If>
                        <If when={updateManualCheck().kind === "error"}>
                          <Text testID="update-check-error" class="text-[12px] text-destructive">
                            {(() => {
                              const state = updateManualCheck();
                              return state.kind === "error" ? state.message : "";
                            })()}
                          </Text>
                        </If>
                      </View>

                      <If when={updateManualCheck().kind === "available"}>
                        <View class="rounded-[8px] border border-border/80 bg-background p-3 gap-2">
                          <Text
                            testID="update-check-version"
                            class="text-[13px] font-medium text-foreground"
                          >
                            {(() => {
                              const state = updateManualCheck();
                              return state.kind === "available"
                                ? t("settings.update.newVersion", { version: state.version })
                                : "";
                            })()}
                          </Text>
                          <If
                            when={(() => {
                              const state = updateManualCheck();
                              return state.kind === "available" && Boolean(state.notes);
                            })()}
                          >
                            <Text class="text-[12px] text-muted-foreground">
                              {(() => {
                                const state = updateManualCheck();
                                return state.kind === "available" ? (state.notes ?? "") : "";
                              })()}
                            </Text>
                          </If>
                          <View class="flex-row items-center gap-2">
                            <If
                              when={(() => {
                                const state = updateManualCheck();
                                return state.kind === "available" && state.canInstall;
                              })()}
                              else={
                                <Button
                                  testID="update-card-open-release-btn"
                                  class="h-8 px-3 rounded-[8px] bg-primary items-center justify-center"
                                  onPress={() => {
                                    const state = updateManualCheck();
                                    void openUpdateReleasePage(
                                      state.kind === "available" ? state.url : undefined,
                                    );
                                  }}
                                >
                                  <Text class="text-[12px] text-primary-foreground">
                                    {t("settings.update.openReleasePage")}
                                  </Text>
                                </Button>
                              }
                            >
                              <Button
                                testID="update-card-download-btn"
                                class="h-8 px-3 rounded-[8px] bg-primary items-center justify-center"
                                onPress={() => {
                                  void startUpdateDownload();
                                }}
                              >
                                <Text class="text-[12px] text-primary-foreground">
                                  {t("settings.update.download")}
                                </Text>
                              </Button>
                            </If>
                          </View>
                        </View>
                      </If>

                      <View class="flex-row items-center justify-between pt-1">
                        <View class="gap-0.5 flex-1 pr-3">
                          <Text class="text-[13px] text-foreground">
                            {t("settings.update.autoCheckLabel")}
                          </Text>
                          <Text class="text-[12px] text-muted-foreground">
                            {t("settings.update.autoCheckDesc")}
                          </Text>
                        </View>
                        <SettingsSwitch
                          testID="settings-auto-update-switch"
                          checked={autoUpdateEnabled}
                          accessibilityLabel={t("settings.update.autoCheckLabel")}
                          onChange={(next) => setAutoUpdateEnabled(next)}
                        />
                      </View>

                      <If
                        when={
                          (updateStage() === "downloading" || updateStage() === "downloaded") &&
                          !updateModalOpen()
                        }
                      >
                        <View class="rounded-[8px] border border-border/80 bg-background p-3 gap-2">
                          <Text
                            testID="update-card-flow-status"
                            class="text-[12px] text-foreground"
                          >
                            {updateStage() === "downloading"
                              ? updateDownloadPercent() === null
                                ? t("settings.update.cardDownloading")
                                : t("settings.update.cardDownloadingPercent", {
                                    percent: updateDownloadPercent() ?? 0,
                                  })
                              : t("settings.update.cardDownloaded", {
                                  version: updateVersion() ?? "",
                                })}
                          </Text>
                          <If when={updateInstallOnQuitPending()}>
                            <Text
                              testID="settings-install-on-quit-pending"
                              class="text-[12px] text-primary"
                            >
                              {autoUpdateEnabled()
                                ? t("settings.update.installOnQuitPending")
                                : t("settings.update.installOnQuitStillPending", {
                                    version: updateVersion() ?? "",
                                  })}
                            </Text>
                          </If>
                          <If when={updateFlowError() !== null}>
                            <Text
                              testID="update-card-flow-error"
                              class="text-[12px] text-destructive"
                            >
                              {updateFlowError() ?? ""}
                            </Text>
                          </If>
                          <View class="flex-row items-center gap-2">
                            <If when={updateStage() === "downloaded"}>
                              <Button
                                testID="update-card-install-now-btn"
                                disabled={updateInstalling()}
                                class="h-8 px-3 rounded-[8px] bg-primary items-center justify-center"
                                onPress={() => {
                                  void confirmInstallAndRestart();
                                }}
                              >
                                <Text class="text-[12px] font-medium text-primary-foreground">
                                  {t("settings.update.upgradeNow")}
                                </Text>
                              </Button>
                            </If>
                            <Button
                              testID="update-resume-btn"
                              class="h-8 px-3 rounded-[8px] border border-border bg-card items-center justify-center"
                              onPress={() => reopenUpdateFlow()}
                            >
                              <Text class="text-[12px] text-foreground">
                                {updateStage() === "downloaded"
                                  ? t("settings.update.continueInstall")
                                  : t("settings.update.viewProgress")}
                              </Text>
                            </Button>
                          </View>
                        </View>
                      </If>
                    </View>
                  </If>

                  <View class="pt-3 border-t border-border/60 flex-row flex-wrap items-end justify-between gap-3">
                    <View class="w-[180px]">
                      <Field label={t("settings.logs.label")}>
                        <SingleSelect
                          name="settings-log-level"
                          value={logLevel}
                          items={logLevelItems()}
                          onChange={(v) => {
                            void handleChangeLogLevel(v);
                          }}
                        />
                      </Field>
                    </View>
                    <SettingScopeBadge scope="device" />
                  </View>
                </View>

                <View
                  testID="settings-current-book-card"
                  class="rounded-[12px] border border-border bg-card p-4 flex-row flex-wrap items-center justify-between gap-3"
                >
                  <View class="gap-1 flex-1 min-w-[200px]">
                    <View class="flex-row items-center gap-2 flex-wrap">
                      <Text class="text-[13px] font-semibold text-foreground">
                        {t("settings.currentBook.title")}
                      </Text>
                      <If when={activeBook() !== null}>
                        <Text class="text-[12px] text-primary font-medium">
                          {activeBook()!.name}
                        </Text>
                      </If>
                    </View>
                    <Text class="text-[12px] text-muted-foreground">
                      {t("settings.currentBook.hint")}
                    </Text>
                  </View>
                  <Button
                    testID="settings-demo-book-btn"
                    disabled={demoBusy()}
                    class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent items-center justify-center disabled:opacity-40"
                    onPress={() => {
                      void handleDemoBook();
                    }}
                  >
                    <Text class="text-[12px] text-foreground">
                      {demoBook() === null
                        ? t("books.panel.createDemo")
                        : t("books.panel.resetDemo")}
                    </Text>
                  </Button>
                </View>
              </View>
            </If>
          </View>
        </Scroll>
      </If>
    </View>
  );

  return (
    <View testID="settings-view" class="flex-1 min-h-0">
      <If
        when={isMobileTier()}
        else={
          <View class="flex-1 min-h-0 flex-row gap-4">
            <View
              testID="settings-sidebar"
              class="w-[176px] shrink-0 border-r border-border pr-2.5 min-h-0"
            >
              <Scroll class="flex-1 min-h-0">
                <View class="gap-3.5 pb-4">
                  <Each of={visibleGroups()} key={(g) => g.id}>
                    {(group) => (
                      <View class="gap-1">
                        <Text class="px-2 text-[11px] font-semibold text-muted-foreground">
                          {t(`settings.groups.${group().id}`)}
                        </Text>
                        <Each of={group().tabs} key={(tab) => tab}>
                          {(tab) => {
                            const selected = () => activeTab() === tab();
                            const hint = () => tabShortcutFor(tab());
                            return (
                              <Button
                                testID={`settings-tab-${tab()}`}
                                selected={selected()}
                                class={`h-8 w-full px-2.5 rounded-[7px] flex-row items-center justify-between gap-1.5 ${
                                  selected() ? "bg-primary/12" : "hover:bg-accent/60"
                                }`}
                                onPress={() => setTab(tab())}
                              >
                                <Text
                                  class={`text-[12.5px] truncate ${
                                    selected()
                                      ? "font-semibold text-primary"
                                      : "text-muted-foreground"
                                  }`}
                                >
                                  {t(`settings.tabs.${tab()}`)}
                                </Text>
                                <If when={showShortcutHints() && hint() !== null}>
                                  <Text
                                    class={`text-[10px] whitespace-nowrap shrink-0 ${
                                      selected() ? "text-primary/75" : "text-muted-foreground/70"
                                    }`}
                                  >
                                    {hint()}
                                  </Text>
                                </If>
                              </Button>
                            );
                          }}
                        </Each>
                      </View>
                    )}
                  </Each>
                </View>
              </Scroll>
            </View>

            {renderDetailContent()}
          </View>
        }
      >
        <If
          when={mobileDetailOpen()}
          else={
            <Scroll testID="settings-mobile-list" class="flex-1 min-h-0">
              <View class="gap-4 pb-4">
                <Each of={visibleGroups()} key={(g) => g.id}>
                  {(group) => (
                    <View class="gap-1.5">
                      <Text class="px-1 text-[11px] font-semibold text-muted-foreground">
                        {t(`settings.groups.${group().id}`)}
                      </Text>
                      <View class="gap-1.5">
                        <Each of={group().tabs} key={(tab) => tab}>
                          {(tab) => (
                            <Button
                              testID={`settings-tab-${tab()}`}
                              class="h-11 w-full px-3 rounded-[10px] border border-border bg-card hover:bg-accent flex-row items-center justify-between gap-2"
                              onPress={() => setTab(tab())}
                            >
                              <Text class="text-[13px] font-medium text-foreground truncate">
                                {t(`settings.tabs.${tab()}`)}
                              </Text>
                              <Text class="text-[14px] text-muted-foreground shrink-0">›</Text>
                            </Button>
                          )}
                        </Each>
                      </View>
                    </View>
                  )}
                </Each>
              </View>
            </Scroll>
          }
        >
          <View class="flex-1 min-h-0 gap-2">
            <Button
              testID="settings-mobile-back"
              class="h-8 px-2 rounded-[7px] self-start flex-row items-center justify-center gap-1 hover:bg-accent"
              onPress={() => mobileDetailOpen.set(false)}
            >
              <Text class="text-[13px] text-primary">‹ {t("settings.mobile.back")}</Text>
            </Button>
            {renderDetailContent()}
          </View>
        </If>
      </If>
    </View>
  );
}

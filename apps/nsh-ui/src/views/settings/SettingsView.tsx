import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Button, Input, Tab, Tabs } from "nsh/base";
import { isAvailable as isDesktopAvailable } from "nsh/desktop";
import { LedgerRuntime, LedgerSettings, LedgerSync } from "../../api";
import { ActionIcon, Field, SingleSelect } from "../../components";
import { type LocaleSetting } from "../../i18n";
import { vt as t } from "../viewText";
import { amountPrivacyEnabled } from "../../money";
import {
  autoExecutionEnabled,
  autoUpdateEnabled,
  defaultCurrency,
  localeSetting,
  setAmountPrivacy,
  setAutoExecutionEnabled,
  setAutoUpdateEnabled,
  setDefaultCurrency,
  setLocalePreference,
  setThemePreference,
  themePreference,
} from "../../state/appStore";
import {
  checkUpdatesManually,
  initAppUpdate,
  openUpdateReleasePage,
  reopenUpdateFlow,
  startUpdateDownload,
  updateDownloadPercent,
  updateFlowError,
  updateInstallOnQuitPending,
  updateManualCheck,
  updateModalOpen,
  updateStage,
  updateSurface,
  updateVersion,
} from "../../state/appUpdate";
import { activeBookId, books, createBook, refreshBooks, switchBook } from "../../state/bookStore";
import {
  reportAppError,
  setWindowClosePolicy,
  windowClosePolicy,
  type WindowClosePolicy,
} from "../../state/desktop";
import { CLOSABLE_FEATURES, isFeatureClosed, setFeatureClosed } from "../../state/featureToggles";
import {
  baseCurrency,
  currencies,
  logLevel,
  refreshReferenceKinds,
} from "../../state/referenceStore";
import { showShortcutHints } from "../../state/responsive";
import { currentRoute, replaceRoute } from "../../state/router";
import { onTabShortcut, tabShortcutHint } from "../../state/shortcuts";
import { toastSuccess, toastWarning } from "../../state/toast";
import { CategoryManagerPanel } from "../categories/CategoryManager";
import { FeatureIcon } from "./FeatureIcon";
import { SettingsAiTab } from "./SettingsAiTab";
import { SettingsDataTab } from "./SettingsDataTab";

type SettingsTab =
  | "general"
  | "categories"
  | "currencies"
  | "data"
  | "scheduled"
  | "features"
  | "ai"
  | "about";

const ALL_TABS: readonly SettingsTab[] = [
  "general",
  "categories",
  "currencies",
  "data",
  "scheduled",
  "features",
  "ai",
  "about",
];

function isSettingsTab(v: unknown): v is SettingsTab {
  return typeof v === "string" && (ALL_TABS as readonly string[]).includes(v);
}

function ToggleSwitch(props: {
  testID?: string;
  checked: () => boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <Button
      testID={props.testID}
      class={`h-6 w-11 rounded-full p-0.5 flex-row items-center ${
        props.checked() ? "bg-primary justify-end" : "bg-muted justify-start"
      }`}
      onPress={() => props.onChange(!props.checked())}
    >
      <View class="h-5 w-5 rounded-full bg-card shadow-sm" />
    </Button>
  );
}

export function SettingsView() {
  const newBookName = signal("");
  const fxSyncing = signal(false);
  const fxStatus = signal<string | null>(null);
  const buildInfo = signal<Record<string, unknown> | null>(null);
  const preUpdateStatus = signal<string | null>(null);
  const featureGridWidth = signal(0);

  const featureCardWidth = () => {
    const w = featureGridWidth();
    if (w <= 0) return undefined;
    const gap = 12;
    const cols = w >= 1120 ? 4 : w >= 780 ? 3 : w >= 480 ? 2 : 1;
    return Math.floor((w - gap * (cols - 1)) / cols);
  };

  const visibleTabs = () =>
    ALL_TABS.filter((tab) => {
      if (tab === "scheduled" && isFeatureClosed("scheduled") && isFeatureClosed("loans")) {
        return false;
      }
      if (tab === "ai" && !isDesktopAvailable) {
        return false;
      }
      return true;
    });

  const activeTab = (): SettingsTab => {
    const q = currentRoute().query?.tab;
    if (isSettingsTab(q) && visibleTabs().includes(q)) return q;
    return "general";
  };

  const setTab = (tab: SettingsTab) => {
    replaceRoute("settings", { tab });
  };

  const offTabShortcut = onTabShortcut(1, (index) => {
    if (currentRoute().name !== "settings") return;
    const target = visibleTabs()[index];
    if (target) setTab(target);
  });
  cleanup(() => {
    offTabShortcut();
  });

  void refreshBooks();
  try {
    buildInfo.set(LedgerRuntime.appBuildInfo() as Record<string, unknown>);
  } catch {}
  queueMicrotask(() => {
    if (updateSurface() === null) {
      void initAppUpdate();
    }
  });

  const currencyItems = () =>
    currencies().map((c) => ({ value: c.code, title: `${c.code} · ${c.name}` }));

  const themeItems = () => [
    { value: "dark", title: t("settings.appearance.darkMode") },
    { value: "light", title: "浅色模式" },
  ];

  const localeItems = () => [
    { value: "zh-CN", title: t("common.language.zh") },
    { value: "en-US", title: t("common.language.en") },
    { value: "system", title: t("common.language.followSystem") },
  ];

  const closePolicyItems = () => [
    { value: "quit", title: "退出应用" },
    { value: "tray", title: "最小化到托盘" },
  ];

  const logLevelItems = () => [
    { value: "error", title: t("settings.logs.error") },
    { value: "warn", title: t("settings.logs.warn") },
    { value: "info", title: t("settings.logs.info") },
    { value: "debug", title: t("settings.logs.debug") },
  ];

  const handleCreateBook = async () => {
    const name = newBookName().trim();
    if (!name) {
      toastWarning(t("books.createModal.namePlaceholder"));
      return;
    }
    if (await createBook(name)) {
      newBookName.set("");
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

  const handlePreUpdateBackup = async () => {
    try {
      const version = String(buildInfo()?.version ?? "0.12.0");
      await LedgerRuntime.createPreUpdateBackup(version);
      preUpdateStatus.set(t("settings.update.installBackupNote"));
    } catch (err) {
      preUpdateStatus.set(reportAppError(err));
    }
  };

  return (
    <View testID="settings-view" class="flex-1 min-h-0 gap-3">
      <Tabs
        orientation="horizontal"
        accessibilityLabel={t("common.nav.settings")}
        class="flex-row flex-wrap items-center gap-1 border-b border-border"
        indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
      >
        <Each of={visibleTabs()} key={(tab) => tab}>
          {(tab, idx) => {
            const selected = () => activeTab() === tab();
            const hint = () => tabShortcutHint(1, idx());
            return (
              <Tab
                testID={`settings-tab-${tab()}`}
                selected={selected()}
                class={`h-9 px-3 rounded-t-[6px] flex-row items-center justify-center gap-1.5 ${
                  selected() ? "" : "hover:bg-accent/60"
                }`}
                onPress={() => setTab(tab())}
              >
                <Text
                  class={`text-[13px] ${
                    selected() ? "font-semibold text-primary" : "text-muted-foreground"
                  }`}
                >
                  {t(`settings.tabs.${tab()}`)}
                </Text>
                <If when={showShortcutHints() && hint() !== null}>
                  <Text
                    class={`text-[10px] whitespace-nowrap ${
                      selected() ? "text-primary/75" : "text-muted-foreground/70"
                    }`}
                  >
                    {hint()}
                  </Text>
                </If>
              </Tab>
            );
          }}
        </Each>
      </Tabs>

      <If when={activeTab() === "general"}>
        <View class="gap-3">
          <View
            testID="settings-books-card"
            class="rounded-[12px] border border-border bg-card p-4 gap-3"
          >
            <Text class="text-[14px] font-semibold text-foreground">{t("books.entry.label")}</Text>
            <View class="flex-row flex-wrap gap-2">
              <Each of={books()} key={(b) => b.id}>
                {(b) => {
                  const isActive = () => b().id === activeBookId();
                  return (
                    <Button
                      class={`h-8 px-3 rounded-[7px] border items-center justify-center ${
                        isActive()
                          ? "border-primary bg-primary/15"
                          : "border-border bg-card hover:bg-accent"
                      }`}
                      onPress={() => {
                        if (!isActive()) void switchBook(b());
                      }}
                    >
                      <Text class="text-[12px] text-foreground">{b().name}</Text>
                    </Button>
                  );
                }}
              </Each>
            </View>
            <View class="flex-row items-center gap-2">
              <View class="flex-1 max-w-[260px]">
                <Input
                  testID="settings-new-book-input"
                  value={newBookName()}
                  placeholder={t("books.createModal.namePlaceholder")}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    newBookName.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </View>
              <Button
                testID="settings-create-book-btn"
                class="h-8 px-3 rounded-[8px] bg-primary flex-row items-center justify-center gap-1.5"
                onPress={() => {
                  void handleCreateBook();
                }}
              >
                <ActionIcon name="plus" tone="onPrimary" size={13} />
                <Text class="text-[12px] text-primary-foreground">{t("books.panel.new")}</Text>
              </Button>
            </View>
          </View>

          <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
            <View class="flex-row flex-wrap gap-3">
              <View class="w-[180px]">
                <Field label={t("settings.appearance.card")}>
                  <SingleSelect
                    name="settings-theme"
                    triggerTestID="settings-theme-select"
                    value={themePreference}
                    items={themeItems()}
                    onChange={(v) => setThemePreference(v === "light" ? "light" : "dark")}
                  />
                </Field>
              </View>
              <View class="w-[180px]">
                <Field label={t("common.language.label")}>
                  <SingleSelect
                    name="settings-locale"
                    triggerTestID="settings-locale-select"
                    value={localeSetting}
                    items={localeItems()}
                    onChange={(v) => setLocalePreference(v as LocaleSetting)}
                  />
                </Field>
              </View>
              <If when={isDesktopAvailable}>
                <View class="w-[180px]">
                  <Field label="关闭窗口">
                    <SingleSelect
                      name="settings-close-policy"
                      value={windowClosePolicy}
                      items={closePolicyItems()}
                      onChange={(v) => setWindowClosePolicy(v as WindowClosePolicy)}
                    />
                  </Field>
                </View>
              </If>
              <View class="w-[140px]">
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
            </View>

            <View class="flex-row items-center justify-between pt-2 border-t border-border/60">
              <Text class="text-[13px] text-foreground">{t("common.amountPrivacy.hide")}</Text>
              <ToggleSwitch
                testID="settings-privacy-switch"
                checked={amountPrivacyEnabled}
                onChange={(next) => setAmountPrivacy(next)}
              />
            </View>
          </View>
        </View>
      </If>

      <If when={activeTab() === "categories"}>
        <View class="flex-1 min-h-0">
          <CategoryManagerPanel />
        </View>
      </If>

      <If when={activeTab() === "currencies"}>
        <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
          <View class="flex-row flex-wrap gap-3">
            <View class="w-[240px]">
              <Field label={t("settings.appearance.baseCurrency")}>
                <SingleSelect
                  name="settings-base-currency"
                  value={baseCurrency}
                  items={currencyItems()}
                  onChange={(v) => {
                    void handleChangeBaseCurrency(v);
                  }}
                />
              </Field>
            </View>
            <View class="w-[240px]">
              <Field label={t("settings.appearance.displayCurrency")}>
                <SingleSelect
                  name="settings-display-currency"
                  value={defaultCurrency}
                  items={currencyItems()}
                  onChange={(v) => setDefaultCurrency(v)}
                />
              </Field>
            </View>
          </View>
          <View class="flex-row items-center gap-3 pt-2 border-t border-border/60">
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

      <If when={activeTab() === "data"}>
        <Scroll class="flex-1 min-h-0">
          <SettingsDataTab />
        </Scroll>
      </If>

      <If when={activeTab() === "scheduled"}>
        <View class="rounded-[12px] border border-border bg-card p-4 flex-row items-center justify-between">
          <View class="gap-0.5 flex-1">
            <Text class="text-[13px] font-medium text-foreground">
              {t("settings.scheduled.title")}
            </Text>
            <Text class="text-[12px] text-muted-foreground">
              {t("settings.scheduled.switchLabel")}
            </Text>
          </View>
          <ToggleSwitch
            testID="settings-auto-exec-switch"
            checked={autoExecutionEnabled}
            onChange={(next) => setAutoExecutionEnabled(next)}
          />
        </View>
      </If>

      <If when={activeTab() === "features"}>
        <Scroll class="flex-1 min-h-0">
          <View testID="settings-features-card" class="gap-3 pb-4">
            <View class="rounded-[12px] border border-border bg-card px-4 py-3 gap-1">
              <Text class="text-[14px] font-semibold text-foreground">
                {t("settings.features.title")}
              </Text>
              <Text class="text-[12px] text-muted-foreground">{t("settings.features.intro")}</Text>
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
                          : { minWidth: 240, flexGrow: 1 }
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
                        <View class="shrink-0 pt-2">
                          <ToggleSwitch
                            testID={`feature-toggle-${id()}`}
                            checked={enabled}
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
        </Scroll>
      </If>

      <If when={activeTab() === "ai" && isDesktopAvailable}>
        <SettingsAiTab />
      </If>

      <If when={activeTab() === "about"}>
        <View class="gap-3">
          <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
            <Text class="text-[14px] font-semibold text-foreground">{t("common.app.name")}</Text>
            <Text testID="update-current-version" class="text-[12px] text-muted-foreground">
              {`${t("settings.update.currentVersion")}${
                buildInfo()
                  ? `${String(buildInfo()!.version ?? "")}${
                      buildInfo()!.commit ? ` (${String(buildInfo()!.commit)})` : ""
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
                    <Text class="text-[12px] text-foreground">{t("settings.update.checkNow")}</Text>
                  </Button>
                  <If when={updateManualCheck().kind === "latest"}>
                    <Text testID="update-check-latest" class="text-[12px] text-muted-foreground">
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
                  <ToggleSwitch
                    testID="settings-auto-update-switch"
                    checked={autoUpdateEnabled}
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
                    <Text testID="update-card-flow-status" class="text-[12px] text-foreground">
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
                      <Text class="text-[12px] text-primary">
                        {t("settings.update.installOnQuitPending")}
                      </Text>
                    </If>
                    <If when={updateFlowError() !== null}>
                      <Text class="text-[12px] text-destructive">{updateFlowError() ?? ""}</Text>
                    </If>
                    <View class="flex-row items-center gap-2">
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

            <View class="flex-row items-center gap-2 pt-2 border-t border-border/60">
              <Button
                testID="settings-pre-update-backup"
                class="h-8 px-3 rounded-[8px] border border-border bg-card flex-row items-center justify-center gap-1.5"
                onPress={() => {
                  void handlePreUpdateBackup();
                }}
              >
                <ActionIcon name="download" tone="foreground" size={13} />
                <Text class="text-[12px] text-foreground">
                  {t("settings.about.preUpdateBackup")}
                </Text>
              </Button>
              <If when={preUpdateStatus() !== null}>
                <Text class="text-[12px] text-muted-foreground">{preUpdateStatus()}</Text>
              </If>
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}

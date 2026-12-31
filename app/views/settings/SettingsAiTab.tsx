import { effect, Scroll, signal, Text, View } from "nsh";
import { Button, Checkbox, Input, Tab, Tabs } from "nsh/base";
import { FileDialog, isAvailable as isDesktopAvailable } from "nsh/desktop";
import type { AgentProvider, ProviderStatus } from "../../types";
import { t } from "nsh/i18n";
import {
  allCandidateModelsForProvider,
  orderedProviderStatuses,
  probeAllProviders,
  probingProviders,
  providerConfigFor,
  providerOverrides,
  refreshingModelsByProvider,
  refreshProviderModels,
  saveProviderOverride,
  setProviderEnabled,
  setProviderEnabledModels,
} from "../ai/agentStore";
import { providerDisplayName } from "../ai/aiTypes";
import { MODAL_WHEEL_LINE_HEIGHT_PX, scrollWheelLineHeight } from "../../components";
import { SettingsSwitch } from "./SettingsSwitch";

function statusDotClass(status: ProviderStatus["availability"]): string {
  if (status === "available") return "bg-success";
  if (status === "not_logged_in") return "bg-warning";
  return "bg-destructive";
}

function statusBadgeClass(status: ProviderStatus["availability"]): string {
  if (status === "available") return "bg-success/15";
  if (status === "not_logged_in") return "bg-warning/15";
  return "bg-destructive/15";
}

function statusBadgeTextClass(status: ProviderStatus["availability"]): string {
  if (status === "available") return "text-success font-medium";
  if (status === "not_logged_in") return "text-warning font-medium";
  return "text-destructive font-medium";
}

function ToolDetailPanel(props: { provider: () => AgentProvider }) {
  const pathDraftByProvider = signal<Record<string, string>>({});
  const savingPathByProvider = signal<Record<string, boolean>>({});
  const togglingEnabledByProvider = signal<Record<string, boolean>>({});
  const modelSearchByProvider = signal<Record<string, string>>({});

  const pathDraft = () => pathDraftByProvider()[props.provider()] ?? "";
  const setPathDraft = (provider: AgentProvider, next: string) => {
    pathDraftByProvider.set({ ...pathDraftByProvider(), [provider]: next });
  };
  const savingPath = () => Boolean(savingPathByProvider()[props.provider()]);
  const setSavingPath = (provider: AgentProvider, next: boolean) => {
    savingPathByProvider.set({ ...savingPathByProvider(), [provider]: next });
  };
  const togglingEnabled = () => Boolean(togglingEnabledByProvider()[props.provider()]);
  const setTogglingEnabled = (provider: AgentProvider, next: boolean) => {
    togglingEnabledByProvider.set({ ...togglingEnabledByProvider(), [provider]: next });
  };
  const modelSearch = () => modelSearchByProvider()[props.provider()] ?? "";
  const setModelSearch = (provider: AgentProvider, next: string) => {
    modelSearchByProvider.set({ ...modelSearchByProvider(), [provider]: next });
  };

  effect(() => {
    const p = props.provider();
    const saved = providerOverrides()[p] ?? "";
    queueMicrotask(() => {
      if (!savingPathByProvider()[p]) setPathDraft(p, saved);
    });
  });

  const status = (): ProviderStatus =>
    orderedProviderStatuses().find((item) => item.provider === props.provider()) ?? {
      provider: props.provider(),
      availability: "missing",
      executable_path: null,
      source: null,
      auth_hint: null,
      version: null,
      detail: null,
    };

  const config = () => providerConfigFor(props.provider());
  const isMissing = () => status().availability === "missing";
  const isEnabled = () => !isMissing() && (config()?.enabled ?? true);
  const isRefreshing = () => Boolean(refreshingModelsByProvider()[props.provider()]);
  const allModels = () => allCandidateModelsForProvider(props.provider());
  const filteredModels = () => {
    const q = modelSearch().trim().toLowerCase();
    const list = allowlist();
    const matched = q
      ? allModels().filter(
          (m) => m.id.toLowerCase().includes(q) || (m.label ?? "").toLowerCase().includes(q),
        )
      : [...allModels()];
    if (list === null) return matched;
    const allow = new Set(list);
    return matched.sort((a, b) => Number(allow.has(b.id)) - Number(allow.has(a.id)));
  };
  const allowlist = () => config()?.enabled_models ?? null;
  const isModelChecked = (id: string) => {
    const list = allowlist();
    if (list === null) return true;
    return list.includes(id);
  };
  const selectedModelCount = () => {
    const list = allowlist();
    if (list === null) return allModels().length;
    return list.length;
  };

  const guidanceText = () => {
    const st = status();
    if (st.availability === "missing") {
      return st.detail || t(`settings.ai.installGuide.${st.provider}`);
    }
    if (st.availability === "not_logged_in") {
      return st.auth_hint || t(`settings.ai.loginGuide.${st.provider}`);
    }
    return null;
  };

  const handleToggleEnabled = async (next: boolean) => {
    const p = props.provider();
    if (togglingEnabledByProvider()[p]) return;
    if (next && status().availability === "missing") return;
    setTogglingEnabled(p, true);
    await setProviderEnabled(p, next);
    setTogglingEnabled(p, false);
  };

  const handleBrowse = async () => {
    if (!isDesktopAvailable) return;
    const p = props.provider();
    try {
      const picked = await FileDialog.openFile({
        title: `${providerDisplayName(p)} CLI`,
        directory: null,
      });
      if (picked) setPathDraft(p, picked);
    } catch {}
  };

  const handleSavePath = async () => {
    const p = props.provider();
    setSavingPath(p, true);
    const val = (pathDraftByProvider()[p] ?? "").trim();
    await saveProviderOverride(p, val.length > 0 ? val : null);
    setSavingPath(p, false);
  };

  const handleClearPath = async () => {
    const p = props.provider();
    setSavingPath(p, true);
    setPathDraft(p, "");
    await saveProviderOverride(p, null);
    setSavingPath(p, false);
  };

  const handleToggleModel = async (id: string) => {
    const currentList = allowlist();
    const base = currentList === null ? allModels().map((m) => m.id) : [...currentList];
    const next = base.includes(id) ? base.filter((m) => m !== id) : [...base, id];
    await setProviderEnabledModels(props.provider(), next);
  };

  const handleSelectAllModels = async () => {
    await setProviderEnabledModels(
      props.provider(),
      allModels().map((m) => m.id),
    );
  };

  const handleClearModels = async () => {
    await setProviderEnabledModels(props.provider(), []);
  };

  const handleResetModels = async () => {
    await setProviderEnabledModels(props.provider(), null);
  };

  return (
    <View testID={`settings-ai-detail-${props.provider()}`} class="flex-1 min-w-0 gap-3">
      <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
        <View class="flex-row flex-wrap items-center justify-between gap-3">
          <View class="flex-row items-center gap-2 min-w-0 flex-1">
            <Text class="text-[16px] font-semibold text-foreground">
              {providerDisplayName(props.provider())}
            </Text>
            <View
              testID={`ai-provider-status-${props.provider()}`}
              class={`rounded-[5px] px-2 py-0.5 ${statusBadgeClass(status().availability)}`}
            >
              <Text class={`text-[11px] ${statusBadgeTextClass(status().availability)}`}>
                {t(`ai.workbench.providerStatus.${status().availability}`)}
              </Text>
            </View>
            <If when={status().source !== null}>
              <View class="rounded-[5px] border border-border bg-background px-1.5 py-0.5">
                <Text class="text-[11px] text-muted-foreground">
                  {t(`ai.workbench.providerSource.${status().source ?? "path"}`)}
                </Text>
              </View>
            </If>
          </View>

          <View class="flex-row items-center gap-2 shrink-0">
            <Text class="text-[12px] text-muted-foreground">
              {isMissing()
                ? t("settings.ai.cannotEnableUninstalled")
                : isEnabled()
                  ? t("settings.ai.enabled")
                  : t("settings.ai.disabled")}
            </Text>
            <SettingsSwitch
              testID={`settings-ai-enable-${props.provider()}`}
              accessibilityLabel={t("settings.ai.enableToolLabel", {
                provider: providerDisplayName(props.provider()),
              })}
              checked={isEnabled}
              disabled={() => togglingEnabled() || isMissing()}
              onChange={(next) => {
                void handleToggleEnabled(next);
              }}
            />
          </View>
        </View>

        <If when={!isMissing() && Boolean(status().executable_path)}>
          <Text class="text-[12px] text-muted-foreground">
            {t("settings.ai.detectedPath", { path: status().executable_path ?? "" })}
          </Text>
        </If>

        <If when={guidanceText() !== null}>
          <View
            testID={`ai-provider-guide-${props.provider()}`}
            class="rounded-[8px] border border-warning/40 bg-warning/10 px-3 py-2"
          >
            <Text class="text-[12px] text-warning">{guidanceText()}</Text>
          </View>
        </If>

        <View class="gap-1.5 pt-1 border-t border-border/60">
          <Text class="text-[12px] font-medium text-foreground">
            {t("settings.ai.executablePathLabel")}
          </Text>
          <View class="flex-row items-center gap-2">
            <View class="flex-1 min-w-0">
              <Input
                testID={`ai-provider-path-${props.provider()}`}
                value={pathDraft()}
                placeholder={t("settings.ai.customPathPlaceholder")}
                class="h-8 rounded-[6px] border border-input bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  setPathDraft(props.provider(), String(e.value ?? e.text ?? ""));
                }}
              />
            </View>
            <If when={isDesktopAvailable}>
              <Button
                testID={`ai-provider-browse-${props.provider()}`}
                class="h-8 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                onPress={() => {
                  void handleBrowse();
                }}
              >
                <Text class="text-[12px] text-foreground">{t("settings.ai.browse")}</Text>
              </Button>
            </If>
            <Button
              testID={`ai-provider-save-${props.provider()}`}
              disabled={savingPath()}
              class="h-8 px-3 rounded-[6px] bg-primary items-center justify-center disabled:opacity-45"
              onPress={() => {
                void handleSavePath();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">{t("settings.ai.save")}</Text>
            </Button>
            <Button
              testID={`ai-provider-clear-${props.provider()}`}
              disabled={savingPath()}
              class="h-8 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center disabled:opacity-45"
              onPress={() => {
                void handleClearPath();
              }}
            >
              <Text class="text-[12px] text-muted-foreground">{t("settings.ai.clear")}</Text>
            </Button>
          </View>
        </View>
      </View>

      <View
        testID={`settings-ai-models-card-${props.provider()}`}
        class="rounded-[12px] border border-border bg-card p-4 gap-3"
      >
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="gap-0.5 flex-1 min-w-0">
            <Text class="text-[14px] font-semibold text-foreground">
              {t("settings.ai.modelsTitle")}
            </Text>
            <Text class="text-[12px] text-muted-foreground">
              {allowlist() === null
                ? t("settings.ai.modelsHintUnconfigured", { count: allModels().length })
                : t("settings.ai.modelsHintAllowlist", {
                    selected: selectedModelCount(),
                    total: allModels().length,
                  })}
            </Text>
          </View>

          <Button
            testID={`settings-ai-refresh-models-${props.provider()}`}
            disabled={isRefreshing() || status().availability !== "available"}
            class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center disabled:opacity-45"
            onPress={() => {
              void refreshProviderModels(props.provider());
            }}
          >
            <Text class="text-[12px] text-foreground">
              {isRefreshing() ? t("settings.ai.refreshingModels") : t("settings.ai.refreshModels")}
            </Text>
          </Button>
        </View>

        <View class="flex-row flex-wrap items-center gap-2">
          <View class="flex-1 min-w-[180px]">
            <Input
              testID={`settings-ai-model-search-${props.provider()}`}
              value={modelSearch()}
              placeholder={t("settings.ai.modelSearchPlaceholder")}
              class="h-8 rounded-[6px] border border-input bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground"
              onChange={(e: { value?: string; text?: string }) => {
                setModelSearch(props.provider(), String(e.value ?? e.text ?? ""));
              }}
            />
          </View>
          <Button
            testID={`settings-ai-models-select-all-${props.provider()}`}
            disabled={allModels().length === 0}
            class="h-8 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center disabled:opacity-45"
            onPress={() => {
              void handleSelectAllModels();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("settings.ai.selectAll")}</Text>
          </Button>
          <Button
            testID={`settings-ai-models-clear-${props.provider()}`}
            disabled={allModels().length === 0}
            class="h-8 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center disabled:opacity-45"
            onPress={() => {
              void handleClearModels();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("settings.ai.clearSelection")}</Text>
          </Button>
          <If when={allowlist() !== null}>
            <Button
              testID={`settings-ai-models-reset-${props.provider()}`}
              class="h-8 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={() => {
                void handleResetModels();
              }}
            >
              <Text class="text-[12px] text-muted-foreground">{t("settings.ai.resetAll")}</Text>
            </Button>
          </If>
        </View>

        <If when={allModels().length === 0}>
          <View class="rounded-[8px] border border-border/70 bg-background/50 px-3 py-4 items-center gap-1">
            <Text class="text-[12px] text-muted-foreground">{t("settings.ai.noCachedModels")}</Text>
          </View>
        </If>

        <If when={allModels().length > 0}>
          <Scroll
            smoothWheel
            wheelLineHeight={scrollWheelLineHeight(MODAL_WHEEL_LINE_HEIGHT_PX)}
            class="max-h-[300px]"
          >
            <View testID={`settings-ai-model-list-${props.provider()}`} class="gap-1">
              <If when={filteredModels().length === 0}>
                <Text class="text-[12px] text-muted-foreground px-2 py-2">
                  {t("settings.ai.modelNoMatches")}
                </Text>
              </If>
              <Each of={filteredModels()} key={(m) => m.id}>
                {(item) => {
                  const checked = () => isModelChecked(item().id);
                  return (
                    <View
                      class={`rounded-[8px] border px-2.5 py-2 flex-row items-center justify-between gap-2 ${
                        checked()
                          ? "border-primary/35 bg-primary/8"
                          : "border-border/70 bg-background/40"
                      }`}
                    >
                      <Checkbox
                        testID={`settings-ai-model-toggle-${props.provider()}-${item().id}`}
                        checked={checked()}
                        class="flex-1 min-w-0 flex-row items-center justify-start gap-2.5"
                        indicatorClass="w-4 h-4 rounded-[4px] border border-input bg-background checked:border-primary checked:bg-primary items-center justify-center shrink-0"
                        indicator={
                          <If when={checked()}>
                            <Text class="text-[10px] font-bold text-primary-foreground">✓</Text>
                          </If>
                        }
                        onChange={() => {
                          void handleToggleModel(item().id);
                        }}
                      >
                        <View class="flex-1 min-w-0 items-start">
                          <Text class="text-[12px] font-medium text-foreground truncate">
                            {item().label || item().id}
                          </Text>
                          <If when={Boolean(item().label) && item().label !== item().id}>
                            <Text class="text-[10px] text-muted-foreground truncate">
                              {item().id}
                            </Text>
                          </If>
                        </View>
                      </Checkbox>
                    </View>
                  );
                }}
              </Each>
            </View>
          </Scroll>
        </If>
      </View>
    </View>
  );
}

export function SettingsAiTab() {
  const activeProvider = signal<AgentProvider>("codex");

  void probeAllProviders();

  return (
    <View testID="settings-ai-tab" class="gap-3">
      <View class="flex-row items-center justify-between gap-2 border-b border-border">
        <Scroll horizontal scrollbar={false} class="flex-1 min-w-0">
          <Tabs
            testID="settings-ai-tool-list"
            orientation="horizontal"
            accessibilityLabel={t("settings.ai.title")}
            class="flex-row items-center gap-1"
            indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
          >
            <Each of={orderedProviderStatuses()} key={(item) => item.provider}>
              {(item) => {
                const selected = () => activeProvider() === item().provider;
                const installed = () => item().availability !== "missing";
                const enabled = () =>
                  installed() && (providerConfigFor(item().provider)?.enabled ?? true);
                return (
                  <Tab
                    testID={`settings-ai-tool-item-${item().provider}`}
                    selected={selected()}
                    class={`h-9 rounded-t-[6px] px-3 shrink-0 flex-row items-center justify-center gap-2 ${
                      selected() ? "" : "hover:bg-accent/60"
                    }`}
                    onPress={() => activeProvider.set(item().provider)}
                  >
                    <View
                      class={`w-2 h-2 rounded-full shrink-0 ${
                        !installed()
                          ? statusDotClass("missing")
                          : enabled()
                            ? statusDotClass(item().availability)
                            : "bg-muted-foreground/45"
                      }`}
                    />
                    <Text
                      class={`text-[12.5px] whitespace-nowrap ${
                        selected()
                          ? "font-semibold text-primary"
                          : enabled()
                            ? "text-muted-foreground"
                            : "text-muted-foreground/70"
                      }`}
                    >
                      {providerDisplayName(item().provider)}
                    </Text>
                    <If when={installed() && !enabled()}>
                      <Text class="text-[10px] text-muted-foreground shrink-0">
                        {t("settings.ai.disabledShort")}
                      </Text>
                    </If>
                  </Tab>
                );
              }}
            </Each>
          </Tabs>
        </Scroll>
        <Button
          testID="ai-reprobe-providers-btn"
          disabled={probingProviders()}
          class="h-7 px-2.5 mb-1 shrink-0 rounded-[7px] border border-border bg-card hover:bg-accent items-center justify-center disabled:opacity-45"
          onPress={() => {
            void probeAllProviders();
          }}
        >
          <Text class="text-[12px] text-foreground">{t("settings.ai.reprobe")}</Text>
        </Button>
      </View>

      <ToolDetailPanel provider={() => activeProvider()} />
    </View>
  );
}

import { Scroll, signal, Text, View } from "nsh";
import { Button, Input, Progress } from "nsh/base";
import { FileDialog, isAvailable as isDesktopAvailable } from "nsh/desktop";
import { ActionIcon } from "../../components/ActionIcon";
import { AppPopover } from "../../components/AppPopover";
import { COMPACT_WHEEL_LINE_HEIGHT_PX, scrollWheelLineHeight } from "../../components/scrollWheel";
import { replaceRoute } from "../../state/router";
import type { AgentProvider } from "../../types";
import { t } from "nsh/i18n";
import {
  activeSessionId,
  applySessionModel,
  applySessionThinkingLevel,
  availableModelsBySession,
  composerAttachments,
  contextUsageBySession,
  currentSession,
  draftModel,
  draftThinkingLevel,
  enabledProviderStatuses,
  isProviderUsable,
  isSessionGenerating,
  providerStatusFor,
  removeComposerAttachment,
  requestProviderSelect,
  selectedProvider,
  sendComposerMessage,
  stageComposerAttachment,
  stopActiveGeneration,
  supportsModelSwitchBySession,
  thinkingOptionsForProvider,
  visibleModelsForProvider,
} from "./agentStore";
import {
  contextUsagePercent,
  fileUriToLocalPath,
  filterModelOptions,
  formatCompactTokens,
  formatCostUsd,
  resolveModelDisplayLabel,
} from "./aiTimeline";
import { formatAttachmentSize, providerDisplayName } from "./aiTypes";

export interface AiComposerProps {
  composerText: () => string;
  onComposerTextChange: (text: string) => void;
  nowMs: () => number;
  nearBottom: () => boolean;
  onJumpToApprovals: () => void;
}

export function AiComposer(props: AiComposerProps) {
  const attachMenuOpen = signal(false);
  const toolPopoverOpen = signal(false);
  const modelPopoverOpen = signal(false);
  const thinkingPopoverOpen = signal(false);
  const contextPopoverOpen = signal(false);
  const attachmentPathDraft = signal("");
  const modelSearch = signal("");
  const draggingOver = signal(false);
  const composerWidth = signal(900);

  const activeTool = (): AgentProvider => currentSession()?.provider ?? selectedProvider();
  const activeToolEnabled = () => isProviderUsable(activeTool());
  const enabledTools = () => enabledProviderStatuses();

  const activeGenerating = () => {
    const id = activeSessionId();
    return id ? isSessionGenerating(id) : false;
  };

  const currentModelSwitchAllowed = () => {
    const id = activeSessionId();
    if (!id) return activeToolEnabled();
    return supportsModelSwitchBySession()[id] !== false;
  };

  const currentLiveModels = () => {
    const id = activeSessionId();
    return id ? (availableModelsBySession()[id] ?? []) : [];
  };
  const currentAvailableModels = () => visibleModelsForProvider(activeTool(), currentLiveModels());
  const filteredModels = () => filterModelOptions(currentAvailableModels(), modelSearch());
  const currentModelValue = () => currentSession()?.model ?? draftModel() ?? null;
  const currentModelLabel = () => {
    const label = resolveModelDisplayLabel(currentModelValue(), currentAvailableModels());
    return label ?? t("ai.workbench.modelDefault");
  };

  const currentThinkingOptions = () => thinkingOptionsForProvider(activeTool(), activeSessionId());
  const currentThinkingValue = () =>
    currentSession()?.thinking_level ?? draftThinkingLevel() ?? null;
  const currentThinkingLabel = () => {
    const value = currentThinkingValue();
    if (!value) return t("ai.workbench.thinkingDefault");
    const matched = currentThinkingOptions().find((opt) => opt.id === value);
    return matched?.label || value;
  };

  const currentContextUsage = () => {
    const id = activeSessionId();
    return id ? (contextUsageBySession()[id] ?? null) : null;
  };
  const hasContextUsage = () => {
    const u = currentContextUsage();
    if (!u) return false;
    return (
      (u.used_tokens !== null && u.used_tokens !== undefined) ||
      (u.context_window !== null && u.context_window !== undefined) ||
      (u.cost_usd !== null && u.cost_usd !== undefined)
    );
  };
  const usagePct = () => contextUsagePercent(currentContextUsage());
  const usageToneClass = () => {
    const pct = usagePct();
    if (pct !== null && pct >= 90) return "text-destructive";
    if (pct !== null && pct >= 70) return "text-warning";
    return "text-muted-foreground";
  };
  const usageBarClass = () => {
    const pct = usagePct();
    if (pct !== null && pct >= 90) return "bg-destructive";
    if (pct !== null && pct >= 70) return "bg-warning";
    return "bg-primary";
  };
  const contextPillLabel = () => {
    const pct = usagePct();
    if (pct !== null) return `${pct}%`;
    const used = currentContextUsage()?.used_tokens;
    if (used !== null && used !== undefined) return formatCompactTokens(used);
    const max = currentContextUsage()?.context_window;
    if (max !== null && max !== undefined) return formatCompactTokens(max);
    return "";
  };

  const toolDotClass = (provider: AgentProvider) => {
    const st = providerStatusFor(provider);
    if (!st || st.availability === "missing") return "bg-destructive";
    if (st.availability === "not_logged_in") return "bg-warning";
    if (st.source === "custom") return "bg-info";
    return "bg-success";
  };

  const canSend = () =>
    activeToolEnabled() &&
    enabledTools().length > 0 &&
    (props.composerText().trim().length > 0 || composerAttachments().length > 0);

  const showSubmitHint = () => composerWidth() >= 760;

  const handleSend = async () => {
    if (!canSend()) return;
    const ok = await sendComposerMessage(props.composerText());
    if (ok) props.onComposerTextChange("");
  };

  const handleAddAttachmentPath = async () => {
    const ok = await stageComposerAttachment(attachmentPathDraft());
    if (ok) {
      attachmentPathDraft.set("");
      attachMenuOpen.set(false);
    }
  };

  const handlePickAttachment = async () => {
    if (!isDesktopAvailable) return;
    attachMenuOpen.set(false);
    try {
      const picked = await FileDialog.openFile({
        title: t("ai.workbench.attachmentPickTitle"),
        directory: null,
        filters: [
          {
            name: "Statements & Images",
            extensions: ["csv", "xlsx", "xls", "pdf", "png", "jpg", "jpeg", "webp"],
          },
        ],
      });
      if (picked) {
        await stageComposerAttachment(picked);
      }
    } catch {}
  };

  const handleApplyModel = async (targetModel: string) => {
    const ok = await applySessionModel(targetModel);
    if (ok) {
      modelSearch.set("");
      modelPopoverOpen.set(false);
    }
  };

  const handleSelectThinking = async (level: string | null) => {
    const ok = await applySessionThinkingLevel(level);
    if (ok) thinkingPopoverOpen.set(false);
  };

  return (
    <View
      class="w-full max-w-[1200px] self-center px-6 gap-2"
      onLayout={(e) => {
        composerWidth.set(e.bounds.size.width);
      }}
    >
      <View
        testID="ai-composer"
        class={`rounded-[14px] border bg-card p-2.5 gap-2 ${
          draggingOver() ? "border-primary bg-primary/5" : "border-border"
        }`}
        onFileDragEnter={() => draggingOver.set(true)}
        onFileDragLeave={() => draggingOver.set(false)}
        onFileDrop={(e) => {
          draggingOver.set(false);
          const uris = e.uris ?? [];
          for (const uri of uris) {
            const path = fileUriToLocalPath(uri);
            if (path) {
              void stageComposerAttachment(path);
            }
          }
        }}
      >
        <If when={composerAttachments().length > 0}>
          <View testID="ai-attachment-list" class="flex-row flex-wrap gap-1.5 px-1">
            <Each of={composerAttachments()} key={(a) => a.id}>
              {(att) => (
                <View
                  testID={`ai-attachment-chip-${att().id}`}
                  class="flex-row items-center gap-1.5 rounded-[6px] border border-border bg-background/70 px-2 py-1"
                >
                  <Text class="text-[11px] text-foreground">{att().file_name}</Text>
                  <Text class="text-[10px] text-muted-foreground tabular-nums">
                    {formatAttachmentSize(att().byte_len)}
                  </Text>
                  <If when={att().read_only_copy}>
                    <Text class="text-[10px] text-info">
                      {t("ai.workbench.attachmentReadOnly")}
                    </Text>
                  </If>
                  <Button
                    testID={`ai-attachment-remove-${att().id}`}
                    class="h-5 w-5 rounded-[4px] items-center justify-center hover:bg-destructive/15"
                    onPress={() => removeComposerAttachment(att().id)}
                  >
                    <Text class="text-[11px] text-muted-foreground">×</Text>
                  </Button>
                </View>
              )}
            </Each>
          </View>
        </If>

        <Input
          testID="ai-composer-input"
          value={props.composerText()}
          multiline
          submitBehavior="submit"
          placeholder={t("ai.workbench.messagePlaceholder")}
          class="min-h-[44px] max-h-[160px] rounded-[8px] bg-transparent px-1.5 py-1 text-[13px] leading-[1.5] text-foreground placeholder:text-muted-foreground"
          onChange={(e: { value?: string; text?: string }) => {
            props.onComposerTextChange(String(e.value ?? e.text ?? ""));
          }}
          onSubmit={() => {
            void handleSend();
          }}
        />

        <View class="flex-row flex-wrap items-center justify-between gap-2 pt-0.5">
          <View class="flex-row flex-wrap items-center gap-1.5">
            <AppPopover
              name="ai-attachment-menu"
              open={() => attachMenuOpen()}
              onOpenChange={(open) => attachMenuOpen.set(open)}
              placement="top"
              align="start"
              offset={8}
              popupClass="w-[320px] rounded-[10px] border border-border bg-popover shadow-2xl p-2.5 gap-2"
              trigger={
                <Button
                  testID="ai-attachment-menu-btn"
                  accessibilityLabel={t("ai.workbench.attachmentAdd")}
                  class="h-7 w-7 rounded-[7px] border border-border bg-background/60 hover:bg-accent items-center justify-center"
                >
                  <ActionIcon name="plus" tone="foreground" size={13} />
                </Button>
              }
            >
              <If when={isDesktopAvailable}>
                <Button
                  testID="ai-attachment-pick-btn"
                  class="h-8 w-full px-2.5 rounded-[7px] border border-border bg-card hover:bg-accent flex-row items-center justify-start gap-2"
                  onPress={() => {
                    void handlePickAttachment();
                  }}
                >
                  <ActionIcon name="list" tone="muted" size={13} />
                  <Text class="text-[12px] text-foreground">
                    {t("ai.workbench.attachmentPick")}
                  </Text>
                </Button>
              </If>
              <View class="gap-1.5">
                <Text class="text-[11px] text-muted-foreground px-0.5">
                  {t("ai.workbench.attachmentPasteLabel")}
                </Text>
                <View class="flex-row items-center gap-1.5">
                  <View class="flex-1 min-w-0">
                    <Input
                      testID="ai-attachment-path-input"
                      value={attachmentPathDraft()}
                      placeholder={t("ai.workbench.attachmentPathPlaceholder")}
                      class="h-7 rounded-[6px] border border-input bg-background px-2 text-[11px] text-foreground placeholder:text-muted-foreground"
                      onChange={(e: { value?: string; text?: string }) => {
                        attachmentPathDraft.set(String(e.value ?? e.text ?? ""));
                      }}
                      onSubmit={() => {
                        void handleAddAttachmentPath();
                      }}
                    />
                  </View>
                  <Button
                    testID="ai-attachment-add-btn"
                    class="h-7 px-2.5 rounded-[6px] bg-primary items-center justify-center shrink-0"
                    onPress={() => {
                      void handleAddAttachmentPath();
                    }}
                  >
                    <Text class="text-[11px] text-primary-foreground">
                      {t("ai.workbench.attachmentAdd")}
                    </Text>
                  </Button>
                </View>
              </View>
            </AppPopover>

            <AppPopover
              name="ai-tool-selector"
              open={() => toolPopoverOpen()}
              onOpenChange={(open) => toolPopoverOpen.set(open)}
              placement="top"
              align="start"
              offset={8}
              popupClass="w-[220px] rounded-[10px] border border-border bg-popover shadow-2xl p-2 gap-1"
              trigger={
                <Button
                  testID="ai-tool-popover-btn"
                  disabled={enabledTools().length === 0}
                  class="h-7 px-2.5 rounded-[7px] border border-border/70 bg-background/50 hover:bg-accent flex-row items-center justify-center gap-1.5 disabled:opacity-45"
                >
                  <View class={`w-1.5 h-1.5 rounded-full ${toolDotClass(activeTool())} shrink-0`} />
                  <Text class="text-[11px] text-foreground truncate max-w-[120px]">
                    {enabledTools().length === 0
                      ? t("ai.workbench.noEnabledToolsShort")
                      : providerDisplayName(activeTool())}
                  </Text>
                  <Text class="text-[9px] text-muted-foreground">▾</Text>
                </Button>
              }
            >
              <Text class="text-[11px] font-medium text-foreground px-1">
                {t("ai.workbench.providerLabel")}
              </Text>
              <View testID="ai-tool-list" class="gap-0.5">
                <Each of={enabledTools()} key={(item) => item.provider}>
                  {(item) => {
                    const isSelected = () => activeTool() === item().provider;
                    return (
                      <Button
                        testID={`ai-provider-select-${item().provider}`}
                        class={`w-full h-8 px-2 rounded-[6px] flex-row items-center justify-between gap-2 ${
                          isSelected()
                            ? "bg-primary/15 border border-primary/35"
                            : "hover:bg-accent border border-transparent"
                        }`}
                        onPress={() => {
                          toolPopoverOpen.set(false);
                          requestProviderSelect(item().provider);
                        }}
                      >
                        <View class="flex-row items-center gap-2 min-w-0 flex-1">
                          <View
                            class={`w-1.5 h-1.5 rounded-full ${toolDotClass(item().provider)} shrink-0`}
                          />
                          <Text
                            class={`text-[12px] truncate ${
                              isSelected() ? "font-semibold text-foreground" : "text-foreground"
                            }`}
                          >
                            {providerDisplayName(item().provider)}
                          </Text>
                        </View>
                        <If when={isSelected()}>
                          <Text class="text-[11px] text-primary shrink-0">✓</Text>
                        </If>
                      </Button>
                    );
                  }}
                </Each>
              </View>
              <View class="h-px bg-border/70 mt-0.5" />
              <Button
                testID="ai-tool-manage-btn"
                class="w-full h-7 px-2 rounded-[6px] flex-row items-center justify-start gap-1.5 hover:bg-accent"
                onPress={() => {
                  toolPopoverOpen.set(false);
                  replaceRoute("settings", { tab: "ai" });
                }}
              >
                <ActionIcon name="settings" tone="muted" size={12} />
                <Text class="text-[11px] text-muted-foreground">
                  {t("ai.workbench.manageTools")}
                </Text>
              </Button>
            </AppPopover>

            <AppPopover
              name="ai-model-selector"
              open={() => modelPopoverOpen()}
              onOpenChange={(open) => {
                if (!open) modelSearch.set("");
                modelPopoverOpen.set(open);
              }}
              placement="top"
              align="start"
              offset={8}
              popupClass="w-[296px] rounded-[10px] border border-border bg-popover shadow-2xl p-2.5 gap-2"
              trigger={
                <Button
                  testID="ai-model-popover-btn"
                  disabled={!currentModelSwitchAllowed() || enabledTools().length === 0}
                  class="h-7 px-2.5 rounded-[7px] border border-border/70 bg-background/50 hover:bg-accent flex-row items-center justify-center gap-1.5 disabled:opacity-45"
                >
                  <Text class="text-[11px] text-foreground truncate max-w-[164px]">
                    {currentModelLabel()}
                  </Text>
                  <Text class="text-[9px] text-muted-foreground">▾</Text>
                </Button>
              }
            >
              <Text class="text-[11px] font-medium text-foreground">
                {t("ai.workbench.modelLabel")}
              </Text>

              <If when={currentAvailableModels().length === 0}>
                <Text class="text-[11px] text-muted-foreground px-1 py-1.5">
                  {t("ai.workbench.modelEmpty")}
                </Text>
              </If>

              <If when={currentAvailableModels().length > 0}>
                <If when={currentAvailableModels().length >= 6}>
                  <Input
                    testID="ai-model-search-input"
                    value={modelSearch()}
                    placeholder={t("ai.workbench.modelSearchPlaceholder")}
                    class="h-7 rounded-[6px] border border-input bg-background px-2 text-[11px] text-foreground placeholder:text-muted-foreground"
                    onChange={(e: { value?: string; text?: string }) => {
                      modelSearch.set(String(e.value ?? e.text ?? ""));
                    }}
                  />
                </If>
                <Scroll
                  smoothWheel
                  wheelLineHeight={scrollWheelLineHeight(COMPACT_WHEEL_LINE_HEIGHT_PX)}
                  class="max-h-[200px]"
                >
                  <View testID="ai-model-list" class="gap-0.5">
                    <If when={filteredModels().length === 0}>
                      <Text class="text-[11px] text-muted-foreground px-2 py-2">
                        {t("ai.workbench.modelNoMatches")}
                      </Text>
                    </If>
                    <Each of={filteredModels()} key={(opt) => opt.id}>
                      {(opt) => {
                        const isSelected = () => currentModelValue() === opt().id;
                        return (
                          <Button
                            testID={`ai-model-option-${opt().id}`}
                            class={`w-full h-8 px-2 rounded-[6px] flex-row items-center justify-between gap-2 ${
                              isSelected()
                                ? "bg-primary/15 border border-primary/35"
                                : "hover:bg-accent border border-transparent"
                            }`}
                            onPress={() => {
                              void handleApplyModel(opt().id);
                            }}
                          >
                            <View class="flex-1 min-w-0 items-start">
                              <Text
                                class={`text-[11px] truncate ${
                                  isSelected() ? "font-semibold text-foreground" : "text-foreground"
                                }`}
                              >
                                {opt().label || opt().id}
                              </Text>
                              <If when={Boolean(opt().label) && opt().label !== opt().id}>
                                <Text class="text-[9px] text-muted-foreground truncate">
                                  {opt().id}
                                </Text>
                              </If>
                            </View>
                            <If when={isSelected()}>
                              <Text class="text-[11px] text-primary shrink-0">✓</Text>
                            </If>
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                </Scroll>
              </If>
            </AppPopover>

            <If when={currentThinkingOptions().length > 0 && enabledTools().length > 0}>
              <AppPopover
                name="ai-thinking-selector"
                open={() => thinkingPopoverOpen()}
                onOpenChange={(open) => thinkingPopoverOpen.set(open)}
                placement="top"
                align="start"
                offset={8}
                popupClass="w-[200px] rounded-[10px] border border-border bg-popover shadow-2xl p-2 gap-0.5"
                trigger={
                  <Button
                    testID="ai-thinking-popover-btn"
                    disabled={!activeToolEnabled()}
                    class="h-7 px-2.5 rounded-[7px] border border-border/70 bg-background/50 hover:bg-accent flex-row items-center justify-center gap-1.5 disabled:opacity-45"
                  >
                    <Text class="text-[11px] text-foreground truncate max-w-[110px]">
                      {t("ai.workbench.thinkingPill", { level: currentThinkingLabel() })}
                    </Text>
                    <Text class="text-[9px] text-muted-foreground">▾</Text>
                  </Button>
                }
              >
                <Text class="text-[11px] font-medium text-foreground px-1 pb-0.5">
                  {t("ai.workbench.thinkingLevelLabel")}
                </Text>
                <Button
                  testID="ai-thinking-option-default"
                  class={`w-full h-8 px-2 rounded-[6px] flex-row items-center justify-between gap-2 ${
                    currentThinkingValue() === null
                      ? "bg-primary/15 border border-primary/35"
                      : "hover:bg-accent border border-transparent"
                  }`}
                  onPress={() => {
                    void handleSelectThinking(null);
                  }}
                >
                  <Text
                    class={`text-[12px] ${
                      currentThinkingValue() === null
                        ? "font-semibold text-foreground"
                        : "text-foreground"
                    }`}
                  >
                    {t("ai.workbench.thinkingDefault")}
                  </Text>
                  <If when={currentThinkingValue() === null}>
                    <Text class="text-[11px] text-primary shrink-0">✓</Text>
                  </If>
                </Button>
                <Each of={currentThinkingOptions()} key={(opt) => opt.id}>
                  {(opt) => {
                    const isSelected = () => currentThinkingValue() === opt().id;
                    return (
                      <Button
                        testID={`ai-thinking-option-${opt().id}`}
                        class={`w-full h-8 px-2 rounded-[6px] flex-row items-center justify-between gap-2 ${
                          isSelected()
                            ? "bg-primary/15 border border-primary/35"
                            : "hover:bg-accent border border-transparent"
                        }`}
                        onPress={() => {
                          void handleSelectThinking(opt().id);
                        }}
                      >
                        <Text
                          class={`text-[12px] truncate ${
                            isSelected() ? "font-semibold text-foreground" : "text-foreground"
                          }`}
                        >
                          {opt().label || opt().id}
                        </Text>
                        <If when={isSelected()}>
                          <Text class="text-[11px] text-primary shrink-0">✓</Text>
                        </If>
                      </Button>
                    );
                  }}
                </Each>
              </AppPopover>
            </If>

            <If when={hasContextUsage() && contextPillLabel().length > 0}>
              <AppPopover
                name="ai-context-meter"
                open={() => contextPopoverOpen()}
                onOpenChange={(open) => contextPopoverOpen.set(open)}
                placement="top"
                align="start"
                offset={8}
                popupClass="w-[240px] rounded-[10px] border border-border bg-popover shadow-2xl p-3 gap-2"
                trigger={
                  <Button
                    testID="ai-context-meter"
                    accessibilityLabel={t("ai.workbench.contextWindowTitle")}
                    class="h-7 px-2 rounded-[7px] border border-border/70 bg-background/50 hover:bg-accent flex-row items-center justify-center gap-1.5"
                  >
                    <If when={usagePct() !== null}>
                      <Progress
                        value={usagePct() ?? 0}
                        accessibilityLabel={t("ai.workbench.contextWindowTitle")}
                        class="w-8"
                        trackClass="w-8 h-1.5 rounded-full bg-muted overflow-hidden"
                        indicatorClass={`h-full rounded-full ${usageBarClass()}`}
                      />
                    </If>
                    <Text class={`text-[10px] tabular-nums ${usageToneClass()}`}>
                      {contextPillLabel()}
                    </Text>
                  </Button>
                }
              >
                <View testID="ai-context-details" class="gap-2">
                  <View class="flex-row items-center justify-between gap-2">
                    <Text class="text-[12px] font-semibold text-foreground">
                      {t("ai.workbench.contextWindowTitle")}
                    </Text>
                    <If when={usagePct() !== null}>
                      <Text class={`text-[11px] font-medium tabular-nums ${usageToneClass()}`}>
                        {t("ai.workbench.contextUsedPercent", { percent: usagePct() ?? 0 })}
                      </Text>
                    </If>
                  </View>

                  <If when={usagePct() !== null}>
                    <Progress
                      value={usagePct() ?? 0}
                      accessibilityLabel={t("ai.workbench.contextWindowTitle")}
                      class="w-full"
                      trackClass="w-full h-1.5 rounded-full bg-muted overflow-hidden"
                      indicatorClass={`h-full rounded-full ${usageBarClass()}`}
                    />
                  </If>

                  <If
                    when={
                      currentContextUsage()?.used_tokens !== null &&
                      currentContextUsage()?.used_tokens !== undefined
                    }
                  >
                    <Text class="text-[11px] text-foreground tabular-nums">
                      {currentContextUsage()?.context_window
                        ? t("ai.workbench.contextTokensPair", {
                            used: formatCompactTokens(currentContextUsage()?.used_tokens ?? 0),
                            max: formatCompactTokens(currentContextUsage()?.context_window ?? 0),
                          })
                        : t("ai.workbench.contextTokensOnly", {
                            used: formatCompactTokens(currentContextUsage()?.used_tokens ?? 0),
                          })}
                    </Text>
                  </If>

                  <If
                    when={
                      (currentContextUsage()?.input_tokens !== null &&
                        currentContextUsage()?.input_tokens !== undefined) ||
                      (currentContextUsage()?.output_tokens !== null &&
                        currentContextUsage()?.output_tokens !== undefined)
                    }
                  >
                    <View class="flex-row items-center justify-between gap-2 pt-0.5 border-t border-border/60">
                      <If
                        when={
                          currentContextUsage()?.input_tokens !== null &&
                          currentContextUsage()?.input_tokens !== undefined
                        }
                      >
                        <Text class="text-[10px] text-muted-foreground tabular-nums">
                          {t("ai.workbench.contextInputTokens")}:{" "}
                          {formatCompactTokens(currentContextUsage()?.input_tokens ?? 0)}
                        </Text>
                      </If>
                      <If
                        when={
                          currentContextUsage()?.output_tokens !== null &&
                          currentContextUsage()?.output_tokens !== undefined
                        }
                      >
                        <Text class="text-[10px] text-muted-foreground tabular-nums">
                          {t("ai.workbench.contextOutputTokens")}:{" "}
                          {formatCompactTokens(currentContextUsage()?.output_tokens ?? 0)}
                        </Text>
                      </If>
                    </View>
                  </If>

                  <If
                    when={
                      currentContextUsage()?.cost_usd !== null &&
                      currentContextUsage()?.cost_usd !== undefined
                    }
                  >
                    <View class="flex-row items-center justify-between pt-0.5 border-t border-border/60">
                      <Text class="text-[10px] text-muted-foreground">
                        {t("ai.workbench.contextCost")}
                      </Text>
                      <Text class="text-[11px] text-foreground tabular-nums">
                        {formatCostUsd(currentContextUsage()?.cost_usd ?? 0)}
                      </Text>
                    </View>
                  </If>
                </View>
              </AppPopover>
            </If>
          </View>

          <View class="flex-row items-center gap-2">
            <If when={showSubmitHint()}>
              <Text class="text-[10px] text-muted-foreground">{t("ai.workbench.submitHint")}</Text>
            </If>
            <If when={activeGenerating() && !canSend()}>
              <Button
                testID="ai-stop-btn"
                class="h-8 px-3.5 rounded-[6px] bg-destructive items-center justify-center"
                onPress={() => {
                  void stopActiveGeneration();
                }}
              >
                <Text class="text-[12px] font-medium text-destructive-foreground">
                  {t("ai.workbench.stop")}
                </Text>
              </Button>
            </If>
            <If when={activeGenerating() && canSend()}>
              <Button
                testID="ai-stop-btn"
                class="h-8 px-2.5 rounded-[6px] bg-destructive items-center justify-center"
                onPress={() => {
                  void stopActiveGeneration();
                }}
              >
                <Text class="text-[12px] font-medium text-destructive-foreground">
                  {t("ai.workbench.stop")}
                </Text>
              </Button>
              <Button
                testID="ai-send-btn"
                class="h-8 px-3.5 rounded-[6px] bg-primary items-center justify-center"
                onPress={() => {
                  void handleSend();
                }}
              >
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("ai.workbench.send")}
                </Text>
              </Button>
            </If>
            <If when={!activeGenerating()}>
              <Button
                testID="ai-send-btn"
                disabled={!canSend()}
                class="h-8 px-3.5 rounded-[6px] bg-primary items-center justify-center disabled:opacity-45"
                onPress={() => {
                  void handleSend();
                }}
              >
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("ai.workbench.send")}
                </Text>
              </Button>
            </If>
          </View>
        </View>
      </View>
    </View>
  );
}

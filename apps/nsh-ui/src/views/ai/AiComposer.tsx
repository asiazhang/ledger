import { effect, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { FileDialog, isAvailable as isDesktopAvailable } from "nsh/desktop";
import { ActionIcon } from "../../components/ActionIcon";
import { AppPopover } from "../../components/AppPopover";
import { vt as t } from "../viewText";
import {
  activeSessionId,
  applySessionModel,
  availableModelsBySession,
  composerAttachments,
  contextUsageBySession,
  currentSession,
  isSessionGenerating,
  pendingApprovalsForActiveSession,
  removeComposerAttachment,
  sendComposerMessage,
  stageComposerAttachment,
  stopActiveGeneration,
  supportsModelSwitchBySession,
  updateSessionApprovalMode,
} from "./agentStore";
import {
  contextUsagePercent,
  fileUriToLocalPath,
  filterModelOptions,
  formatCompactTokens,
  formatCostUsd,
  resolveModelDisplayLabel,
} from "./aiTimeline";
import { formatAttachmentSize, remainingSeconds } from "./aiTypes";

export interface AiComposerProps {
  composerText: () => string;
  onComposerTextChange: (text: string) => void;
  nowMs: () => number;
  nearBottom: () => boolean;
  onJumpToApprovals: () => void;
}

export function AiComposer(props: AiComposerProps) {
  const attachMenuOpen = signal(false);
  const modelPopoverOpen = signal(false);
  const contextPopoverOpen = signal(false);
  const attachmentPathDraft = signal("");
  const modelDraft = signal("");
  const modelSearch = signal("");
  const draggingOver = signal(false);

  effect(() => {
    const session = currentSession();
    queueMicrotask(() => {
      modelDraft.set(session?.model ?? "");
    });
  });

  const activeGenerating = () => {
    const id = activeSessionId();
    return id ? isSessionGenerating(id) : false;
  };

  const currentModelSwitchAllowed = () => {
    const id = activeSessionId();
    if (!id) return false;
    return supportsModelSwitchBySession()[id] !== false;
  };

  const currentApprovalMode = () => currentSession()?.approval_mode ?? "ask";
  const currentAvailableModels = () => {
    const id = activeSessionId();
    return id ? (availableModelsBySession()[id] ?? []) : [];
  };
  const filteredModels = () => filterModelOptions(currentAvailableModels(), modelSearch());
  const currentModelLabel = () => {
    const label = resolveModelDisplayLabel(currentSession()?.model, currentAvailableModels());
    return label ?? t("ai.workbench.modelDefault");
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

  const canSend = () => props.composerText().trim().length > 0 || composerAttachments().length > 0;

  const pendingList = () => pendingApprovalsForActiveSession();
  const minPendingSecs = () => {
    const items = pendingList();
    if (items.length === 0) return 0;
    return Math.min(
      ...items.map((item) =>
        remainingSeconds(item.receivedAtMs, item.request.timeoutMs, props.nowMs()),
      ),
    );
  };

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

  const handleApplyModel = async (targetModel: string = modelDraft()) => {
    const ok = await applySessionModel(targetModel);
    if (ok) {
      modelSearch.set("");
      modelPopoverOpen.set(false);
    }
  };

  return (
    <View class="w-full max-w-[780px] self-center px-3 gap-2">
      <If when={pendingList().length > 0 && !props.nearBottom()}>
        <View
          testID="ai-pending-approval-dock"
          class="rounded-[10px] border border-warning/50 bg-warning/10 px-3 py-2 flex-row items-center justify-between gap-2"
        >
          <View class="flex-row items-center gap-2 min-w-0 flex-1">
            <View class="w-2 h-2 rounded-full bg-warning shrink-0" />
            <Text class="text-[12px] font-medium text-warning truncate tabular-nums">
              {t("ai.workbench.pendingDockHint", {
                count: pendingList().length,
                seconds: minPendingSecs(),
              })}
            </Text>
          </View>
          <Button
            testID="ai-pending-approval-jump"
            class="h-7 px-2.5 rounded-[6px] bg-warning items-center justify-center shrink-0"
            onPress={props.onJumpToApprovals}
          >
            <Text class="text-[11px] font-medium text-background">
              {t("ai.workbench.jumpToApproval")}
            </Text>
          </Button>
        </View>
      </If>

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
          class="min-h-[44px] max-h-[160px] rounded-[8px] bg-transparent px-1.5 py-1 text-[13px] leading-[1.5] text-foreground"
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
                      class="h-7 rounded-[6px] border border-input bg-background px-2 text-[11px] text-foreground"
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
                  disabled={!currentSession() || !currentModelSwitchAllowed()}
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

              <If when={currentAvailableModels().length > 0}>
                <If when={currentAvailableModels().length >= 6}>
                  <Input
                    testID="ai-model-search-input"
                    value={modelSearch()}
                    placeholder={t("ai.workbench.modelSearchPlaceholder")}
                    class="h-7 rounded-[6px] border border-input bg-background px-2 text-[11px] text-foreground"
                    onChange={(e: { value?: string; text?: string }) => {
                      modelSearch.set(String(e.value ?? e.text ?? ""));
                    }}
                  />
                </If>
                <Scroll class="max-h-[200px]">
                  <View testID="ai-model-list" class="gap-0.5">
                    <If when={filteredModels().length === 0}>
                      <Text class="text-[11px] text-muted-foreground px-2 py-2">
                        {t("ai.workbench.modelNoMatches")}
                      </Text>
                    </If>
                    <Each of={filteredModels()} key={(opt) => opt.id}>
                      {(opt) => {
                        const isSelected = () => currentSession()?.model === opt().id;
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
                <View class="h-px bg-border/70" />
              </If>

              <View class="gap-1">
                <If when={currentAvailableModels().length > 0}>
                  <Text class="text-[10px] text-muted-foreground">
                    {t("ai.workbench.modelCustomLabel")}
                  </Text>
                </If>
                <View class="flex-row items-center gap-1.5">
                  <View class="flex-1 min-w-0">
                    <Input
                      testID="ai-model-input"
                      value={modelDraft()}
                      placeholder={t("ai.workbench.modelPlaceholder")}
                      class="h-7 rounded-[6px] border border-input bg-background px-2 text-[11px] text-foreground"
                      onChange={(e: { value?: string; text?: string }) => {
                        modelDraft.set(String(e.value ?? e.text ?? ""));
                      }}
                      onSubmit={() => {
                        void handleApplyModel();
                      }}
                    />
                  </View>
                  <Button
                    testID="ai-model-apply-btn"
                    disabled={!currentSession() || !currentModelSwitchAllowed()}
                    class="h-7 px-2.5 rounded-[6px] bg-primary items-center justify-center disabled:opacity-45 shrink-0"
                    onPress={() => {
                      void handleApplyModel();
                    }}
                  >
                    <Text class="text-[11px] text-primary-foreground">
                      {t("ai.workbench.modelApply")}
                    </Text>
                  </Button>
                </View>
              </View>
            </AppPopover>

            <Button
              testID="ai-approval-mode-toggle"
              disabled={!currentSession()}
              class={`h-7 px-2.5 rounded-[7px] border items-center justify-center disabled:opacity-45 ${
                currentApprovalMode() === "auto_allow_session"
                  ? "border-warning/60 bg-warning/15"
                  : "border-border/70 bg-background/50 hover:bg-accent"
              }`}
              onPress={() => {
                const next = currentApprovalMode() === "ask" ? "auto_allow_session" : "ask";
                void updateSessionApprovalMode(next);
              }}
            >
              <Text class="text-[11px] text-foreground">
                {currentApprovalMode() === "auto_allow_session"
                  ? t("ai.workbench.approvalModeAuto")
                  : t("ai.workbench.approvalModeAsk")}
              </Text>
            </Button>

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
                      <View class="w-8 h-1.5 rounded-full bg-muted overflow-hidden">
                        <View
                          class={`h-full rounded-full ${usageBarClass()}`}
                          style={{ width: `${usagePct() ?? 0}%` }}
                        />
                      </View>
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
                    <View class="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                      <View
                        class={`h-full rounded-full ${usageBarClass()}`}
                        style={{ width: `${usagePct() ?? 0}%` }}
                      />
                    </View>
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
            <Text class="text-[10px] text-muted-foreground">{t("ai.workbench.submitHint")}</Text>
            <If when={activeGenerating() && !canSend()}>
              <Button
                testID="ai-stop-btn"
                class="h-8 px-3.5 rounded-[8px] bg-destructive items-center justify-center"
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
                class="h-8 px-2.5 rounded-[8px] bg-destructive items-center justify-center"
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
                class="h-8 px-3.5 rounded-[8px] bg-primary items-center justify-center"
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
                class="h-8 px-3.5 rounded-[8px] bg-primary items-center justify-center disabled:opacity-45"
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

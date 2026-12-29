import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { FileDialog, isAvailable as isDesktopAvailable } from "nsh/desktop";
import { AppDialog } from "../../components/AppDialog";
import { modalCardClass, modalCardStyle } from "../../state/responsive";
import type { AgentProvider, AgentSessionRecord } from "../../types";
import { vt as t } from "../viewText";
import {
  activeSessionId,
  apiStatus,
  applySessionModel,
  approvalsForSession,
  attachAgentEventListener,
  composerAttachments,
  createAgentSession,
  currentSession,
  currentTimeline,
  deleteAgentSession,
  isSessionActive,
  isSessionGenerating,
  loadApiStatus,
  loadExternalAccessState,
  markExpiredApprovals,
  orderedProviderStatuses,
  pendingApprovalCountForSession,
  probeAllProviders,
  providerStatusFor,
  providerSwitchPrompt,
  refreshSessions,
  removeComposerAttachment,
  renameAgentSession,
  requestProviderSelect,
  selectedProvider,
  selectOrResumeSession,
  sendComposerMessage,
  sessions,
  stageComposerAttachment,
  stopActiveGeneration,
  supportsModelSwitchBySession,
  updateSessionApprovalMode,
} from "./agentStore";
import {
  formatAttachmentSize,
  providerDisplayName,
  type AiTimelineItem,
  type ThinkingItem,
  type ToolItem,
} from "./aiTypes";
import { PermissionRequestCard, WriteApprovalCard } from "./ApprovalCards";
import { ExternalAccessModal } from "./ExternalAccessModal";

function ThinkingBlock(props: { item: () => ThinkingItem }) {
  const open = signal(false);
  return (
    <View
      testID={`ai-thinking-${props.item().id}`}
      class="rounded-[8px] border border-border/70 bg-muted/40 px-3 py-2 gap-1.5"
    >
      <Button
        class="h-6 self-start px-1.5 rounded-[4px] items-center justify-center hover:bg-accent"
        onPress={() => open.set(!open())}
      >
        <Text class="text-[11px] text-muted-foreground">
          {t("ai.workbench.thinking")} {open() ? "▲" : "▼"}
        </Text>
      </Button>
      <If when={open()}>
        <Text class="text-[12px] text-muted-foreground">{props.item().text}</Text>
      </If>
    </View>
  );
}

function ToolCallCard(props: { item: () => ToolItem }) {
  const open = signal(false);
  return (
    <View
      testID={`ai-tool-card-${props.item().callId}`}
      class={`rounded-[8px] border p-2.5 gap-1.5 ${
        props.item().isError
          ? "border-destructive/50 bg-destructive/10"
          : "border-border bg-card/80"
      }`}
    >
      <View class="flex-row items-center justify-between gap-2">
        <View class="flex-row items-center gap-2 min-w-0">
          <Text class="text-[11px] font-semibold text-foreground">
            {props.item().isError ? t("ai.workbench.toolError") : t("ai.workbench.toolCall")}
          </Text>
          <Text class="text-[12px] text-muted-foreground truncate">{props.item().toolName}</Text>
        </View>
        <Button
          testID={`ai-tool-toggle-${props.item().callId}`}
          class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
          onPress={() => open.set(!open())}
        >
          <Text class="text-[11px] text-muted-foreground">
            {open() ? t("ai.workbench.collapse") : t("ai.workbench.expand")}
          </Text>
        </Button>
      </View>
      <If when={open()}>
        <View class="gap-1.5 pt-1">
          <If when={props.item().argumentsText.length > 0}>
            <View class="rounded-[6px] border border-border bg-background/70 p-2">
              <Text class="text-[11px] text-foreground">{props.item().argumentsText}</Text>
            </View>
          </If>
          <If when={props.item().outputText !== null}>
            <View class="rounded-[6px] border border-border bg-background/70 p-2 gap-0.5">
              <Text class="text-[10px] text-muted-foreground">{t("ai.workbench.toolResult")}</Text>
              <Text class="text-[11px] text-foreground">{props.item().outputText ?? ""}</Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

function TimelineEntry(props: { sessionId: string; item: () => AiTimelineItem }) {
  return (
    <View>
      {() => {
        const entry = props.item();
        if (entry.kind === "user") {
          return (
            <View
              testID={`ai-msg-user-${entry.id}`}
              class="self-end max-w-[82%] rounded-[12px] bg-primary/15 border border-primary/25 px-3.5 py-2.5 gap-1.5"
            >
              <Text class="text-[11px] font-medium text-primary">{t("ai.workbench.you")}</Text>
              <If when={entry.text.length > 0}>
                <Text class="text-[13px] leading-[1.5] text-foreground">{entry.text}</Text>
              </If>
              <If when={entry.attachments.length > 0}>
                <View class="flex-row flex-wrap gap-1.5">
                  <Each of={entry.attachments} key={(a) => a.id}>
                    {(att) => (
                      <View class="rounded-[5px] border border-border bg-card px-2 py-0.5">
                        <Text class="text-[11px] text-muted-foreground">{att().file_name}</Text>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          );
        }
        if (entry.kind === "thinking") {
          return <ThinkingBlock item={() => entry} />;
        }
        if (entry.kind === "assistant") {
          return (
            <View
              testID={`ai-msg-assistant-${entry.id}`}
              class="rounded-[12px] border border-border bg-card px-3.5 py-2.5 gap-1"
            >
              <Text class="text-[11px] font-medium text-muted-foreground">
                {t("ai.workbench.assistant")}
              </Text>
              <Text class="text-[13px] leading-[1.5] text-foreground">{entry.text}</Text>
            </View>
          );
        }
        if (entry.kind === "tool") {
          return <ToolCallCard item={() => entry} />;
        }
        if (entry.kind === "permission") {
          return <PermissionRequestCard sessionId={props.sessionId} item={() => entry} />;
        }
        if (entry.kind === "error") {
          return (
            <View class="rounded-[8px] border border-destructive/50 bg-destructive/10 px-3 py-2 gap-1">
              <View class="flex-row items-center gap-2">
                <Text class="text-[11px] font-semibold text-destructive">
                  {t("ai.workbench.errorLabel")}
                </Text>
                <Text class="text-[10px] text-muted-foreground">
                  {entry.recoverable
                    ? t("ai.workbench.errorRecoverable")
                    : t("ai.workbench.errorFatal")}
                </Text>
              </View>
              <Text class="text-[12px] text-destructive">{entry.message}</Text>
            </View>
          );
        }
        return (
          <View class="rounded-[6px] border border-border bg-muted/40 px-2.5 py-1 self-start">
            <Text class="text-[11px] text-muted-foreground">
              {entry.reason === "cancelled"
                ? t("ai.workbench.doneCancelled")
                : t("ai.workbench.doneFailed")}
            </Text>
          </View>
        );
      }}
    </View>
  );
}

export function AiWorkbenchView() {
  const externalOpen = signal(false);
  const renameTarget = signal<AgentSessionRecord | null>(null);
  const renameDraft = signal("");
  const deleteTarget = signal<AgentSessionRecord | null>(null);
  const modelDraft = signal("");
  const composerText = signal("");
  const attachmentPathDraft = signal("");
  const nowMs = signal(Date.now());

  const detach = attachAgentEventListener();
  let timer: ReturnType<typeof setInterval> | null = null;

  const stopTimer = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  effect(() => {
    const hasPending = approvalsForSession(activeSessionId() ?? "").some(
      (item) => item.status === "pending",
    );
    if (!hasPending) {
      stopTimer();
      return;
    }
    if (timer === null) {
      timer = setInterval(() => {
        const now = Date.now();
        nowMs.set(now);
        markExpiredApprovals(now);
      }, 1000);
    }
  });

  cleanup(() => {
    detach();
    stopTimer();
  });

  void probeAllProviders();
  void refreshSessions();
  void loadApiStatus();
  void loadExternalAccessState();

  effect(() => {
    const session = currentSession();
    queueMicrotask(() => {
      modelDraft.set(session?.model ?? "");
    });
  });

  const apiStatusKind = (): "starting" | "running" | "locked" | "failed" => {
    const s = apiStatus();
    if (!s || s.state === "starting") return "starting";
    if (s.state === "failed") return "failed";
    if (s.locked) return "locked";
    return "running";
  };

  const apiStatusClass = () => {
    const k = apiStatusKind();
    if (k === "failed") return "border-destructive/40 bg-destructive/15 text-destructive";
    if (k === "locked") return "border-warning/40 bg-warning/15 text-warning";
    if (k === "running") return "border-success/40 bg-success/15 text-success";
    return "border-info/40 bg-info/15 text-info";
  };

  const providerDotClass = (provider: AgentProvider) => {
    const st = providerStatusFor(provider);
    if (!st || st.availability === "missing") return "bg-destructive";
    if (st.availability === "not_logged_in") return "bg-warning";
    if (st.source === "custom") return "bg-info";
    return "bg-success";
  };

  const activeGenerating = () => {
    const id = activeSessionId();
    return id ? isSessionGenerating(id) : false;
  };

  const activeApprovals = () => {
    const id = activeSessionId();
    return id ? approvalsForSession(id) : [];
  };

  const currentModelSwitchAllowed = () => {
    const id = activeSessionId();
    if (!id) return false;
    const flag = supportsModelSwitchBySession()[id];
    return flag !== false;
  };

  const currentApprovalMode = () => currentSession()?.approval_mode ?? "ask";

  const selectedProviderMissing = () => {
    const st = providerStatusFor(selectedProvider());
    return st !== undefined && st.availability !== "available";
  };

  const handleSend = async () => {
    const text = composerText();
    const ok = await sendComposerMessage(text);
    if (ok) composerText.set("");
  };

  const handleAddAttachmentPath = async () => {
    const raw = attachmentPathDraft();
    const ok = await stageComposerAttachment(raw);
    if (ok) attachmentPathDraft.set("");
  };

  const handlePickAttachment = async () => {
    if (!isDesktopAvailable) return;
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

  const submitRename = async () => {
    const target = renameTarget();
    if (!target) return;
    const ok = await renameAgentSession(target.id, renameDraft());
    if (ok) renameTarget.set(null);
  };

  const confirmDelete = async () => {
    const target = deleteTarget();
    if (!target) return;
    const ok = await deleteAgentSession(target.id);
    if (ok) deleteTarget.set(null);
  };

  return (
    <View testID="ai-workbench-view" class="flex-1 min-h-0 flex-row gap-3 pb-4">
      <View
        testID="ai-session-rail"
        class="w-[248px] shrink-0 rounded-[12px] border border-border bg-card p-3 gap-2.5"
      >
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[14px] font-semibold text-foreground">
            {t("ai.workbench.sessionsTitle")}
          </Text>
          <Button
            testID="ai-new-session-btn"
            class="h-7 px-2.5 rounded-[6px] bg-primary items-center justify-center"
            onPress={() => {
              void createAgentSession(selectedProvider());
            }}
          >
            <Text class="text-[11px] font-medium text-primary-foreground">
              {t("ai.workbench.newSession")}
            </Text>
          </Button>
        </View>

        <Scroll class="flex-1 min-h-0">
          <View class="gap-1.5">
            <If when={sessions().length === 0}>
              <Text testID="ai-sessions-empty" class="text-[12px] text-muted-foreground p-2">
                {t("ai.workbench.noSessions")}
              </Text>
            </If>

            <Each of={sessions()} key={(s) => s.id}>
              {(session) => {
                const isSelected = () => activeSessionId() === session().id;
                const isRunning = () =>
                  isSessionActive(session().id) || isSessionGenerating(session().id);
                const pendingCount = () => pendingApprovalCountForSession(session().id);
                return (
                  <View
                    testID={`ai-session-row-${session().id}`}
                    class={`rounded-[8px] border p-2 gap-1.5 ${
                      isSelected()
                        ? "border-primary/50 bg-primary/10"
                        : "border-border bg-background/50 hover:bg-accent/60"
                    }`}
                  >
                    <Button
                      testID={`ai-session-select-${session().id}`}
                      class="w-full items-start justify-start gap-1"
                      onPress={() => {
                        void selectOrResumeSession(session().id);
                      }}
                    >
                      <View class="w-full flex-row items-center justify-between gap-1.5">
                        <Text class="text-[12px] font-medium text-foreground truncate flex-1">
                          {session().title}
                        </Text>
                        <If when={isRunning()}>
                          <View
                            testID={`ai-session-running-${session().id}`}
                            class="w-2 h-2 rounded-full bg-success shrink-0"
                          />
                        </If>
                      </View>
                      <View class="w-full flex-row items-center gap-1.5">
                        <Text class="text-[10px] text-muted-foreground">
                          {providerDisplayName(session().provider)}
                        </Text>
                        <If when={pendingCount() > 0}>
                          <View
                            testID={`ai-session-pending-${session().id}`}
                            class="rounded-[4px] bg-warning/20 px-1.5 py-0.5"
                          >
                            <Text class="text-[10px] text-warning">
                              {t("ai.workbench.pendingApprovals", { count: pendingCount() })}
                            </Text>
                          </View>
                        </If>
                      </View>
                    </Button>

                    <View class="flex-row items-center justify-end gap-1">
                      <Button
                        testID={`ai-session-rename-${session().id}`}
                        class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center hover:bg-accent"
                        onPress={() => {
                          renameDraft.set(session().title);
                          renameTarget.set(session());
                        }}
                      >
                        <Text class="text-[10px] text-muted-foreground">
                          {t("ai.workbench.rename")}
                        </Text>
                      </Button>
                      <Button
                        testID={`ai-session-delete-${session().id}`}
                        class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center hover:bg-destructive/15"
                        onPress={() => {
                          deleteTarget.set(session());
                        }}
                      >
                        <Text class="text-[10px] text-destructive">{t("ai.workbench.delete")}</Text>
                      </Button>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        </Scroll>
      </View>

      <View class="flex-1 min-w-0 min-h-0 gap-2.5">
        <View
          testID="ai-toolbar"
          class="rounded-[12px] border border-border bg-card px-3 py-2.5 flex-row flex-wrap items-center justify-between gap-2"
        >
          <View class="flex-row flex-wrap items-center gap-1.5">
            <Each of={orderedProviderStatuses()} key={(p) => p.provider}>
              {(item) => {
                const isActive = () => selectedProvider() === item().provider;
                return (
                  <Button
                    testID={`ai-provider-select-${item().provider}`}
                    class={`h-7 px-2.5 rounded-[6px] border flex-row items-center justify-center gap-1.5 ${
                      isActive()
                        ? "border-primary bg-primary/15"
                        : "border-border bg-background/60 hover:bg-accent"
                    }`}
                    onPress={() => requestProviderSelect(item().provider)}
                  >
                    <View
                      class={`w-2 h-2 rounded-full ${providerDotClass(item().provider)} shrink-0`}
                    />
                    <Text class="text-[12px] text-foreground">
                      {providerDisplayName(item().provider)}
                    </Text>
                  </Button>
                );
              }}
            </Each>
          </View>

          <View class="flex-row flex-wrap items-center gap-2">
            <View class="flex-row items-center gap-1">
              <View class="w-[132px]">
                <Input
                  testID="ai-model-input"
                  value={modelDraft()}
                  placeholder={t("ai.workbench.modelPlaceholder")}
                  class="h-7 rounded-[6px] border border-input bg-background px-2 text-[11px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    modelDraft.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </View>
              <Button
                testID="ai-model-apply-btn"
                disabled={!currentSession() || !currentModelSwitchAllowed()}
                class="h-7 px-2 rounded-[6px] border border-border bg-card items-center justify-center disabled:opacity-45"
                onPress={() => {
                  void applySessionModel(modelDraft());
                }}
              >
                <Text class="text-[11px] text-foreground">{t("ai.workbench.modelApply")}</Text>
              </Button>
            </View>

            <Button
              testID="ai-approval-mode-toggle"
              disabled={!currentSession()}
              class={`h-7 px-2.5 rounded-[6px] border items-center justify-center disabled:opacity-45 ${
                currentApprovalMode() === "auto_allow_session"
                  ? "border-warning/60 bg-warning/15"
                  : "border-border bg-card hover:bg-accent"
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

            <Button
              testID="ai-toolbar-api-status"
              class={`h-7 px-2 rounded-[6px] border items-center justify-center ${apiStatusClass()}`}
              onPress={() => externalOpen.set(true)}
            >
              <Text class="text-[11px]">{t(`ai.apiStatus.${apiStatusKind()}`)}</Text>
            </Button>

            <Button
              testID="ai-external-access-btn"
              class="h-7 px-2.5 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
              onPress={() => externalOpen.set(true)}
            >
              <Text class="text-[11px] text-secondary-foreground">
                {t("ai.workbench.externalAccess")}
              </Text>
            </Button>
          </View>
        </View>

        <If when={providerSwitchPrompt() !== null}>
          <View
            testID="ai-provider-switch-guide"
            class="rounded-[10px] border border-info/50 bg-info/10 px-3 py-2 flex-row flex-wrap items-center justify-between gap-2"
          >
            <View class="flex-1 min-w-0 gap-0.5">
              <Text class="text-[12px] font-semibold text-foreground">
                {t("ai.workbench.providerSwitchTitle")}
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {t("ai.workbench.providerSwitchBody", {
                  current: providerDisplayName(providerSwitchPrompt()?.currentProvider ?? "codex"),
                  target: providerDisplayName(providerSwitchPrompt()?.targetProvider ?? "codex"),
                })}
              </Text>
            </View>
            <View class="flex-row items-center gap-2">
              <Button
                testID="ai-provider-switch-create"
                class="h-7 px-2.5 rounded-[6px] bg-primary items-center justify-center"
                onPress={() => {
                  const target = providerSwitchPrompt()?.targetProvider ?? selectedProvider();
                  void createAgentSession(target);
                }}
              >
                <Text class="text-[11px] text-primary-foreground">
                  {t("ai.workbench.providerSwitchCreate", {
                    target: providerDisplayName(providerSwitchPrompt()?.targetProvider ?? "codex"),
                  })}
                </Text>
              </Button>
              <Button
                testID="ai-provider-switch-cancel"
                class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center"
                onPress={() => providerSwitchPrompt.set(null)}
              >
                <Text class="text-[11px] text-foreground">
                  {t("ai.workbench.providerSwitchCancel")}
                </Text>
              </Button>
            </View>
          </View>
        </If>

        <If when={selectedProviderMissing()}>
          <View
            testID="ai-provider-missing-banner"
            class="rounded-[10px] border border-warning/40 bg-warning/10 px-3 py-2 flex-row items-center justify-between gap-2"
          >
            <Text class="text-[12px] text-warning flex-1">
              {t("ai.workbench.providerMissingWarning", {
                provider: providerDisplayName(selectedProvider()),
              })}
            </Text>
            <Button
              class="h-7 px-2.5 rounded-[6px] border border-warning/50 bg-card items-center justify-center"
              onPress={() => externalOpen.set(true)}
            >
              <Text class="text-[11px] text-warning">{t("ai.workbench.externalAccess")}</Text>
            </Button>
          </View>
        </If>

        <View
          testID="ai-message-area"
          class="flex-1 min-h-0 rounded-[12px] border border-border bg-card p-3"
        >
          <Scroll class="flex-1 min-h-0">
            <View class="gap-2.5 pb-2">
              <If when={currentTimeline().length === 0 && activeApprovals().length === 0}>
                <View testID="ai-empty-state" class="items-center justify-center py-12 gap-2">
                  <Text class="text-[16px] font-semibold text-foreground">
                    {t("ai.workbench.emptyTitle")}
                  </Text>
                  <Text class="text-[12px] text-muted-foreground">
                    {t("ai.workbench.emptyHint")}
                  </Text>
                </View>
              </If>

              <Each of={currentTimeline()} key={(item) => item.id}>
                {(item) => <TimelineEntry sessionId={activeSessionId() ?? ""} item={item} />}
              </Each>

              <Each of={activeApprovals()} key={(item) => item.request.approvalId}>
                {(item) => <WriteApprovalCard item={item} nowMs={() => nowMs()} />}
              </Each>
            </View>
          </Scroll>
        </View>

        <View testID="ai-composer" class="rounded-[12px] border border-border bg-card p-3 gap-2">
          <If when={composerAttachments().length > 0}>
            <View testID="ai-attachment-list" class="flex-row flex-wrap gap-1.5">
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

          <View class="flex-row items-center gap-2">
            <View class="flex-1 min-w-0">
              <Input
                testID="ai-attachment-path-input"
                value={attachmentPathDraft()}
                placeholder={t("ai.workbench.attachmentPathPlaceholder")}
                class="h-7 rounded-[6px] border border-input bg-background px-2 text-[11px] text-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  attachmentPathDraft.set(String(e.value ?? e.text ?? ""));
                }}
              />
            </View>
            <Button
              testID="ai-attachment-add-btn"
              class="h-7 px-2.5 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
              onPress={() => {
                void handleAddAttachmentPath();
              }}
            >
              <Text class="text-[11px] text-secondary-foreground">
                {t("ai.workbench.attachmentAdd")}
              </Text>
            </Button>
            <If when={isDesktopAvailable}>
              <Button
                testID="ai-attachment-pick-btn"
                class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center hover:bg-accent"
                onPress={() => {
                  void handlePickAttachment();
                }}
              >
                <Text class="text-[11px] text-foreground">{t("ai.workbench.attachmentPick")}</Text>
              </Button>
            </If>
          </View>

          <View class="flex-row items-end gap-2">
            <View class="flex-1 min-w-0">
              <Input
                testID="ai-composer-input"
                value={composerText()}
                multiline
                placeholder={t("ai.workbench.messagePlaceholder")}
                class="min-h-[60px] rounded-[8px] border border-input bg-background px-3 py-2 text-[13px] text-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  composerText.set(String(e.value ?? e.text ?? ""));
                }}
              />
            </View>
            <View class="gap-1.5">
              <If when={activeGenerating()}>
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
            </View>
          </View>
        </View>
      </View>

      <ExternalAccessModal
        open={() => externalOpen()}
        onOpenChange={(open) => externalOpen.set(open)}
      />

      <AppDialog
        name="ai-session-rename"
        testID="ai-session-rename-modal"
        open={() => renameTarget() !== null}
        onOpenChange={(open) => {
          if (!open) renameTarget.set(null);
        }}
      >
        <View class={`${modalCardClass("w-[360px]")} p-5 gap-4`} style={modalCardStyle(360)}>
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("ai.workbench.renameTitle")}
          </Text>
          <Input
            testID="ai-session-rename-input"
            value={renameDraft()}
            placeholder={t("ai.workbench.renamePlaceholder")}
            class="h-8 rounded-[8px] border border-input bg-background px-2.5 text-[13px] text-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              renameDraft.set(String(e.value ?? e.text ?? ""));
            }}
            onSubmit={() => {
              void submitRename();
            }}
          />
          <View class="flex-row justify-end gap-2">
            <Button
              class="h-8 px-3 rounded-[8px] border border-border bg-secondary items-center justify-center"
              onPress={() => renameTarget.set(null)}
            >
              <Text class="text-[13px] text-secondary-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="ai-session-rename-submit"
              disabled={renameDraft().trim().length === 0}
              class="h-8 px-3 rounded-[8px] bg-primary items-center justify-center disabled:opacity-45"
              onPress={() => {
                void submitRename();
              }}
            >
              <Text class="text-[13px] text-primary-foreground">{t("common.save")}</Text>
            </Button>
          </View>
        </View>
      </AppDialog>

      <AppDialog
        name="ai-session-delete"
        testID="ai-session-delete-modal"
        open={() => deleteTarget() !== null}
        onOpenChange={(open) => {
          if (!open) deleteTarget.set(null);
        }}
      >
        <View class={`${modalCardClass("w-[380px]")} p-5 gap-4`} style={modalCardStyle(380)}>
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("ai.workbench.deleteTitle")}
          </Text>
          <Text class="text-[13px] leading-[1.5] text-muted-foreground">
            {t("ai.workbench.deleteConfirm", { title: deleteTarget()?.title ?? "" })}
          </Text>
          <View class="flex-row justify-end gap-2">
            <Button
              testID="ai-session-delete-cancel"
              class="h-8 px-3 rounded-[8px] border border-border bg-secondary items-center justify-center"
              onPress={() => deleteTarget.set(null)}
            >
              <Text class="text-[13px] text-secondary-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="ai-session-delete-confirm"
              class="h-8 px-3 rounded-[8px] bg-destructive items-center justify-center"
              onPress={() => {
                void confirmDelete();
              }}
            >
              <Text class="text-[13px] font-medium text-destructive-foreground">
                {t("ai.workbench.deleteConfirmPositive")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>
    </View>
  );
}

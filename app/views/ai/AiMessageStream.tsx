import {
  Clipboard,
  cleanup,
  computed,
  effect,
  Scroll,
  signal,
  Text,
  View,
  type ScrollEvent,
  type ScrollRef,
} from "nsh";
import { Button, Collapsible, TextView, type TextViewClasses } from "nsh/base";
import { toastError, toastSuccess } from "../../state/toast";
import { t } from "nsh/i18n";
import {
  activeSessionId,
  approvalsForSession,
  currentSession,
  currentTimeline,
  forkSessionWithSummary,
  historyLoadedBySession,
  historyLoadingBySession,
  isSessionGenerating,
  pendingContextPrefixBySession,
  resumeFailureBySession,
  selectedProvider,
  startFreshSessionFrom,
  turnEndedBySession,
  turnStartedAtBySession,
} from "./agentStore";
import { AiActivitySpinner } from "./AiActivitySpinner";
import {
  buildDisplayBlocks,
  formatActivitySummary,
  formatClockTime,
  formatDurationMs,
  isNearBottom,
  summarizeToolCall,
  type ActivityGroupBlock,
  type DisplayTimelineBlock,
} from "./aiTimeline";
import {
  providerDisplayName,
  type AssistantMessageItem,
  type ThinkingItem,
  type ToolItem,
  type UserMessageItem,
} from "./aiTypes";
import { PermissionRequestCard, WriteApprovalCard } from "./ApprovalCards";

const MARKDOWN_CLASSES: TextViewClasses = {
  root: "text-[14px] leading-[1.6] text-foreground gap-2",
  paragraph: "text-[14px] leading-[1.6] text-foreground",
  heading1: "text-[17px] font-semibold text-foreground mt-2",
  heading2: "text-[15px] font-semibold text-foreground mt-1.5",
  heading3: "text-[14px] font-semibold text-foreground mt-1",
  code: "rounded-[4px] bg-muted/80 px-1 py-0.5 text-[12px] text-foreground",
  codeBlock: "rounded-[8px] border border-border bg-background/80 p-3 text-[12px] text-foreground",
  blockquote: "border-l-2 border-border pl-3 text-muted-foreground",
  table: "rounded-[8px] border border-border overflow-hidden",
};

async function copyText(text: string): Promise<boolean> {
  try {
    const result = await Clipboard.writeText(text);
    if (result === "failed") {
      toastError(t("ai.workbench.copyFailed"));
      return false;
    }
    toastSuccess(t("ai.workbench.copied"));
    return true;
  } catch {
    toastError(t("ai.workbench.copyFailed"));
    return false;
  }
}

function CopyButton(props: { testID?: string; getText: () => string }) {
  const copied = signal(false);
  return (
    <Button
      testID={props.testID}
      class="h-6 px-2 rounded-[5px] items-center justify-center hover:bg-accent"
      onPress={() => {
        void copyText(props.getText()).then((ok) => {
          if (!ok) return;
          copied.set(true);
          setTimeout(() => copied.set(false), 1500);
        });
      }}
    >
      <Text class={`text-[11px] ${copied() ? "text-success" : "text-muted-foreground"}`}>
        {copied() ? t("ai.workbench.copiedShort") : t("ai.workbench.copy")}
      </Text>
    </Button>
  );
}

function ThinkingDetailBlock(props: { item: () => ThinkingItem }) {
  const open = signal(false);
  return (
    <Collapsible
      testID={`ai-thinking-${props.item().id}`}
      open={open()}
      reveal
      class="rounded-[7px] bg-muted/35 px-2.5 py-1.5"
      content={
        <View selectable class="pt-1">
          <Text class="text-[12px] leading-[1.5] text-muted-foreground">{props.item().text}</Text>
        </View>
      }
    >
      <Button
        accessibilityState={{ expanded: open() }}
        class="h-6 self-start px-1 rounded-[4px] flex-row items-center justify-center gap-1.5 hover:bg-accent"
        onPress={() => open.set(!open())}
      >
        <If when={props.item().streaming}>
          <AiActivitySpinner size={10} tone="info" />
        </If>
        <Text class="text-[11px] text-muted-foreground">
          {props.item().streaming
            ? t("ai.workbench.groupThinkingLive")
            : t("ai.workbench.thinking")}{" "}
          {open() ? "▲" : "▼"}
        </Text>
      </Button>
    </Collapsible>
  );
}

function CompactToolRow(props: { item: () => ToolItem }) {
  const open = signal(false);
  const summary = () => summarizeToolCall(props.item().toolName, props.item().argumentsText);
  const statusDotClass = () => {
    if (props.item().isError) return "bg-destructive";
    if (!props.item().finished) return "bg-warning";
    return "bg-success/75";
  };

  return (
    <View testID={`ai-tool-card-${props.item().callId}`} class="gap-1">
      <Button
        testID={`ai-tool-toggle-${props.item().callId}`}
        class={`w-full h-7 px-2.5 rounded-[7px] border flex-row items-center justify-between gap-2 ${
          props.item().isError
            ? "border-destructive/40 bg-destructive/10 hover:bg-destructive/15"
            : "border-border/60 bg-muted/30 hover:bg-accent/60"
        }`}
        onPress={() => open.set(!open())}
      >
        <View class="flex-row items-center gap-2 min-w-0 flex-1">
          <If
            when={!props.item().isError && !props.item().finished}
            else={<View class={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotClass()}`} />}
          >
            <AiActivitySpinner size={11} tone="warning" />
          </If>
          <Text
            class={`text-[11px] font-medium shrink-0 ${
              props.item().isError ? "text-destructive" : "text-foreground"
            }`}
          >
            {props.item().toolName}
          </Text>
          <If when={summary().length > 0}>
            <Text class="text-[11px] text-muted-foreground truncate flex-1">{summary()}</Text>
          </If>
        </View>
        <View class="flex-row items-center gap-1.5 shrink-0">
          <If when={!props.item().finished}>
            <Text class="text-[10px] text-warning">{t("ai.workbench.running")}</Text>
          </If>
          <If when={props.item().isError}>
            <Text class="text-[10px] text-destructive">{t("ai.workbench.toolError")}</Text>
          </If>
          <Text class="text-[10px] text-muted-foreground">
            {open() ? t("ai.workbench.collapse") : t("ai.workbench.expand")}
          </Text>
        </View>
      </Button>

      <If when={open()}>
        <View class="ml-2 pl-3 border-l border-border/80 gap-1.5 py-0.5" selectable>
          <If when={props.item().argumentsText.length > 0}>
            <View class="rounded-[6px] border border-border/70 bg-background/70 p-2 gap-0.5">
              <Text class="text-[10px] text-muted-foreground">{t("ai.workbench.toolInput")}</Text>
              <Text class="text-[11px] leading-[1.45] text-foreground">
                {props.item().argumentsText}
              </Text>
            </View>
          </If>
          <If when={props.item().outputText !== null}>
            <View class="rounded-[6px] border border-border/70 bg-background/70 p-2 gap-0.5">
              <Text class="text-[10px] text-muted-foreground">{t("ai.workbench.toolResult")}</Text>
              <Text class="text-[11px] leading-[1.45] text-foreground">
                {props.item().outputText ?? ""}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

function ActivityGroupView(props: { group: () => ActivityGroupBlock }) {
  const expanded = signal(false);
  const counts = () => props.group().counts;
  const isRunning = () => counts().runningCount > 0 || counts().streamingThinking;
  const hasError = () => counts().errorCount > 0;
  const summaryLabel = () =>
    formatActivitySummary(counts(), (k, p) =>
      (t as (key: string, options?: Record<string, unknown>) => string)(k, p),
    );

  const dotClass = () => {
    if (hasError()) return "bg-destructive";
    if (isRunning()) return "bg-warning";
    return "bg-muted-foreground/60";
  };

  return (
    <View>
      {() => {
        const single = props.group().singleTool;
        if (single) {
          return <CompactToolRow item={() => single} />;
        }
        return (
          <Collapsible
            testID={`ai-activity-group-${props.group().id}`}
            open={expanded()}
            reveal
            content={
              <View class="mt-1.5 ml-2 pl-3 border-l border-border/80 gap-1.5 py-0.5">
                <Each of={props.group().items} key={(item) => item.id}>
                  {(subItem) => (
                    <View>
                      {() => {
                        const cur = subItem();
                        if (cur.kind === "thinking") {
                          return <ThinkingDetailBlock item={() => cur} />;
                        }
                        return <CompactToolRow item={() => cur} />;
                      }}
                    </View>
                  )}
                </Each>
              </View>
            }
          >
            <Button
              testID={`ai-activity-toggle-${props.group().id}`}
              accessibilityState={{ expanded: expanded() }}
              class={`self-start max-w-full h-7 px-2.5 rounded-[7px] flex-row items-center justify-center gap-2 ${
                expanded() ? "bg-muted/50" : "bg-muted/30 hover:bg-accent/60"
              }`}
              onPress={() => expanded.set(!expanded())}
            >
              <If
                when={!hasError() && isRunning()}
                else={<View class={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass()}`} />}
              >
                <AiActivitySpinner size={11} tone="warning" />
              </If>
              <Text
                class={`text-[12px] truncate ${
                  hasError() ? "text-destructive" : "text-muted-foreground"
                }`}
              >
                {summaryLabel()}
              </Text>
              <If when={props.group().activeLabel !== null}>
                <Text class="text-[11px] text-warning truncate">· {props.group().activeLabel}</Text>
              </If>
              <Text class="text-[10px] text-muted-foreground shrink-0">
                {expanded() ? "▲" : "▼"}
              </Text>
            </Button>
          </Collapsible>
        );
      }}
    </View>
  );
}

function UserMessageBlock(props: { item: () => UserMessageItem }) {
  const hovered = signal(false);
  return (
    <View
      testID={`ai-msg-user-${props.item().id}`}
      class="self-end max-w-[82%] items-end gap-1"
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
    >
      <View
        class="rounded-[12px] bg-primary/12 border border-primary/20 px-3.5 py-2.5 gap-1.5"
        selectable
      >
        <If when={props.item().text.length > 0}>
          <Text class="text-[14px] leading-[1.55] text-foreground">{props.item().text}</Text>
        </If>
        <If when={props.item().attachments.length > 0}>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={props.item().attachments} key={(a) => a.id}>
              {(att) => (
                <View class="rounded-[5px] border border-border/70 bg-card/80 px-2 py-0.5">
                  <Text class="text-[11px] text-muted-foreground">{att().file_name}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
      <View
        class={`flex-row items-center gap-1.5 px-1 ${hovered() ? "opacity-100" : "opacity-60"}`}
      >
        <If when={props.item().timestampMs !== undefined}>
          <Text class="text-[10px] text-muted-foreground tabular-nums">
            {formatClockTime(props.item().timestampMs ?? 0)}
          </Text>
        </If>
        <If when={props.item().text.length > 0}>
          <CopyButton
            testID={`ai-copy-user-${props.item().id}`}
            getText={() => props.item().text}
          />
        </If>
      </View>
    </View>
  );
}

function AssistantMessageBlock(props: { item: () => AssistantMessageItem }) {
  const hovered = signal(false);
  return (
    <View
      testID={`ai-msg-assistant-${props.item().id}`}
      class="gap-1 py-0.5"
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
    >
      <TextView
        markdown={props.item().text}
        options={{ streaming: props.item().streaming, preserveLineBreaks: true }}
        selectable
        links="report"
        codeBlockActions={[{ id: "copy", label: t("ai.workbench.copy") }]}
        classes={MARKDOWN_CLASSES}
      />
      <If when={!props.item().streaming && props.item().text.trim().length > 0}>
        <View class={`flex-row items-center gap-1 ${hovered() ? "opacity-100" : "opacity-55"}`}>
          <CopyButton
            testID={`ai-copy-assistant-${props.item().id}`}
            getText={() => props.item().text}
          />
        </View>
      </If>
    </View>
  );
}

function StreamBlock(props: { sessionId: string; block: () => DisplayTimelineBlock }) {
  return (
    <View>
      {() => {
        const entry = props.block();
        if (entry.kind === "user") {
          return <UserMessageBlock item={() => entry} />;
        }
        if (entry.kind === "activity_group") {
          return <ActivityGroupView group={() => entry} />;
        }
        if (entry.kind === "assistant") {
          return <AssistantMessageBlock item={() => entry} />;
        }
        if (entry.kind === "permission") {
          return <PermissionRequestCard sessionId={props.sessionId} item={() => entry} />;
        }
        if (entry.kind === "error") {
          return (
            <View class="rounded-[8px] border border-destructive/45 bg-destructive/10 px-3 py-2 gap-1">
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
              <View selectable>
                <Text class="text-[12px] leading-[1.45] text-destructive">{entry.message}</Text>
              </View>
            </View>
          );
        }
        return (
          <View class="rounded-[6px] border border-border/70 bg-muted/35 px-2.5 py-1 self-start">
            <Text class="text-[11px] text-muted-foreground">
              {entry.reason === "cancelled"
                ? t("ai.workbench.doneCancelled")
                : entry.reason === "interrupted"
                  ? t("ai.workbench.doneInterrupted")
                  : t("ai.workbench.doneFailed")}
            </Text>
          </View>
        );
      }}
    </View>
  );
}

export interface AiMessageStreamProps {
  nowMs: () => number;
  nearBottom: () => boolean;
  onNearBottomChange: (near: boolean) => void;
  onRegisterScrollToBottom: (fn: () => void) => void;
  onQuickPrompt: (prompt: string) => void;
}

const STREAM_SCROLL_COALESCE_MS = 48;

export function AiMessageStream(props: AiMessageStreamProps) {
  let scroller: ScrollRef | null = null;
  let contentHeight = 0;
  let lastSessionId: string | null = null;
  let pendingScrollTimer: number | undefined;

  const clearPendingScroll = () => {
    if (pendingScrollTimer !== undefined) {
      clearTimeout(pendingScrollTimer);
      pendingScrollTimer = undefined;
    }
  };

  const scrollToBottom = (animated = false) => {
    clearPendingScroll();
    if (!scroller) return;
    scroller.scrollTo({ y: Math.max(0, contentHeight), animated });
    props.onNearBottomChange(true);
  };

  const scheduleStreamingScroll = () => {
    if (pendingScrollTimer !== undefined) return;
    pendingScrollTimer = setTimeout(() => {
      pendingScrollTimer = undefined;
      if (props.nearBottom()) {
        scrollToBottom(false);
      }
    }, STREAM_SCROLL_COALESCE_MS);
  };

  cleanup(clearPendingScroll);

  props.onRegisterScrollToBottom(() => scrollToBottom(true));

  const displayBlocks = computed(() => buildDisplayBlocks(currentTimeline()));
  const activeApprovals = () => {
    const id = activeSessionId();
    return id ? approvalsForSession(id) : [];
  };
  const activeGenerating = () => {
    const id = activeSessionId();
    return id ? isSessionGenerating(id) : false;
  };
  const activeStartedAt = () => {
    const id = activeSessionId();
    return id ? (turnStartedAtBySession()[id] ?? null) : null;
  };
  const activeEndedMeta = () => {
    const id = activeSessionId();
    return id ? (turnEndedBySession()[id] ?? null) : null;
  };
  const isHistoryLoading = () => {
    const id = activeSessionId();
    return id ? Boolean(historyLoadingBySession()[id]) : false;
  };
  const isLegacyEmpty = () => {
    const id = activeSessionId();
    const session = currentSession();
    if (!id || !session || !session.native_session_id) return false;
    return (
      Boolean(historyLoadedBySession()[id]) &&
      !isHistoryLoading() &&
      displayBlocks().length === 0 &&
      activeApprovals().length === 0
    );
  };
  const activeResumeFailure = () => {
    const id = activeSessionId();
    return id ? (resumeFailureBySession()[id] ?? null) : null;
  };
  const hasContextSummary = () => {
    const id = activeSessionId();
    return id ? Boolean(pendingContextPrefixBySession()[id]) : false;
  };

  const timelineSignature = () => {
    const items = currentTimeline();
    const last = items[items.length - 1];
    const tailLen = last && "text" in last ? last.text.length : 0;
    const approvals = activeApprovals().length;
    return `${items.length}:${tailLen}:${approvals}:${activeGenerating() ? 1 : 0}`;
  };

  effect(() => {
    const sid = activeSessionId();
    timelineSignature();
    if (sid !== lastSessionId) {
      lastSessionId = sid;
      clearPendingScroll();
      queueMicrotask(() => {
        props.onNearBottomChange(true);
        scrollToBottom(false);
      });
      return;
    }
    if (props.nearBottom()) {
      scheduleStreamingScroll();
    }
  });

  const handleScroll = (e: ScrollEvent) => {
    contentHeight = e.contentSize.height;
    const near = isNearBottom(e.offset.y, e.contentSize.height, e.size.height, 80);
    if (near !== props.nearBottom()) {
      props.onNearBottomChange(near);
    }
  };

  const starters = () => [
    t("ai.workbench.starterRecentTx"),
    t("ai.workbench.starterMonthlySpend"),
    t("ai.workbench.starterImportCsv"),
  ];

  return (
    <View testID="ai-message-area" class="flex-1 min-h-0 relative">
      <Scroll
        ref={(node) => {
          scroller = node;
        }}
        smoothWheel
        scrollEventThrottle={32}
        onScroll={handleScroll}
        class="flex-1 min-h-0"
      >
        <View
          class="w-full max-w-[1200px] self-center px-6 py-4 gap-3.5"
          onLayout={(e) => {
            contentHeight = e.bounds.size.height;
            if (props.nearBottom()) {
              scheduleStreamingScroll();
            }
          }}
        >
          <If when={hasContextSummary()}>
            <View
              testID="ai-context-summary-banner"
              class="rounded-[10px] border border-info/45 bg-info/10 px-3 py-2"
            >
              <Text class="text-[12px] text-foreground">
                {t("ai.workbench.contextSummaryBanner")}
              </Text>
            </View>
          </If>

          <If when={isHistoryLoading() && displayBlocks().length === 0}>
            <View testID="ai-history-loading" class="items-center justify-center py-16 gap-2">
              <AiActivitySpinner size={16} tone="primary" />
              <Text class="text-[12px] text-muted-foreground">
                {t("ai.workbench.historyLoading")}
              </Text>
            </View>
          </If>

          <If when={isLegacyEmpty()}>
            <View testID="ai-legacy-history-empty" class="items-center justify-center py-16 gap-2">
              <Text class="text-[15px] font-semibold text-foreground">
                {t("ai.workbench.legacyEmptyTitle")}
              </Text>
              <Text class="text-[13px] leading-[1.5] text-muted-foreground text-center max-w-[460px]">
                {t("ai.workbench.legacyEmptyHint")}
              </Text>
            </View>
          </If>

          <If
            when={
              !isHistoryLoading() &&
              !isLegacyEmpty() &&
              displayBlocks().length === 0 &&
              activeApprovals().length === 0
            }
          >
            <View testID="ai-empty-state" class="items-center justify-center py-16 gap-3">
              <View class="rounded-full border border-border bg-card px-3 py-1">
                <Text class="text-[11px] text-muted-foreground">
                  {providerDisplayName(selectedProvider())}
                </Text>
              </View>
              <Text class="text-[18px] font-semibold text-foreground">
                {t("ai.workbench.emptyTitle")}
              </Text>
              <Text class="text-[13px] leading-[1.5] text-muted-foreground text-center max-w-[460px]">
                {t("ai.workbench.emptyHint")}
              </Text>
              <View class="flex-row flex-wrap items-center justify-center gap-2 pt-2">
                <Each of={starters()} key={(label) => label}>
                  {(prompt) => (
                    <Button
                      class="h-8 px-3 rounded-full border border-border bg-card hover:bg-accent items-center justify-center"
                      onPress={() => props.onQuickPrompt(prompt())}
                    >
                      <Text class="text-[12px] text-foreground">{prompt()}</Text>
                    </Button>
                  )}
                </Each>
              </View>
            </View>
          </If>

          <Each of={displayBlocks()} key={(block) => block.id}>
            {(block) => <StreamBlock sessionId={activeSessionId() ?? ""} block={block} />}
          </Each>

          <Each of={activeApprovals()} key={(item) => item.request.approvalId}>
            {(item) => <WriteApprovalCard item={item} nowMs={props.nowMs} />}
          </Each>

          <If when={activeResumeFailure() !== null}>
            <View
              testID="ai-resume-failure-card"
              class="rounded-[10px] border border-warning/50 bg-warning/10 px-3.5 py-3 gap-2"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("ai.workbench.resumeFailedTitle")}
              </Text>
              <Text class="text-[12px] leading-[1.45] text-muted-foreground">
                {t("ai.workbench.resumeFailedHint")}
              </Text>
              <If when={(activeResumeFailure()?.message ?? "").length > 0}>
                <Text class="text-[11px] leading-[1.4] text-warning">
                  {activeResumeFailure()?.message ?? ""}
                </Text>
              </If>
              <View class="flex-row flex-wrap items-center gap-2 pt-0.5">
                <Button
                  testID="ai-resume-carry-summary-btn"
                  class="h-7 px-3 rounded-[6px] bg-primary items-center justify-center"
                  onPress={() => {
                    const id = activeSessionId();
                    if (id) void forkSessionWithSummary(id);
                  }}
                >
                  <Text class="text-[11px] font-medium text-primary-foreground">
                    {t("ai.workbench.carrySummaryContinue")}
                  </Text>
                </Button>
                <Button
                  testID="ai-resume-start-fresh-btn"
                  class="h-7 px-3 rounded-[6px] border border-border bg-card items-center justify-center hover:bg-accent"
                  onPress={() => {
                    const id = activeSessionId();
                    if (id) void startFreshSessionFrom(id);
                  }}
                >
                  <Text class="text-[11px] text-foreground">
                    {t("ai.workbench.startFreshSession")}
                  </Text>
                </Button>
              </View>
            </View>
          </If>

          <If when={activeGenerating()}>
            <View testID="ai-turn-working" class="flex-row items-center gap-2 py-1">
              <AiActivitySpinner testID="ai-turn-working-spinner" size={13} tone="primary" />
              <Text class="text-[12px] text-muted-foreground tabular-nums">
                {t("ai.workbench.workingElapsed", {
                  duration: formatDurationMs(
                    activeStartedAt() !== null
                      ? Math.max(0, props.nowMs() - (activeStartedAt() ?? props.nowMs()))
                      : 0,
                  ),
                })}
              </Text>
            </View>
          </If>

          <If when={!activeGenerating() && activeEndedMeta() !== null}>
            <View testID="ai-turn-footer" class="flex-row items-center gap-2 pt-0.5">
              <Text class="text-[11px] text-muted-foreground tabular-nums">
                {t("ai.workbench.workedFor", {
                  duration: formatDurationMs(activeEndedMeta()?.durationMs ?? 0),
                  time: formatClockTime(activeEndedMeta()?.endedAtMs ?? 0),
                })}
              </Text>
            </View>
          </If>
        </View>
      </Scroll>

      <If when={!props.nearBottom()}>
        <View class="absolute bottom-3 left-0 right-0 items-center pointer-events-none">
          <Button
            testID="scroll-to-bottom-btn"
            class="h-8 px-3.5 rounded-full border border-border bg-card shadow-md hover:bg-accent flex-row items-center justify-center gap-1.5 pointer-events-auto"
            onPress={() => scrollToBottom(true)}
          >
            <Text class="text-[12px] text-foreground">↓</Text>
            <Text class="text-[12px] text-foreground">{t("ai.workbench.scrollToBottom")}</Text>
          </Button>
        </View>
      </If>
    </View>
  );
}

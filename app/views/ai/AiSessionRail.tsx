import { Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { ActionIcon } from "../../components/ActionIcon";
import { AppPopover } from "../../components/AppPopover";
import { SCROLL_WHEEL_LINE_HEIGHT_PX, scrollWheelLineHeight } from "../../components/scrollWheel";
import type { AgentSessionRecord } from "../../types";
import { t } from "nsh/i18n";
import {
  activeSessionId,
  createAgentSession,
  isSessionActive,
  isSessionGenerating,
  pendingApprovalCountForSession,
  selectedProvider,
  selectOrResumeSession,
  sessions,
} from "./agentStore";
import { AiActivitySpinner } from "./AiActivitySpinner";
import { filterSessions } from "./aiTimeline";
import { providerDisplayName } from "./aiTypes";

export interface AiSessionRailProps {
  onRequestCollapse: () => void;
  onRequestRename: (session: AgentSessionRecord) => void;
  onRequestDelete: (session: AgentSessionRecord) => void;
}

function SessionRow(props: {
  session: () => AgentSessionRecord;
  onRequestRename: (session: AgentSessionRecord) => void;
  onRequestDelete: (session: AgentSessionRecord) => void;
}) {
  const hovered = signal(false);
  const menuOpen = signal(false);

  const id = () => props.session().id;
  const isSelected = () => activeSessionId() === id();
  const isGenerating = () => isSessionGenerating(id());
  const isActive = () => isSessionActive(id());
  const pendingCount = () => pendingApprovalCountForSession(id());

  const dotClass = () => {
    if (pendingCount() > 0) return "bg-warning";
    if (isGenerating()) return "bg-success";
    if (isActive()) return "bg-success/50";
    return "";
  };

  return (
    <View
      testID={`ai-session-row-${id()}`}
      class={`rounded-[8px] px-2.5 py-2 flex-row items-center gap-1.5 ${
        isSelected()
          ? "bg-primary/12 border border-primary/35"
          : "border border-transparent hover:bg-accent/60"
      }`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
    >
      <Button
        testID={`ai-session-select-${id()}`}
        class="flex-1 min-w-0 items-start justify-center gap-0.5"
        onPress={() => {
          void selectOrResumeSession(id());
        }}
      >
        <View class="w-full flex-row items-center gap-1.5 min-w-0">
          <If when={dotClass().length > 0}>
            <If
              when={pendingCount() === 0 && isGenerating()}
              else={
                <View
                  testID={`ai-session-running-${id()}`}
                  class={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass()}`}
                />
              }
            >
              <AiActivitySpinner testID={`ai-session-running-${id()}`} size={11} tone="success" />
            </If>
          </If>
          <Text
            class={`text-[12px] truncate flex-1 ${
              isSelected() ? "font-semibold text-foreground" : "font-medium text-foreground/90"
            }`}
          >
            {props.session().title}
          </Text>
        </View>
        <View class="w-full flex-row items-center gap-1.5">
          <Text class="text-[10px] text-muted-foreground">
            {providerDisplayName(props.session().provider)}
          </Text>
          <If when={pendingCount() > 0}>
            <View
              testID={`ai-session-pending-${id()}`}
              class="rounded-[4px] bg-warning/20 px-1.5 py-0.5"
            >
              <Text class="text-[10px] text-warning tabular-nums">
                {t("ai.workbench.pendingApprovals", { count: pendingCount() })}
              </Text>
            </View>
          </If>
        </View>
      </Button>

      <AppPopover
        name={`ai-session-menu-${id()}`}
        open={() => menuOpen()}
        onOpenChange={(open) => menuOpen.set(open)}
        placement="bottom"
        align="end"
        offset={4}
        popupClass="w-[132px] rounded-[8px] border border-border bg-popover shadow-2xl p-1 gap-0.5"
        trigger={
          <Button
            testID={`ai-session-menu-${id()}`}
            accessibilityLabel={t("ai.workbench.sessionActions")}
            class={`w-6 h-6 shrink-0 rounded-[5px] items-center justify-center hover:bg-accent ${
              hovered() || menuOpen() || isSelected() ? "opacity-100" : "opacity-45"
            }`}
          >
            <Text class="text-[13px] leading-none text-muted-foreground">⋯</Text>
          </Button>
        }
      >
        <Button
          testID={`ai-session-rename-${id()}`}
          class="h-7 w-full px-2 rounded-[5px] flex-row items-center justify-start gap-2 hover:bg-accent"
          onPress={() => {
            menuOpen.set(false);
            props.onRequestRename(props.session());
          }}
        >
          <ActionIcon name="pencil" tone="muted" size={12} />
          <Text class="text-[12px] text-foreground">{t("ai.workbench.rename")}</Text>
        </Button>
        <Button
          testID={`ai-session-delete-${id()}`}
          class="h-7 w-full px-2 rounded-[5px] flex-row items-center justify-start gap-2 hover:bg-destructive/15"
          onPress={() => {
            menuOpen.set(false);
            props.onRequestDelete(props.session());
          }}
        >
          <ActionIcon name="trash" tone="danger" size={12} />
          <Text class="text-[12px] text-destructive">{t("ai.workbench.delete")}</Text>
        </Button>
      </AppPopover>
    </View>
  );
}

export function AiSessionRail(props: AiSessionRailProps) {
  const searchQuery = signal("");
  const visibleSessions = () => filterSessions(sessions(), searchQuery());

  return (
    <View
      testID="ai-session-rail"
      class="w-[236px] shrink-0 rounded-[12px] border border-border bg-card p-2.5 gap-2"
    >
      <View class="flex-row items-center justify-between gap-1.5 px-1">
        <View class="flex-row items-center gap-1.5 min-w-0">
          <Text class="text-[13px] font-semibold text-foreground">
            {t("ai.workbench.sessionsTitle")}
          </Text>
          <If when={sessions().length > 0}>
            <Text class="text-[11px] text-muted-foreground tabular-nums">{sessions().length}</Text>
          </If>
        </View>
        <View class="flex-row items-center gap-1">
          <Button
            testID="ai-new-session-btn"
            class="h-7 px-2 rounded-[6px] bg-primary flex-row items-center justify-center gap-1"
            onPress={() => {
              void createAgentSession(selectedProvider());
            }}
          >
            <ActionIcon name="plus" tone="onPrimary" size={12} />
            <Text class="text-[11px] font-medium text-primary-foreground">
              {t("ai.workbench.newSession")}
            </Text>
          </Button>
          <Button
            testID="ai-session-rail-collapse"
            accessibilityLabel={t("ai.workbench.collapseSessions")}
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={props.onRequestCollapse}
          >
            <ActionIcon name="chevron-left" tone="muted" size={13} />
          </Button>
        </View>
      </View>

      <If when={sessions().length >= 5}>
        <View class="px-0.5">
          <Input
            testID="ai-session-search"
            value={searchQuery()}
            placeholder={t("ai.workbench.searchSessions")}
            class="h-7 rounded-[6px] border border-input bg-background px-2 text-[11px] text-foreground placeholder:text-muted-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              searchQuery.set(String(e.value ?? e.text ?? ""));
            }}
          />
        </View>
      </If>

      <Scroll
        class="flex-1 min-h-0"
        smoothWheel
        wheelLineHeight={scrollWheelLineHeight(SCROLL_WHEEL_LINE_HEIGHT_PX)}
      >
        <View class="gap-1">
          <If when={sessions().length === 0}>
            <Text testID="ai-sessions-empty" class="text-[12px] text-muted-foreground px-2 py-3">
              {t("ai.workbench.noSessions")}
            </Text>
          </If>

          <If when={sessions().length > 0 && visibleSessions().length === 0}>
            <Text class="text-[12px] text-muted-foreground px-2 py-3">
              {t("ai.workbench.noMatchingSessions")}
            </Text>
          </If>

          <Each of={visibleSessions()} key={(s) => s.id}>
            {(session) => (
              <SessionRow
                session={session}
                onRequestRename={props.onRequestRename}
                onRequestDelete={props.onRequestDelete}
              />
            )}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}

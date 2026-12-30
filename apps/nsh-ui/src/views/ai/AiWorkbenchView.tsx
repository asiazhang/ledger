import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { ActionIcon } from "../../components/ActionIcon";
import { AppDialog } from "../../components/AppDialog";
import { replaceRoute } from "../../state/router";
import { modalCardClass, modalCardStyle } from "../../state/responsive";
import type { AgentSessionRecord } from "../../types";
import { vt as t } from "../viewText";
import {
  activeSessionId,
  apiStatus,
  approvalsForSession,
  attachAgentEventListener,
  createAgentSession,
  currentSession,
  deleteAgentSession,
  enabledProviderStatuses,
  isProviderEnabled,
  isSessionGenerating,
  loadApiStatus,
  loadExternalAccessState,
  markExpiredApprovals,
  probeAllProviders,
  providerStatusFor,
  providerSwitchPrompt,
  refreshSessions,
  renameAgentSession,
  selectedProvider,
} from "./agentStore";
import { AiComposer } from "./AiComposer";
import { AiMessageStream } from "./AiMessageStream";
import { AiSessionRail } from "./AiSessionRail";
import { providerDisplayName } from "./aiTypes";
import { ExternalAccessModal } from "./ExternalAccessModal";

export function AiWorkbenchView() {
  const railCollapsed = signal(false);
  const externalOpen = signal(false);
  const renameTarget = signal<AgentSessionRecord | null>(null);
  const renameDraft = signal("");
  const deleteTarget = signal<AgentSessionRecord | null>(null);
  const composerText = signal("");
  const nearBottom = signal(true);
  const nowMs = signal(Date.now());

  let scrollToBottomFn: () => void = () => {};

  const detach = attachAgentEventListener();
  let timer: ReturnType<typeof setInterval> | null = null;

  const stopTimer = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  effect(() => {
    const id = activeSessionId() ?? "";
    const hasPending = approvalsForSession(id).some((item) => item.status === "pending");
    const generating = id ? isSessionGenerating(id) : false;
    if (!hasPending && !generating) {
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

  const currentToolDisabled = () => {
    const s = currentSession();
    const target = s ? s.provider : selectedProvider();
    return !isProviderEnabled(target);
  };

  const allToolsDisabled = () => enabledProviderStatuses().length === 0;

  const selectedProviderMissing = () => {
    if (currentToolDisabled() || allToolsDisabled()) return false;
    const st = providerStatusFor(selectedProvider());
    return st !== undefined && st.availability !== "available";
  };

  const openAiSettings = () => {
    replaceRoute("settings", { tab: "ai" });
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
      <If when={!railCollapsed()}>
        <AiSessionRail
          onRequestCollapse={() => railCollapsed.set(true)}
          onRequestRename={(session) => {
            renameDraft.set(session.title);
            renameTarget.set(session);
          }}
          onRequestDelete={(session) => {
            deleteTarget.set(session);
          }}
        />
      </If>

      <View class="flex-1 min-w-0 min-h-0 gap-2">
        <View
          testID="ai-toolbar"
          class="rounded-[12px] border border-border bg-card px-2.5 py-2 flex-row items-center justify-between gap-2"
        >
          <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
            <If when={railCollapsed()}>
              <Button
                testID="ai-session-rail-expand"
                accessibilityLabel={t("ai.workbench.expandSessions")}
                class="h-7 w-7 rounded-[6px] border border-border bg-background/60 hover:bg-accent items-center justify-center shrink-0"
                onPress={() => railCollapsed.set(false)}
              >
                <ActionIcon name="chevron-right" tone="muted" size={13} />
              </Button>
            </If>

            <Text class="text-[13px] font-semibold text-foreground px-1">
              {t("ai.workbench.title")}
            </Text>
          </View>

          <View class="flex-row items-center gap-1.5 shrink-0">
            <Button
              testID="ai-toolbar-api-status"
              class={`h-7 px-2 rounded-[6px] border items-center justify-center ${apiStatusClass()}`}
              onPress={() => externalOpen.set(true)}
            >
              <Text class="text-[11px]">{t(`ai.apiStatus.${apiStatusKind()}`)}</Text>
            </Button>

            <Button
              testID="ai-open-settings-btn"
              accessibilityLabel={t("ai.workbench.openSettings")}
              class="h-7 px-2.5 rounded-[6px] border border-border bg-card flex-row items-center justify-center gap-1.5 hover:bg-accent"
              onPress={openAiSettings}
            >
              <ActionIcon name="settings" tone="muted" size={13} />
              <Text class="text-[11px] text-foreground">{t("ai.workbench.openSettings")}</Text>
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
          <View class="w-full max-w-[1200px] self-center px-6">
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
                    current: providerDisplayName(
                      providerSwitchPrompt()?.currentProvider ?? "codex",
                    ),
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
                      target: providerDisplayName(
                        providerSwitchPrompt()?.targetProvider ?? "codex",
                      ),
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
          </View>
        </If>

        <If when={allToolsDisabled()}>
          <View class="w-full max-w-[1200px] self-center px-6">
            <View
              testID="ai-all-tools-disabled-banner"
              class="rounded-[10px] border border-warning/40 bg-warning/10 px-3 py-2 flex-row items-center justify-between gap-2"
            >
              <Text class="text-[12px] text-warning flex-1">
                {t("ai.workbench.allToolsDisabled")}
              </Text>
              <Button
                testID="ai-all-tools-disabled-settings"
                class="h-7 px-2.5 rounded-[6px] border border-warning/50 bg-card items-center justify-center"
                onPress={openAiSettings}
              >
                <Text class="text-[11px] text-warning">{t("ai.workbench.goToAiSettings")}</Text>
              </Button>
            </View>
          </View>
        </If>

        <If when={!allToolsDisabled() && currentToolDisabled()}>
          <View class="w-full max-w-[1200px] self-center px-6">
            <View
              testID="ai-provider-disabled-banner"
              class="rounded-[10px] border border-warning/40 bg-warning/10 px-3 py-2 flex-row items-center justify-between gap-2"
            >
              <Text class="text-[12px] text-warning flex-1">
                {t("ai.workbench.providerDisabledWarning", {
                  provider: providerDisplayName(currentSession()?.provider ?? selectedProvider()),
                })}
              </Text>
              <Button
                testID="ai-provider-disabled-settings"
                class="h-7 px-2.5 rounded-[6px] border border-warning/50 bg-card items-center justify-center"
                onPress={openAiSettings}
              >
                <Text class="text-[11px] text-warning">{t("ai.workbench.goToAiSettings")}</Text>
              </Button>
            </View>
          </View>
        </If>

        <If when={selectedProviderMissing()}>
          <View class="w-full max-w-[1200px] self-center px-6">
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
                testID="ai-provider-missing-settings"
                class="h-7 px-2.5 rounded-[6px] border border-warning/50 bg-card items-center justify-center"
                onPress={openAiSettings}
              >
                <Text class="text-[11px] text-warning">{t("ai.workbench.goToAiSettings")}</Text>
              </Button>
            </View>
          </View>
        </If>

        <View class="flex-1 min-h-0 rounded-[12px] border border-border bg-card/60 py-2 gap-2">
          <AiMessageStream
            nowMs={() => nowMs()}
            nearBottom={() => nearBottom()}
            onNearBottomChange={(near) => nearBottom.set(near)}
            onRegisterScrollToBottom={(fn) => {
              scrollToBottomFn = fn;
            }}
            onQuickPrompt={(prompt) => {
              composerText.set(prompt);
            }}
          />

          <AiComposer
            composerText={() => composerText()}
            onComposerTextChange={(next) => composerText.set(next)}
            nowMs={() => nowMs()}
            nearBottom={() => nearBottom()}
            onJumpToApprovals={() => scrollToBottomFn()}
          />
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

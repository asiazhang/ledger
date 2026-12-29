import { cleanup, effect, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { LedgerRuntime } from "../../api";
import { vt as t } from "../viewText";
import { reportAppError } from "../../state/desktop";
import { onLedgerEvent } from "../../state/referenceStore";
import { API_SERVER_STATUS_EVENT, type ApiServerStatus } from "../../types";

export interface AiPromptViewProps {
  externalAccessEnabled?: () => boolean;
}

export function AiPromptView(props: AiPromptViewProps = {}) {
  const prompt = signal("");
  const loading = signal(false);
  const loadError = signal<string | null>(null);
  const apiStatus = signal<ApiServerStatus | null>(null);
  const statusError = signal<string | null>(null);
  const copiedHint = signal<string | null>(null);
  const internalAccessEnabled = signal(false);

  const isAccessEnabled = () =>
    props.externalAccessEnabled ? props.externalAccessEnabled() : internalAccessEnabled();

  let eventReceived = false;

  const loadPrompt = async () => {
    if (!isAccessEnabled()) {
      prompt.set("");
      loading.set(false);
      loadError.set(null);
      return;
    }
    loading.set(true);
    loadError.set(null);
    try {
      const text = (await Promise.resolve(LedgerRuntime.getAiPrompt())) as string;
      if (!isAccessEnabled()) {
        prompt.set("");
        return;
      }
      prompt.set(text);
    } catch (err) {
      loadError.set(reportAppError(err));
    } finally {
      loading.set(false);
    }
  };

  const loadStatus = async () => {
    statusError.set(null);
    const before = eventReceived;
    try {
      const next = (await Promise.resolve(LedgerRuntime.getApiServerStatus())) as ApiServerStatus;
      if (eventReceived !== before && next.state === "starting") return;
      apiStatus.set(next);
    } catch (err) {
      statusError.set(reportAppError(err));
    }
  };

  if (!props.externalAccessEnabled) {
    void (async () => {
      try {
        const fn = (LedgerRuntime as { isExternalAccessEnabled?: () => unknown })
          .isExternalAccessEnabled;
        if (typeof fn === "function") {
          internalAccessEnabled.set(Boolean(await Promise.resolve(fn())));
        } else {
          internalAccessEnabled.set(false);
        }
      } catch {
        internalAccessEnabled.set(false);
      }
    })();
  }

  effect(() => {
    const enabled = isAccessEnabled();
    queueMicrotask(() => {
      if (enabled) {
        void loadPrompt();
      } else {
        prompt.set("");
        loading.set(false);
        loadError.set(null);
      }
    });
  });

  void loadStatus();

  const off = onLedgerEvent((ev) => {
    if (ev.event === API_SERVER_STATUS_EVENT && ev.payload && typeof ev.payload === "object") {
      eventReceived = true;
      statusError.set(null);
      apiStatus.set(ev.payload as ApiServerStatus);
    }
  });
  cleanup(() => {
    off();
  });

  const statusKind = (): "starting" | "running" | "locked" | "failed" => {
    const s = apiStatus();
    if (!s || s.state === "starting") return "starting";
    if (s.state === "failed") return "failed";
    if (s.locked) return "locked";
    return "running";
  };

  const statusBadgeClass = () => {
    const k = statusKind();
    if (k === "failed") return "bg-destructive/15 text-destructive";
    if (k === "locked") return "bg-warning/15 text-warning";
    if (k === "running") return "bg-success/15 text-success";
    return "bg-info/15 text-info";
  };

  const displayAddress = () => apiStatus()?.address ?? "—";

  const diagnosticsText = () => {
    const s = apiStatus();
    if (!s) return "";
    if (s.state === "failed") {
      return t("ai.apiStatus.diagnosticsFailed", { address: s.address, reason: s.reason });
    }
    if (s.locked) return t("ai.apiStatus.diagnosticsLocked", { address: s.address });
    if (s.state === "starting")
      return t("ai.apiStatus.diagnosticsStarting", { address: s.address });
    return t("ai.apiStatus.diagnosticsRunning", { address: s.address });
  };

  const showNotice = (msg: string) => {
    copiedHint.set(msg);
  };

  return (
    <View testID="ai-prompt-view" class="flex-1 min-h-0 gap-3">
      <View
        testID="api-server-status-card"
        class="rounded-[12px] border border-border bg-card p-4 gap-2.5"
      >
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <Text class="text-[14px] font-semibold text-foreground">{t("ai.apiStatus.title")}</Text>
          <View class="flex-row items-center gap-2">
            <Text
              testID="api-server-address"
              class="text-[12px] text-muted-foreground tabular-nums"
            >
              {displayAddress()}
            </Text>
            <View
              testID="api-server-status-badge"
              class={`rounded-[5px] px-2 py-0.5 ${statusBadgeClass()}`}
            >
              <Text class="text-[11px]">{t(`ai.apiStatus.${statusKind()}`)}</Text>
            </View>
          </View>
        </View>

        <If when={statusError() !== null}>
          <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-2.5 flex-row items-center justify-between gap-2">
            <Text class="text-[12px] text-warning flex-1">
              {t("ai.apiStatus.loadFailed", { msg: statusError() ?? "" })}
            </Text>
            <Button
              testID="api-status-retry"
              class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center"
              onPress={() => {
                void loadStatus();
              }}
            >
              <Text class="text-[11px] text-foreground">{t("common.retry")}</Text>
            </Button>
          </View>
        </If>

        <If when={statusError() === null && apiStatus()?.state === "failed"}>
          <View
            testID="api-server-failed-alert"
            class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-3 gap-2"
          >
            <Text class="text-[12px] text-destructive">{t("ai.apiStatus.failedHint")}</Text>
            <Text testID="api-server-failure-reason" class="text-[11px] text-destructive">
              {() => {
                const s = apiStatus();
                return t("ai.apiStatus.reasonLabel", {
                  reason: s && s.state === "failed" ? s.reason : "",
                });
              }}
            </Text>
            <View class="flex-row items-center gap-2">
              <Button
                testID="copy-api-diagnostics"
                class="h-7 px-2.5 rounded-[6px] border border-destructive/40 bg-card items-center justify-center"
                onPress={() => showNotice(diagnosticsText())}
              >
                <Text class="text-[11px] text-destructive">
                  {t("ai.apiStatus.copyDiagnostics")}
                </Text>
              </Button>
              <Button
                testID="api-status-refresh"
                class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center"
                onPress={() => {
                  void loadStatus();
                }}
              >
                <Text class="text-[11px] text-foreground">{t("common.retry")}</Text>
              </Button>
            </View>
          </View>
        </If>

        <If when={statusError() === null && statusKind() === "locked"}>
          <View
            testID="api-server-locked-alert"
            class="rounded-[8px] border border-warning/40 bg-warning/10 p-2.5"
          >
            <Text class="text-[12px] text-warning">{t("ai.apiStatus.lockedHint")}</Text>
          </View>
        </If>

        <If when={statusError() === null && statusKind() === "starting"}>
          <Text class="text-[12px] text-muted-foreground">{t("ai.apiStatus.startingHint")}</Text>
        </If>

        <If when={statusError() === null && statusKind() === "running"}>
          <Text class="text-[12px] text-muted-foreground">{t("ai.apiStatus.runningHint")}</Text>
        </If>
      </View>

      <If
        when={isAccessEnabled()}
        else={
          <View
            testID="external-access-disabled-hint"
            class="rounded-[12px] border border-border bg-card p-4 gap-2"
          >
            <Text class="text-[14px] font-semibold text-foreground">
              {t("ai.externalAccess.disabledTitle")}
            </Text>
            <Text class="text-[12px] leading-[1.5] text-muted-foreground">
              {t("ai.externalAccess.disabledHint")}
            </Text>
          </View>
        }
      >
        <View class="flex-1 min-h-0 rounded-[12px] border border-border bg-card p-4 gap-3">
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <Text class="text-[14px] font-semibold text-foreground">{t("ai.title")}</Text>
            <Button
              testID="ai-prompt-refresh"
              class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={() => {
                void loadPrompt();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("common.retry")}</Text>
            </Button>
          </View>

          <View class="gap-1">
            <Text class="text-[12px] text-muted-foreground">{t("ai.description")}</Text>
            <Text class="text-[12px] text-muted-foreground">{t("ai.steps")}</Text>
            <Text class="text-[12px] text-muted-foreground">{t("ai.idempotency")}</Text>
            <Text class="text-[12px] text-muted-foreground">{t("ai.connectionHint")}</Text>
          </View>

          <If when={copiedHint() !== null}>
            <View class="rounded-[8px] border border-info/40 bg-info/10 p-2.5">
              <Text class="text-[12px] text-foreground">{copiedHint()}</Text>
            </View>
          </If>

          <If when={loadError() !== null}>
            <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 flex-row items-center justify-between gap-2">
              <Text class="text-[12px] text-warning flex-1">{loadError()}</Text>
              <Button
                testID="ai-prompt-retry"
                class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center"
                onPress={() => {
                  void loadPrompt();
                }}
              >
                <Text class="text-[11px] text-foreground">{t("common.retry")}</Text>
              </Button>
            </View>
          </If>

          <View
            testID="prompt-body"
            class="flex-1 min-h-[160px] rounded-[8px] border border-border bg-background/60 p-3"
          >
            <Text class="text-[12px] text-foreground">
              {prompt() || (loading() ? t("ai.loading") : "")}
            </Text>
          </View>
        </View>
      </If>
    </View>
  );
}

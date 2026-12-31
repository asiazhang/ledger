import { cleanup, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { LedgerRuntime } from "../../api";
import { AppDialog } from "../../components/AppDialog";
import { reportAppError } from "../../state/desktop";
import { onLedgerEvent } from "../../state/referenceStore";
import { modalCardClass, modalCardStyle } from "../../state/responsive";
import { API_SERVER_STATUS_EVENT, type ApiServerStatus } from "../../types";
import { t } from "nsh/i18n";

export function ApiStatusModal(props: {
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const apiStatus = signal<ApiServerStatus | null>(null);
  const statusError = signal<string | null>(null);
  const copiedHint = signal<string | null>(null);
  let eventReceived = false;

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
    if (k === "failed") return "bg-destructive/15";
    if (k === "locked") return "bg-warning/15";
    if (k === "running") return "bg-success/15";
    return "bg-info/15";
  };

  const statusBadgeTextClass = () => {
    const k = statusKind();
    if (k === "failed") return "text-destructive font-medium";
    if (k === "locked") return "text-warning font-medium";
    if (k === "running") return "text-success font-medium";
    return "text-info font-medium";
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
    <AppDialog
      name="ai-api-status"
      testID="ai-api-status-modal"
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <View
        class={`${modalCardClass("w-[640px]")} max-h-[85%] p-5 gap-4`}
        style={modalCardStyle(640)}
      >
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("ai.apiStatus.title")}
          </Text>
          <Button
            testID="ai-api-status-close"
            class="h-7 px-2.5 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
            onPress={() => props.onOpenChange(false)}
          >
            <Text class="text-[12px] text-secondary-foreground">{t("common.close")}</Text>
          </Button>
        </View>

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
                <Text class={`text-[11px] ${statusBadgeTextClass()}`}>
                  {t(`ai.apiStatus.${statusKind()}`)}
                </Text>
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
                class="h-7 px-2 rounded-[6px] border border-border bg-card items-center justify-center"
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
                  class="h-7 px-2 rounded-[6px] border border-destructive/40 bg-card items-center justify-center"
                  onPress={() => showNotice(diagnosticsText())}
                >
                  <Text class="text-[11px] text-destructive">
                    {t("ai.apiStatus.copyDiagnostics")}
                  </Text>
                </Button>
                <Button
                  testID="api-status-refresh"
                  class="h-7 px-2 rounded-[6px] border border-border bg-card items-center justify-center"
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

          <If when={copiedHint() !== null}>
            <View class="rounded-[8px] border border-info/40 bg-info/10 p-2.5">
              <Text class="text-[12px] text-foreground">{copiedHint() ?? ""}</Text>
            </View>
          </If>
        </View>
      </View>
    </AppDialog>
  );
}

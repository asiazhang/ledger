import { signal, Text, View } from "nsh";
import { Button, Collapsible } from "nsh/base";
import { activeBook } from "../../state/bookStore";
import { t } from "nsh/i18n";
import { respondCliPermission, respondWriteApproval } from "./agentStore";
import {
  formatRedactedPayload,
  remainingSeconds,
  type PendingWriteApproval,
  type PermissionItem,
} from "./aiTypes";

export function WriteApprovalCard(props: {
  item: () => PendingWriteApproval;
  nowMs: () => number;
}) {
  const expanded = signal(false);

  const req = () => props.item().request;
  const status = () => props.item().status;
  const secsLeft = () =>
    remainingSeconds(props.item().receivedAtMs, req().timeoutMs, props.nowMs());
  const isTimedOut = () => status() === "timed_out" || (status() === "pending" && secsLeft() <= 0);
  const canDecide = () => status() === "pending" && !isTimedOut();

  const bookLabel = () => {
    const fp = req().bookFingerprint;
    const shortFp = fp.length > 10 ? fp.slice(0, 10) : fp;
    const book = activeBook();
    return book ? `${book.name} (${shortFp})` : shortFp;
  };

  const statusText = () => {
    const s = status();
    if (s === "allowed") return t("ai.approval.statusAllowed");
    if (s === "denied") return t("ai.approval.statusDenied");
    if (s === "allow_all") return t("ai.approval.statusAllowAll");
    if (isTimedOut()) return t("ai.approval.statusTimedOut");
    return t("ai.approval.countdown", { seconds: secsLeft() });
  };

  const borderClass = () => {
    const s = status();
    if (s === "allowed" || s === "allow_all") return "border-success/50 bg-success/5";
    if (s === "denied" || isTimedOut()) return "border-destructive/50 bg-destructive/5";
    return "border-warning/60 bg-warning/10";
  };

  const keyFieldsText = () => formatRedactedPayload(req().keyFields);

  return (
    <View
      testID={`write-approval-card-${req().approvalId}`}
      class={`rounded-[10px] border p-3 gap-2 ${borderClass()}`}
    >
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row items-center gap-2">
          <View class="rounded-[5px] bg-warning/20 px-2 py-0.5">
            <Text class="text-[11px] font-semibold text-warning">{t("ai.approval.title")}</Text>
          </View>
          <View class="rounded-[5px] border border-border bg-card px-1.5 py-0.5">
            <Text class="text-[11px] font-semibold text-foreground">{req().method}</Text>
          </View>
          <Text class="text-[12px] text-foreground tabular-nums">{req().path}</Text>
        </View>
        <View
          testID={`approval-status-${req().approvalId}`}
          class="rounded-[5px] border border-border bg-card px-2 py-0.5"
        >
          <Text
            class={`text-[11px] tabular-nums ${
              isTimedOut() || status() === "denied"
                ? "text-destructive"
                : status() === "allowed" || status() === "allow_all"
                  ? "text-success"
                  : "text-warning"
            }`}
          >
            {statusText()}
          </Text>
        </View>
      </View>

      <Text class="text-[13px] font-medium text-foreground">{req().summary}</Text>

      <Collapsible
        open={expanded() && keyFieldsText().length > 0}
        reveal
        content={
          <View
            testID={`approval-fields-${req().approvalId}`}
            class="mt-2 rounded-[6px] border border-border bg-background/70 p-2"
          >
            <Text class="text-[11px] text-foreground">{keyFieldsText()}</Text>
          </View>
        }
      >
        <View class="flex-row flex-wrap items-center gap-3">
          <Text class="text-[11px] text-muted-foreground">
            {t("ai.approval.targetBook")}: {bookLabel()}
          </Text>
          <If when={keyFieldsText().length > 0}>
            <Button
              testID={`approval-toggle-fields-${req().approvalId}`}
              accessibilityState={{ expanded: expanded() }}
              class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
              onPress={() => expanded.set(!expanded())}
            >
              <Text class="text-[11px] text-muted-foreground">
                {t("ai.approval.keyFields")} {expanded() ? "▲" : "▼"}
              </Text>
            </Button>
          </If>
        </View>
      </Collapsible>

      <If when={canDecide()}>
        <View class="flex-row flex-wrap items-center gap-2 pt-1">
          <Button
            testID={`approval-allow-${req().approvalId}`}
            class="h-7 px-3 rounded-[6px] bg-primary items-center justify-center"
            onPress={() => {
              void respondWriteApproval(req().approvalId, "allow");
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {t("ai.approval.allow")}
            </Text>
          </Button>
          <Button
            testID={`approval-deny-${req().approvalId}`}
            class="h-7 px-3 rounded-[6px] bg-destructive items-center justify-center"
            onPress={() => {
              void respondWriteApproval(req().approvalId, "deny");
            }}
          >
            <Text class="text-[12px] font-medium text-destructive-foreground">
              {t("ai.approval.deny")}
            </Text>
          </Button>
          <Button
            testID={`approval-allow-all-${req().approvalId}`}
            class="h-7 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
            onPress={() => {
              void respondWriteApproval(req().approvalId, "allow_all_for_session");
            }}
          >
            <Text class="text-[12px] text-foreground">{t("ai.approval.allowAll")}</Text>
          </Button>
        </View>
      </If>

      <If when={isTimedOut()}>
        <Text testID={`approval-timeout-${req().approvalId}`} class="text-[11px] text-destructive">
          {t("ai.approval.timedOut")}
        </Text>
      </If>
    </View>
  );
}

export function PermissionRequestCard(props: { sessionId: string; item: () => PermissionItem }) {
  const expanded = signal(false);

  const statusLabel = () => {
    const s = props.item().status;
    if (s === "allow_once") return t("ai.approval.allowOnce");
    if (s === "allow_session") return t("ai.approval.allowSession");
    if (s === "deny") return t("ai.approval.statusDenied");
    return t("ai.approval.permissionTitle");
  };

  return (
    <View
      testID={`permission-request-card-${props.item().requestId}`}
      class="rounded-[10px] border border-info/50 bg-info/10 p-3 gap-2"
    >
      <View class="flex-row items-center justify-between gap-2">
        <View class="flex-row items-center gap-2">
          <Text class="text-[12px] font-semibold text-foreground">
            {t("ai.approval.permissionTitle")}
          </Text>
          <View class="rounded-[5px] border border-border bg-card px-1.5 py-0.5">
            <Text class="text-[11px] text-muted-foreground">{props.item().permissionKind}</Text>
          </View>
        </View>
        <Text class="text-[11px] text-muted-foreground">{statusLabel()}</Text>
      </View>

      <Text class="text-[12px] text-foreground">{props.item().summary}</Text>

      <If when={props.item().detailsText.length > 0}>
        <Collapsible
          open={expanded()}
          reveal
          content={
            <View class="mt-2 rounded-[6px] border border-border bg-background/70 p-2">
              <Text class="text-[11px] text-foreground">{props.item().detailsText}</Text>
            </View>
          }
        >
          <Button
            accessibilityState={{ expanded: expanded() }}
            class="h-6 self-start px-2 rounded-[5px] border border-border bg-card items-center justify-center"
            onPress={() => expanded.set(!expanded())}
          >
            <Text class="text-[11px] text-muted-foreground">
              {expanded() ? t("ai.workbench.collapse") : t("ai.workbench.expand")}
            </Text>
          </Button>
        </Collapsible>
      </If>

      <If when={props.item().status === "pending"}>
        <View class="flex-row flex-wrap items-center gap-2 pt-1">
          <Button
            testID={`permission-allow-once-${props.item().requestId}`}
            class="h-7 px-3 rounded-[6px] bg-primary items-center justify-center"
            onPress={() => {
              void respondCliPermission(props.sessionId, props.item().requestId, "allow_once");
            }}
          >
            <Text class="text-[12px] text-primary-foreground">{t("ai.approval.allowOnce")}</Text>
          </Button>
          <Button
            testID={`permission-allow-session-${props.item().requestId}`}
            class="h-7 px-3 rounded-[6px] border border-border bg-card items-center justify-center"
            onPress={() => {
              void respondCliPermission(props.sessionId, props.item().requestId, "allow_session");
            }}
          >
            <Text class="text-[12px] text-foreground">{t("ai.approval.allowSession")}</Text>
          </Button>
          <Button
            testID={`permission-deny-${props.item().requestId}`}
            class="h-7 px-3 rounded-[6px] bg-destructive items-center justify-center"
            onPress={() => {
              void respondCliPermission(props.sessionId, props.item().requestId, "deny");
            }}
          >
            <Text class="text-[12px] text-destructive-foreground">{t("ai.approval.deny")}</Text>
          </Button>
        </View>
      </If>
    </View>
  );
}

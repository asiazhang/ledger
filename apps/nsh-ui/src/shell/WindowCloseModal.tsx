import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { AppDialog } from "../components/AppDialog";
import { t } from "../i18n";
import {
  settleWindowCloseConfirm,
  windowCloseAgentWork,
  windowCloseConfirmOpen,
  windowCloseConfirmReason,
} from "../state/desktop";

export function WindowCloseModal() {
  const titleText = () => {
    const reason = windowCloseConfirmReason();
    if (reason === "agent") return t("ai.confirmClose.title");
    if (reason === "both") return t("ai.confirmClose.bothTitle");
    return t("common.windowClose.title");
  };

  const contentText = () => {
    const reason = windowCloseConfirmReason();
    const work = windowCloseAgentWork();
    if (reason === "agent") {
      return t("ai.confirmClose.content", {
        sessions: work.active_sessions,
        approvals: work.pending_approvals,
      });
    }
    if (reason === "both") {
      return t("ai.confirmClose.bothContent", {
        sessions: work.active_sessions,
        approvals: work.pending_approvals,
      });
    }
    return t("common.windowClose.content");
  };

  const isAgentReason = () => windowCloseConfirmReason() !== "unsaved";

  return (
    <AppDialog
      name="window-close-confirm"
      testID="window-close-modal"
      open={() => windowCloseConfirmOpen()}
      onOpenChange={(open) => {
        if (!open) settleWindowCloseConfirm(false);
      }}
      closeOnEscape={false}
    >
      <View class="w-[380px] rounded-[12px] border border-border bg-card p-5 gap-4 shadow-2xl">
        <Text class="text-[16px] font-semibold text-card-foreground">{titleText()}</Text>
        <Text class="text-[13px] leading-[1.5] text-muted-foreground">{contentText()}</Text>
        <If when={isAgentReason()}>
          <View
            testID="window-close-agent-warning"
            class="rounded-[8px] border border-warning/40 bg-warning/10 px-3 py-2"
          >
            <Text class="text-[12px] text-warning">
              {t("ai.confirmClose.content", {
                sessions: windowCloseAgentWork().active_sessions,
                approvals: windowCloseAgentWork().pending_approvals,
              })}
            </Text>
          </View>
        </If>
        <View class="flex-row justify-end gap-2">
          <Button
            testID="window-close-cancel"
            class="h-8 px-3.5 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent"
            onPress={() => {
              settleWindowCloseConfirm(false);
            }}
          >
            <Text class="text-[13px] text-secondary-foreground">
              {isAgentReason() ? t("ai.confirmClose.cancel") : t("common.windowClose.cancel")}
            </Text>
          </Button>
          <Button
            testID="window-close-confirm"
            class="h-8 px-3.5 rounded-[8px] bg-destructive items-center justify-center"
            onPress={() => {
              settleWindowCloseConfirm(true);
            }}
          >
            <Text class="text-[13px] font-medium text-destructive-foreground">
              {isAgentReason() ? t("ai.confirmClose.confirm") : t("common.windowClose.confirm")}
            </Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  );
}

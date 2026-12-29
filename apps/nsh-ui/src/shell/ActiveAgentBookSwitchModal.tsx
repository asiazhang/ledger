import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { AppDialog } from "../components/AppDialog";
import { t } from "../i18n";
import {
  bookSwitchAgentConfirmOpen,
  bookSwitchAgentTarget,
  bookSwitchAgentWork,
  settleBookSwitchAgentConfirm,
} from "../state/activeAgentGuard";

export function ActiveAgentBookSwitchModal() {
  return (
    <AppDialog
      name="agent-book-switch-confirm"
      testID="agent-book-switch-modal"
      open={() => bookSwitchAgentConfirmOpen()}
      onOpenChange={(open) => {
        if (!open) settleBookSwitchAgentConfirm(false);
      }}
      closeOnEscape={false}
    >
      <View class="w-[400px] rounded-[12px] border border-border bg-card p-5 gap-4 shadow-2xl">
        <Text class="text-[16px] font-semibold text-card-foreground">
          {t("ai.confirmSwitch.title")}
        </Text>
        <Text
          testID="agent-book-switch-content"
          class="text-[13px] leading-[1.5] text-muted-foreground"
        >
          {t("ai.confirmSwitch.content", {
            sessions: bookSwitchAgentWork().active_sessions,
            approvals: bookSwitchAgentWork().pending_approvals,
            name: bookSwitchAgentTarget()?.name ?? "",
          })}
        </Text>
        <View class="flex-row justify-end gap-2">
          <Button
            testID="agent-book-switch-cancel"
            class="h-8 px-3.5 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent"
            onPress={() => {
              settleBookSwitchAgentConfirm(false);
            }}
          >
            <Text class="text-[13px] text-secondary-foreground">
              {t("ai.confirmSwitch.cancel")}
            </Text>
          </Button>
          <Button
            testID="agent-book-switch-confirm"
            class="h-8 px-3.5 rounded-[8px] bg-destructive items-center justify-center"
            onPress={() => {
              settleBookSwitchAgentConfirm(true);
            }}
          >
            <Text class="text-[13px] font-medium text-destructive-foreground">
              {t("ai.confirmSwitch.confirm")}
            </Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  );
}

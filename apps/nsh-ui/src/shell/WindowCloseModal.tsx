import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { AppDialog } from "../components/AppDialog";
import { t } from "../../i18n";
import { settleWindowCloseConfirm, windowCloseConfirmOpen } from "../state/desktop";

export function WindowCloseModal() {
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
        <Text class="text-[16px] font-semibold text-card-foreground">
          {t("common.windowClose.title")}
        </Text>
        <Text class="text-[13px] leading-[1.5] text-muted-foreground">
          {t("common.windowClose.content")}
        </Text>
        <View class="flex-row justify-end gap-2">
          <Button
            testID="window-close-cancel"
            class="h-8 px-3.5 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent"
            onPress={() => {
              settleWindowCloseConfirm(false);
            }}
          >
            <Text class="text-[13px] text-secondary-foreground">
              {t("common.windowClose.cancel")}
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
              {t("common.windowClose.confirm")}
            </Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  );
}

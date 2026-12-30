import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { t, type TranslationKey } from "nsh/i18n";
import {
  AppDialog,
  MODAL_WHEEL_LINE_HEIGHT_PX,
  ModalCard,
  scrollWheelLineHeight,
} from "../../components";
import { isPhoneTier } from "../../state/responsive";

export function SavingsGoalGuideModal(props: {
  open: () => boolean;
  showScheduledShortcut: () => boolean;
  onOpenChange: (next: boolean) => void;
  onGoTransactions: () => void;
  onGoScheduled: () => void;
}) {
  const rules = [
    "savingsGoals.empty.rules.realAccount",
    "savingsGoals.empty.rules.budgetIsolation",
    "savingsGoals.empty.rules.noAutoPause",
    "savingsGoals.empty.rules.deleteGuard",
  ];

  return (
    <AppDialog
      name="savings-goal-guide"
      testID="savings-goal-guide-modal"
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <ModalCard testID="savings-goal-guide-modal-card" width={480} maxHeight={580}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("savingsGoals.guide.title")}
          </Text>
          <Button
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={() => props.onOpenChange(false)}
          >
            <Text class="text-[14px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll
          smoothWheel
          wheelLineHeight={scrollWheelLineHeight(MODAL_WHEEL_LINE_HEIGHT_PX)}
          class={isPhoneTier() ? "flex-1 min-h-0 px-5 py-4" : "max-h-[420px] px-5 py-4"}
        >
          <View class="gap-3">
            <Text class="text-[12px] text-muted-foreground leading-[18px]">
              {t("savingsGoals.empty.subtitle")}
            </Text>
            <View class="gap-1.5">
              <Text class="text-[12px] font-semibold text-muted-foreground">
                {t("savingsGoals.empty.rulesTitle")}
              </Text>
              <Each of={rules} key={(k) => k}>
                {(key) => (
                  <View class="rounded-[8px] border border-border/70 bg-secondary/30 px-3 py-2">
                    <Text class="text-[12px] text-foreground leading-[18px]">
                      {t(key() as TranslationKey)}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </View>
        </Scroll>

        <View class="shrink-0 px-5 py-3 border-t border-border flex-row flex-wrap items-center justify-end gap-2">
          <Button
            class="h-8 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center"
            onPress={() => {
              props.onOpenChange(false);
              props.onGoTransactions();
            }}
          >
            <Text class="text-[12px] text-secondary-foreground">
              {t("savingsGoals.actions.goToTransactions")}
            </Text>
          </Button>
          <If when={props.showScheduledShortcut()}>
            <Button
              class="h-8 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center"
              onPress={() => {
                props.onOpenChange(false);
                props.onGoScheduled();
              }}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("savingsGoals.actions.goToScheduledTransfers")}
              </Text>
            </Button>
          </If>
          <Button
            class="h-8 px-4 rounded-[6px] bg-primary items-center justify-center"
            onPress={() => props.onOpenChange(false)}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {t("savingsGoals.actions.close")}
            </Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}

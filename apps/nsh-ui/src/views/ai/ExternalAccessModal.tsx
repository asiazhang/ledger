import { Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { AppDialog } from "../../components/AppDialog";
import { replaceRoute } from "../../state/router";
import { modalCardClass, modalCardStyle } from "../../state/responsive";
import { vt as t } from "../viewText";
import { externalAccessEnabled, toggleExternalAccess } from "./agentStore";
import { AiPromptView } from "./AiPromptView";

export function ExternalAccessModal(props: {
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const toggling = signal(false);

  const handleToggle = async (checked: boolean) => {
    if (toggling()) return;
    toggling.set(true);
    await toggleExternalAccess(checked);
    toggling.set(false);
  };

  return (
    <AppDialog
      name="ai-external-access"
      testID="ai-external-access-modal"
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <View
        class={`${modalCardClass("w-[760px]")} max-h-[85%] p-5 gap-4`}
        style={modalCardStyle(760)}
      >
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("ai.externalAccess.title")}
          </Text>
          <View class="flex-row items-center gap-2">
            <Button
              testID="ai-external-open-settings"
              class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center hover:bg-accent"
              onPress={() => {
                props.onOpenChange(false);
                replaceRoute("settings", { tab: "ai" });
              }}
            >
              <Text class="text-[12px] text-foreground">{t("ai.workbench.openSettings")}</Text>
            </Button>
            <Button
              testID="ai-external-access-close"
              class="h-7 px-2.5 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
              onPress={() => props.onOpenChange(false)}
            >
              <Text class="text-[12px] text-secondary-foreground">{t("common.close")}</Text>
            </Button>
          </View>
        </View>

        <Scroll class="flex-1 min-h-0">
          <View class="gap-3 pb-2">
            <View class="rounded-[12px] border border-border bg-background/60 p-3.5 flex-row items-center justify-between gap-3">
              <View class="flex-1 min-w-0 gap-0.5">
                <Text class="text-[13px] font-semibold text-foreground">
                  {t("ai.externalAccess.toggleLabel")}
                </Text>
                <Text class="text-[12px] text-muted-foreground">
                  {t("ai.externalAccess.toggleDescription")}
                </Text>
              </View>
              <Button
                testID="external-access-toggle"
                accessibilityLabel={t("ai.externalAccess.toggleLabel")}
                selected={externalAccessEnabled()}
                disabled={toggling()}
                class={`h-6 w-11 rounded-full p-0.5 flex-row items-center ${
                  externalAccessEnabled() ? "bg-primary justify-end" : "bg-muted justify-start"
                }`}
                onPress={() => {
                  void handleToggle(!externalAccessEnabled());
                }}
              >
                <View class="h-5 w-5 rounded-full bg-card shadow-sm" />
              </Button>
            </View>

            <AiPromptView externalAccessEnabled={() => externalAccessEnabled()} />
          </View>
        </Scroll>
      </View>
    </AppDialog>
  );
}

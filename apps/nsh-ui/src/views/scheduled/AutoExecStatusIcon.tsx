import { Text } from "nsh";
import { Button, Tooltip } from "nsh/base";
import { ActionIcon } from "../../components";
import { autoExecutionEnabled } from "../../state/appStore";
import { navigate } from "../../state/router";
import { vt as t } from "../viewText";

export function AutoExecStatusIcon() {
  const enabled = () => autoExecutionEnabled();
  const label = () =>
    enabled() ? t("scheduled.autoExec.enabled") : t("scheduled.autoExec.disabled");

  return (
    <Button
      testID="auto-exec-status-icon"
      accessibilityLabel={label()}
      class={`h-8 w-8 rounded-[8px] border items-center justify-center ${
        enabled()
          ? "border-border bg-card hover:bg-accent"
          : "border-warning/50 bg-warning/10 hover:bg-warning/20"
      }`}
      tooltip={
        <Tooltip
          placement="bottom"
          class="rounded-[6px] border border-border bg-popover px-2.5 py-1.5 shadow-md"
        >
          <Text class="text-[11px] text-popover-foreground">
            {`${label()} · ${t("scheduled.autoExec.settingsLink")}`}
          </Text>
        </Tooltip>
      }
      onPress={() => {
        navigate("settings", { tab: "scheduled" });
      }}
    >
      <ActionIcon name="clock" tone={() => (enabled() ? "success" : "warning")} size={14} />
    </Button>
  );
}

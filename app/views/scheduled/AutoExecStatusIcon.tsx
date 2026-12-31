import { Text } from "nsh";
import { Button, Tooltip } from "nsh/base";
import { ActionIcon } from "../../components";
import { autoExecutionEnabled } from "../../state/appStore";
import { isMobileTier } from "../../state/responsive";
import { navigate } from "../../state/router";
import { t } from "nsh/i18n";

export function AutoExecStatusIcon(props: { showLabel?: boolean } = {}) {
  const enabled = () => autoExecutionEnabled();
  const label = () =>
    enabled() ? t("scheduled.autoExec.enabled") : t("scheduled.autoExec.disabled");

  return (
    <If
      when={Boolean(props.showLabel) && isMobileTier()}
      else={
        <Button
          testID="auto-exec-status-icon"
          accessibilityLabel={label()}
          class={`h-8 rounded-[6px] border flex-row items-center justify-center gap-1.5 ${
            enabled()
              ? "w-8 border-border bg-card hover:bg-accent"
              : "px-2.5 border-warning/50 bg-warning/10 hover:bg-warning/20"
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
            navigate("settings", { tab: "features" });
          }}
        >
          <ActionIcon name="clock" tone={() => (enabled() ? "success" : "warning")} size={14} />
          <If when={!enabled() && !isMobileTier()}>
            <Text class="text-[11px] font-medium text-warning whitespace-nowrap">
              {t("scheduled.autoExec.disabledShort")}
            </Text>
          </If>
        </Button>
      }
    >
      <Button
        testID="auto-exec-status-icon"
        accessibilityLabel={label()}
        class={`h-8 px-2.5 max-w-full rounded-[6px] border flex-row items-center justify-center gap-1.5 ${
          enabled()
            ? "border-border bg-card active:bg-accent"
            : "border-warning/50 bg-warning/10 active:bg-warning/20"
        }`}
        onPress={() => {
          navigate("settings", { tab: "features" });
        }}
      >
        <ActionIcon name="clock" tone={() => (enabled() ? "success" : "warning")} size={13} />
        <Text class={`text-[11px] truncate ${enabled() ? "text-foreground" : "text-warning"}`}>
          {label()}
        </Text>
      </Button>
    </If>
  );
}

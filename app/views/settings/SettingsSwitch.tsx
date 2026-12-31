import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import { AppSwitch, type AppSwitchProps } from "../../components";

export function SettingsSwitch(props: AppSwitchProps) {
  return <AppSwitch {...props} />;
}

export function SettingScopeBadge(props: { scope: "device" | "book" }) {
  return (
    <View
      class={`rounded-[5px] px-1.5 py-0.5 border shrink-0 ${
        props.scope === "book" ? "border-primary/30 bg-primary/10" : "border-border bg-secondary"
      }`}
    >
      <Text
        class={`text-[10px] font-medium whitespace-nowrap ${
          props.scope === "book" ? "text-primary" : "text-muted-foreground"
        }`}
      >
        {props.scope === "book" ? t("settings.scope.book") : t("settings.scope.device")}
      </Text>
    </View>
  );
}

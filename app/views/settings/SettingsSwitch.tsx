import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";

export function SettingsSwitch(props: {
  testID?: string;
  checked: () => boolean;
  disabled?: () => boolean;
  accessibilityLabel?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      selected={props.checked()}
      disabled={props.disabled?.() ?? false}
      class={`h-6 w-11 rounded-full p-0.5 flex-row items-center shrink-0 disabled:opacity-45 ${
        props.checked() ? "bg-primary justify-end" : "bg-muted justify-start"
      }`}
      onPress={() => props.onChange(!props.checked())}
    >
      <View class="h-5 w-5 rounded-full bg-card shadow-sm" />
    </Button>
  );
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

import { Switch } from "nsh/base";

export interface AppSwitchProps {
  testID?: string;
  checked: () => boolean;
  disabled?: () => boolean;
  accessibilityLabel?: string;
  onChange: (next: boolean) => void;
}

export function AppSwitch(props: AppSwitchProps) {
  return (
    <Switch
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      checked={props.checked()}
      disabled={props.disabled?.() ?? false}
      class="shrink-0 disabled:opacity-45"
      trackClass="h-6 w-11 rounded-full border p-0.5 flex-row items-center border-muted-foreground/60 bg-muted transition-colors duration-150 ease-out checked:border-primary checked:bg-primary"
      thumbClass="h-[18px] w-[18px] rounded-full bg-muted-foreground translate-x-0 transition duration-150 ease-out checked:translate-x-5 checked:bg-primary-foreground"
      onChange={(e: { checked: boolean }) => props.onChange(Boolean(e.checked))}
    />
  );
}

import { Text, View } from "nsh";

export type FieldStatus = "default" | "error" | "warning";

export function Field(props: {
  label: string;
  required?: boolean;
  helper?: () => string | null;
  error?: () => string | null;
  warning?: () => string | null;
  badge?: string;
  testID?: string;
  children: any;
}) {
  return (
    <View testID={props.testID} class="gap-1.5">
      <View class="flex-row items-center justify-between gap-2">
        <View class="flex-row items-center gap-1">
          <Text class="text-sm font-medium text-foreground">{props.label}</Text>
          {props.required ? <Text class="text-sm text-destructive">*</Text> : null}
        </View>
        {props.badge ? (
          <View class="rounded bg-muted px-1.5 py-0.5">
            <Text class="text-[11px] text-muted-foreground">{props.badge}</Text>
          </View>
        ) : null}
      </View>
      {props.children}
      {() => {
        const err = props.error?.();
        if (err) {
          return <Text class="text-xs text-destructive">{err}</Text>;
        }
        const warn = props.warning?.();
        if (warn) {
          return <Text class="text-xs text-warning">{warn}</Text>;
        }
        const help = props.helper?.();
        if (help) {
          return <Text class="text-xs text-muted-foreground">{help}</Text>;
        }
        return null;
      }}
    </View>
  );
}

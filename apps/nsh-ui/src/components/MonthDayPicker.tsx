import { signal, Text, View } from "nsh";
import { AppPopover } from "./AppPopover";

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

export interface MonthDayPickerProps {
  name: string;
  value: () => number | null;
  onChange: (day: number | null) => void;
  placeholder?: string;
  clearLabel?: string;
  daySuffix?: string;
  hintText?: string;
  disabled?: boolean;
  invalid?: () => boolean;
  cleanable?: boolean;
  triggerTestID?: string;
}

export function MonthDayPicker(props: MonthDayPickerProps) {
  const open = signal(false);
  const hovered = signal(false);

  const dayText = () => {
    const d = props.value();
    if (d === null) return props.placeholder ?? "选择日期";
    return props.daySuffix !== undefined ? `${d}${props.daySuffix}` : `${d} 日`;
  };

  const showClear = () =>
    props.cleanable !== false && props.value() !== null && (hovered() || open());

  const shellClass = () => {
    if (props.invalid?.()) return "border-destructive/80 bg-card";
    if (open()) return "border-primary/70 bg-card";
    return "border-border/80 bg-card hover:border-input";
  };

  const triggerNode = (
    <View
      testID={props.triggerTestID}
      role="button"
      class={`flex-row items-center justify-between rounded-[6px] border h-8 w-full px-2.5 gap-1.5 ${shellClass()} ${
        props.disabled ? "opacity-50" : ""
      }`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={() => {
        if (props.disabled) return;
        open.set(!open());
      }}
    >
      <Text
        class={`text-[13px] tabular-nums ${
          props.value() === null ? "text-muted-foreground" : "text-foreground"
        }`}
      >
        {dayText()}
      </Text>
      {() =>
        showClear() ? (
          <View
            role="button"
            accessibilityLabel={props.clearLabel ?? "清除"}
            class="w-5 h-5 items-center justify-center rounded-[4px] hover:bg-accent"
            onPress={() => {
              props.onChange(null);
            }}
          >
            <Text class="text-xs text-muted-foreground">×</Text>
          </View>
        ) : (
          <Text class="text-[10px] text-muted-foreground">▾</Text>
        )
      }
    </View>
  );

  return (
    <AppPopover
      name={`month-day-picker:${props.name}`}
      open={open}
      onOpenChange={(next) => open.set(next)}
      placement="bottom"
      align="start"
      offset={6}
      closeOnEscape
      closeOnPressOutside
      popupClass="rounded-[10px] border border-border bg-popover shadow-2xl p-2.5"
      trigger={triggerNode}
    >
      <View class="w-[264px] gap-2">
        <View class="flex-row flex-wrap">
          {DAYS.map((day) => {
            const selected = () => props.value() === day;
            return (
              <View style={{ width: "14.285%" }} class="p-[2px]">
                <View
                  role="button"
                  testID={`month-day-cell-${day}`}
                  class={`h-8 items-center justify-center rounded-[6px] ${
                    selected() ? "bg-primary" : "hover:bg-accent"
                  }`}
                  onPress={() => {
                    props.onChange(day);
                    open.set(false);
                  }}
                >
                  <Text
                    class={`text-[12px] tabular-nums ${
                      selected() ? "text-primary-foreground font-semibold" : "text-foreground"
                    }`}
                  >
                    {day}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>

        <View class="flex-row items-center justify-between pt-2 border-t border-border/70 gap-2">
          <Text class="text-[10px] text-muted-foreground flex-1">
            {props.hintText ?? "29–31 日遇小月自动取月末"}
          </Text>
          <If when={props.cleanable !== false}>
            <View
              role="button"
              class="rounded-[5px] px-2 h-6 items-center justify-center hover:bg-accent"
              onPress={() => {
                props.onChange(null);
                open.set(false);
              }}
            >
              <Text class="text-[11px] text-muted-foreground">{props.clearLabel ?? "清除"}</Text>
            </View>
          </If>
        </View>
      </View>
    </AppPopover>
  );
}

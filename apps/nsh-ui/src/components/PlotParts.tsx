import { Text, View } from "nsh";
import { chartPalette } from "./plot";

export interface PlotTooltipRow {
  label: string;
  value: string;
  color?: string;
  strong?: boolean;
}

export function PlotTooltipCard(props: {
  title: string;
  rows?: PlotTooltipRow[];
  footer?: string | null;
  minWidth?: number;
  testID?: string;
  children?: any;
}) {
  return (
    <View
      testID={props.testID}
      style={{
        backgroundColor: chartPalette().popover,
        borderColor: chartPalette().border,
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        gap: 4,
        minWidth: props.minWidth ?? 160,
      }}
    >
      <Text class="text-[11px] font-semibold text-foreground">{props.title}</Text>
      {props.rows?.map((row) => (
        <View class="flex-row items-center justify-between gap-4">
          <Text class="text-[11px] text-muted-foreground">{row.label}</Text>
          <Text
            class={`text-[11px] tabular-nums ${row.strong ? "font-semibold" : ""} ${
              row.color ? "" : "text-foreground"
            }`}
            style={row.color ? { color: row.color } : undefined}
          >
            {row.value}
          </Text>
        </View>
      ))}
      {props.children}
      {props.footer ? <Text class="text-[10px] text-muted-foreground">{props.footer}</Text> : null}
    </View>
  );
}

export function PlotLegendDot(props: { color: string; label: string; dashed?: boolean }) {
  return (
    <View class="flex-row items-center gap-1.5">
      <View
        style={{
          width: props.dashed ? 12 : 8,
          height: props.dashed ? 2 : 8,
          borderRadius: props.dashed ? 1 : 4,
          backgroundColor: props.color,
        }}
      />
      <Text class="text-[11px] text-muted-foreground">{props.label}</Text>
    </View>
  );
}

export function PlotKpiCell(props: {
  label: string;
  value: string;
  color?: string;
  testID?: string;
}) {
  return (
    <View class="gap-0.5 min-w-[78px]">
      <Text class="text-[11px] text-muted-foreground">{props.label}</Text>
      <Text
        testID={props.testID}
        class="text-[13px] font-semibold tabular-nums text-foreground"
        style={props.color ? { color: props.color } : undefined}
      >
        {props.value}
      </Text>
    </View>
  );
}

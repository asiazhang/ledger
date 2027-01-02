import { Text } from "nsh";
import { Button, type DataTableSort } from "nsh/base";

export function ReportSortHeader(props: {
  testID?: string;
  label: string;
  columnKey: string;
  sort: () => DataTableSort | null;
  onSort: (key: string, defaultDirection: "ascending" | "descending") => void;
  defaultDirection?: "ascending" | "descending";
  align?: "start" | "end";
  class?: string;
}) {
  const active = () => props.sort()?.key === props.columnKey;
  const direction = () => (active() ? props.sort()?.direction : null);
  const arrow = () => {
    const dir = direction();
    if (dir === "ascending") return "↑";
    if (dir === "descending") return "↓";
    return "↕";
  };
  const alignCls = () => (props.align === "end" ? "justify-end" : "justify-start");
  const defaultDir = () =>
    props.defaultDirection ?? (props.align === "end" ? "descending" : "ascending");

  return (
    <Button
      testID={props.testID}
      class={`flex-row items-center gap-0.5 rounded-[4px] py-0.5 hover:bg-accent/70 ${alignCls()} ${props.class ?? ""}`}
      onPress={() => props.onSort(props.columnKey, defaultDir())}
    >
      <Text
        class={`text-[11px] truncate ${
          active() ? "text-primary font-semibold" : "font-medium text-muted-foreground"
        }`}
      >
        {props.label}
      </Text>
      <Text
        class={`text-[10px] leading-[12px] shrink-0 ${
          active() ? "text-primary" : "text-muted-foreground/35"
        }`}
      >
        {arrow()}
      </Text>
    </Button>
  );
}

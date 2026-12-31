import { signal, Text, View } from "nsh";
import { Combobox, Select } from "nsh/base";
import { matchPinyinLabel, type PinyinOption } from "./pinyinFilter";
import { useOverlay } from "./useOverlay";

export interface PinyinComboboxProps {
  name: string;
  items: PinyinOption[];
  value: () => string | null;
  onChange: (value: string | null) => void;
  placeholder?: string;
  emptyText?: string;
  invalid?: () => boolean;
  disabled?: boolean;
  cleanable?: boolean;
  inputTestID?: string;
  showKeywordHint?: boolean;
}

export function PinyinCombobox(props: PinyinComboboxProps) {
  const open = signal(false);
  const query = signal("");

  useOverlay(`combobox:${props.name}`, open, () => {
    if (!open()) return false;
    open.set(false);
    return true;
  });

  const filteredItems = () => {
    const q = query().trim();
    if (!q) return props.items;
    return props.items.filter((item) => matchPinyinLabel(q, item.title, item.keywords));
  };

  return (
    <Combobox
      items={filteredItems()}
      value={props.value() ? [props.value() as string] : []}
      open={open()}
      query={query()}
      presentation="popover"
      filterable={false}
      cleanable={props.cleanable ?? true}
      disabled={props.disabled}
      placeholder={props.placeholder ?? "输入名称或拼音首字母"}
      inputTestID={props.inputTestID}
      onQueryChange={(e: any) => query.set(e.query ?? "")}
      onOpenChange={(e: any) => {
        open.set(Boolean(e.open));
        if (!e.open) query.set("");
      }}
      onChange={(e: any) => {
        const vals = (e.value as string[]) ?? [];
        props.onChange(vals[0] ?? null);
      }}
      class={`flex-row items-center rounded-[6px] border min-h-8 py-0.5 w-full px-2.5 gap-1 bg-card ${
        props.invalid?.()
          ? "border-destructive/80"
          : "border-border/80 hover:border-input focus-within:border-primary focus-within:outline-2 focus-within:outline-ring/70"
      }`}
      inputClass="flex-1 min-h-6 text-[13px] text-foreground placeholder:text-muted-foreground bg-transparent"
      clearButtonClass="w-6 h-6 items-center justify-center rounded hover:bg-accent"
      clearButton={<Text class="text-xs text-muted-foreground">×</Text>}
      triggerButton={
        <View class="w-6 h-6 items-center justify-center rounded hover:bg-accent">
          <Text class="text-xs text-muted-foreground">▾</Text>
        </View>
      }
      popupClass="rounded-lg border border-border bg-popover shadow-xl p-1"
      listClass="max-h-56"
      groupClass="px-2.5 pt-2 pb-1 text-[11px] font-medium text-muted-foreground"
      itemClass="flex-row items-center justify-between rounded-md px-2.5 py-2 hover:bg-accent focus:bg-accent disabled:opacity-40"
      renderItem={(entry: any) => (
        <View class="flex-row items-center justify-between flex-1">
          <View class="flex-row items-center gap-2">
            <Text
              class={`text-sm ${entry.selected ? "text-primary font-medium" : "text-foreground"}`}
            >
              {entry.title}
            </Text>
            {props.showKeywordHint !== false && entry.keywords?.[0] ? (
              <Text class="text-[11px] text-muted-foreground">{entry.keywords[0]}</Text>
            ) : null}
          </View>
          {entry.selected ? <Text class="text-xs text-primary font-medium">✓</Text> : null}
        </View>
      )}
      empty={
        <View class="py-6 items-center justify-center">
          <Text class="text-xs text-muted-foreground">{props.emptyText ?? "未找到匹配项"}</Text>
        </View>
      }
    />
  );
}

export interface SingleSelectOption {
  value: string;
  title: string;
  disabled?: boolean;
}

export interface SingleSelectProps {
  name: string;
  items: SingleSelectOption[];
  value: () => string;
  onChange: (value: string) => void;
  placeholder?: string;
  invalid?: () => boolean;
  disabled?: boolean;
  triggerTestID?: string;
}

export function SingleSelect(props: SingleSelectProps) {
  const open = signal(false);
  useOverlay(`select:${props.name}`, open, () => {
    if (!open()) return false;
    open.set(false);
    return true;
  });

  const currentLabel = () =>
    props.items.find((i) => i.value === props.value())?.title ?? props.placeholder ?? "请选择";

  return (
    <Select
      value={props.value()}
      open={open()}
      disabled={props.disabled}
      onOpenChange={(e: any) => open.set(Boolean(e.open))}
      onChange={(e: any) => {
        if (typeof e.value === "string") props.onChange(e.value);
      }}
      items={props.items}
      class="rounded-[6px] focus-visible:outline-2 focus-visible:outline-ring/70 focus-within:outline-2 focus-within:outline-ring/70"
      popupClass="rounded-lg border border-border bg-popover shadow-xl p-1"
      listClass="max-h-56"
      itemClass="group rounded-md px-3 py-2 text-[13px] text-popover-foreground hover:bg-accent focus:bg-accent selected:bg-primary/10 disabled:opacity-40"
      renderItem={(entry) => (
        <Text class="text-[13px] text-popover-foreground group-selected:text-primary group-selected:font-medium">
          {entry.title}
        </Text>
      )}
      trigger={
        <View
          testID={props.triggerTestID}
          class={`flex-row items-center justify-between rounded-[6px] border bg-card px-2.5 min-h-8 py-1 gap-2 w-full ${
            props.invalid?.()
              ? "border-destructive/80"
              : open()
                ? "border-primary"
                : "border-border/80 hover:border-input"
          }`}
        >
          <Text class="text-[13px] text-foreground">{currentLabel()}</Text>
          <Text class="text-[10px] text-muted-foreground">▾</Text>
        </View>
      }
    />
  );
}

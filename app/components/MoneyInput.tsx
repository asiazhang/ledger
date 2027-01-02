import { cleanup, effect, signal, Text, View, type InputRef } from "nsh";
import { Input, NumberInput } from "nsh/base";
import { centsToInputText, formatCentsFixed, parseYuanToCents } from "../money";

export interface MoneyInputProps {
  cents: () => number | null;
  onCentsChange: (cents: number | null) => void;
  onErrorChange?: (err: string | null) => void;
  minCents?: number;
  maxCents?: number;
  allowNegative?: boolean;
  required?: boolean;
  symbol?: string;
  suffix?: string;
  placeholder?: string;
  invalid?: () => boolean;
  disabled?: boolean;
  showCentHint?: boolean;
  inputTestID?: string;
  inputRef?: (ref: InputRef | null) => void;
  testID?: string;
}

export function MoneyInput(props: MoneyInputProps) {
  const draft = signal(centsToInputText(props.cents()));
  const focused = signal(false);
  const error = signal<string | null>(null);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastSyncedCents = props.cents();
  effect(() => {
    const c = props.cents();
    if (c !== lastSyncedCents) {
      lastSyncedCents = c;
      queueMicrotask(() => {
        if (!mounted || lastSyncedCents !== c) return;
        draft.set(centsToInputText(c));
        error.set(null);
        props.onErrorChange?.(null);
      });
    }
  });

  const validate = (raw: string, commit: boolean, normalizeDraft: boolean) => {
    const res = parseYuanToCents(raw, {
      minCents: props.minCents,
      maxCents: props.maxCents,
      allowNegative: props.allowNegative,
      required: props.required,
    });
    const nextError = res.ok ? null : (res.error ?? "金额无效");
    error.set(nextError);
    props.onErrorChange?.(nextError);
    if (res.ok && commit) {
      lastSyncedCents = res.cents;
      props.onCentsChange(res.cents);
      if (normalizeDraft) draft.set(centsToInputText(res.cents));
    }
    return res.ok;
  };

  const borderClass = () => {
    if (error() || props.invalid?.()) return "border-destructive/80";
    if (focused()) return "border-primary outline-2 outline-ring/70";
    return "border-border/80 hover:border-input";
  };

  return (
    <View testID={props.testID} class="gap-1">
      <View
        class={`flex-row items-center rounded-[6px] border min-h-8 py-0.5 w-full px-2.5 gap-1.5 bg-card ${borderClass()}`}
      >
        <Text class="text-[13px] font-medium text-muted-foreground">{props.symbol ?? "¥"}</Text>
        <Input
          ref={props.inputRef}
          testID={props.inputTestID}
          value={draft()}
          disabled={props.disabled}
          placeholder={props.placeholder ?? "0.00"}
          class="flex-1 min-h-6 text-[13px] tabular-nums text-foreground placeholder:text-muted-foreground bg-transparent"
          onFocus={() => focused.set(true)}
          onBlur={() => {
            focused.set(false);
            validate(draft(), true, true);
          }}
          onChange={(e: any) => {
            const text = String(e.text ?? e.value ?? "");
            draft.set(text);
            validate(text, true, false);
          }}
          onSubmit={() => validate(draft(), true, true)}
        />
        {props.suffix ? <Text class="text-xs text-muted-foreground">{props.suffix}</Text> : null}
      </View>
      {props.showCentHint ? (
        <Text class="text-[11px] text-muted-foreground">
          {() =>
            props.cents() === null
              ? "null"
              : `${props.cents()} 分（${formatCentsFixed(props.cents() as number, props.symbol ?? "¥")}）`
          }
        </Text>
      ) : null}
    </View>
  );
}

export function CountNumberInput(props: {
  value: () => number | null;
  onChange: (value: number | null) => void;
  onBlur?: (value: number | null) => void;
  onSubmit?: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  placeholder?: string;
  invalid?: () => boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  testID?: string;
}) {
  const widthClass = props.fullWidth ? "w-full" : "w-40";
  const borderClass = () =>
    props.invalid?.()
      ? "border-destructive/80"
      : "border-border/80 hover:border-input focus-within:border-primary focus-within:outline-2 focus-within:outline-ring/70";
  return (
    <NumberInput
      testID={props.testID}
      value={props.value()}
      disabled={props.disabled}
      placeholder={props.placeholder}
      onChange={(e: any) => props.onChange(e.value ?? null)}
      onBlur={() => props.onBlur?.(props.value())}
      onSubmit={(e: any) => props.onSubmit?.(e.value ?? null)}
      min={props.min ?? 0}
      max={props.max ?? 999}
      step={props.step ?? 1}
      controlsRight
      class={`flex-row items-center rounded-[6px] border bg-card min-h-8 ${widthClass} overflow-hidden ${borderClass()}`}
      inputClass="flex-1 min-h-8 py-1 px-2.5 text-[13px] tabular-nums text-foreground placeholder:text-muted-foreground bg-transparent"
      suffix={
        props.suffix ? (
          <Text class="text-xs text-muted-foreground pr-2">{props.suffix}</Text>
        ) : undefined
      }
      controlsClass="w-7 self-stretch min-h-8 border-l border-border/70"
      incrementButtonClass="flex-1 items-center justify-center hover:bg-accent"
      decrementButtonClass="flex-1 items-center justify-center border-t border-border/70 hover:bg-accent"
      incrementButton={<Text class="text-[10px] text-foreground">▲</Text>}
      decrementButton={<Text class="text-[10px] text-foreground">▼</Text>}
    />
  );
}

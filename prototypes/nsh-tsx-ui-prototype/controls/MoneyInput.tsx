import { effect, signal, Text, View } from "nsh";
import { Input, NumberInput } from "nsh/base";
import { centsToInputText, formatCentsFixed, parseYuanToCents } from "../money";

/** Integer-cent money input built on <Input> because nsh/base NumberInput lacks custom format/parse/precision props. */
export function MoneyInput(props: {
  cents: () => number | null;
  onCentsChange: (cents: number | null) => void;
  onErrorChange?: (err: string | null) => void;
  minCents?: number;
  maxCents?: number;
  required?: boolean;
  suffix?: string;
  placeholder?: string;
  inputTestID?: string;
}) {
  const draft = signal(centsToInputText(props.cents()));
  const focused = signal(false);
  const error = signal<string | null>(null);

  let lastSyncedCents = props.cents();
  effect(() => {
    const c = props.cents();
    if (c !== lastSyncedCents) {
      lastSyncedCents = c;
      if (!focused()) {
        draft.set(centsToInputText(c));
      }
    }
  });

  const validate = (raw: string, commit: boolean) => {
    const res = parseYuanToCents(raw, {
      minCents: props.minCents,
      maxCents: props.maxCents,
      required: props.required,
    });
    error.set(res.ok ? null : (res.error ?? "金额无效"));
    props.onErrorChange?.(res.ok ? null : (res.error ?? "金额无效"));
    if (res.ok && commit) {
      lastSyncedCents = res.cents;
      props.onCentsChange(res.cents);
      draft.set(centsToInputText(res.cents));
    }
    return res.ok;
  };

  return (
    <View class="gap-1">
      <View
        class={`flex-row items-center rounded-lg border h-9 w-56 px-2.5 gap-1.5 bg-card ${
          error() ? "border-destructive" : focused() ? "border-ring" : "border-input"
        }`}
      >
        <Text class="text-sm font-medium text-muted-foreground">¥</Text>
        <Input
          testID={props.inputTestID}
          value={draft()}
          placeholder={props.placeholder ?? "0.00"}
          class="flex-1 h-7 text-sm text-foreground bg-transparent"
          onFocus={() => focused.set(true)}
          onBlur={() => {
            focused.set(false);
            validate(draft(), true);
          }}
          onChange={(e: any) => {
            const text = String(e.text ?? e.value ?? "");
            draft.set(text);
            const res = parseYuanToCents(text, {
              minCents: props.minCents,
              maxCents: props.maxCents,
              required: props.required,
            });
            error.set(res.ok ? null : (res.error ?? null));
            props.onErrorChange?.(res.ok ? null : (res.error ?? null));
            if (res.ok) {
              lastSyncedCents = res.cents;
              props.onCentsChange(res.cents);
            }
          }}
          onSubmit={() => validate(draft(), true)}
        />
        {props.suffix ? <Text class="text-xs text-muted-foreground">{props.suffix}</Text> : null}
      </View>
      <Text class="text-[11px] text-muted-foreground">
        整数分值：
        {props.cents() === null
          ? "null"
          : `${props.cents()} 分（${formatCentsFixed(props.cents() as number)}）`}
      </Text>
    </View>
  );
}

/** Counterpart using nsh/base NumberInput for integer counts (no cent-format seam). */
export function CountNumberInput(props: {
  value: () => number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
}) {
  return (
    <NumberInput
      value={props.value()}
      onChange={(e: any) => props.onChange(e.value ?? null)}
      min={props.min ?? 0}
      max={props.max ?? 999}
      step={props.step ?? 1}
      controlsRight
      class="flex-row items-center rounded-lg border border-input bg-card h-9 w-40 overflow-hidden focus-within:border-ring"
      inputClass="flex-1 h-9 px-2.5 text-sm text-foreground bg-transparent"
      suffix={
        props.suffix ? (
          <Text class="text-xs text-muted-foreground pr-2">{props.suffix}</Text>
        ) : undefined
      }
      controlsClass="w-7 h-9 border-l border-border"
      incrementButtonClass="flex-1 items-center justify-center hover:bg-accent"
      decrementButtonClass="flex-1 items-center justify-center border-t border-border hover:bg-accent"
      incrementButton={<Text class="text-[10px] text-foreground">▲</Text>}
      decrementButton={<Text class="text-[10px] text-foreground">▼</Text>}
    />
  );
}

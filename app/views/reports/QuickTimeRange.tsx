import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Toggle, ToggleGroup } from "nsh/base";
import { LedgerReports } from "../../api";
import { t } from "nsh/i18n";
import type { ReportDateRange } from "../../types";
import { UnifiedPeriodPicker } from "../../components/UnifiedPeriodPicker";
import { subscribeLedgerChanged } from "../../state/referenceStore";
import {
  DATED_TIME_PERIOD_PRESETS,
  canStepPeriod,
  derivePeriodBoundary,
  formatPeriodLabel,
  isPeriodWithinBoundary,
  matchPreset,
  periodRange,
  periodToPickerValue,
  pickerValueToPeriod,
  presetRange,
  rangeToPeriod,
  stepPeriod,
  type DatedTimePeriodPreset,
  type NullableDateRange,
} from "./timePeriod";

export interface QuickTimeRangeProps {
  value: () => NullableDateRange;
  onChange: (range: NullableDateRange) => void;
  presets?: readonly DatedTimePeriodPreset[];
  testIDPrefix?: string;
  showShortcutHints?: boolean;
}

export function QuickTimeRange(props: QuickTimeRangeProps) {
  const dateRange = signal<ReportDateRange | null>(null);
  const presets = () => props.presets ?? DATED_TIME_PERIOD_PRESETS;
  const prefix = () => props.testIDPrefix ?? "quick-range";

  const loadRange = async () => {
    try {
      const res = (await LedgerReports.reportDateRange()) as ReportDateRange | null;
      if (res) dateRange.set(res);
    } catch {}
  };

  let mounted = true;
  effect(() => {
    if (!mounted) return;
    queueMicrotask(() => {
      if (mounted) void loadRange();
    });
  });

  const ledgerSub = subscribeLedgerChanged(
    () => {
      void loadRange();
    },
    { scopes: ["transactions"] },
  );

  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
  });

  const activePreset = () => {
    const v = props.value();
    return matchPreset(v.from, v.to, new Date());
  };

  const currentPeriod = () => {
    const v = props.value();
    return rangeToPeriod(v.from, v.to);
  };

  const boundary = () => {
    const p = currentPeriod();
    const dr = dateRange();
    if (!p || !dr) return null;
    return derivePeriodBoundary(p.unit, dr, new Date());
  };

  const canPrev = () => {
    const p = currentPeriod();
    return p !== null && canStepPeriod(p, -1, boundary());
  };

  const canNext = () => {
    const p = currentPeriod();
    return p !== null && canStepPeriod(p, 1, boundary());
  };

  const handleStep = (delta: -1 | 1) => {
    const p = currentPeriod();
    if (!p || !canStepPeriod(p, delta, boundary())) return;
    props.onChange(periodRange(stepPeriod(p, delta)));
  };

  const presetLabel = (preset: DatedTimePeriodPreset): string => {
    switch (preset) {
      case "month":
        return t("quickTimeRange.period.month");
      case "quarter":
        return t("quickTimeRange.period.quarter");
      case "year":
        return t("quickTimeRange.period.year");
      case "lastYear":
        return t("quickTimeRange.period.lastYear");
    }
  };

  const presetShortcut = (preset: DatedTimePeriodPreset): string | null => {
    if (!props.showShortcutHints) return null;
    switch (preset) {
      case "month":
        return "m";
      case "quarter":
        return "q";
      case "year":
        return "y";
      case "lastYear":
        return null;
    }
  };

  return (
    <View testID={prefix()} class="flex-row flex-wrap items-center justify-between gap-2">
      <View class="flex-row flex-wrap items-center gap-1.5 min-w-0 max-w-full">
        <ToggleGroup
          axis="horizontal"
          class="flex-row flex-wrap items-center rounded-[8px] border border-border bg-card p-0.5 gap-0.5 max-w-full"
        >
          <Each of={presets()} key={(p) => p}>
            {(preset) => {
              const selected = () => activePreset() === preset();
              const hint = () => presetShortcut(preset());
              return (
                <Toggle
                  testID={`${prefix()}-preset-${preset()}`}
                  pressed={selected()}
                  class={`h-7 px-2.5 rounded-[6px] flex-row items-center justify-center gap-1 ${
                    selected() ? "bg-primary/15 border border-primary/40" : "hover:bg-accent"
                  }`}
                  onChange={() => {
                    props.onChange(presetRange(preset(), new Date()));
                  }}
                >
                  <View class="flex-row items-baseline gap-1">
                    <Text
                      class={`text-[12px] whitespace-nowrap ${
                        selected() ? "text-primary font-semibold" : "text-foreground"
                      }`}
                    >
                      {presetLabel(preset())}
                    </Text>
                    <If when={hint() !== null}>
                      <Text
                        class={`text-[10px] ${
                          selected() ? "text-primary/75" : "text-muted-foreground"
                        }`}
                      >
                        {hint() ?? ""}
                      </Text>
                    </If>
                  </View>
                </Toggle>
              );
            }}
          </Each>
        </ToggleGroup>

        <If when={currentPeriod() !== null}>
          <View class="flex-row items-center gap-1">
            <Button
              testID={`${prefix()}-prev`}
              disabled={!canPrev()}
              accessibilityLabel={t("quickTimeRange.period.prev")}
              class={`${
                props.showShortcutHints ? "px-2" : "w-7"
              } h-7 rounded-[7px] border border-border bg-card flex-row items-center justify-center gap-1 ${
                canPrev() ? "hover:bg-accent" : "opacity-40"
              }`}
              onPress={() => {
                handleStep(-1);
              }}
            >
              <Text class="text-[13px] text-foreground">‹</Text>
              <If when={Boolean(props.showShortcutHints)}>
                <Text class="text-[10px] text-muted-foreground">,</Text>
              </If>
            </Button>
            <View class="w-[144px]">
              <UnifiedPeriodPicker
                name={`${prefix()}-period`}
                mode={currentPeriod()?.unit ?? "month"}
                value={() => {
                  const p = currentPeriod();
                  return p ? periodToPickerValue(p) : null;
                }}
                onChange={(nextVal) => {
                  if (!nextVal) return;
                  const unit = currentPeriod()?.unit ?? "month";
                  const parsed = pickerValueToPeriod(unit, nextVal);
                  if (!parsed) return;
                  props.onChange(periodRange(parsed));
                }}
                cleanable={false}
                isDisabled={(candidate) => {
                  const b = boundary();
                  const unit = currentPeriod()?.unit ?? "month";
                  if (!b) return false;
                  const parsed = pickerValueToPeriod(unit, candidate);
                  if (!parsed) return false;
                  return !isPeriodWithinBoundary(parsed, b);
                }}
                inputTestID={`${prefix()}-period-input`}
              />
            </View>
            <Button
              testID={`${prefix()}-next`}
              disabled={!canNext()}
              accessibilityLabel={t("quickTimeRange.period.next")}
              class={`${
                props.showShortcutHints ? "px-2" : "w-7"
              } h-7 rounded-[7px] border border-border bg-card flex-row items-center justify-center gap-1 ${
                canNext() ? "hover:bg-accent" : "opacity-40"
              }`}
              onPress={() => {
                handleStep(1);
              }}
            >
              <If when={Boolean(props.showShortcutHints)}>
                <Text class="text-[10px] text-muted-foreground">.</Text>
              </If>
              <Text class="text-[13px] text-foreground">›</Text>
            </Button>
          </View>
        </If>
      </View>

      <Text testID={`${prefix()}-label`} class="text-[12px] text-muted-foreground tabular-nums">
        {() => {
          const v = props.value();
          const p = currentPeriod();
          if (p) {
            return `${formatPeriodLabel(p)} (${v.from} ~ ${v.to})`;
          }
          if (v.from && v.to) return `${v.from} ~ ${v.to}`;
          return t("quickTimeRange.periodLabel.none");
        }}
      </Text>
    </View>
  );
}

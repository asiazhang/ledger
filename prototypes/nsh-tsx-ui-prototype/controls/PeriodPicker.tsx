import { cleanup, effect, keymap, Text, View, type ViewRef } from "nsh";
import { CalendarEntry, DatePicker, Input, Popover } from "nsh/base";
import { signal } from "nsh";
import {
  decadeStart,
  extractYear,
  formatPeriodDisplay,
  isoDateToMs,
  pad2,
  parseManualPeriod,
  periodPlaceholder,
  type PeriodMode,
} from "../dateUtils";
import { createOverlayToken } from "../overlayRegistry";

const MONTHS = [
  "1月",
  "2月",
  "3月",
  "4月",
  "5月",
  "6月",
  "7月",
  "8月",
  "9月",
  "10月",
  "11月",
  "12月",
];
const QUARTERS = ["Q1 (1-3月)", "Q2 (4-6月)", "Q3 (7-9月)", "Q4 (10-12月)"];
const WEEKDAY_CN = ["日", "一", "二", "三", "四", "五", "六"];

function isDateDisabledByMatcher(
  iso: string,
  matcher?: { before?: string; after?: string; fn?: (d: string) => boolean },
): boolean {
  if (!matcher) return false;
  if (matcher.before && iso < matcher.before) return true;
  if (matcher.after && iso > matcher.after) return true;
  if (matcher.fn && matcher.fn(iso)) return true;
  return false;
}

export interface PeriodPickerProps {
  mode: PeriodMode;
  name: string;
  value: () => string | null;
  onChange: (value: string | null) => void;
  onTimestampChange?: (ms: number | null) => void;
  externalError?: () => string | null;
  disabled?: () => boolean;
  cleanable?: boolean;
  presets?: { label: string; value: string }[];
  dateMatcher?: { before?: string; after?: string; fn?: (d: string) => boolean };
  isPeriodDisabled?: (value: string) => boolean;
  openSignal?: { get: () => boolean; set: (v: boolean) => void };
  inputTestID?: string;
  toggleTestID?: string;
  clearTestID?: string;
  today?: string;
}

export function PeriodPicker(props: PeriodPickerProps) {
  const internalOpen = signal(false);
  const open = () => (props.openSignal ? props.openSignal.get() : internalOpen());
  const setOpen = (v: boolean) => {
    if (props.openSignal) props.openSignal.set(v);
    else internalOpen.set(v);
  };

  const draft = signal(props.value() ?? "");
  const parseError = signal<string | null>(null);
  const focused = signal(false);
  const inputEditing = signal(false);

  // Sync draft text only when external value changes while not actively editing.
  let lastSyncedValue = props.value();
  effect(() => {
    const v = props.value();
    if (v !== lastSyncedValue) {
      lastSyncedValue = v;
      if (!inputEditing()) {
        draft.set(v ?? "");
      }
    }
  });

  // Overlay suppression registration
  const overlay = createOverlayToken(`period:${props.name}`, () => {
    if (!open()) return false;
    setOpen(false);
    return true;
  });
  effect(() => {
    overlay.set(open());
  });
  cleanup(() => overlay.set(false));

  const viewYear = signal(extractYear(props.value(), 2026));
  const activeIdx = signal(0);
  let gridRef: ViewRef | null = null;

  const commitValue = (next: string | null) => {
    props.onChange(next);
    if (props.mode === "date" && props.onTimestampChange) {
      props.onTimestampChange(isoDateToMs(next));
    }
    draft.set(next ?? "");
    parseError.set(null);
  };

  const applyManualDraft = (raw: string) => {
    const parsed = parseManualPeriod(props.mode, raw);
    if (!parsed.ok) {
      parseError.set(parsed.error ?? "格式无效");
      return false;
    }
    if (parsed.value !== null) {
      if (props.mode === "date" && isDateDisabledByMatcher(parsed.value, props.dateMatcher)) {
        parseError.set("该日期不在可选范围内");
        return false;
      }
      if (props.mode !== "date" && props.isPeriodDisabled?.(parsed.value)) {
        parseError.set("该期间不在可选范围内");
        return false;
      }
    }
    commitValue(parsed.value);
    return true;
  };

  const activeError = () => parseError() ?? props.externalError?.() ?? null;
  const isDisabledNow = () => props.disabled?.() ?? false;

  const shellBorder = () => {
    if (isDisabledNow()) return "border-border bg-muted opacity-60";
    if (activeError()) return "border-destructive bg-card";
    if (focused() || open()) return "border-ring bg-card";
    return "border-input bg-card";
  };

  const cellValueAt = (yr: number, idx: number): string => {
    if (props.mode === "month") return `${yr}-${pad2(idx + 1)}`;
    if (props.mode === "quarter") return `${yr}-Q${idx + 1}`;
    return String(decadeStart(yr) + idx);
  };

  const maxIdx = () => (props.mode === "quarter" ? 3 : props.mode === "year" ? 9 : 11);
  const cols = () => (props.mode === "quarter" ? 2 : 4);

  const syncPopoverStateOnOpen = () => {
    const curVal = props.value();
    const yr = extractYear(curVal, 2026);
    viewYear.set(yr);
    if (curVal) {
      if (props.mode === "month") {
        const m = Number(curVal.slice(5, 7));
        if (m >= 1 && m <= 12) activeIdx.set(m - 1);
      } else if (props.mode === "quarter") {
        const q = Number(curVal.slice(6, 7));
        if (q >= 1 && q <= 4) activeIdx.set(q - 1);
      } else if (props.mode === "year") {
        activeIdx.set(Math.max(0, Math.min(9, Number(curVal) - decadeStart(yr))));
      }
    } else {
      activeIdx.set(0);
    }
  };

  const stepPage = (delta: -1 | 1) => {
    viewYear.set(viewYear() + (props.mode === "year" ? delta * 10 : delta));
  };

  const handleGridKey = (key: string) => {
    const k = key.toLowerCase();
    const c = cols();
    const last = maxIdx();
    if (k === "arrowright" || k === "right") {
      if (activeIdx() < last) activeIdx.set(activeIdx() + 1);
      else {
        stepPage(1);
        activeIdx.set(0);
      }
      return true;
    }
    if (k === "arrowleft" || k === "left") {
      if (activeIdx() > 0) activeIdx.set(activeIdx() - 1);
      else {
        stepPage(-1);
        activeIdx.set(last);
      }
      return true;
    }
    if (k === "arrowdown" || k === "down") {
      const next = activeIdx() + c;
      if (next <= last) activeIdx.set(next);
      return true;
    }
    if (k === "arrowup" || k === "up") {
      const next = activeIdx() - c;
      if (next >= 0) activeIdx.set(next);
      return true;
    }
    if (k === "pageup") {
      stepPage(-1);
      return true;
    }
    if (k === "pagedown") {
      stepPage(1);
      return true;
    }
    if (k === "enter" || k === "return") {
      const v = cellValueAt(viewYear(), activeIdx());
      if (!props.isPeriodDisabled?.(v)) {
        commitValue(v);
        setOpen(false);
      }
      return true;
    }
    if (k === "escape") {
      setOpen(false);
      return true;
    }
    return false;
  };

  // Bind period-grid keyboard navigation while popup is open (uses NSH keymap API
  // so arrow keys/Enter work even before a child cell is manually clicked).
  effect(() => {
    if (!open() || props.mode === "date") return;
    const unbinds = [
      keymap.bind("left", () => handleGridKey("left"), { overFocused: true }),
      keymap.bind("right", () => handleGridKey("right"), { overFocused: true }),
      keymap.bind("up", () => handleGridKey("up"), { overFocused: true }),
      keymap.bind("down", () => handleGridKey("down"), { overFocused: true }),
      keymap.bind("pageup", () => handleGridKey("pageup"), { overFocused: true }),
      keymap.bind("pagedown", () => handleGridKey("pagedown"), { overFocused: true }),
      keymap.bind("enter", () => handleGridKey("enter"), { overFocused: true }),
    ];
    return () => {
      for (const u of unbinds) u();
    };
  });

  if (props.mode === "date") {
    const matcher = props.dateMatcher
      ? (props.dateMatcher.fn ??
        (props.dateMatcher.before || props.dateMatcher.after
          ? { before: props.dateMatcher.before ?? null, after: props.dateMatcher.after ?? null }
          : null))
      : null;

    return (
      <View class="gap-1">
        <View
          class={`flex-row items-center rounded-lg border h-9 w-64 px-2 gap-1 ${shellBorder()}`}
        >
          <Input
            testID={props.inputTestID}
            value={draft()}
            disabled={isDisabledNow()}
            placeholder={periodPlaceholder("date")}
            class="flex-1 h-7 text-sm text-foreground bg-transparent px-1"
            onFocus={() => {
              focused.set(true);
              inputEditing.set(true);
            }}
            onBlur={() => {
              focused.set(false);
              applyManualDraft(draft());
              inputEditing.set(false);
            }}
            onChange={(e: any) => {
              draft.set(e.text ?? e.value ?? "");
              if (parseError()) parseError.set(null);
            }}
            onSubmit={() => {
              applyManualDraft(draft());
              inputEditing.set(false);
            }}
          />
          {() =>
            props.cleanable !== false && props.value() && !isDisabledNow() ? (
              <View
                role="button"
                testID={props.clearTestID}
                accessibilityLabel="清除日期"
                class="w-6 h-6 items-center justify-center rounded hover:bg-accent"
                onPress={() => commitValue(null)}
              >
                <Text class="text-xs text-muted-foreground">×</Text>
              </View>
            ) : null
          }
          <DatePicker
            open={open()}
            onOpenChange={(e: any) => {
              if (isDisabledNow() && e.open) return;
              setOpen(Boolean(e.open));
            }}
            value={props.value()}
            onChange={(e: any) => {
              const next = (e.value as string | null) ?? null;
              commitValue(next);
              setOpen(false);
            }}
            cleanable={props.cleanable !== false}
            disabled={isDisabledNow()}
            disabledMatcher={matcher}
            dateFormat="%Y-%m-%d"
            presets={props.presets ?? (props.today ? [{ label: "今天", value: props.today }] : [])}
            popupClass="rounded-xl border border-border bg-popover shadow-xl p-3"
            contentClass="flex-col gap-2"
            presetsClass="flex-row items-center gap-1 pb-2 border-b border-border"
            presetClass="rounded-md border border-border bg-card px-2.5 h-7 items-center justify-center hover:bg-accent"
            presetStyle={{ fontSize: 12 }}
            calendarClass="w-64 gap-1"
            headerClass="flex-row items-center justify-between px-1 pb-1"
            itemClass="items-center justify-center rounded-md hover:bg-accent"
            clearButtonClass="rounded px-2 py-1 hover:bg-accent"
            footer={
              <View class="flex-row items-center justify-between pt-2 border-t border-border">
                <Text class="text-[11px] text-muted-foreground">方向键/Enter 选择 · Esc 关闭</Text>
                {() =>
                  props.value() ? (
                    <View
                      role="button"
                      class="rounded-md px-2 py-1 hover:bg-accent"
                      onPress={() => {
                        commitValue(null);
                        setOpen(false);
                      }}
                    >
                      <Text class="text-xs text-primary">清除</Text>
                    </View>
                  ) : null
                }
              </View>
            }
            trigger={
              <View
                role="button"
                testID={props.toggleTestID}
                accessibilityLabel="打开日历"
                class="w-7 h-7 items-center justify-center rounded hover:bg-accent"
              >
                <Text class="text-sm text-muted-foreground">▾</Text>
              </View>
            }
            renderItem={(entry: CalendarEntry) => {
              if (entry.kind === "previous") {
                return (
                  <View class="w-8 h-8 items-center justify-center rounded-md hover:bg-accent">
                    <Text class="text-base text-foreground">‹</Text>
                  </View>
                );
              }
              if (entry.kind === "next") {
                return (
                  <View class="w-8 h-8 items-center justify-center rounded-md hover:bg-accent">
                    <Text class="text-base text-foreground">›</Text>
                  </View>
                );
              }
              if (entry.kind === "weekday") {
                return (
                  <View class="w-8 h-7 items-center justify-center">
                    <Text class="text-xs text-muted-foreground">{WEEKDAY_CN[entry.value]}</Text>
                  </View>
                );
              }
              if (entry.kind === "monthToggle") {
                return <Text class="text-sm font-medium text-foreground">{entry.month}月</Text>;
              }
              if (entry.kind === "yearToggle") {
                return <Text class="text-sm font-medium text-foreground">{entry.year}年</Text>;
              }
              if (entry.kind === "month") {
                return (
                  <View class="h-9 items-center justify-center rounded-md">
                    <Text class="text-xs text-foreground">{entry.value}月</Text>
                  </View>
                );
              }
              if (entry.kind === "year") {
                return (
                  <View class="h-9 items-center justify-center rounded-md">
                    <Text class="text-xs text-foreground">{entry.value}</Text>
                  </View>
                );
              }
              const sel = entry.date === props.value();
              const isToday = entry.today;
              const disabledDay = entry.date
                ? isDateDisabledByMatcher(entry.date, props.dateMatcher)
                : false;
              return (
                <View
                  class={`w-8 h-8 items-center justify-center rounded-md ${
                    sel
                      ? "bg-primary"
                      : disabledDay
                        ? "opacity-35"
                        : isToday
                          ? "border border-ring"
                          : ""
                  }`}
                >
                  <Text
                    class={`text-xs ${
                      sel
                        ? "text-primary-foreground font-medium"
                        : entry.outside || disabledDay
                          ? "text-muted-foreground/60"
                          : "text-foreground"
                    }`}
                  >
                    {entry.value}
                  </Text>
                </View>
              );
            }}
          />
        </View>
        {() =>
          activeError() ? <Text class="text-xs text-destructive">{activeError()}</Text> : null
        }
      </View>
    );
  }

  // Self-built Popover picker for month / quarter / year modes with manual typing & keyboard nav
  const labels = () => {
    if (props.mode === "month") return MONTHS;
    if (props.mode === "quarter") return QUARTERS;
    const base = decadeStart(viewYear());
    return Array.from({ length: 10 }, (_, i) => String(base + i));
  };

  const headerTitle = () => {
    if (props.mode === "year") {
      const base = decadeStart(viewYear());
      return `${base} - ${base + 9}`;
    }
    return `${viewYear()} 年`;
  };

  const cellWidth = () => (props.mode === "quarter" ? "50%" : "25%");

  return (
    <View class="gap-1">
      <Popover
        open={open()}
        onOpenChange={(e: any) => {
          if (isDisabledNow() && e.open) return;
          if (e.open) {
            syncPopoverStateOnOpen();
          }
          setOpen(Boolean(e.open));
          if (e.open) {
            setTimeout(() => gridRef?.focus?.(), 0);
          }
        }}
        placement="bottom"
        align="start"
        offset={4}
        closeOnEscape
        closeOnPressOutside
        popupClass="rounded-xl border border-border bg-popover shadow-xl p-3"
        trigger={
          <View
            class={`flex-row items-center rounded-lg border h-9 w-64 px-2 gap-1 ${shellBorder()}`}
          >
            <Input
              testID={props.inputTestID}
              value={draft()}
              disabled={isDisabledNow()}
              placeholder={periodPlaceholder(props.mode)}
              class="flex-1 h-7 text-sm text-foreground bg-transparent px-1"
              onFocus={() => {
                focused.set(true);
                inputEditing.set(true);
              }}
              onBlur={() => {
                focused.set(false);
                applyManualDraft(draft());
                inputEditing.set(false);
              }}
              onChange={(e: any) => {
                draft.set(e.text ?? e.value ?? "");
                if (parseError()) parseError.set(null);
              }}
              onSubmit={() => {
                if (applyManualDraft(draft())) {
                  setOpen(false);
                }
                inputEditing.set(false);
              }}
            />
            {() =>
              props.cleanable !== false && props.value() && !isDisabledNow() ? (
                <View
                  role="button"
                  testID={props.clearTestID}
                  accessibilityLabel="清除"
                  class="w-6 h-6 items-center justify-center rounded hover:bg-accent"
                  onPress={() => commitValue(null)}
                >
                  <Text class="text-xs text-muted-foreground">×</Text>
                </View>
              ) : null
            }
            <View
              role="button"
              testID={props.toggleTestID}
              accessibilityLabel={`打开${props.mode}选择器`}
              class="w-7 h-7 items-center justify-center rounded hover:bg-accent"
              onPress={() => {
                if (isDisabledNow()) return;
                if (!open()) syncPopoverStateOnOpen();
                setOpen(!open());
              }}
            >
              <Text class="text-sm text-muted-foreground">▾</Text>
            </View>
          </View>
        }
      >
        <View
          ref={(el: ViewRef) => {
            gridRef = el;
          }}
          focusable
          class="w-64 gap-2"
          onKeyDown={(e: any) => {
            if (handleGridKey(String(e.key ?? ""))) {
              // handled
            }
          }}
        >
          <View class="flex-row items-center justify-between px-1">
            <View
              role="button"
              accessibilityLabel="上一页"
              class="w-8 h-8 items-center justify-center rounded-md hover:bg-accent"
              onPress={() => stepPage(-1)}
            >
              <Text class="text-base text-foreground">‹</Text>
            </View>
            <Text class="text-sm font-medium text-foreground">{headerTitle()}</Text>
            <View
              role="button"
              accessibilityLabel="下一页"
              class="w-8 h-8 items-center justify-center rounded-md hover:bg-accent"
              onPress={() => stepPage(1)}
            >
              <Text class="text-base text-foreground">›</Text>
            </View>
          </View>

          <View class="flex-row flex-wrap">
            {() =>
              labels().map((label, i) => {
                const v = cellValueAt(viewYear(), i);
                const sel = props.value() === v;
                const active = activeIdx() === i;
                const dis = props.isPeriodDisabled?.(v) ?? false;
                return (
                  <View style={{ width: cellWidth() }} class="p-0.5">
                    <View
                      role="button"
                      class={`h-9 items-center justify-center rounded-md border ${
                        sel
                          ? "bg-primary border-primary"
                          : dis
                            ? "border-transparent opacity-35"
                            : active
                              ? "border-ring bg-primary/10"
                              : "border-transparent hover:bg-accent"
                      }`}
                      onPress={() => {
                        if (dis) return;
                        commitValue(v);
                        setOpen(false);
                      }}
                    >
                      <Text
                        class={`text-xs ${
                          sel
                            ? "text-primary-foreground font-medium"
                            : dis
                              ? "text-muted-foreground"
                              : active
                                ? "text-primary font-medium"
                                : "text-foreground"
                        }`}
                      >
                        {label}
                      </Text>
                    </View>
                  </View>
                );
              })
            }
          </View>

          <View class="flex-row items-center justify-between pt-1 border-t border-border">
            <Text class="text-[11px] text-muted-foreground">方向键/PgUp/PgDn/Enter</Text>
            <View class="flex-row items-center gap-2">
              {() =>
                props.value() ? (
                  <View
                    role="button"
                    class="rounded-md px-2 py-1 hover:bg-accent"
                    onPress={() => {
                      commitValue(null);
                      setOpen(false);
                    }}
                  >
                    <Text class="text-xs text-primary">清除</Text>
                  </View>
                ) : null
              }
            </View>
          </View>
        </View>
      </Popover>
      {() =>
        activeError() ? (
          <Text class="text-xs text-destructive">{activeError()}</Text>
        ) : props.value() ? (
          <Text class="text-[11px] text-muted-foreground">
            展示：{formatPeriodDisplay(props.mode, props.value())}
          </Text>
        ) : null
      }
    </View>
  );
}

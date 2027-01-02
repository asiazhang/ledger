import { cleanup, effect, keymap, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  decadeStart,
  extractYear,
  formatPeriodDisplay,
  pad2,
  parseManualPeriod,
  periodPlaceholder,
  type PeriodMode,
} from "../dateUtils";
import { AppPopover } from "./AppPopover";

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

const QUARTERS = [
  { label: "Q1", sub: "1–3月" },
  { label: "Q2", sub: "4–6月" },
  { label: "Q3", sub: "7–9月" },
  { label: "Q4", sub: "10–12月" },
];

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

function formatIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function localTodayIso(): string {
  return formatIsoDate(new Date());
}

function quarterOfIsoDate(iso: string): string {
  const year = extractYear(iso, new Date().getFullYear());
  const month = extractMonth1(iso, 1);
  const q = Math.floor((month - 1) / 3) + 1;
  return `${year}-Q${q}`;
}

function CalendarIcon(props: { muted?: boolean }) {
  const stroke = props.muted ? "border-muted-foreground/70" : "border-foreground/70";
  const dot = props.muted ? "bg-muted-foreground/70" : "bg-foreground/70";
  return (
    <View class={`w-3.5 h-3.5 rounded-[3px] border ${stroke} justify-between overflow-hidden`}>
      <View class={`h-[3px] w-full ${dot} opacity-35`} />
      <View class="flex-row justify-around pb-[2px] px-[1px]">
        <View class={`w-[2px] h-[2px] rounded-full ${dot}`} />
        <View class={`w-[2px] h-[2px] rounded-full ${dot}`} />
      </View>
    </View>
  );
}

interface DayCell {
  iso: string;
  day: number;
  outside: boolean;
}

function buildMonthGrid(year: number, month1: number): DayCell[] {
  const first = new Date(year, month1 - 1, 1);
  const lead = (first.getDay() + 6) % 7;
  const cells: DayCell[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(year, month1 - 1, 1 - lead + i);
    const iso = formatIsoDate(d);
    cells.push({
      iso,
      day: d.getDate(),
      outside: d.getMonth() + 1 !== month1 || d.getFullYear() !== year,
    });
  }
  return cells;
}

function stepIsoDay(iso: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta);
  return formatIsoDate(d);
}

export function shiftIsoMonth(iso: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const base = new Date(Number(m[1]), Number(m[2]) - 1 + delta, 1);
  const daysInMonth = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  const clampedDay = Math.min(Number(m[3]), daysInMonth);
  return formatIsoDate(new Date(base.getFullYear(), base.getMonth(), clampedDay));
}

export function stepPeriodValue(mode: PeriodMode, value: string, delta: number): string {
  if (mode === "date") return stepIsoDay(value, delta);
  if (mode === "month") {
    const m = /^(\d{4})-(\d{2})$/.exec(value);
    if (!m) return value;
    const d = new Date(Number(m[1]), Number(m[2]) - 1 + delta, 1);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  }
  if (mode === "quarter") {
    const m = /^(\d{4})-Q([1-4])$/.exec(value);
    if (!m) return value;
    const total = Number(m[1]) * 4 + (Number(m[2]) - 1) + delta;
    const y = Math.floor(total / 4);
    const q = (((total % 4) + 4) % 4) + 1;
    return `${y}-Q${q}`;
  }
  const y = Number(value);
  return Number.isFinite(y) ? String(y + delta) : value;
}

function extractMonth1(value: string | null, fallback = 12): number {
  if (!value) return fallback;
  const m = /^\d{4}-(\d{2})/.exec(value);
  const mo = m ? Number(m[1]) : fallback;
  return mo >= 1 && mo <= 12 ? mo : fallback;
}

export interface UnifiedPeriodPickerProps {
  mode: PeriodMode;
  name: string;
  value: () => string | null;
  onChange: (value: string | null) => void;
  today?: string;
  showStepper?: boolean;
  stepShortcutHints?: [string, string];
  compact?: boolean;
  isDisabled?: (value: string) => boolean;
  cleanable?: boolean;
  placeholder?: string;
  inputTestID?: string;
  invalid?: () => boolean;
  focusable?: boolean;
}

export function UnifiedPeriodPicker(props: UnifiedPeriodPickerProps) {
  const today = props.today ?? localTodayIso();
  const todayYear = extractYear(today, new Date().getFullYear());
  const todayMonth = extractMonth1(today, 1);
  const currentQuarter = quarterOfIsoDate(today);

  const open = signal(false);
  const hovered = signal(false);
  const focused = signal(false);
  const editing = signal(false);
  const draft = signal(props.value() ?? "");
  const error = signal<string | null>(null);

  const panelView = signal<"day" | "month" | "year">(
    props.mode === "date"
      ? "day"
      : props.mode === "month"
        ? "month"
        : props.mode === "quarter"
          ? "month"
          : "year",
  );
  const viewYear = signal(extractYear(props.value() ?? today, todayYear));
  const viewMonth = signal(extractMonth1(props.value() ?? today, todayMonth));
  const activeDay = signal(props.value() ?? today);
  const activeIdx = signal(0);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastSyncedValue = props.value();
  effect(() => {
    const v = props.value();
    if (v !== lastSyncedValue) {
      lastSyncedValue = v;
      queueMicrotask(() => {
        if (!mounted || lastSyncedValue !== v) return;
        draft.set(v ?? "");
        error.set(null);
        editing.set(false);
      });
    }
  });

  const syncViewFromValue = () => {
    const cur = props.value() ?? (props.mode === "date" ? today : today.slice(0, 7));
    viewYear.set(extractYear(cur, todayYear));
    viewMonth.set(extractMonth1(cur, todayMonth));
    if (props.mode === "date") {
      panelView.set("day");
      activeDay.set(/^\d{4}-\d{2}-\d{2}$/.test(cur) ? cur : today);
    } else if (props.mode === "month") {
      panelView.set("month");
      activeIdx.set(extractMonth1(cur, todayMonth) - 1);
    } else if (props.mode === "quarter") {
      panelView.set("month");
      const qm = /^\d{4}-Q([1-4])$/.exec(cur);
      activeIdx.set(qm ? Number(qm[1]) - 1 : Math.floor((todayMonth - 1) / 3));
    } else {
      panelView.set("year");
      const y = extractYear(cur, todayYear);
      activeIdx.set(Math.max(0, Math.min(9, y - decadeStart(y))));
    }
  };

  const commit = (next: string | null) => {
    lastSyncedValue = next;
    props.onChange(next);
    draft.set(next ?? "");
    error.set(null);
  };

  const applyDraft = (raw: string) => {
    const parsed = parseManualPeriod(props.mode, raw);
    if (!parsed.ok) {
      error.set(parsed.error ?? "格式无效");
      return false;
    }
    if (parsed.value !== null && props.isDisabled?.(parsed.value)) {
      error.set("超出可选范围");
      return false;
    }
    commit(parsed.value);
    return true;
  };

  const openPicker = () => {
    if (!open()) {
      syncViewFromValue();
      open.set(true);
    }
  };

  const nudgeMonth = (delta: number) => {
    const d = new Date(viewYear(), viewMonth() - 1 + delta, 1);
    viewYear.set(d.getFullYear());
    viewMonth.set(d.getMonth() + 1);
  };

  const handleStep = (delta: -1 | 1) => {
    const cur =
      props.value() ??
      (props.mode === "date"
        ? today
        : props.mode === "month"
          ? today.slice(0, 7)
          : props.mode === "quarter"
            ? currentQuarter
            : today.slice(0, 4));
    const next = stepPeriodValue(props.mode, cur, delta);
    if (props.isDisabled?.(next)) return;
    commit(next);
  };

  const canStep = (delta: -1 | 1) => {
    const cur = props.value();
    if (!cur) return true;
    return !props.isDisabled?.(stepPeriodValue(props.mode, cur, delta));
  };

  effect(() => {
    if (!open()) return;
    const onArrow = (dir: "left" | "right" | "up" | "down" | "enter" | "pageup" | "pagedown") => {
      if (props.mode === "date" && panelView() === "day") {
        if (dir === "enter") {
          const d = activeDay();
          if (!props.isDisabled?.(d)) {
            commit(d);
            open.set(false);
          }
          return;
        }
        if (dir === "pageup" || dir === "pagedown") {
          const next = shiftIsoMonth(activeDay(), dir === "pageup" ? -1 : 1);
          activeDay.set(next);
          viewYear.set(extractYear(next, viewYear()));
          viewMonth.set(extractMonth1(next, viewMonth()));
          return;
        }
        const delta = dir === "left" ? -1 : dir === "right" ? 1 : dir === "up" ? -7 : 7;
        const next = stepIsoDay(activeDay(), delta);
        activeDay.set(next);
        viewYear.set(extractYear(next, viewYear()));
        viewMonth.set(extractMonth1(next, viewMonth()));
        return;
      }

      if (props.mode === "quarter") {
        if (dir === "enter") {
          const v = `${viewYear()}-Q${activeIdx() + 1}`;
          if (!props.isDisabled?.(v)) {
            commit(v);
            open.set(false);
          }
          return;
        }
        if (dir === "pageup") {
          viewYear.set(viewYear() - 1);
          return;
        }
        if (dir === "pagedown") {
          viewYear.set(viewYear() + 1);
          return;
        }
        const step = dir === "left" ? -1 : dir === "right" ? 1 : dir === "up" ? -2 : 2;
        const next = activeIdx() + step;
        if (next >= 0 && next <= 3) activeIdx.set(next);
        return;
      }

      if (panelView() === "month") {
        if (dir === "enter") {
          const v = `${viewYear()}-${pad2(activeIdx() + 1)}`;
          if (props.mode === "date") {
            viewMonth.set(activeIdx() + 1);
            panelView.set("day");
          } else if (!props.isDisabled?.(v)) {
            commit(v);
            open.set(false);
          }
          return;
        }
        if (dir === "pageup") {
          viewYear.set(viewYear() - 1);
          return;
        }
        if (dir === "pagedown") {
          viewYear.set(viewYear() + 1);
          return;
        }
        const step = dir === "left" ? -1 : dir === "right" ? 1 : dir === "up" ? -3 : 3;
        const next = activeIdx() + step;
        if (next >= 0 && next <= 11) activeIdx.set(next);
        return;
      }

      if (dir === "enter") {
        const y = decadeStart(viewYear()) + activeIdx();
        if (props.mode === "year") {
          const v = String(y);
          if (!props.isDisabled?.(v)) {
            commit(v);
            open.set(false);
          }
        } else {
          viewYear.set(y);
          panelView.set("month");
        }
        return;
      }
      if (dir === "pageup") {
        viewYear.set(viewYear() - 10);
        return;
      }
      if (dir === "pagedown") {
        viewYear.set(viewYear() + 10);
        return;
      }
      const step = dir === "left" ? -1 : dir === "right" ? 1 : dir === "up" ? -3 : 3;
      const next = activeIdx() + step;
      if (next >= 0 && next <= 9) activeIdx.set(next);
    };

    const unbinds = [
      keymap.bind("left", () => onArrow("left"), { overFocused: true }),
      keymap.bind("right", () => onArrow("right"), { overFocused: true }),
      keymap.bind("up", () => onArrow("up"), { overFocused: true }),
      keymap.bind("down", () => onArrow("down"), { overFocused: true }),
      keymap.bind("pageup", () => onArrow("pageup"), { overFocused: true }),
      keymap.bind("pagedown", () => onArrow("pagedown"), { overFocused: true }),
      keymap.bind("enter", () => onArrow("enter"), { overFocused: true }),
    ];
    return () => {
      for (const u of unbinds) u();
    };
  });

  const showClear = () =>
    props.cleanable !== false && Boolean(props.value()) && (hovered() || focused() || open());

  const shellClass = () => {
    if (error() || props.invalid?.()) return "border-destructive/80 bg-card";
    if (open() || focused()) return "border-primary bg-card outline-2 outline-ring/70";
    return "border-border/80 bg-card hover:border-input";
  };

  const quickPresets = () => {
    if (props.mode === "date") {
      return [
        { label: "今天", value: today },
        { label: "昨天", value: stepIsoDay(today, -1) },
        { label: "本月1日", value: `${today.slice(0, 7)}-01` },
      ];
    }
    if (props.mode === "month") {
      return [
        { label: "本月", value: today.slice(0, 7) },
        { label: "上月", value: stepPeriodValue("month", today.slice(0, 7), -1) },
      ];
    }
    if (props.mode === "quarter") {
      return [
        { label: "本季", value: currentQuarter },
        { label: "上季", value: stepPeriodValue("quarter", currentQuarter, -1) },
      ];
    }
    return [
      { label: "今年", value: today.slice(0, 4) },
      { label: "去年", value: String(todayYear - 1) },
    ];
  };

  const triggerNode = props.compact ? (
    <View
      role="button"
      focusable={props.focusable}
      class={`flex-row items-center gap-1.5 rounded-[6px] px-2.5 h-8 py-0 focus-visible:outline-2 focus-visible:outline-ring/70 ${
        open() ? "bg-accent" : "hover:bg-accent"
      }`}
      onPress={() => {
        if (open()) open.set(false);
        else openPicker();
      }}
    >
      <Text class="text-[13px] font-medium text-foreground">
        {() => (props.value() ? formatPeriodDisplay(props.mode, props.value()) : "选择期间")}
      </Text>
      <Text class="text-[10px] text-muted-foreground">▾</Text>
    </View>
  ) : (
    <View
      focusable={props.focusable}
      class={`min-w-0 flex-row items-center rounded-[6px] border h-8 py-0 px-2.5 gap-1.5 ${shellClass()}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={() => {
        if (props.focusable === false) editing.set(true);
        openPicker();
      }}
    >
      {() =>
        props.focusable === false && !open() && !editing() ? (
          <View testID={props.inputTestID} class="flex-1 min-w-0 min-h-6 justify-center">
            <Text class={`text-[13px] ${draft() ? "text-foreground" : "text-muted-foreground"}`}>
              {draft() || (props.placeholder ?? periodPlaceholder(props.mode))}
            </Text>
          </View>
        ) : (
          <Input
            testID={props.inputTestID}
            value={draft()}
            focusable={props.focusable}
            autoFocus={props.focusable === false && editing()}
            placeholder={props.placeholder ?? periodPlaceholder(props.mode)}
            class="flex-1 min-w-0 min-h-6 text-[13px] text-foreground placeholder:text-muted-foreground bg-transparent"
            onFocus={() => {
              focused.set(true);
              editing.set(true);
              openPicker();
            }}
            onBlur={() => {
              focused.set(false);
              applyDraft(draft());
              editing.set(false);
            }}
            onChange={(e: any) => {
              draft.set(String(e.text ?? e.value ?? ""));
              if (error()) error.set(null);
            }}
            onSubmit={() => {
              if (applyDraft(draft())) {
                open.set(false);
              }
              editing.set(false);
            }}
          />
        )
      }
      {() =>
        showClear() ? (
          <View
            role="button"
            focusable={props.focusable}
            accessibilityLabel="清除"
            class="w-5 h-5 items-center justify-center rounded-[4px] hover:bg-accent"
            onPress={() => {
              commit(null);
            }}
          >
            <Text class="text-xs text-muted-foreground">×</Text>
          </View>
        ) : (
          <View
            role="button"
            focusable={props.focusable}
            accessibilityLabel="打开选择器"
            class="w-5 h-5 items-center justify-center rounded-[4px]"
            onPress={() => {
              if (open()) open.set(false);
              else openPicker();
            }}
          >
            <CalendarIcon muted={!open() && !focused()} />
          </View>
        )
      }
    </View>
  );

  const pickerWithPopover = (
    <AppPopover
      name={`unified-picker:${props.name}`}
      open={open}
      onOpenChange={(next) => {
        if (next) syncViewFromValue();
        else editing.set(false);
        open.set(next);
      }}
      placement="bottom"
      align="start"
      offset={6}
      closeOnEscape
      closeOnPressOutside
      popupClass="rounded-[10px] border border-border bg-popover shadow-2xl p-2.5"
      trigger={triggerNode}
    >
      <View class="w-[264px] gap-2">
        <View class="flex-row items-center justify-between h-8 px-0.5">
          <View class="flex-row items-center gap-0.5">
            <View
              role="button"
              accessibilityLabel="上一十年"
              class="w-7 h-7 items-center justify-center rounded-[6px] hover:bg-accent"
              onPress={() => {
                if (panelView() === "year") viewYear.set(viewYear() - 10);
                else if (props.mode === "date" && panelView() === "day")
                  viewYear.set(viewYear() - 1);
                else viewYear.set(viewYear() - 5);
              }}
            >
              <Text class="text-xs text-muted-foreground">«</Text>
            </View>
            <View
              role="button"
              accessibilityLabel="上一页"
              class="w-7 h-7 items-center justify-center rounded-[6px] hover:bg-accent"
              onPress={() => {
                if (panelView() === "day") nudgeMonth(-1);
                else if (panelView() === "year") viewYear.set(viewYear() - 10);
                else viewYear.set(viewYear() - 1);
              }}
            >
              <Text class="text-sm text-foreground">‹</Text>
            </View>
          </View>

          <View class="flex-row items-center gap-1">
            {() => {
              if (panelView() === "year") {
                const start = decadeStart(viewYear());
                return (
                  <Text class="text-[13px] font-semibold text-foreground">
                    {start} – {start + 9}
                  </Text>
                );
              }
              return (
                <View class="flex-row items-center gap-0.5">
                  <View
                    role="button"
                    class="rounded-[5px] px-1.5 py-0.5 hover:bg-accent"
                    onPress={() => panelView.set("year")}
                  >
                    <Text class="text-[13px] font-semibold text-foreground">{viewYear()}年</Text>
                  </View>
                  {() =>
                    panelView() === "day" ? (
                      <View
                        role="button"
                        class="rounded-[5px] px-1.5 py-0.5 hover:bg-accent"
                        onPress={() => panelView.set("month")}
                      >
                        <Text class="text-[13px] font-semibold text-foreground">
                          {viewMonth()}月
                        </Text>
                      </View>
                    ) : null
                  }
                </View>
              );
            }}
          </View>

          <View class="flex-row items-center gap-0.5">
            <View
              role="button"
              accessibilityLabel="下一页"
              class="w-7 h-7 items-center justify-center rounded-[6px] hover:bg-accent"
              onPress={() => {
                if (panelView() === "day") nudgeMonth(1);
                else if (panelView() === "year") viewYear.set(viewYear() + 10);
                else viewYear.set(viewYear() + 1);
              }}
            >
              <Text class="text-sm text-foreground">›</Text>
            </View>
            <View
              role="button"
              accessibilityLabel="下一十年"
              class="w-7 h-7 items-center justify-center rounded-[6px] hover:bg-accent"
              onPress={() => {
                if (panelView() === "year") viewYear.set(viewYear() + 10);
                else if (props.mode === "date" && panelView() === "day")
                  viewYear.set(viewYear() + 1);
                else viewYear.set(viewYear() + 5);
              }}
            >
              <Text class="text-xs text-muted-foreground">»</Text>
            </View>
          </View>
        </View>

        {() => {
          if (props.mode === "date" && panelView() === "day") {
            const cells = buildMonthGrid(viewYear(), viewMonth());
            return (
              <View class="gap-1">
                <View class="flex-row">
                  {WEEKDAYS.map((w) => (
                    <View class="flex-1 h-6 items-center justify-center">
                      <Text class="text-[11px] font-medium text-muted-foreground">{w}</Text>
                    </View>
                  ))}
                </View>
                <View class="flex-row flex-wrap">
                  {cells.map((cell) => {
                    const sel = props.value() === cell.iso;
                    const isToday = cell.iso === today;
                    const active = activeDay() === cell.iso;
                    const dis = props.isDisabled?.(cell.iso) ?? false;
                    return (
                      <View style={{ width: "14.285%" }} class="p-[1px]">
                        <View
                          role="button"
                          class={`h-8 items-center justify-center rounded-[6px] ${
                            sel
                              ? "bg-primary"
                              : dis
                                ? "opacity-30"
                                : active
                                  ? "bg-primary/15 border border-primary/40"
                                  : "hover:bg-accent"
                          }`}
                          onPress={() => {
                            if (dis) return;
                            commit(cell.iso);
                            open.set(false);
                          }}
                        >
                          <Text
                            class={`text-[12px] ${
                              sel
                                ? "text-primary-foreground font-semibold"
                                : cell.outside || dis
                                  ? "text-muted-foreground/55"
                                  : isToday
                                    ? "text-primary font-semibold"
                                    : "text-foreground"
                            }`}
                          >
                            {cell.day}
                          </Text>
                          {isToday && !sel ? (
                            <View class="w-1 h-1 rounded-full bg-primary mt-[1px]" />
                          ) : null}
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>
            );
          }

          if (props.mode === "quarter" && panelView() !== "year") {
            return (
              <View class="flex-row flex-wrap pt-0.5">
                {QUARTERS.map((q, i) => {
                  const v = `${viewYear()}-Q${i + 1}`;
                  const sel = props.value() === v;
                  const active = activeIdx() === i;
                  const dis = props.isDisabled?.(v) ?? false;
                  return (
                    <View style={{ width: "50%" }} class="p-1">
                      <View
                        role="button"
                        class={`h-12 items-center justify-center rounded-[7px] gap-0.5 ${
                          sel
                            ? "bg-primary"
                            : dis
                              ? "opacity-30"
                              : active
                                ? "bg-primary/15 border border-primary/40"
                                : "hover:bg-accent"
                        }`}
                        onPress={() => {
                          if (dis) return;
                          commit(v);
                          open.set(false);
                        }}
                      >
                        <Text
                          class={`text-[13px] font-semibold ${
                            sel ? "text-primary-foreground" : "text-foreground"
                          }`}
                        >
                          {q.label}
                        </Text>
                        <Text
                          class={`text-[10px] ${
                            sel ? "text-primary-foreground/80" : "text-muted-foreground"
                          }`}
                        >
                          {q.sub}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            );
          }

          if (panelView() === "month") {
            return (
              <View class="flex-row flex-wrap pt-0.5">
                {MONTHS.map((m, i) => {
                  const v = `${viewYear()}-${pad2(i + 1)}`;
                  const sel = props.mode === "month" ? props.value() === v : viewMonth() === i + 1;
                  const active = activeIdx() === i;
                  const dis = props.mode === "month" ? (props.isDisabled?.(v) ?? false) : false;
                  return (
                    <View style={{ width: "33.333%" }} class="p-1">
                      <View
                        role="button"
                        class={`h-9 items-center justify-center rounded-[6px] ${
                          sel
                            ? "bg-primary"
                            : dis
                              ? "opacity-30"
                              : active
                                ? "bg-primary/15 border border-primary/40"
                                : "hover:bg-accent"
                        }`}
                        onPress={() => {
                          if (dis) return;
                          if (props.mode === "date") {
                            viewMonth.set(i + 1);
                            panelView.set("day");
                          } else {
                            commit(v);
                            open.set(false);
                          }
                        }}
                      >
                        <Text
                          class={`text-[12px] ${
                            sel ? "text-primary-foreground font-medium" : "text-foreground"
                          }`}
                        >
                          {m}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            );
          }

          const start = decadeStart(viewYear());
          const years = Array.from({ length: 12 }, (_, idx) => start - 1 + idx);
          return (
            <View class="flex-row flex-wrap pt-0.5">
              {years.map((y, idx) => {
                const v = String(y);
                const outside = idx === 0 || idx === 11;
                const sel = props.mode === "year" ? props.value() === v : viewYear() === y;
                const active = activeIdx() === idx - 1;
                const dis = props.mode === "year" ? (props.isDisabled?.(v) ?? false) : false;
                return (
                  <View style={{ width: "33.333%" }} class="p-1">
                    <View
                      role="button"
                      class={`h-9 items-center justify-center rounded-[6px] ${
                        sel
                          ? "bg-primary"
                          : dis
                            ? "opacity-30"
                            : active && !outside
                              ? "bg-primary/15 border border-primary/40"
                              : "hover:bg-accent"
                      }`}
                      onPress={() => {
                        if (dis) return;
                        if (props.mode === "year") {
                          commit(v);
                          open.set(false);
                        } else {
                          viewYear.set(y);
                          panelView.set("month");
                        }
                      }}
                    >
                      <Text
                        class={`text-[12px] ${
                          sel
                            ? "text-primary-foreground font-medium"
                            : outside
                              ? "text-muted-foreground/55"
                              : "text-foreground"
                        }`}
                      >
                        {y}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          );
        }}

        <View class="flex-row items-center justify-between pt-2 mt-0.5 border-t border-border/70">
          <View class="flex-row items-center gap-1">
            {quickPresets().map((p) => {
              const dis = props.isDisabled?.(p.value) ?? false;
              const isCur = props.value() === p.value;
              return (
                <View
                  role="button"
                  class={`rounded-[5px] px-2 h-6 items-center justify-center ${
                    isCur ? "bg-primary/15" : dis ? "opacity-35" : "hover:bg-accent"
                  }`}
                  onPress={() => {
                    if (dis) return;
                    commit(p.value);
                    open.set(false);
                  }}
                >
                  <Text
                    class={`text-[11px] ${isCur ? "text-primary font-medium" : "text-foreground"}`}
                  >
                    {p.label}
                  </Text>
                </View>
              );
            })}
          </View>
          {() =>
            props.cleanable !== false && props.value() ? (
              <View
                role="button"
                class="rounded-[5px] px-2 h-6 items-center justify-center hover:bg-accent"
                onPress={() => {
                  commit(null);
                  open.set(false);
                }}
              >
                <Text class="text-[11px] text-muted-foreground">清除</Text>
              </View>
            ) : null
          }
        </View>
      </View>
    </AppPopover>
  );

  if (props.showStepper) {
    const prevHint = props.stepShortcutHints?.[0];
    const nextHint = props.stepShortcutHints?.[1];
    const stepWidthClass = (hint?: string) => (hint ? "px-2" : "w-8");
    return (
      <View class="gap-1 min-w-0">
        <View class="flex-row items-center gap-1 min-w-0">
          <View
            role="button"
            accessibilityLabel="上一个"
            class={`${stepWidthClass(prevHint)} h-8 shrink-0 flex-row items-center justify-center gap-1 rounded-[6px] border border-border/80 bg-card ${
              canStep(-1) ? "hover:bg-accent" : "opacity-35"
            }`}
            onPress={() => handleStep(-1)}
          >
            <Text class="text-sm text-foreground">‹</Text>
            {() =>
              prevHint ? <Text class="text-[11px] text-muted-foreground">{prevHint}</Text> : null
            }
          </View>
          <View class={props.compact ? "shrink-0" : "flex-1 min-w-0"}>{pickerWithPopover}</View>
          <View
            role="button"
            accessibilityLabel="下一个"
            class={`${stepWidthClass(nextHint)} h-8 shrink-0 flex-row items-center justify-center gap-1 rounded-[6px] border border-border/80 bg-card ${
              canStep(1) ? "hover:bg-accent" : "opacity-35"
            }`}
            onPress={() => handleStep(1)}
          >
            {() =>
              nextHint ? <Text class="text-[11px] text-muted-foreground">{nextHint}</Text> : null
            }
            <Text class="text-sm text-foreground">›</Text>
          </View>
        </View>
        {() => (error() ? <Text class="text-[11px] text-destructive">{error()}</Text> : null)}
      </View>
    );
  }

  return (
    <View class="gap-1 min-w-0">
      {pickerWithPopover}
      {() => (error() ? <Text class="text-[11px] text-destructive">{error()}</Text> : null)}
    </View>
  );
}

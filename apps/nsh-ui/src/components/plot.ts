import { currentLocale } from "../../i18n";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled } from "../../money";
import { isDarkColorScheme } from "../../theme";

export type GradientDirection = "to top" | "to right" | "to bottom" | "to left";

export interface ChartPalette {
  primary: string;
  income: string;
  expense: string;
  refund: string;
  transfer: string;
  warning: string;
  grid: string;
  baseline: string;
  ticks: string;
  text: string;
  muted: string;
  card: string;
  popover: string;
  border: string;
  crossLine: string;
  crossBand: string;
  priorBar: string;
}

export function chartPalette(dark: boolean = isDarkColorScheme()): ChartPalette {
  if (dark) {
    return {
      primary: "#f59e0b",
      income: "#63e2b7",
      expense: "#e88080",
      refund: "#63a8f2",
      transfer: "#b37feb",
      warning: "#f0c060",
      grid: "rgba(255, 255, 255, 0.10)",
      baseline: "rgba(255, 255, 255, 0.24)",
      ticks: "rgba(255, 255, 255, 0.60)",
      text: "#ececec",
      muted: "#a0a0a0",
      card: "#161618",
      popover: "#1c1c1e",
      border: "#2a2a2e",
      crossLine: "rgba(236, 236, 236, 0.28)",
      crossBand: "rgba(236, 236, 236, 0.06)",
      priorBar: "rgba(160, 160, 160, 0.34)",
    };
  }
  return {
    primary: "#b45309",
    income: "#18a058",
    expense: "#d03050",
    refund: "#2080f0",
    transfer: "#722ed1",
    warning: "#d48806",
    grid: "rgba(0, 0, 0, 0.08)",
    baseline: "rgba(0, 0, 0, 0.20)",
    ticks: "rgba(0, 0, 0, 0.58)",
    text: "#1f2225",
    muted: "#767c82",
    card: "#ffffff",
    popover: "#ffffff",
    border: "#e0e0e6",
    crossLine: "rgba(31, 34, 37, 0.26)",
    crossBand: "rgba(31, 34, 37, 0.05)",
    priorBar: "rgba(118, 124, 130, 0.30)",
  };
}

export function withAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const SOFT_BAR_BASE_ALPHA = 0.4;

export function softBarFill(
  hex: string,
  direction: GradientDirection = "to top",
  baseAlpha: number = SOFT_BAR_BASE_ALPHA,
): { backgroundImage: string } {
  return {
    backgroundImage: `linear-gradient(${direction}, ${withAlpha(hex, baseAlpha)}, ${hex})`,
  };
}

export function softAreaFill(
  hex: string,
  dark: boolean = isDarkColorScheme(),
): { backgroundImage: string } {
  return {
    backgroundImage: `linear-gradient(to bottom, ${withAlpha(hex, dark ? 0.24 : 0.18)}, ${withAlpha(hex, 0)})`,
  };
}

function groupDigits(digits: string, size: number): string {
  const groups: string[] = [];
  for (let i = digits.length; i > 0; i -= size) {
    groups.unshift(digits.slice(Math.max(0, i - size), i));
  }
  return groups.join(",");
}

export function formatChartAmount(
  cents: number,
  masked: boolean = amountPrivacyEnabled(),
  symbol = "¥",
): string {
  if (masked) return AMOUNT_PRIVACY_MASK;
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const yuan = Math.floor(abs / 100);
  const fen = abs % 100;
  const groupSize = currentLocale() === "en-US" ? 3 : 4;
  const yuanStr = groupDigits(String(yuan), groupSize);
  const fenStr = fen === 0 ? "" : `.${String(fen).padStart(2, "0").replace(/0+$/, "")}`;
  return `${neg ? "-" : ""}${symbol}${yuanStr}${fenStr}`;
}

export function formatAxisAmount(cents: number, masked: boolean = amountPrivacyEnabled()): string {
  if (masked) return AMOUNT_PRIVACY_MASK;
  if (Math.abs(cents) < 1_000_000) return formatChartAmount(cents, false, "");
  const wan = Math.round((cents / 1_000_000) * 10) / 10;
  return `${Number.isInteger(wan) ? wan : wan.toFixed(1)}万`;
}

export function formatRateTick(pct: number, masked: boolean = amountPrivacyEnabled()): string {
  if (masked) return AMOUNT_PRIVACY_MASK;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

export function sharePercent(value: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((value / total) * 100);
}

export function formatBarEndLabel(
  value: number,
  total: number,
  masked: boolean = amountPrivacyEnabled(),
  symbol = "¥",
): string {
  const amt = formatChartAmount(value, masked, symbol);
  if (total <= 0) return amt;
  return `${amt} · ${sharePercent(value, total)}%`;
}

export function formatYoyChange(
  current: number,
  prior: number,
  masked: boolean = amountPrivacyEnabled(),
): string {
  if (prior <= 0) return "上期无记录";
  const pct = ((current - prior) / prior) * 100;
  if (masked) return `同比 ${pct >= 0 ? "上升" : "下降"}`;
  const sign = pct > 0 ? "+" : "";
  return `同比 ${sign}${pct.toFixed(1)}%`;
}

export function niceAxisMax(maxValue: number, headroom = 1.32): number {
  if (maxValue <= 0) return 10000;
  const target = maxValue * headroom;
  const mag = Math.pow(10, Math.floor(Math.log10(target)));
  const norm = target / mag;
  const step =
    norm <= 1.2
      ? 1.2
      : norm <= 1.5
        ? 1.5
        : norm <= 2
          ? 2
          : norm <= 2.5
            ? 2.5
            : norm <= 3
              ? 3
              : norm <= 4
                ? 4
                : norm <= 5
                  ? 5
                  : norm <= 6
                    ? 6
                    : norm <= 8
                      ? 8
                      : 10;
  return Math.ceil((step * mag) / 100) * 100;
}

export function linearRange(values: number[], padRatio = 0.12): [number, number] {
  if (values.length === 0) return [0, 100];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const pad = span * padRatio;
  const loRaw = Math.max(0, min - pad);
  const hiRaw = max + pad;
  const roughStep = Math.max(100, (hiRaw - loRaw) / 4);
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  const niceStep =
    (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 3 ? 3 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(loRaw / niceStep) * niceStep;
  const hi = Math.ceil(hiRaw / niceStep) * niceStep;
  return [lo, hi];
}

export function linearTicks(domain: [number, number], intervals = 4): number[] {
  const [lo, hi] = domain;
  const count = Math.max(1, intervals);
  const step = (hi - lo) / count;
  const out: number[] = [];
  for (let i = 0; i <= count; i++) {
    out.push(lo + step * i);
  }
  return out;
}

export function axisAmountFormatter(masked: boolean): (value: number) => string {
  return (value: number) => formatAxisAmount(value, masked);
}

export function axisRateFormatter(masked: boolean): (value: number) => string {
  return (value: number) => formatRateTick(value, masked);
}

export function barEndLabelFormatter<T>(
  getValue: (datum: T) => number,
  total: number,
  masked: boolean,
  symbol = "¥",
): (datum: T) => string {
  return (datum: T) => formatBarEndLabel(getValue(datum), total, masked, symbol);
}

export function categoryAxisLabelFormatter<T>(
  items: readonly T[],
  getLabel: (item: T) => string,
): (index: number) => string {
  return (index: number) => {
    const item = items[Math.round(index)];
    return item ? getLabel(item) : "";
  };
}

export function plotA11yLabel(title: string, pointCount: number): string {
  return `${title}，共 ${pointCount} 个数据点`;
}

export function plotA11yValue(label: string, formattedValue: string): { text: string } {
  return { text: `${label}，${formattedValue}` };
}

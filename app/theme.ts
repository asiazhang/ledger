import { colorScheme, setTheme, token, type Theme as NshTheme } from "nsh";
import type { TransactionKind } from "./types";

export type Theme = "dark" | "light";

export type DarkThemePresetId =
  | "dark"
  | "zinc"
  | "midnight"
  | "claude"
  | "ghostty"
  | "nikus"
  | "pureBlack";

export type ThemePresetId = "system" | "light" | DarkThemePresetId;

export interface ThemePaletteTokens {
  background: string;
  foreground: string;
  card: string;
  "card-foreground": string;
  popover: string;
  "popover-foreground": string;
  primary: string;
  "primary-foreground": string;
  secondary: string;
  "secondary-foreground": string;
  muted: string;
  "muted-foreground": string;
  accent: string;
  "accent-foreground": string;
  destructive: string;
  "destructive-foreground": string;
  border: string;
  input: string;
  ring: string;
  success: string;
  warning: string;
  info: string;
  "chart-2": string;
  "chart-3": string;
}

export interface ThemePresetDefinition {
  id: ThemePresetId;
  colorScheme: Theme | "system";
  light: ThemePaletteTokens;
  dark: ThemePaletteTokens;
}

export interface SemanticColor {
  light: string;
  dark: string;
}

const RADIUS_VARS: Record<string, string> = {
  radius: "8px",
  "radius-card": "12px",
  "radius-control": "8px",
  "radius-small": "6px",
};

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace("#", "");
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0] + clean[0], 16);
    const g = Number.parseInt(clean[1] + clean[1], 16);
    const b = Number.parseInt(clean[2] + clean[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  if (clean.length === 8) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  if (clean.length !== 6) return null;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
  return [r, g, b];
}

function toHexChannel(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, "0");
}

function srgbChannelToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb: [number, number, number]): number {
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function stepContrastHex(surface: string, foreground: string, targetRatio: number): string {
  const base = parseHexRgb(surface);
  const fg = parseHexRgb(foreground);
  if (!base || !fg) return surface;
  if (contrastRatio(base, fg) <= targetRatio) return foreground;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i += 1) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(base, mixRgb(base, fg, mid)) < targetRatio) lo = mid;
    else hi = mid;
  }
  const mixed = mixRgb(base, fg, hi);
  return `#${toHexChannel(mixed[0])}${toHexChannel(mixed[1])}${toHexChannel(mixed[2])}`;
}

export function withAlpha(hex: string, alpha: number): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return hex;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

const AMBER_LIGHT_TOKENS: ThemePaletteTokens = {
  background: "#f6f6f7",
  foreground: "#1f2225",
  card: "#ffffff",
  "card-foreground": "#1f2225",
  popover: "#ffffff",
  "popover-foreground": "#1f2225",
  primary: "#b45309",
  "primary-foreground": "#ffffff",
  secondary: "#f3f3f5",
  "secondary-foreground": "#333639",
  muted: "#f3f3f5",
  "muted-foreground": "#656b72",
  accent: "#efefee",
  "accent-foreground": "#1f2225",
  destructive: "#d03050",
  "destructive-foreground": "#ffffff",
  border: "#e0e0e6",
  input: "#d4d4d8",
  ring: "#b45309",
  success: "#18a058",
  warning: "#b86f00",
  info: "#2080f0",
  "chart-2": "#2080f0",
  "chart-3": "#722ed1",
};

const AMBER_DARK_TOKENS: ThemePaletteTokens = {
  background: "#0e0e10",
  foreground: "#ececec",
  card: "#161618",
  "card-foreground": "#ececec",
  popover: "#1c1c1e",
  "popover-foreground": "#ececec",
  primary: "#f59e0b",
  "primary-foreground": "#1c1005",
  secondary: "#232326",
  "secondary-foreground": "#d4d4d8",
  muted: "#232326",
  "muted-foreground": "#a0a0a0",
  accent: "#2c2c30",
  "accent-foreground": "#ececec",
  destructive: "#e88080",
  "destructive-foreground": "#240a0e",
  border: "#2a2a2e",
  input: "#3a3a40",
  ring: "#f59e0b",
  success: "#63e2b7",
  warning: "#f0c060",
  info: "#63a8f2",
  "chart-2": "#63a8f2",
  "chart-3": "#b37feb",
};

interface PaseoThemeSeed {
  surface0: string;
  surface1: string;
  surface2: string;
  surface3: string;
  foreground: string;
  foregroundMuted: string;
  accent: string;
  accentForeground: string;
  destructive: string;
  destructiveForeground?: string;
}

function buildPaseoLightTokens(seed: PaseoThemeSeed): ThemePaletteTokens {
  return {
    background: seed.surface0,
    foreground: seed.foreground,
    card: seed.surface1,
    "card-foreground": seed.foreground,
    popover: seed.surface2,
    "popover-foreground": seed.foreground,
    primary: seed.accent,
    "primary-foreground": seed.accentForeground,
    secondary: seed.surface2,
    "secondary-foreground": seed.foreground,
    muted: seed.surface2,
    "muted-foreground": seed.foregroundMuted,
    accent: seed.surface3,
    "accent-foreground": seed.foreground,
    destructive: seed.destructive,
    "destructive-foreground": seed.surface0,
    border: stepContrastHex(seed.surface1, seed.foreground, 1.3),
    input: stepContrastHex(seed.surface1, seed.foreground, 1.5),
    ring: seed.accent,
    success: "#18a058",
    warning: "#b86f00",
    info: "#2080f0",
    "chart-2": "#2080f0",
    "chart-3": "#722ed1",
  };
}

function buildPaseoDarkTokens(seed: PaseoThemeSeed): ThemePaletteTokens {
  return {
    background: seed.surface0,
    foreground: seed.foreground,
    card: seed.surface1,
    "card-foreground": seed.foreground,
    popover: seed.surface2,
    "popover-foreground": seed.foreground,
    primary: seed.accent,
    "primary-foreground": seed.accentForeground,
    secondary: seed.surface2,
    "secondary-foreground": seed.foreground,
    muted: seed.surface2,
    "muted-foreground": seed.foregroundMuted,
    accent: seed.surface3,
    "accent-foreground": seed.foreground,
    destructive: seed.destructive,
    "destructive-foreground": seed.destructiveForeground ?? "#ffffff",
    border: stepContrastHex(seed.surface1, seed.foreground, 1.3),
    input: stepContrastHex(seed.surface1, seed.foreground, 1.6),
    ring: seed.accent,
    success: "#63e2b7",
    warning: "#f0c060",
    info: "#63a8f2",
    "chart-2": "#63a8f2",
    "chart-3": "#b37feb",
  };
}

const PASEO_LIGHT_TOKENS = buildPaseoLightTokens({
  surface0: "#ffffff",
  surface1: "#fafafa",
  surface2: "#f4f4f5",
  surface3: "#e4e4e7",
  foreground: "#1a1a1e",
  foregroundMuted: "#63636c",
  accent: "#20744A",
  accentForeground: "#ffffff",
  destructive: "#b04138",
});

const PASEO_DARK_TOKENS = buildPaseoDarkTokens({
  surface0: "#181B1A",
  surface1: "#1E2120",
  surface2: "#272A29",
  surface3: "#434645",
  foreground: "#fafafa",
  foregroundMuted: "#A1A5A4",
  accent: "#2d9a64",
  accentForeground: "#0a1a12",
  destructive: "#c64f43",
});

const ZINC_DARK_TOKENS = buildPaseoDarkTokens({
  surface0: "#18181b",
  surface1: "#1f1f22",
  surface2: "#27272a",
  surface3: "#3f3f46",
  foreground: "#fafafa",
  foregroundMuted: "#a1a1aa",
  accent: "#e4e4e7",
  accentForeground: "#18181b",
  destructive: "#c44a4a",
});

const MIDNIGHT_DARK_TOKENS = buildPaseoDarkTokens({
  surface0: "#161820",
  surface1: "#1c1e27",
  surface2: "#252731",
  surface3: "#3c3e4c",
  foreground: "#fafafa",
  foregroundMuted: "#9a9db0",
  accent: "#3b6fcf",
  accentForeground: "#ffffff",
  destructive: "#c44a52",
});

const CLAUDE_DARK_TOKENS = buildPaseoDarkTokens({
  surface0: "#1f1f1e",
  surface1: "#262523",
  surface2: "#2f2d2b",
  surface3: "#4a4745",
  foreground: "#fafafa",
  foregroundMuted: "#ada9a5",
  accent: "#d97757",
  accentForeground: "#1f1714",
  destructive: "#cf513e",
});

const GHOSTTY_DARK_TOKENS = buildPaseoDarkTokens({
  surface0: "#282c34",
  surface1: "#2f333d",
  surface2: "#383c48",
  surface3: "#4a4f5e",
  foreground: "#fafafa",
  foregroundMuted: "#c8ccd8",
  accent: "#5388ec",
  accentForeground: "#0f172a",
  destructive: "#e06c75",
  destructiveForeground: "#1e1214",
});

const NIKUS_DARK_TOKENS = buildPaseoDarkTokens({
  surface0: "#222222",
  surface1: "#262626",
  surface2: "#2f2e2c",
  surface3: "#42403c",
  foreground: "#dad7cb",
  foregroundMuted: "#9b968c",
  accent: "#e1cd81",
  accentForeground: "#1e1d1b",
  destructive: "#c75044",
});

const PURE_BLACK_DARK_TOKENS = buildPaseoDarkTokens({
  surface0: "#000000",
  surface1: "#0a0a0a",
  surface2: "#181818",
  surface3: "#303030",
  foreground: "#fafafa",
  foregroundMuted: "#a1a1aa",
  accent: "#20744A",
  accentForeground: "#ffffff",
  destructive: "#c44a4a",
});

export const THEME_PRESETS: readonly ThemePresetDefinition[] = [
  {
    id: "system",
    colorScheme: "system",
    light: AMBER_LIGHT_TOKENS,
    dark: AMBER_DARK_TOKENS,
  },
  {
    id: "light",
    colorScheme: "light",
    light: PASEO_LIGHT_TOKENS,
    dark: PASEO_LIGHT_TOKENS,
  },
  {
    id: "dark",
    colorScheme: "dark",
    light: PASEO_DARK_TOKENS,
    dark: PASEO_DARK_TOKENS,
  },
  {
    id: "zinc",
    colorScheme: "dark",
    light: ZINC_DARK_TOKENS,
    dark: ZINC_DARK_TOKENS,
  },
  {
    id: "midnight",
    colorScheme: "dark",
    light: MIDNIGHT_DARK_TOKENS,
    dark: MIDNIGHT_DARK_TOKENS,
  },
  {
    id: "claude",
    colorScheme: "dark",
    light: CLAUDE_DARK_TOKENS,
    dark: CLAUDE_DARK_TOKENS,
  },
  {
    id: "ghostty",
    colorScheme: "dark",
    light: GHOSTTY_DARK_TOKENS,
    dark: GHOSTTY_DARK_TOKENS,
  },
  {
    id: "nikus",
    colorScheme: "dark",
    light: NIKUS_DARK_TOKENS,
    dark: NIKUS_DARK_TOKENS,
  },
  {
    id: "pureBlack",
    colorScheme: "dark",
    light: PURE_BLACK_DARK_TOKENS,
    dark: PURE_BLACK_DARK_TOKENS,
  },
] as const;

const THEME_PRESET_MAP = new Map<ThemePresetId, ThemePresetDefinition>(
  THEME_PRESETS.map((preset) => [preset.id, preset]),
);

const DARK_THEME_PRESET_SET = new Set<string>([
  "dark",
  "zinc",
  "midnight",
  "claude",
  "ghostty",
  "nikus",
  "pureBlack",
]);

export function isThemePresetId(value: unknown): value is ThemePresetId {
  return typeof value === "string" && THEME_PRESET_MAP.has(value as ThemePresetId);
}

export function isDarkThemePresetId(value: unknown): value is DarkThemePresetId {
  return typeof value === "string" && DARK_THEME_PRESET_SET.has(value);
}

export function getThemePreset(id: ThemePresetId): ThemePresetDefinition {
  return THEME_PRESET_MAP.get(id) ?? THEME_PRESETS[0];
}

export function toNshTheme(preset: ThemePresetDefinition): NshTheme | null {
  if (preset.id === "system") return null;
  return {
    cssVars: {
      theme: RADIUS_VARS,
      light: { ...preset.light },
      dark: { ...preset.dark },
    },
  };
}

export function applyNshThemePreset(id: ThemePresetId): void {
  const preset = getThemePreset(id);
  setTheme(toNshTheme(preset));
}

export function themeToken(name: keyof ThemePaletteTokens): string {
  const value = token(name);
  if (/^#[0-9a-fA-F]{6}[fF]{2}$/.test(value)) {
    return value.slice(0, 7).toLowerCase();
  }
  return value;
}

export const KIND_SEMANTIC_COLORS: Record<TransactionKind, SemanticColor> = {
  expense: { light: "#d03050", dark: "#e88080" },
  income: { light: "#18a058", dark: "#63e2b7" },
  refund: { light: "#2080f0", dark: "#63a8f2" },
  transfer: { light: "#722ed1", dark: "#b37feb" },
  buy: { light: "#eb2f96", dark: "#ff85c0" },
  sell: { light: "#13c2c2", dark: "#5cdbd3" },
  convert: { light: "#d48806", dark: "#f0c060" },
  split: { light: "#2f54eb", dark: "#85a5ff" },
  dividend: { light: "#0d9488", dark: "#5eead4" },
};

export const SEMANTIC_COLOR_KINDS = Object.keys(KIND_SEMANTIC_COLORS) as TransactionKind[];

export function kindSemanticColor(kind: TransactionKind, theme: Theme): string {
  return KIND_SEMANTIC_COLORS[kind][theme];
}

export const PNL_COLORS = {
  gain: { light: "#d03050", dark: "#e88080" },
  loss: { light: "#18a058", dark: "#63e2b7" },
} as const;

export function pnlSemanticColor(cents: number, theme: Theme): string {
  return cents >= 0 ? PNL_COLORS.gain[theme] : PNL_COLORS.loss[theme];
}

export function isDarkColorScheme(): boolean {
  return colorScheme() === "dark";
}

export function activeTheme(): Theme {
  return isDarkColorScheme() ? "dark" : "light";
}

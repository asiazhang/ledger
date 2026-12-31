import { expect, test } from "nsh/test";
import { THEME_PRESETS, type ThemePaletteTokens } from "./theme";

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [0, 2, 4].map((i) => Number.parseInt(clean.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const linear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(parseHex(a));
  const lb = relativeLuminance(parseHex(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function blendOver(fg: string, bg: string, alpha: number): string {
  const f = parseHex(fg);
  const b = parseHex(bg);
  return `#${f
    .map((channel, i) =>
      Math.round(channel * alpha + b[i] * (1 - alpha))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

test("every theme preset keeps control borders distinguishable from surfaces", () => {
  const violations: string[] = [];
  for (const preset of THEME_PRESETS) {
    for (const mode of ["light", "dark"] as const) {
      const tokens: ThemePaletteTokens = preset[mode];
      const label = `${preset.id}.${mode}`;
      const checks: Array<[string, number, number]> = [
        [
          "border/card/80",
          contrastRatio(blendOver(tokens.border, tokens.card, 0.8), tokens.card),
          1.18,
        ],
        [
          "border/background/80",
          contrastRatio(blendOver(tokens.border, tokens.background, 0.8), tokens.background),
          1.15,
        ],
        ["input/card", contrastRatio(tokens.input, tokens.card), 1.45],
        ["input/background", contrastRatio(tokens.input, tokens.background), 1.35],
        [
          "switch-off-border/card",
          contrastRatio(blendOver(tokens["muted-foreground"], tokens.card, 0.6), tokens.card),
          2.0,
        ],
        ["switch-off-thumb/muted", contrastRatio(tokens["muted-foreground"], tokens.muted), 3.0],
        [
          "switch-on-thumb/primary",
          contrastRatio(tokens["primary-foreground"], tokens.primary),
          3.0,
        ],
      ];
      for (const [name, actual, min] of checks) {
        if (actual < min) violations.push(`${label} ${name}=${actual.toFixed(2)} < ${min}`);
      }
    }
  }
  expect(violations).toEqual([]);
});

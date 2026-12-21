export type Rgb = [number, number, number];

export function parseColor(color: string): { rgb: Rgb; alpha: number } | null {
  const value = color.trim();
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    const full =
      hex.length === 3
        ? hex
            .split("")
            .map((c) => c + c)
            .join("")
        : hex;
    if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
    return { rgb: [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb, alpha: 1 };
  }
  const match = value.match(
    /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/i,
  );
  if (!match) return null;
  return {
    rgb: [Number(match[1]), Number(match[2]), Number(match[3])] as Rgb,
    alpha: match[4] === undefined ? 1 : Number(match[4]),
  };
}

export function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function accessibleTextColor(color: string, surfaceColor: string): string {
  const foreground = parseColor(color);
  const surface = parseColor(surfaceColor);
  if (foreground === null || surface === null) return color;
  const surfaceRgb = surface.rgb;
  let rgb: Rgb = foreground.rgb.map((v, i) =>
    Math.round(v * foreground.alpha + (surfaceRgb[i] ?? 0) * (1 - foreground.alpha)),
  ) as Rgb;
  const darken = luminance(surfaceRgb) >= luminance(rgb);
  for (let step = 0; step < 80 && contrastRatio(rgb, surfaceRgb) < 4.5; step += 1) {
    rgb = rgb.map((v) => Math.round(darken ? v * 0.92 : v + (255 - v) * 0.08)) as Rgb;
  }
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

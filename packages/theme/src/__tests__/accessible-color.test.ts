import { describe, expect, it } from "vitest";
import { accessibleTextColor, contrastRatio, parseColor } from "../accessible-color";

function luminanceOf(rgb: [number, number, number]): number {
  return rgb
    .map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    })
    .reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i]!, 0);
}

function ratioOf(foreground: string, background: string): number {
  const f = parseColor(foreground)!.rgb;
  const b = parseColor(background)!.rgb;
  const lf = luminanceOf(f);
  const lb = luminanceOf(b);
  return (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05);
}

describe("accessibleTextColor（WCAG 对比度工具，theme 单一来源）", () => {
  it("浅灰警示色在白底合成后达到 AA 4.5:1", () => {
    const adjusted = accessibleTextColor("#f0a020", "#ffffff");
    expect(ratioOf(adjusted, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("暗色三级文字在深卡底合成后达到 AA 4.5:1", () => {
    const adjusted = accessibleTextColor("#8a8a8a", "#161618");
    expect(ratioOf(adjusted, "#161618")).toBeGreaterThanOrEqual(4.5);
  });

  it("无法解析的颜色原样返回", () => {
    expect(accessibleTextColor("not-a-color", "#ffffff")).toBe("not-a-color");
    expect(parseColor("not-a-color")).toBeNull();
  });

  it("contrastRatio 黑白为 21", () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21);
  });
});

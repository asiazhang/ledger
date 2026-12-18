import { describe, expect, it } from "vitest";
import { accentColor, hoverOverlayColor } from "../overrides";
import { NEUTRAL_TOKENS } from "../design-tokens";

describe("accentColor（按主题取强调色）", () => {
  it("暗色：琥珀强调色（与 darkOverrides.common 定案值一致）", () => {
    expect(accentColor("dark")).toEqual({
      base: "#F59E0B",
      hover: "#FBBF24",
    });
  });

  it("亮色：同色相加深版（与 lightOverrides.common 定案值一致）", () => {
    expect(accentColor("light")).toEqual({
      base: "#B45309",
      hover: "#92400E",
    });
  });
});

describe("hoverOverlayColor（按主题取中性 hover 叠加）", () => {
  it("与 NEUTRAL_TOKENS.overlay.hover 同源派生", () => {
    expect(hoverOverlayColor("dark")).toBe(NEUTRAL_TOKENS.dark.overlay.hover);
    expect(hoverOverlayColor("light")).toBe(NEUTRAL_TOKENS.light.overlay.hover);
  });
});

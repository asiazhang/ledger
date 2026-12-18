import { describe, it, expect } from "vitest";
import { sumFixedColumnWidths } from "../table";

describe("sumFixedColumnWidths", () => {
  it("计入 width 列", () => {
    expect(
      sumFixedColumnWidths([
        { key: "a", width: 100 },
        { key: "b", width: 200 },
      ] as never),
    ).toBe(300);
  });

  it("未设 width 的 minWidth 列一并计入 scroll-x 下限", () => {
    expect(
      sumFixedColumnWidths([
        { key: "a", width: 100 },
        { key: "b", minWidth: 160 },
      ] as never),
    ).toBe(260);
  });

  it("两者皆无的弹性列计 0", () => {
    expect(sumFixedColumnWidths([{ key: "a" }, { key: "b", width: 120 }] as never)).toBe(120);
  });
});

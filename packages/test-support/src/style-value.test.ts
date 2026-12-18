import { describe, it, expect } from "vitest";
import { parseCalcTerms, parseRepeatMinmax } from "./style-value";

describe("parseCalcTerms（序列化不敏感：项序与加减写法不影响语义值）", () => {
  it("作者书写序与规范排序序解析为同一项集", () => {
    expect(parseCalcTerms("calc(100vw - 32px)")).toEqual(parseCalcTerms("calc(-32px + 100vw)"));
    expect(parseCalcTerms("calc(100vw - 32px)")).toEqual({ vw: 100, px: -32 });
  });

  it("偏移或系数变化时项集不同（真实布局回归可捕获）", () => {
    expect(parseCalcTerms("calc(100vw - 16px)")).not.toEqual(parseCalcTerms("calc(100vw - 32px)"));
    expect(parseCalcTerms("calc(50vw - 32px)")).not.toEqual(parseCalcTerms("calc(100vw - 32px)"));
  });

  it("同单位多项合并求和", () => {
    expect(parseCalcTerms("calc(100vw - 10px - 22px)")).toEqual({ vw: 100, px: -32 });
  });

  it("无法解析的值抛错而非静默给出空项集", () => {
    expect(() => parseCalcTerms("calc(100vw - env(safe-area-inset-top, 0px))")).toThrow();
  });

  it("非 calc() 表达式抛错（裸表达式不冒充 calc 语义值）", () => {
    expect(() => parseCalcTerms("100vw - 32px")).toThrow();
    expect(() => parseCalcTerms("")).toThrow();
  });
});

describe("parseRepeatMinmax（序列化不敏感：零下限单位有无不影响语义值）", () => {
  it("0 与 0px 下限解析为同一语义值", () => {
    expect(parseRepeatMinmax("repeat(3, minmax(0, 1fr))")).toEqual(
      parseRepeatMinmax("repeat(3, minmax(0px, 1fr))"),
    );
    expect(parseRepeatMinmax("repeat(3, minmax(0, 1fr))")).toEqual({
      repeat: 3,
      min: "0",
      max: "1fr",
    });
  });

  it("列数或上限变化时语义值不同（真实布局回归可捕获）", () => {
    expect(parseRepeatMinmax("repeat(1, minmax(0, 1fr))")).not.toEqual(
      parseRepeatMinmax("repeat(3, minmax(0, 1fr))"),
    );
    expect(parseRepeatMinmax("repeat(3, minmax(0, 2fr))")).not.toEqual(
      parseRepeatMinmax("repeat(3, minmax(0, 1fr))"),
    );
  });

  it("无法解析的值抛错而非静默通过", () => {
    expect(() => parseRepeatMinmax("1fr 2fr")).toThrow();
  });
});

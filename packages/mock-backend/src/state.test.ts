import { describe, expect, it } from "vitest";
import { arr, obj, optObj } from "./state";

describe("参数读取守卫（obj / optObj / arr）", () => {
  it("obj 仅接受非空普通对象，缺失、null、数组或原始值报错", () => {
    expect(obj<{ a: number }>({ input: { a: 1 } }, "input")).toEqual({ a: 1 });
    expect(() => obj({}, "input")).toThrow(/input/);
    expect(() => obj({ input: null }, "input")).toThrow(/input/);
    expect(() => obj({ input: [] }, "input")).toThrow(/input/);
    expect(() => obj({ input: "x" }, "input")).toThrow(/input/);
  });

  it("optObj 放行 null / undefined 与普通对象，数组或原始值报错", () => {
    expect(optObj<{ a: number }>({}, "filter")).toBeUndefined();
    expect(optObj<{ a: number }>({ filter: null }, "filter")).toBeNull();
    expect(optObj<{ a: number }>({ filter: { a: 1 } }, "filter")).toEqual({ a: 1 });
    expect(() => optObj({ filter: [] }, "filter")).toThrow(/filter/);
    expect(() => optObj({ filter: 42 }, "filter")).toThrow(/filter/);
  });

  it("arr 仅接受数组，缺失、null 或普通对象报错", () => {
    expect(arr<string>({ ids: ["a"] }, "ids")).toEqual(["a"]);
    expect(() => arr({}, "ids")).toThrow(/ids/);
    expect(() => arr({ ids: null }, "ids")).toThrow(/ids/);
    expect(() => arr({ ids: {} }, "ids")).toThrow(/ids/);
  });
});

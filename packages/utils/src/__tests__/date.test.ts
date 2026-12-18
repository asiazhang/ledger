import { describe, it, expect } from "vitest";
import { dayDiff, dayOffsetStr, todayStr, toLocalDateISO } from "../date";

describe("toLocalDateISO（本地日历日 → YYYY-MM-DD，issue #214）", () => {
  it("本地构造的日期取本地年月日（Date 输入）", () => {
    expect(toLocalDateISO(new Date(2024, 0, 15))).toBe("2024-01-15");
    expect(toLocalDateISO(new Date(2024, 0, 15, 0, 30))).toBe("2024-01-15");
    expect(toLocalDateISO(new Date(2024, 0, 15, 23, 59))).toBe("2024-01-15");
  });

  it("number 时间戳输入与等值 Date 结果一致", () => {
    const d = new Date(2024, 0, 15, 8, 0);
    expect(toLocalDateISO(d.getTime())).toBe(toLocalDateISO(d));
    expect(toLocalDateISO(d.getTime())).toBe("2024-01-15");
  });

  it("本地 0 点附近归属当天（UTC toISOString 切片会漂到前一天/后一天）", () => {
    expect(toLocalDateISO(new Date(2024, 0, 15, 0, 30))).toBe("2024-01-15");
    expect(toLocalDateISO(new Date(2024, 0, 15, 20, 0))).toBe("2024-01-15");
  });

  it("月份与日期补零", () => {
    expect(toLocalDateISO(new Date(2024, 2, 5))).toBe("2024-03-05");
  });
});

describe("dayDiff（YYYY-MM-DD 天数差，目标日减今天）", () => {
  it("未来为正、今天为 0、过去为负（含跨月/跨年与闰日）", () => {
    expect(dayDiff("2026-03-04", "2026-03-01")).toBe(3);
    expect(dayDiff("2026-03-01", "2026-03-01")).toBe(0);
    expect(dayDiff("2026-02-26", "2026-03-01")).toBe(-3);
    expect(dayDiff("2027-01-01", "2026-12-31")).toBe(1);
    expect(dayDiff("2024-03-01", "2024-02-28")).toBe(2);
    expect(dayDiff("2026-03-01", "2026-02-28")).toBe(1);
  });

  it("非法日期返回 null（不静默当作 0）", () => {
    expect(dayDiff("not-a-date", "2026-03-01")).toBeNull();
    expect(dayDiff("2026-03-01", "2026/03/01")).toBeNull();
    expect(dayDiff("2026-02-30", "2026-03-01")).toBeNull();
  });

  it("dayOffsetStr 按日偏移生成 YYYY-MM-DD（测试夹具与相对日期同源工具）", () => {
    expect(dayOffsetStr("2026-03-01", 3)).toBe("2026-03-04");
    expect(dayOffsetStr("2026-03-01", -1)).toBe("2026-02-28");
    expect(dayOffsetStr("bad", 1)).toBeNull();
  });
});

describe("todayStr（本地今天）", () => {
  it("与 toLocalDateISO(new Date()) 同口径", () => {
    expect(todayStr()).toBe(toLocalDateISO(new Date()));
    expect(todayStr()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

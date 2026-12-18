import { describe, expect, it } from "vitest";
import { occurrenceStatusTagType, relativeDayLabel, scheduledStatusTagType } from "../scheduled";

describe("scheduledStatusTagType（计划状态语义色）", () => {
  it("进行中默认、已暂停警告、已完成成功、已取消弱化（默认色由渲染层再弱化）", () => {
    expect(scheduledStatusTagType("active")).toBe("default");
    expect(scheduledStatusTagType("paused")).toBe("warning");
    expect(scheduledStatusTagType("completed")).toBe("success");
    expect(scheduledStatusTagType("cancelled")).toBe("default");
  });
});

describe("occurrenceStatusTagType（期次状态语义色）", () => {
  it("失败错误色、已完成成功、执行中信息色、待执行警告、已取消默认", () => {
    expect(occurrenceStatusTagType("failed")).toBe("error");
    expect(occurrenceStatusTagType("completed")).toBe("success");
    expect(occurrenceStatusTagType("processing")).toBe("info");
    expect(occurrenceStatusTagType("pending")).toBe("warning");
    expect(occurrenceStatusTagType("cancelled")).toBe("default");
  });
});

describe("relativeDayLabel（相对今天的天数文案）", () => {
  it("未来「N 天后」、今天「今天」、过去「已逾期 N 天」", () => {
    expect(relativeDayLabel("2026-03-04", "2026-03-01")).toBe("3 天后");
    expect(relativeDayLabel("2026-03-01", "2026-03-01")).toBe("今天");
    expect(relativeDayLabel("2026-02-26", "2026-03-01")).toBe("已逾期 3 天");
  });

  it("非法日期无相对文案", () => {
    expect(relativeDayLabel("bad", "2026-03-01")).toBeNull();
  });
});

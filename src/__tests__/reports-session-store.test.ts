import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useReportsSessionStore } from "@/reports/reports-session";

const Y = 2026;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(Y, 0, 15, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useReportsSessionStore（issue #427 报表页会话状态）", () => {
  it("默认期间 = 「当年」自然周期快照（会话首次使用时按当天派生），下钻为基础态", () => {
    const store = useReportsSessionStore();
    expect(store.period).toEqual({ from: `${Y}-01-01`, to: `${Y}-12-31` });
    expect(store.drilledRootId).toBeNull();
  });

  it("设置期间：写入精确快照（步进/面板产出的任意期间同规）", () => {
    const store = useReportsSessionStore();
    store.setPeriod({ from: "2025-12-01", to: "2025-12-31" });
    expect(store.period).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });

  it("同值守卫：重复设置同段期间不动作（期间不变，已下钻态不被误复位）", () => {
    const store = useReportsSessionStore();
    store.setPeriod({ from: "2025-01-01", to: "2025-12-31" });
    store.setDrilldown("food");
    store.setPeriod({ from: "2025-01-01", to: "2025-12-31" });
    expect(store.period).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(store.drilledRootId).toBe("food");
  });

  it("期间切换复位下钻：设置不同期间时图内下钻回基础态", () => {
    const store = useReportsSessionStore();
    store.setPeriod({ from: "2025-01-01", to: "2025-12-31" });
    store.setDrilldown("food");
    expect(store.drilledRootId).toBe("food");
    store.setPeriod({ from: "2025-02-01", to: "2025-02-28" });
    expect(store.drilledRootId).toBeNull();
    expect(store.period).toEqual({ from: "2025-02-01", to: "2025-02-28" });
  });

  it("下钻读写：setDrilldown 写入一级分类 id，null 回基础态（期间不受牵连）", () => {
    const store = useReportsSessionStore();
    store.setDrilldown("food");
    expect(store.drilledRootId).toBe("food");
    store.setDrilldown(null);
    expect(store.drilledRootId).toBeNull();
    expect(store.period).toEqual({ from: `${Y}-01-01`, to: `${Y}-12-31` });
  });

  it("showPercent 默认关、setShowPercent 写入且不牵连期间与下钻（issue #2301）", () => {
    const store = useReportsSessionStore();
    expect(store.showPercent).toBe(false);
    store.setDrilldown("food");
    store.setShowPercent(true);
    expect(store.showPercent).toBe(true);
    expect(store.drilledRootId).toBe("food");
    expect(store.period).toEqual({ from: `${Y}-01-01`, to: `${Y}-12-31` });
  });

  it("resetToDefault 连同 showPercent、页签与节奏筛选一并复位", () => {
    const store = useReportsSessionStore();
    store.setActiveTab("breakdown");
    store.setRhythmTopN(20);
    store.setRhythmWeekdayMode("avg");
    store.setPeriod({ from: "2025-02-01", to: "2025-02-28" });
    store.setMerchantTopN(10);
    store.setShowPercent(true);
    store.resetToDefault();
    expect(store.activeTab).toBe("overview");
    expect(store.rhythmTopN).toBe(10);
    expect(store.rhythmWeekdayMode).toBe("total");
    expect(store.period).toEqual({ from: `${Y}-01-01`, to: `${Y}-12-31` });
    expect(store.merchantTopN).toBe(5);
    expect(store.showPercent).toBe(false);
  });

  it("setMerchantTopN 写入档位：期间与下钻不受牵连", () => {
    const store = useReportsSessionStore();
    store.setDrilldown("food");
    store.setMerchantTopN(10);
    expect(store.merchantTopN).toBe(10);
    expect(store.period).toEqual({ from: `${Y}-01-01`, to: `${Y}-12-31` });
    expect(store.drilledRootId).toBe("food");
  });
});

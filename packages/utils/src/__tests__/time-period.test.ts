import { describe, it, expect, vi } from "vitest";
import {
  DATED_TIME_PERIOD_PRESETS,
  TIME_PERIOD_PRESETS,
  formatPeriodLabel,
  matchPreset,
  periodRange,
  periodFromTimestamp,
  periodStartTimestamp,
  presetRange,
  rangeToPeriod,
  stepPeriod,
  derivePeriodBoundary,
  deriveAllPeriodBoundaries,
  comparePeriods,
  isPeriodWithinBoundary,
  canStepPeriod,
  clampPeriod,
  budgetPeriodProgress,
  budgetPeriodRange,
  type DatedTimePeriodPreset,
  type NaturalPeriod,
  type PeriodBoundary,
} from "../time-period";

const d = (y: number, m: number, day: number) => new Date(y, m - 1, day);

describe("time-period 预设闭集", () => {
  it("闭集五项且顺序即芯片渲染顺序：全部 | 当月 | 当季 | 当年 | 去年", () => {
    expect(TIME_PERIOD_PRESETS).toEqual(["all", "month", "quarter", "year", "lastYear"]);
  });

  it("带日期区间的预设子集与全闭集一致（仅缺「全部」）", () => {
    expect(DATED_TIME_PERIOD_PRESETS).toEqual(["month", "quarter", "year", "lastYear"]);
  });
});

describe("期间面板时间戳转换", () => {
  it("按本地日历反推月/季/年，并取自然期间起点", () => {
    const timestamp = new Date(2026, 4, 20, 12).getTime();
    expect(periodFromTimestamp("month", timestamp)).toEqual({
      unit: "month",
      year: 2026,
      index: 4,
    });
    expect(periodFromTimestamp("quarter", timestamp)).toEqual({
      unit: "quarter",
      year: 2026,
      index: 1,
    });
    expect(periodFromTimestamp("year", timestamp)).toEqual({ unit: "year", year: 2026, index: 0 });
    expect(new Date(periodStartTimestamp({ unit: "quarter", year: 2026, index: 1 }))).toEqual(
      new Date(2026, 3, 1, 12),
    );
  });
});

describe("presetRange：预设 → 含边界日期区间（本地自然周期）", () => {
  it("当月：月中取整月边界", () => {
    expect(presetRange("month", d(2026, 1, 15))).toEqual({ from: "2026-01-01", to: "2026-01-31" });
  });

  it("当月：闰年 2 月含 2 月 29 日", () => {
    expect(presetRange("month", d(2024, 2, 10))).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(presetRange("month", d(2024, 2, 29))).toEqual({ from: "2024-02-01", to: "2024-02-29" });
  });

  it("当月：平年 2 月止于 28 日", () => {
    expect(presetRange("month", d(2023, 2, 28))).toEqual({ from: "2023-02-01", to: "2023-02-28" });
  });

  it("当月：30 天小月与 12 月末", () => {
    expect(presetRange("month", d(2026, 4, 15))).toEqual({ from: "2026-04-01", to: "2026-04-30" });
    expect(presetRange("month", d(2024, 12, 31))).toEqual({ from: "2024-12-01", to: "2024-12-31" });
  });

  it("当季：季初月份 1/4/7/10 分别落到四个自然季度（1–3、4–6、7–9、10–12）", () => {
    expect(presetRange("quarter", d(2026, 1, 1))).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(presetRange("quarter", d(2026, 4, 15))).toEqual({
      from: "2026-04-01",
      to: "2026-06-30",
    });
    expect(presetRange("quarter", d(2026, 7, 31))).toEqual({
      from: "2026-07-01",
      to: "2026-09-30",
    });
    expect(presetRange("quarter", d(2026, 10, 1))).toEqual({
      from: "2026-10-01",
      to: "2026-12-31",
    });
  });

  it("当季：闰年 2 月 29 日仍属一季度，季度边界不受闰月影响", () => {
    expect(presetRange("quarter", d(2024, 2, 29))).toEqual({
      from: "2024-01-01",
      to: "2024-03-31",
    });
  });

  it("当年：年中、1 月 1 日与 12 月 31 日均取完整自然年", () => {
    expect(presetRange("year", d(2026, 6, 15))).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(presetRange("year", d(2025, 1, 1))).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(presetRange("year", d(2024, 12, 31))).toEqual({ from: "2024-01-01", to: "2024-12-31" });
  });

  it("去年：当前年减一的完整自然年（年初跨年、年末同区间）", () => {
    expect(presetRange("lastYear", d(2026, 1, 1))).toEqual({
      from: "2025-01-01",
      to: "2025-12-31",
    });
    expect(presetRange("lastYear", d(2026, 12, 31))).toEqual({
      from: "2025-01-01",
      to: "2025-12-31",
    });
  });

  it("时间戳与 Date 双输入同口径", () => {
    const date = d(2026, 3, 18);
    expect(presetRange("month", date.getTime())).toEqual(presetRange("month", date));
  });
});

describe("matchPreset：当前区间 → 命中预设（高亮派生）", () => {
  const DAILY_PRESETS: readonly DatedTimePeriodPreset[] = DATED_TIME_PERIOD_PRESETS;

  it("无日期过滤（双端皆空）= 默认态「全部」点亮", () => {
    expect(matchPreset(null, null, d(2026, 2, 10))).toBe("all");
  });

  it("当前区间恰为某预设定义时命中该预设（字符串区间与换算互逆）", () => {
    const today = d(2026, 2, 10);
    expect(matchPreset("2026-02-01", "2026-02-28", today)).toBe("month");
    expect(matchPreset("2026-01-01", "2026-03-31", today)).toBe("quarter");
    expect(matchPreset("2026-01-01", "2026-12-31", today)).toBe("year");
    expect(matchPreset("2025-01-01", "2025-12-31", today)).toBe("lastYear");
    for (const p of DAILY_PRESETS) {
      const r = presetRange(p, today);
      expect(matchPreset(r.from, r.to, today)).toBe(p);
    }
  });

  it("单端过滤（只起或只止）不命中任何预设", () => {
    expect(matchPreset("2026-02-01", null, d(2026, 2, 10))).toBeNull();
    expect(matchPreset(null, "2026-02-28", d(2026, 2, 10))).toBeNull();
  });

  it("非自然周期边界的任意区间不命中（搜索页任意区间退路的区分度）", () => {
    expect(matchPreset("2026-01-05", "2026-01-20", d(2026, 2, 10))).toBeNull();
  });

  it("跨月/季/年后旧区间不再命中当期预设（高亮熄灭，列表快照不漂移）", () => {
    expect(matchPreset("2026-01-01", "2026-01-31", d(2026, 2, 1))).toBeNull();
    expect(matchPreset("2025-10-01", "2025-12-31", d(2026, 2, 1))).toBeNull();
    expect(matchPreset("2025-01-01", "2025-12-31", d(2027, 3, 15))).toBeNull();
  });

  it("五个预设的区间两两互异（单选语义：任一区间至多点亮一枚芯片）", () => {
    const today = d(2026, 2, 10);
    const ranges = DAILY_PRESETS.map((p) => presetRange(p, today));
    const keys = new Set(ranges.map((r) => `${r.from}..${r.to}`));
    expect(keys.size).toBe(DAILY_PRESETS.length);
  });
});

describe("rangeToPeriod ⇄ periodRange：区间 ⇄（单位，期间）双向换算（issue #383）", () => {
  it("各期间换算出区间后反推回同一期间（月/季/年全枚举 round-trip）", () => {
    const periods: NaturalPeriod[] = [];
    for (let y = 2023; y <= 2027; y++) {
      for (let m = 0; m < 12; m++) periods.push({ unit: "month", year: y, index: m });
      for (let q = 0; q < 4; q++) periods.push({ unit: "quarter", year: y, index: q });
      periods.push({ unit: "year", year: y, index: 0 });
    }
    for (const p of periods) {
      const r = periodRange(p);
      expect(rangeToPeriod(r.from, r.to), JSON.stringify(p)).toEqual(p);
    }
  });

  it("反推唯一性：月/季/年区间两两互异（同一区间不命中两种单位）", () => {
    const keys = new Set<string>();
    for (let y = 2023; y <= 2027; y++) {
      for (let m = 0; m < 12; m++) {
        const r = periodRange({ unit: "month", year: y, index: m });
        keys.add(`${r.from}..${r.to}`);
      }
      for (let q = 0; q < 4; q++) {
        const r = periodRange({ unit: "quarter", year: y, index: q });
        keys.add(`${r.from}..${r.to}`);
      }
      const y1 = periodRange({ unit: "year", year: y, index: 0 });
      keys.add(`${y1.from}..${y1.to}`);
    }
    expect(keys.size).toBe(5 * (12 + 4 + 1));
  });

  it("具体区间反推：月/季/年与跨月历史周期各命中正确单位", () => {
    expect(rangeToPeriod("2026-02-01", "2026-02-28")).toEqual({
      unit: "month",
      year: 2026,
      index: 1,
    });
    expect(rangeToPeriod("2024-02-01", "2024-02-29")).toEqual({
      unit: "month",
      year: 2024,
      index: 1,
    });
    expect(rangeToPeriod("2026-01-01", "2026-03-31")).toEqual({
      unit: "quarter",
      year: 2026,
      index: 0,
    });
    expect(rangeToPeriod("2025-10-01", "2025-12-31")).toEqual({
      unit: "quarter",
      year: 2025,
      index: 3,
    });
    expect(rangeToPeriod("2026-01-01", "2026-12-31")).toEqual({
      unit: "year",
      year: 2026,
      index: 0,
    });
    expect(rangeToPeriod("2025-01-01", "2025-12-31")).toEqual({
      unit: "year",
      year: 2025,
      index: 0,
    });
  });

  it("不可反推区间一律 null：「全部」（双端皆空）、单端过滤、任意区间", () => {
    expect(rangeToPeriod(null, null)).toBeNull();
    expect(rangeToPeriod("2026-01-01", null)).toBeNull();
    expect(rangeToPeriod(null, "2026-01-31")).toBeNull();
    expect(rangeToPeriod("2026-01-05", "2026-01-20")).toBeNull();
    expect(rangeToPeriod("2026-01-15", "2026-01-31")).toBeNull();
    expect(rangeToPeriod("2026-02-01", "2026-03-31")).toBeNull();
    expect(rangeToPeriod("2025-11-01", "2026-02-28")).toBeNull();
  });

  it("非法日期不反推（缺位日期与不存在日期防御）", () => {
    expect(rangeToPeriod("20260101", "2026-03-31")).toBeNull();
    expect(rangeToPeriod("2026-02-30", "2026-03-31")).toBeNull();
    expect(rangeToPeriod("2026-13-01", "2026-12-31")).toBeNull();
  });
});

describe("stepPeriod：期间 ±1 步进（issue #383）", () => {
  it("月期间跨年：12 月 → 次年 1 月、1 月 → 上一年 12 月", () => {
    expect(stepPeriod({ unit: "month", year: 2026, index: 11 }, 1)).toEqual({
      unit: "month",
      year: 2027,
      index: 0,
    });
    expect(stepPeriod({ unit: "month", year: 2027, index: 0 }, -1)).toEqual({
      unit: "month",
      year: 2026,
      index: 11,
    });
  });

  it("季期间跨年：四季度 → 次年一季度、一季度 → 上一年四季度", () => {
    expect(stepPeriod({ unit: "quarter", year: 2026, index: 3 }, 1)).toEqual({
      unit: "quarter",
      year: 2027,
      index: 0,
    });
    expect(stepPeriod({ unit: "quarter", year: 2027, index: 0 }, -1)).toEqual({
      unit: "quarter",
      year: 2026,
      index: 3,
    });
  });

  it("年期间逐年 ±1（不钳制未来）", () => {
    expect(stepPeriod({ unit: "year", year: 2026, index: 0 }, -1)).toEqual({
      unit: "year",
      year: 2025,
      index: 0,
    });
    expect(stepPeriod({ unit: "year", year: 2026, index: 0 }, 1)).toEqual({
      unit: "year",
      year: 2027,
      index: 0,
    });
  });

  it("月/季年内回绕与多步、零步：单位不变、只动年或索引", () => {
    expect(stepPeriod({ unit: "month", year: 2026, index: 0 }, -1)).toEqual({
      unit: "month",
      year: 2025,
      index: 11,
    });
    expect(stepPeriod({ unit: "quarter", year: 2026, index: 0 }, -1)).toEqual({
      unit: "quarter",
      year: 2025,
      index: 3,
    });
    expect(stepPeriod({ unit: "month", year: 2026, index: 5 }, 2)).toEqual({
      unit: "month",
      year: 2026,
      index: 7,
    });
    expect(stepPeriod({ unit: "quarter", year: 2026, index: 1 }, 0)).toEqual({
      unit: "quarter",
      year: 2026,
      index: 1,
    });
  });

  it("步进后换算区间保持自然周期边界（闰年 2 月 ±1 月落点正确）", () => {
    const feb = stepPeriod({ unit: "month", year: 2024, index: 0 }, 1);
    expect(periodRange(feb)).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(periodRange(stepPeriod(feb, 1))).toEqual({ from: "2024-03-01", to: "2024-03-31" });
    expect(periodRange(stepPeriod(feb, -2))).toEqual({ from: "2023-12-01", to: "2023-12-31" });
  });
});

describe("formatPeriodLabel：期间标签本地化格式化（issue #383）", () => {
  it("zh-CN：月份用阿拉伯数字、季度用中文数字、年份裸年", () => {
    expect(formatPeriodLabel({ unit: "month", year: 2026, index: 0 })).toBe("2026年1月");
    expect(formatPeriodLabel({ unit: "month", year: 2026, index: 11 })).toBe("2026年12月");
    expect(formatPeriodLabel({ unit: "quarter", year: 2026, index: 0 })).toBe("2026年一季度");
    expect(formatPeriodLabel({ unit: "quarter", year: 2026, index: 3 })).toBe("2026年四季度");
    expect(formatPeriodLabel({ unit: "year", year: 2025, index: 0 })).toBe("2025年");
  });

  it("en-US：月份缩写在前、Q+序数季度、裸年（fresh 模块隔离，不污染其他用例）", async () => {
    const originalLang = Object.getOwnPropertyDescriptor(window.navigator, "language");
    vi.resetModules();
    Object.defineProperty(window.navigator, "language", { value: "en-US", configurable: true });
    try {
      const { initAppLocale } = await import("@ledger/i18n");
      await initAppLocale();
      const { formatPeriodLabel: fmt } = await import("../time-period");
      expect(fmt({ unit: "month", year: 2026, index: 1 })).toBe("Feb 2026");
      expect(fmt({ unit: "month", year: 2026, index: 11 })).toBe("Dec 2026");
      expect(fmt({ unit: "quarter", year: 2026, index: 0 })).toBe("Q1 2026");
      expect(fmt({ unit: "quarter", year: 2026, index: 3 })).toBe("Q4 2026");
      expect(fmt({ unit: "year", year: 2025, index: 0 })).toBe("2025");
    } finally {
      if (originalLang) Object.defineProperty(window.navigator, "language", originalLang);
    }
  });
});

describe("derivePeriodBoundary & deriveAllPeriodBoundaries：数据期间边界派生单点（issue #390）", () => {
  const today = d(2026, 3, 15);

  it("空库回退：双端皆 null / undefined / 空对象 / 非法日期一律回退为单「当前期间」", () => {
    const emptyCases = [
      null,
      undefined,
      { min_date: null, max_date: null },
      { min_date: "", max_date: "" },
      { min_date: "invalid", max_date: "invalid" },
    ];

    for (const ec of emptyCases) {
      expect(derivePeriodBoundary("month", ec, today)).toEqual({
        earliest: { unit: "month", year: 2026, index: 2 },
        latest: { unit: "month", year: 2026, index: 2 },
      });
      expect(derivePeriodBoundary("quarter", ec, today)).toEqual({
        earliest: { unit: "quarter", year: 2026, index: 0 },
        latest: { unit: "quarter", year: 2026, index: 0 },
      });
      expect(derivePeriodBoundary("year", ec, today)).toEqual({
        earliest: { unit: "year", year: 2026, index: 0 },
        latest: { unit: "year", year: 2026, index: 0 },
      });
    }
  });

  it("今天抬升：最新流水在过去时，最晚期间被「今天」抬升至当期（月/季/年三档）", () => {
    const range = { min_date: "2023-11-05", max_date: "2025-08-20" };

    expect(derivePeriodBoundary("month", range, today)).toEqual({
      earliest: { unit: "month", year: 2023, index: 10 },
      latest: { unit: "month", year: 2026, index: 2 },
    });

    expect(derivePeriodBoundary("quarter", range, today)).toEqual({
      earliest: { unit: "quarter", year: 2023, index: 3 },
      latest: { unit: "quarter", year: 2026, index: 0 },
    });

    expect(derivePeriodBoundary("year", range, today)).toEqual({
      earliest: { unit: "year", year: 2023, index: 0 },
      latest: { unit: "year", year: 2026, index: 0 },
    });
  });

  it("未来流水撑大终点：流水晚于今天时，最晚期间延伸至未来流水所在期间", () => {
    const range = { min_date: "2024-02-29", max_date: "2027-11-10" };

    expect(derivePeriodBoundary("month", range, today)).toEqual({
      earliest: { unit: "month", year: 2024, index: 1 },
      latest: { unit: "month", year: 2027, index: 10 },
    });

    expect(derivePeriodBoundary("quarter", range, today)).toEqual({
      earliest: { unit: "quarter", year: 2024, index: 0 },
      latest: { unit: "quarter", year: 2027, index: 3 },
    });

    expect(derivePeriodBoundary("year", range, today)).toEqual({
      earliest: { unit: "year", year: 2024, index: 0 },
      latest: { unit: "year", year: 2027, index: 0 },
    });
  });

  it("未来流水也保留当前期间：最早交易在未来时边界仍从当前期间开始", () => {
    const range = { min_date: "2027-06-01", max_date: "2027-11-10" };

    expect(derivePeriodBoundary("month", range, today)).toEqual({
      earliest: { unit: "month", year: 2026, index: 2 },
      latest: { unit: "month", year: 2027, index: 10 },
    });
    expect(derivePeriodBoundary("quarter", range, today)).toEqual({
      earliest: { unit: "quarter", year: 2026, index: 0 },
      latest: { unit: "quarter", year: 2027, index: 3 },
    });
    expect(derivePeriodBoundary("year", range, today)).toEqual({
      earliest: { unit: "year", year: 2026, index: 0 },
      latest: { unit: "year", year: 2027, index: 0 },
    });
  });

  it("单日流水恰为今天：起止均为当前期间", () => {
    const range = { min_date: "2026-03-15", max_date: "2026-03-15" };
    expect(derivePeriodBoundary("month", range, today)).toEqual({
      earliest: { unit: "month", year: 2026, index: 2 },
      latest: { unit: "month", year: 2026, index: 2 },
    });
    expect(derivePeriodBoundary("quarter", range, today)).toEqual({
      earliest: { unit: "quarter", year: 2026, index: 0 },
      latest: { unit: "quarter", year: 2026, index: 0 },
    });
    expect(derivePeriodBoundary("year", range, today)).toEqual({
      earliest: { unit: "year", year: 2026, index: 0 },
      latest: { unit: "year", year: 2026, index: 0 },
    });
  });

  it("时间戳与 Date 双输入口径一致", () => {
    const range = { min_date: "2024-01-01", max_date: "2025-12-31" };
    const fromDate = derivePeriodBoundary("month", range, today);
    const fromTimestamp = derivePeriodBoundary("month", range, today.getTime());
    expect(fromTimestamp).toEqual(fromDate);
  });

  it("deriveAllPeriodBoundaries：一并派生月/季/年三档边界", () => {
    const range = { min_date: "2024-06-01", max_date: "2025-02-15" };
    const all = deriveAllPeriodBoundaries(range, today);
    expect(all.month).toEqual(derivePeriodBoundary("month", range, today));
    expect(all.quarter).toEqual(derivePeriodBoundary("quarter", range, today));
    expect(all.year).toEqual(derivePeriodBoundary("year", range, today));
  });

  it("跨多年全枚举：所有月份与季度单调有序且边界包含正确", () => {
    for (let startY = 2023; startY <= 2026; startY++) {
      for (let endY = startY; endY <= 2027; endY++) {
        const range = { min_date: `${startY}-01-01`, max_date: `${endY}-12-31` };
        const bounds = deriveAllPeriodBoundaries(range, today);
        expect(comparePeriods(bounds.month.earliest, bounds.month.latest)).toBeLessThanOrEqual(0);
        expect(bounds.month.earliest.year).toBe(startY);
        expect(bounds.month.earliest.index).toBe(0);
        expect(bounds.month.latest.year).toBe(Math.max(2026, endY));
        expect(bounds.month.latest.index).toBe(
          Math.max(2026, endY) === 2026 && endY < 2026 ? 2 : 11,
        );

        expect(comparePeriods(bounds.quarter.earliest, bounds.quarter.latest)).toBeLessThanOrEqual(
          0,
        );
        expect(bounds.quarter.earliest.year).toBe(startY);
        expect(bounds.quarter.earliest.index).toBe(0);

        expect(comparePeriods(bounds.year.earliest, bounds.year.latest)).toBeLessThanOrEqual(0);
        expect(bounds.year.earliest.year).toBe(startY);
        expect(bounds.year.latest.year).toBe(Math.max(2026, endY));
      }
    }
  });
});

describe("comparePeriods & isPeriodWithinBoundary & clampPeriod：期间比较与边界判定（issue #390）", () => {
  it("comparePeriods：同一单位内跨年、年内索引比较严格一致", () => {
    expect(
      comparePeriods(
        { unit: "month", year: 2026, index: 2 },
        { unit: "month", year: 2026, index: 2 },
      ),
    ).toBe(0);
    expect(
      comparePeriods(
        { unit: "month", year: 2025, index: 11 },
        { unit: "month", year: 2026, index: 0 },
      ),
    ).toBeLessThan(0);
    expect(
      comparePeriods(
        { unit: "month", year: 2026, index: 5 },
        { unit: "month", year: 2026, index: 3 },
      ),
    ).toBeGreaterThan(0);

    expect(
      comparePeriods(
        { unit: "quarter", year: 2025, index: 3 },
        { unit: "quarter", year: 2026, index: 0 },
      ),
    ).toBeLessThan(0);
    expect(
      comparePeriods(
        { unit: "quarter", year: 2026, index: 2 },
        { unit: "quarter", year: 2026, index: 2 },
      ),
    ).toBe(0);

    expect(
      comparePeriods(
        { unit: "year", year: 2024, index: 0 },
        { unit: "year", year: 2026, index: 0 },
      ),
    ).toBeLessThan(0);
    expect(
      comparePeriods(
        { unit: "year", year: 2027, index: 0 },
        { unit: "year", year: 2026, index: 0 },
      ),
    ).toBeGreaterThan(0);
  });

  it("isPeriodWithinBoundary：端点包含、超界排除", () => {
    const boundary: PeriodBoundary = {
      earliest: { unit: "month", year: 2025, index: 5 },
      latest: { unit: "month", year: 2026, index: 2 },
    };

    expect(isPeriodWithinBoundary({ unit: "month", year: 2025, index: 5 }, boundary)).toBe(true);
    expect(isPeriodWithinBoundary({ unit: "month", year: 2025, index: 11 }, boundary)).toBe(true);
    expect(isPeriodWithinBoundary({ unit: "month", year: 2026, index: 0 }, boundary)).toBe(true);
    expect(isPeriodWithinBoundary({ unit: "month", year: 2026, index: 2 }, boundary)).toBe(true);

    expect(isPeriodWithinBoundary({ unit: "month", year: 2025, index: 4 }, boundary)).toBe(false);
    expect(isPeriodWithinBoundary({ unit: "month", year: 2024, index: 11 }, boundary)).toBe(false);
    expect(isPeriodWithinBoundary({ unit: "month", year: 2026, index: 3 }, boundary)).toBe(false);
    expect(isPeriodWithinBoundary({ unit: "month", year: 2027, index: 0 }, boundary)).toBe(false);

    expect(isPeriodWithinBoundary({ unit: "quarter", year: 2025, index: 2 }, boundary)).toBe(false);
  });

  it("clampPeriod：低于下界钳制为下界，高于上界钳制为上界，界内原样返回", () => {
    const boundary: PeriodBoundary = {
      earliest: { unit: "quarter", year: 2024, index: 2 },
      latest: { unit: "quarter", year: 2026, index: 1 },
    };

    const inRange: NaturalPeriod = { unit: "quarter", year: 2025, index: 0 };
    expect(clampPeriod(inRange, boundary)).toEqual(inRange);

    expect(clampPeriod({ unit: "quarter", year: 2023, index: 3 }, boundary)).toEqual(
      boundary.earliest,
    );
    expect(clampPeriod({ unit: "quarter", year: 2024, index: 1 }, boundary)).toEqual(
      boundary.earliest,
    );

    expect(clampPeriod({ unit: "quarter", year: 2026, index: 2 }, boundary)).toEqual(
      boundary.latest,
    );
    expect(clampPeriod({ unit: "quarter", year: 2027, index: 0 }, boundary)).toEqual(
      boundary.latest,
    );
  });
});

describe("canStepPeriod：钳制步进辅助与边界可达性判定（issue #390 / #391）", () => {
  const boundary: PeriodBoundary = {
    earliest: { unit: "month", year: 2025, index: 11 },
    latest: { unit: "month", year: 2026, index: 2 },
  };

  it("边界在途/失败时（null / undefined）退化为不钳制，步进恒可达", () => {
    const p: NaturalPeriod = { unit: "month", year: 2026, index: 2 };
    expect(canStepPeriod(p, -1, null)).toBe(true);
    expect(canStepPeriod(p, 1, null)).toBe(true);
    expect(canStepPeriod(p, -1, undefined)).toBe(true);
    expect(canStepPeriod(p, 1, undefined)).toBe(true);
  });

  it("在最晚边界：可向前步进（-1），不可向后步进（+1）", () => {
    const p: NaturalPeriod = { unit: "month", year: 2026, index: 2 };
    expect(canStepPeriod(p, -1, boundary)).toBe(true);
    expect(canStepPeriod(p, 1, boundary)).toBe(false);
  });

  it("在最早边界：可向后步进（+1），不可向前步进（-1）", () => {
    const p: NaturalPeriod = { unit: "month", year: 2025, index: 11 };
    expect(canStepPeriod(p, 1, boundary)).toBe(true);
    expect(canStepPeriod(p, -1, boundary)).toBe(false);
  });

  it("在中间期间：双向均可步进", () => {
    const p: NaturalPeriod = { unit: "month", year: 2026, index: 0 };
    expect(canStepPeriod(p, -1, boundary)).toBe(true);
    expect(canStepPeriod(p, 1, boundary)).toBe(true);
  });

  it("年界回绕步进的可达性判定（2026年1月向前步进至 2025年12月）", () => {
    const jan2026: NaturalPeriod = { unit: "month", year: 2026, index: 0 };
    expect(canStepPeriod(jan2026, -1, boundary)).toBe(true);

    const tightBoundary: PeriodBoundary = {
      earliest: { unit: "month", year: 2026, index: 0 },
      latest: { unit: "month", year: 2026, index: 2 },
    };
    expect(canStepPeriod(jan2026, -1, tightBoundary)).toBe(false);
  });

  it("季与年单位的边界步进判定", () => {
    const qBoundary: PeriodBoundary = {
      earliest: { unit: "quarter", year: 2025, index: 3 },
      latest: { unit: "quarter", year: 2026, index: 0 },
    };
    expect(canStepPeriod({ unit: "quarter", year: 2026, index: 0 }, 1, qBoundary)).toBe(false);
    expect(canStepPeriod({ unit: "quarter", year: 2026, index: 0 }, -1, qBoundary)).toBe(true);
    expect(canStepPeriod({ unit: "quarter", year: 2025, index: 3 }, -1, qBoundary)).toBe(false);

    const yBoundary: PeriodBoundary = {
      earliest: { unit: "year", year: 2024, index: 0 },
      latest: { unit: "year", year: 2026, index: 0 },
    };
    expect(canStepPeriod({ unit: "year", year: 2026, index: 0 }, 1, yBoundary)).toBe(false);
    expect(canStepPeriod({ unit: "year", year: 2026, index: 0 }, -1, yBoundary)).toBe(true);
    expect(canStepPeriod({ unit: "year", year: 2024, index: 0 }, -1, yBoundary)).toBe(false);
  });
});

describe("budgetPeriodProgress：预算周期边界与已过天数（issue #2324）", () => {
  it("月度跨月：二月锚点取整月边界，总天数按当月实际天数，已过含锚点当日", () => {
    expect(budgetPeriodRange("monthly", "2026-02-15")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(budgetPeriodProgress("monthly", "2026-02-15")).toEqual({
      range: { from: "2026-02-01", to: "2026-02-28" },
      totalDays: 28,
      elapsedDays: 15,
    });
  });

  it("闰年：二月 29 天、年度 366 天，月末日已过即总天数", () => {
    expect(budgetPeriodProgress("monthly", "2024-02-29")).toEqual({
      range: { from: "2024-02-01", to: "2024-02-29" },
      totalDays: 29,
      elapsedDays: 29,
    });
    expect(budgetPeriodProgress("yearly", "2024-12-31")).toEqual({
      range: { from: "2024-01-01", to: "2024-12-31" },
      totalDays: 366,
      elapsedDays: 366,
    });
    expect(budgetPeriodProgress("yearly", "2026-01-01")?.elapsedDays).toBe(1);
  });

  it("年度跨年锚点：取锚点当年首尾边界", () => {
    expect(budgetPeriodRange("yearly", "2025-07-04")).toEqual({
      from: "2025-01-01",
      to: "2025-12-31",
    });
    expect(budgetPeriodProgress("yearly", "2025-07-04")?.totalDays).toBe(365);
  });

  it("未开始：参考日早于周期起点时已过为 0", () => {
    expect(budgetPeriodProgress("monthly", "2026-03-15", "2026-02-28")).toEqual({
      range: { from: "2026-03-01", to: "2026-03-31" },
      totalDays: 31,
      elapsedDays: 0,
    });
  });

  it("已结束：参考日晚于周期终点时已过封顶为总天数", () => {
    expect(budgetPeriodProgress("yearly", "2026-06-15", "2027-01-02")).toEqual({
      range: { from: "2026-01-01", to: "2026-12-31" },
      totalDays: 365,
      elapsedDays: 365,
    });
  });

  it("非法日期返回 null", () => {
    expect(budgetPeriodRange("monthly", "2026-13-01")).toBeNull();
    expect(budgetPeriodProgress("monthly", "2026-02-30")).toBeNull();
    expect(budgetPeriodProgress("monthly", "2026-02-10", "not-a-date")).toBeNull();
  });
});

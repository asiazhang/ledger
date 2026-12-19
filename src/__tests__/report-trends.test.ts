import { describe, it, expect } from "vitest";
import {
  AUTO_YEAR_GRANULARITY_THRESHOLD,
  aggregateMonthlyByYear,
  buildSavingsSeries,
  computeOverallSavings,
  formatPeriodChange,
  formatSavingsRate,
  lookupMonthly,
  lookupYear,
  monthBeforeRange,
  periodChange,
  previousMonthKey,
  previousYearKey,
  resolveMonthlyGranularity,
  sameMonthLastYearKey,
  shiftRangeByYears,
  type MonthlyDataset,
} from "@/reports/report-trends";
import { formatAmount } from "@ledger/money";
import type { MonthlySummary } from "@ledger/types";

const row = (month: string, income: number, expense: number, refund: number): MonthlySummary => ({
  month,
  income_cents: income,
  expense_cents: expense,
  refund_cents: refund,
});

describe("report-trends 环比/同比增减", () => {
  it("正负增减与百分比", () => {
    expect(periodChange(1200, 1000)).toEqual({ delta: 200, percent: 20 });
    expect(periodChange(500, 1000)).toEqual({ delta: -500, percent: -50 });
    expect(formatPeriodChange({ delta: 200, percent: 20 })).toBe(`+${formatAmount(200)} (+20.0%)`);
    expect(formatPeriodChange({ delta: -500, percent: -50 })).toBe(
      `${formatAmount(-500)} (-50.0%)`,
    );
  });

  it("上月为 0 的边界：只报增减金额、不报百分比", () => {
    expect(periodChange(800, 0)).toEqual({ delta: 800, percent: null });
    expect(periodChange(0, 0)).toEqual({ delta: 0, percent: null });
    expect(formatPeriodChange({ delta: 800, percent: null })).toBe(`+${formatAmount(800)}`);
    expect(formatPeriodChange({ delta: 800, percent: null })).not.toContain("%");
  });

  it("无对比基线时返回 null", () => {
    expect(periodChange(800, null)).toBeNull();
    expect(periodChange(800, undefined)).toBeNull();
  });

  it("月份键回退：上月、去年同月、上年", () => {
    expect(previousMonthKey("2026-01")).toBe("2025-12");
    expect(previousMonthKey("2026-12")).toBe("2026-11");
    expect(sameMonthLastYearKey("2026-03")).toBe("2025-03");
    expect(previousYearKey("2026")).toBe("2025");
  });
});

describe("report-trends 对比期区间", () => {
  it("去年同期区间逐年平移整段期间", () => {
    expect(shiftRangeByYears({ from: "2026-01-01", to: "2026-12-31" }, -1)).toEqual({
      from: "2025-01-01",
      to: "2025-12-31",
    });
    expect(shiftRangeByYears({ from: "2026-03-15", to: "2026-09-20" }, -1)).toEqual({
      from: "2025-03-15",
      to: "2025-09-20",
    });
  });

  it("闰日平移到非闰年钳制到 2 月末", () => {
    expect(shiftRangeByYears({ from: "2024-02-29", to: "2024-02-29" }, -1)).toEqual({
      from: "2023-02-28",
      to: "2023-02-28",
    });
  });

  it("上月区间为期间首月的前一整月", () => {
    expect(monthBeforeRange({ from: "2026-01-01", to: "2026-01-31" })).toEqual({
      from: "2025-12-01",
      to: "2025-12-31",
    });
    expect(monthBeforeRange({ from: "2026-03-15", to: "2026-05-20" })).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
  });
});

describe("report-trends 数据集查表", () => {
  const datasets: MonthlyDataset[] = [
    {
      rows: [row("2026-02", 1000, 400, 10)],
      range: { from: "2026-01-01", to: "2026-03-31" },
    },
    {
      rows: [row("2025-12", 800, 300, 0)],
      range: { from: "2025-12-01", to: "2025-12-31" },
    },
  ];

  it("命中行优先返回、区间内无行按 0、区间外未知", () => {
    expect(lookupMonthly(datasets, "2026-02")?.income_cents).toBe(1000);
    expect(lookupMonthly(datasets, "2025-12")?.income_cents).toBe(800);
    expect(lookupMonthly(datasets, "2026-01")).toEqual({
      month: "2026-01",
      income_cents: 0,
      expense_cents: 0,
      refund_cents: 0,
    });
    expect(lookupMonthly(datasets, "2025-06")).toBeNull();
  });

  it("年查表汇总 12 个月，任一月未知则整年未知", () => {
    const yearDatasets: MonthlyDataset[] = [
      {
        rows: [row("2026-01", 100, 40, 1), row("2026-03", 300, 60, 3)],
        range: { from: "2026-01-01", to: "2026-12-31" },
      },
    ];
    expect(lookupYear(yearDatasets, "2026")).toEqual({
      month: "2026",
      income_cents: 400,
      expense_cents: 100,
      refund_cents: 4,
    });
    expect(lookupYear(yearDatasets, "2025")).toBeNull();
  });
});

describe("report-trends 年粒度聚合", () => {
  it("跨年自动切年粒度、阈值内为月粒度", () => {
    expect(resolveMonthlyGranularity(AUTO_YEAR_GRANULARITY_THRESHOLD, null)).toBe("month");
    expect(resolveMonthlyGranularity(AUTO_YEAR_GRANULARITY_THRESHOLD + 1, null)).toBe("year");
    expect(resolveMonthlyGranularity(3, null)).toBe("month");
  });

  it("手动开关覆盖自动阈值", () => {
    expect(resolveMonthlyGranularity(30, "month")).toBe("month");
    expect(resolveMonthlyGranularity(2, "year")).toBe("year");
  });

  it("按年聚合只汇总后端月行且数值守恒", () => {
    const rows = [
      row("2025-11", 100, 40, 1),
      row("2025-12", 200, 60, 2),
      row("2026-01", 300, 70, 3),
      row("2026-06", 400, 80, 4),
    ];
    const yearly = aggregateMonthlyByYear(rows);
    expect(yearly).toEqual([
      { month: "2025", income_cents: 300, expense_cents: 100, refund_cents: 3 },
      { month: "2026", income_cents: 700, expense_cents: 150, refund_cents: 7 },
    ]);
    for (const field of ["income_cents", "expense_cents", "refund_cents"] as const) {
      expect(yearly.reduce((sum, r) => sum + r[field], 0)).toBe(
        rows.reduce((sum, r) => sum + r[field], 0),
      );
    }
  });
});

describe("report-trends 结余与储蓄率", () => {
  it("无正收入呈空值占位，赤字照实呈负百分比，退款抵减支出", () => {
    const series = buildSavingsSeries([
      row("2026-01", 10_000, 7_000, 1_000),
      row("2026-02", 0, 5_000, 0),
      row("2026-03", 5_000, 8_000, 0),
    ]);
    expect(series[0]).toEqual({
      period: "2026-01",
      income_cents: 10_000,
      net_expense_cents: 6_000,
      net_surplus_cents: 4_000,
      savings_rate_pct: 40,
    });
    expect(series[1]?.savings_rate_pct).toBeNull();
    expect(formatSavingsRate(series[1]?.savings_rate_pct ?? null, "—")).toBe("—");
    expect(series[2]?.net_surplus_cents).toBe(-3_000);
    expect(series[2]?.savings_rate_pct).toBe(-60);
    expect(formatSavingsRate(series[2]?.savings_rate_pct ?? null, "—")).toBe("-60.0%");

    const overall = computeOverallSavings([
      row("2026-01", 10_000, 7_000, 1_000),
      row("2026-02", 0, 5_000, 0),
    ]);
    expect(overall).toEqual({ net_surplus_cents: -1_000, savings_rate_pct: -10 });
  });
});

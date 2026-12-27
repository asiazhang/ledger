import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled, formatAmount } from "../../money";
import type { MonthlySummary, ReportPeriodRange } from "../../types";
import { formatLocalDateISO, lastDayOfMonth } from "./timePeriod";

export type MonthlyGranularity = "month" | "year";

export const AUTO_YEAR_GRANULARITY_THRESHOLD = 18;

export function resolveMonthlyGranularity(
  monthCount: number,
  override: MonthlyGranularity | null,
): MonthlyGranularity {
  if (override !== null) return override;
  return monthCount > AUTO_YEAR_GRANULARITY_THRESHOLD ? "year" : "month";
}

export function aggregateMonthlyByYear(rows: MonthlySummary[]): MonthlySummary[] {
  const byYear = new Map<string, MonthlySummary>();
  for (const row of rows) {
    const year = row.month.slice(0, 4);
    const exist = byYear.get(year) ?? {
      month: year,
      income_cents: 0,
      expense_cents: 0,
      refund_cents: 0,
    };
    exist.income_cents += row.income_cents;
    exist.expense_cents += row.expense_cents;
    exist.refund_cents += row.refund_cents;
    byYear.set(year, exist);
  }
  return [...byYear.values()].sort((a, b) => a.month.localeCompare(b.month));
}

export interface PeriodChange {
  delta: number;
  percent: number | null;
}

export function periodChange(
  current: number,
  baseline: number | null | undefined,
): PeriodChange | null {
  if (baseline === null || baseline === undefined) return null;
  const delta = current - baseline;
  return {
    delta,
    percent: baseline === 0 ? null : (delta / baseline) * 100,
  };
}

export function formatPeriodChange(
  change: PeriodChange,
  masked: boolean = amountPrivacyEnabled(),
): string {
  if (masked) {
    if (change.delta === 0) return AMOUNT_PRIVACY_MASK;
    return `${AMOUNT_PRIVACY_MASK} (${change.delta > 0 ? "↑" : "↓"})`;
  }
  const amount = change.delta > 0 ? `+${formatAmount(change.delta)}` : formatAmount(change.delta);
  if (change.percent === null) return amount;
  const signed = change.percent > 0 ? `+${change.percent.toFixed(1)}` : change.percent.toFixed(1);
  return `${amount} (${signed}%)`;
}

function parseDateParts(value: string): { y: number; m0: number; d: number } {
  return {
    y: Number(value.slice(0, 4)),
    m0: Number(value.slice(5, 7)) - 1,
    d: Number(value.slice(8, 10)),
  };
}

function shiftDateByYears(value: string, years: number): string {
  const { y, m0, d } = parseDateParts(value);
  const targetYear = y + years;
  return formatLocalDateISO(targetYear, m0, Math.min(d, lastDayOfMonth(targetYear, m0)));
}

export function shiftRangeByYears(range: ReportPeriodRange, years: number): ReportPeriodRange {
  return { from: shiftDateByYears(range.from, years), to: shiftDateByYears(range.to, years) };
}

export function monthBeforeRange(range: ReportPeriodRange): ReportPeriodRange {
  const { y, m0 } = parseDateParts(range.from);
  const prevTotal = y * 12 + m0 - 1;
  const prevYear = Math.floor(prevTotal / 12);
  const prevMonth0 = prevTotal - prevYear * 12;
  return {
    from: formatLocalDateISO(prevYear, prevMonth0, 1),
    to: formatLocalDateISO(prevYear, prevMonth0, lastDayOfMonth(prevYear, prevMonth0)),
  };
}

export function previousMonthKey(monthKey: string): string {
  const y = Number(monthKey.slice(0, 4));
  const m0 = Number(monthKey.slice(5, 7)) - 1;
  const total = y * 12 + m0 - 1;
  const year = Math.floor(total / 12);
  const month = total - year * 12 + 1;
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function sameMonthLastYearKey(monthKey: string): string {
  return `${Number(monthKey.slice(0, 4)) - 1}${monthKey.slice(4)}`;
}

export function previousYearKey(yearKey: string): string {
  return `${Number(yearKey) - 1}`;
}

export interface MonthlyDataset {
  rows: MonthlySummary[];
  range: ReportPeriodRange;
}

const ZERO_ROW: Omit<MonthlySummary, "month"> = {
  income_cents: 0,
  expense_cents: 0,
  refund_cents: 0,
};

export function lookupMonthly(datasets: MonthlyDataset[], monthKey: string): MonthlySummary | null {
  for (const dataset of datasets) {
    const row = dataset.rows.find((r) => r.month === monthKey);
    if (row) return row;
  }
  for (const dataset of datasets) {
    const fromMonth = dataset.range.from.slice(0, 7);
    const toMonth = dataset.range.to.slice(0, 7);
    if (monthKey >= fromMonth && monthKey <= toMonth) return { month: monthKey, ...ZERO_ROW };
  }
  return null;
}

export function lookupYear(datasets: MonthlyDataset[], yearKey: string): MonthlySummary | null {
  const total: MonthlySummary = { month: yearKey, ...ZERO_ROW };
  for (let m0 = 0; m0 < 12; m0 += 1) {
    const monthKey = `${yearKey}-${String(m0 + 1).padStart(2, "0")}`;
    const row = lookupMonthly(datasets, monthKey);
    if (row === null) return null;
    total.income_cents += row.income_cents;
    total.expense_cents += row.expense_cents;
    total.refund_cents += row.refund_cents;
  }
  return total;
}

export interface SavingsPoint {
  period: string;
  income_cents: number;
  net_expense_cents: number;
  net_surplus_cents: number;
  savings_rate_pct: number | null;
}

export function buildSavingsSeries(rows: MonthlySummary[]): SavingsPoint[] {
  return rows.map((row) => {
    const net_expense_cents = row.expense_cents - row.refund_cents;
    const net_surplus_cents = row.income_cents - net_expense_cents;
    const savings_rate_pct =
      row.income_cents > 0 ? (net_surplus_cents / row.income_cents) * 100 : null;
    return {
      period: row.month,
      income_cents: row.income_cents,
      net_expense_cents,
      net_surplus_cents,
      savings_rate_pct,
    };
  });
}

export function computeOverallSavings(rows: MonthlySummary[]): {
  net_surplus_cents: number;
  savings_rate_pct: number | null;
} {
  let income = 0;
  let expense = 0;
  let refund = 0;
  for (const row of rows) {
    income += row.income_cents;
    expense += row.expense_cents;
    refund += row.refund_cents;
  }
  const net_surplus_cents = income - (expense - refund);
  return {
    net_surplus_cents,
    savings_rate_pct: income > 0 ? (net_surplus_cents / income) * 100 : null,
  };
}

export function formatSavingsRate(
  rate: number | null,
  fallback: string,
  masked: boolean = amountPrivacyEnabled(),
): string {
  if (masked) return AMOUNT_PRIVACY_MASK;
  if (rate === null) return fallback;
  return `${rate.toFixed(1)}%`;
}

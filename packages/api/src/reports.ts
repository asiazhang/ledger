import type {
  AccountFlowReport,
  BalanceSheetReport,
  CashFlowSankeyReport,
  CategoryShare,
  FixedVsVariableReport,
  MerchantSharesReport,
  MonthlySummary,
  NetWorthTrendReport,
  ReportDateRange,
  ReportPeriodRange,
  SpendingRhythmReport,
} from "@ledger/types";
import { invoke } from "./invoke";

const periodPlaceholderYear = (period: ReportPeriodRange): number =>
  Number(period.from.slice(0, 4));

export const reportsApi = {
  reportDateRange: () => invoke<ReportDateRange>("report_date_range"),
  monthlySummary: (period: ReportPeriodRange | number) =>
    typeof period === "number"
      ? invoke<MonthlySummary[]>("monthly_summary", { year: period, from: null, to: null })
      : invoke<MonthlySummary[]>("monthly_summary", {
          year: periodPlaceholderYear(period),
          from: period.from,
          to: period.to,
        }),
  merchantShares: (period: ReportPeriodRange, topN: number | null) =>
    invoke<MerchantSharesReport>("merchant_shares", {
      year: periodPlaceholderYear(period),
      from: period.from,
      to: period.to,
      topN,
    }),
  categoryShares: (kind: string, period: ReportPeriodRange) =>
    invoke<CategoryShare[]>("category_shares", {
      kind,
      month: null,
      year: null,
      from: period.from,
      to: period.to,
    }),
  spendingRhythm: (period: ReportPeriodRange, topN: number | null) =>
    invoke<SpendingRhythmReport>("spending_rhythm", {
      from: period.from,
      to: period.to,
      topN,
    }),
  accountFlowSummary: (period: ReportPeriodRange) =>
    invoke<AccountFlowReport>("account_flow_summary", {
      from: period.from,
      to: period.to,
    }),
  cashFlowSankey: (period: ReportPeriodRange) =>
    invoke<CashFlowSankeyReport>("cash_flow_sankey", {
      from: period.from,
      to: period.to,
    }),
  fixedVsVariable: (period: ReportPeriodRange) =>
    invoke<FixedVsVariableReport>("fixed_vs_variable", {
      from: period.from,
      to: period.to,
    }),
  balanceSheet: () => invoke<BalanceSheetReport>("balance_sheet"),
  netWorthTrend: (period: ReportPeriodRange) =>
    invoke<NetWorthTrendReport>("net_worth_trend", {
      from: period.from,
      to: period.to,
    }),
};

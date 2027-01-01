import type { BalanceSheetReport, NetWorthTrendReport } from "./reports";

export interface DashboardOverview {
  native_currency: string;
  net_worth_cents: number;
  accounts_balance_cents: number;
  holdings_market_value_cents: number;
  physical_assets_value_cents: number;
}

export interface DashboardNetWorthSnapshot {
  overview: DashboardOverview;
  balance_sheet: BalanceSheetReport;
  net_worth_trend: NetWorthTrendReport;
}

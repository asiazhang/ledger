export interface ReportDateRange {
  min_date: string | null;
  max_date: string | null;
}

export interface ReportPeriodRange {
  from: string;
  to: string;
}

export interface MonthlySummary {
  month: string;
  income_cents: number;
  expense_cents: number;
  refund_cents: number;
}

export interface CategoryShare {
  category_id: string;
  category_name: string;
  amount_cents: number;
}

export interface MerchantShare {
  merchant_id: string;
  merchant_name: string;
  amount_cents: number;
  transaction_count: number;
}

export interface MerchantSharesReport {
  rows: MerchantShare[];
  total_cents: number;
}

export interface WeekdaySpend {
  weekday: number;
  amount_cents: number;
  day_count: number;
}

export interface TopExpenseRow {
  transaction_id: string;
  date: string;
  net_amount_cents: number;
  gross_amount_cents: number;
  refund_cents: number;
  category_id: string | null;
  category_name: string;
  merchant_id: string | null;
  merchant_name: string | null;
  note: string | null;
}

export interface SpendingRhythmReport {
  days_in_period: number;
  active_month_count: number;
  total_net_expense_cents: number;
  daily_avg_cents: number;
  monthly_avg_cents: number;
  peak_date: string | null;
  peak_amount_cents: number;
  weekday_rows: WeekdaySpend[];
  top_expenses: TopExpenseRow[];
}

export interface AccountFlowRow {
  account_id: string;
  account_name: string;
  account_type: string;
  is_archived: boolean;
  income_cents: number;
  expense_cents: number;
  transaction_count: number;
}

export interface AccountFlowReport {
  rows: AccountFlowRow[];
  total_income_cents: number;
  total_expense_cents: number;
}

export type SankeyNodeSide = "inflow" | "pool" | "outflow";

export type SankeyNodeType =
  | "category"
  | "dividend"
  | "uncategorized"
  | "other"
  | "deficit"
  | "surplus"
  | "net_refund"
  | "pool";

export interface SankeyNode {
  id: string;
  side: SankeyNodeSide;
  node_type: SankeyNodeType;
  category_id: string | null;
  label: string;
  amount_cents: number;
  other_count: number;
}

export interface CashFlowSankeyReport {
  inflows: SankeyNode[];
  outflows: SankeyNode[];
  pool_total_cents: number;
  total_income_cents: number;
  total_expense_cents: number;
  surplus_cents: number;
  deficit_cents: number;
}

export type FixedExpenseSourceKind = "policy" | "subscription" | "installment";

export interface FixedVsVariableMonth {
  month: string;
  fixed_cents: number;
  variable_cents: number;
  total_cents: number;
}

export interface FixedExpenseSourceRow {
  source_kind: FixedExpenseSourceKind;
  source_id: string;
  source_name: string;
  category_id: string | null;
  category_name: string;
  merchant_id: string | null;
  merchant_name: string | null;
  gross_expense_cents: number;
  refund_cents: number;
  net_expense_cents: number;
  transaction_count: number;
}

export interface FixedVsVariableReport {
  months: FixedVsVariableMonth[];
  fixed_total_cents: number;
  variable_total_cents: number;
  total_net_expense_cents: number;
  sources: FixedExpenseSourceRow[];
}

export type BalanceSheetBucketKey =
  | "cash"
  | "bank"
  | "ewallet"
  | "investment"
  | "receivable"
  | "other"
  | "physical_asset"
  | "credit"
  | "debt";

export type BalanceSheetSide = "asset" | "liability";

export interface BalanceSheetAccountItem {
  account_id: string;
  account_name: string;
  account_type: string;
  currency_code: string;
  balance_cents: number;
  native_balance_cents: number;
  holdings_native_cents: number;
  total_native_cents: number;
  is_archived: boolean;
  is_hidden: boolean;
  unpriced_holding_count: number;
}

export interface BalanceSheetPhysicalAssetItem {
  asset_id: string;
  name: string;
  currency_code: string;
  valuation_cents: number;
  valuation_date: string;
  native_valuation_cents: number;
}

export interface BalanceSheetBucket {
  key: BalanceSheetBucketKey;
  side: BalanceSheetSide;
  total_native_cents: number;
  accounts: BalanceSheetAccountItem[];
  physical_assets: BalanceSheetPhysicalAssetItem[];
}

export interface BalanceSheetReport {
  native_currency: string;
  as_of_date: string;
  total_assets_cents: number;
  total_liabilities_cents: number;
  net_worth_cents: number;
  accounts_balance_cents: number;
  holdings_market_value_cents: number;
  physical_assets_value_cents: number;
  hidden_holdings_native_cents: number;
  unpriced_holding_count: number;
  buckets: BalanceSheetBucket[];
}

export type NetWorthGranularity = "month" | "quarter" | "year";

export interface NetWorthTrendPoint {
  date: string;
  accounts_balance_cents: number;
  holdings_market_value_cents: number;
  physical_assets_value_cents: number;
  net_worth_cents: number;
  missing_price_count: number;
  missing_fx_count: number;
  is_current_anchor: boolean;
}

export interface NetWorthTrendReport {
  native_currency: string;
  granularity: NetWorthGranularity;
  points: NetWorthTrendPoint[];
  missing_price_total: number;
  missing_fx_total: number;
}

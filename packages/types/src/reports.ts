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

use serde::Serialize;

use ledger_dashboard::DashboardOverview;
use ledger_infra::db::query::FromRow;

#[derive(Debug, Serialize)]
pub struct MonthlySummary {
    pub month: String,
    pub income_cents: i64,
    pub expense_cents: i64,
    pub refund_cents: i64,
}

#[derive(Debug, Serialize)]
pub struct MerchantShare {
    pub merchant_id: String,
    pub merchant_name: String,
    pub amount_cents: i64,
    pub transaction_count: i64,
}

#[derive(Debug, Serialize)]
pub struct MerchantSharesReport {
    pub rows: Vec<MerchantShare>,
    pub total_cents: i64,
}

#[derive(Debug, Serialize)]
pub struct CategoryShare {
    pub category_id: String,
    pub category_name: String,
    pub amount_cents: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct DateRange {
    pub min_date: Option<String>,
    pub max_date: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct WeekdaySpend {
    pub weekday: i64,
    pub amount_cents: i64,
    pub day_count: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct TopExpenseRow {
    pub transaction_id: String,
    pub date: String,
    pub net_amount_cents: i64,
    pub gross_amount_cents: i64,
    pub refund_cents: i64,
    pub category_id: Option<String>,
    pub category_name: String,
    pub merchant_id: Option<String>,
    pub merchant_name: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct SpendingRhythmReport {
    pub days_in_period: i64,
    pub active_month_count: i64,
    pub total_net_expense_cents: i64,
    pub daily_avg_cents: i64,
    pub monthly_avg_cents: i64,
    pub peak_date: Option<String>,
    pub peak_amount_cents: i64,
    pub weekday_rows: Vec<WeekdaySpend>,
    pub top_expenses: Vec<TopExpenseRow>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct AccountFlowRow {
    pub account_id: String,
    pub account_name: String,
    pub account_type: String,
    pub is_archived: bool,
    pub income_cents: i64,
    pub expense_cents: i64,
    pub transaction_count: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct AccountFlowReport {
    pub rows: Vec<AccountFlowRow>,
    pub total_income_cents: i64,
    pub total_expense_cents: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq, Clone)]
pub struct SankeyNode {
    pub id: String,
    pub side: String,
    pub node_type: String,
    pub category_id: Option<String>,
    pub label: String,
    pub amount_cents: i64,
    pub other_count: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct CashFlowSankeyReport {
    pub inflows: Vec<SankeyNode>,
    pub outflows: Vec<SankeyNode>,
    pub pool_total_cents: i64,
    pub total_income_cents: i64,
    pub total_expense_cents: i64,
    pub surplus_cents: i64,
    pub deficit_cents: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct FixedVsVariableMonth {
    pub month: String,
    pub fixed_cents: i64,
    pub variable_cents: i64,
    pub total_cents: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct FixedExpenseSourceRow {
    pub source_kind: String,
    pub source_id: String,
    pub source_name: String,
    pub category_id: Option<String>,
    pub category_name: String,
    pub merchant_id: Option<String>,
    pub merchant_name: Option<String>,
    pub gross_expense_cents: i64,
    pub refund_cents: i64,
    pub net_expense_cents: i64,
    pub transaction_count: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct FixedVsVariableReport {
    pub months: Vec<FixedVsVariableMonth>,
    pub fixed_total_cents: i64,
    pub variable_total_cents: i64,
    pub total_net_expense_cents: i64,
    pub sources: Vec<FixedExpenseSourceRow>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BalanceSheetBucketKey {
    Cash,
    Bank,
    Ewallet,
    Investment,
    Receivable,
    Other,
    PhysicalAsset,
    Credit,
    Debt,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BalanceSheetSide {
    Asset,
    Liability,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct BalanceSheetAccountItem {
    pub account_id: String,
    pub account_name: String,
    pub account_type: String,
    pub currency_code: String,
    pub balance_cents: i64,
    pub native_balance_cents: i64,
    pub holdings_native_cents: i64,
    pub total_native_cents: i64,
    pub is_archived: bool,
    pub is_hidden: bool,
    pub unpriced_holding_count: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct BalanceSheetPhysicalAssetItem {
    pub asset_id: String,
    pub name: String,
    pub currency_code: String,
    pub valuation_cents: i64,
    pub valuation_date: String,
    pub native_valuation_cents: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct BalanceSheetBucket {
    pub key: BalanceSheetBucketKey,
    pub side: BalanceSheetSide,
    pub total_native_cents: i64,
    pub accounts: Vec<BalanceSheetAccountItem>,
    pub physical_assets: Vec<BalanceSheetPhysicalAssetItem>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct BalanceSheetReport {
    pub native_currency: String,
    pub as_of_date: String,
    pub total_assets_cents: i64,
    pub total_liabilities_cents: i64,
    pub net_worth_cents: i64,
    pub accounts_balance_cents: i64,
    pub holdings_market_value_cents: i64,
    pub physical_assets_value_cents: i64,
    pub hidden_holdings_native_cents: i64,
    pub unpriced_holding_count: i64,
    pub buckets: Vec<BalanceSheetBucket>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NetWorthGranularity {
    Month,
    Quarter,
    Year,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct NetWorthTrendPoint {
    pub date: String,
    pub accounts_balance_cents: i64,
    pub holdings_market_value_cents: i64,
    pub physical_assets_value_cents: i64,
    pub net_worth_cents: i64,
    pub missing_price_count: i64,
    pub missing_fx_count: i64,
    pub is_current_anchor: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct NetWorthTrendReport {
    pub native_currency: String,
    pub granularity: NetWorthGranularity,
    pub points: Vec<NetWorthTrendPoint>,
    pub missing_price_total: i64,
    pub missing_fx_total: i64,
}

#[derive(Debug, Serialize)]
pub struct DashboardNetWorthSnapshot {
    pub overview: DashboardOverview,
    pub balance_sheet: BalanceSheetReport,
    pub net_worth_trend: NetWorthTrendReport,
}

impl FromRow for MonthlySummary {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(MonthlySummary {
            month: row.get::<_, String>(0)?,
            income_cents: row.get::<_, Option<i64>>(1)?.unwrap_or(0),
            expense_cents: row.get::<_, Option<i64>>(2)?.unwrap_or(0),
            refund_cents: row.get::<_, Option<i64>>(3)?.unwrap_or(0),
        })
    }
}

impl FromRow for MerchantShare {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(MerchantShare {
            merchant_id: row.get(0)?,
            merchant_name: row.get(1)?,
            amount_cents: row.get::<_, Option<i64>>(2)?.unwrap_or(0),
            transaction_count: row.get::<_, i64>(3)?,
        })
    }
}

impl FromRow for CategoryShare {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(CategoryShare {
            category_id: row.get::<_, Option<String>>(0)?.unwrap_or_default(),
            category_name: row.get(1)?,
            amount_cents: row.get::<_, Option<i64>>(2)?.unwrap_or(0),
        })
    }
}

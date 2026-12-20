#![allow(clippy::unreachable)]

use tauri::State;

use crate::shell_support::read_entry::read_entry;
use ledger_infra::db::DbState;
use ledger_infra::error::Result;
use ledger_reports as reports_domain;
use ledger_reports::{
    AccountFlowReport, BalanceSheetReport, CashFlowSankeyReport, CategoryShare, DateRange,
    FixedVsVariableReport, MerchantSharesReport, MonthlySummary, NetWorthTrendReport,
    SpendingRhythmReport,
};

#[tauri::command]
pub async fn monthly_summary(
    db: State<'_, DbState>,
    year: i64,
    from: Option<String>,
    to: Option<String>,
) -> Result<Vec<MonthlySummary>> {
    let conn = db.read_handle();
    read_entry("monthly_summary", conn, move |conn| {
        reports_domain::monthly_summary_rows(conn, year, from.as_deref(), to.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn merchant_shares(
    db: State<'_, DbState>,
    year: i64,
    from: Option<String>,
    to: Option<String>,
    top_n: Option<i64>,
) -> Result<MerchantSharesReport> {
    let conn = db.read_handle();
    read_entry("merchant_shares", conn, move |conn| {
        reports_domain::merchant_shares_report(conn, year, from.as_deref(), to.as_deref(), top_n)
    })
    .await
}

#[tauri::command]
pub async fn report_date_range(db: State<'_, DbState>) -> Result<DateRange> {
    let conn = db.read_handle();
    read_entry("report_date_range", conn, move |conn| {
        reports_domain::query_report_date_range(conn)
    })
    .await
}

#[tauri::command]
pub async fn category_shares(
    db: State<'_, DbState>,
    kind: String,
    month: Option<String>,
    year: Option<i64>,
    from: Option<String>,
    to: Option<String>,
) -> Result<Vec<CategoryShare>> {
    let conn = db.read_handle();
    read_entry("category_shares", conn, move |conn| {
        reports_domain::category_shares_rows(
            conn,
            &kind,
            month.as_deref(),
            year,
            from.as_deref(),
            to.as_deref(),
        )
    })
    .await
}

#[tauri::command]
pub async fn spending_rhythm(
    db: State<'_, DbState>,
    from: String,
    to: String,
    top_n: Option<i64>,
) -> Result<SpendingRhythmReport> {
    let conn = db.read_handle();
    read_entry("spending_rhythm", conn, move |conn| {
        reports_domain::spending_rhythm_report(conn, &from, &to, top_n)
    })
    .await
}

#[tauri::command]
pub async fn account_flow_summary(
    db: State<'_, DbState>,
    from: String,
    to: String,
) -> Result<AccountFlowReport> {
    let conn = db.read_handle();
    read_entry("account_flow_summary", conn, move |conn| {
        reports_domain::account_flow_summary_report(conn, &from, &to)
    })
    .await
}

#[tauri::command]
pub async fn cash_flow_sankey(
    db: State<'_, DbState>,
    from: String,
    to: String,
) -> Result<CashFlowSankeyReport> {
    let conn = db.read_handle();
    read_entry("cash_flow_sankey", conn, move |conn| {
        reports_domain::cash_flow_sankey_report(conn, &from, &to)
    })
    .await
}

#[tauri::command]
pub async fn fixed_vs_variable(
    db: State<'_, DbState>,
    from: String,
    to: String,
) -> Result<FixedVsVariableReport> {
    let conn = db.read_handle();
    read_entry("fixed_vs_variable", conn, move |conn| {
        reports_domain::fixed_vs_variable_report(conn, &from, &to)
    })
    .await
}

#[tauri::command]
pub async fn balance_sheet(db: State<'_, DbState>) -> Result<BalanceSheetReport> {
    let conn = db.read_handle();
    read_entry("balance_sheet", conn, reports_domain::balance_sheet_report).await
}

#[tauri::command]
pub async fn net_worth_trend(
    db: State<'_, DbState>,
    from: String,
    to: String,
) -> Result<NetWorthTrendReport> {
    let conn = db.read_handle();
    read_entry("net_worth_trend", conn, move |conn| {
        reports_domain::net_worth_trend_report(conn, &from, &to)
    })
    .await
}

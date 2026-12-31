use chrono::NaiveDate;
use rusqlite::Connection;

use crate::balance_sheet::balance_sheet_within_tx;
use crate::model::DashboardNetWorthSnapshot;
use crate::net_worth_trend::net_worth_trend_within_tx;
use ledger_dashboard::read_dashboard_overview;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;
use ledger_investment::staleness::beijing_today;

pub fn dashboard_net_worth_snapshot(
    conn: &Connection,
    from: &str,
    to: &str,
) -> Result<DashboardNetWorthSnapshot> {
    dashboard_net_worth_snapshot_on(conn, from, to, beijing_today())
}

pub fn dashboard_net_worth_snapshot_on(
    conn: &Connection,
    from: &str,
    to: &str,
    today: NaiveDate,
) -> Result<DashboardNetWorthSnapshot> {
    ensure_transaction(conn, || {
        let overview = read_dashboard_overview(conn)?;
        let balance_sheet = balance_sheet_within_tx(conn, &overview, today)?;
        let net_worth_trend = net_worth_trend_within_tx(conn, from, to, today, Some(&overview))?;
        Ok(DashboardNetWorthSnapshot {
            overview,
            balance_sheet,
            net_worth_trend,
        })
    })
}

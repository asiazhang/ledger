use chrono::NaiveDate;
use rusqlite::Connection;

use super::model::{BudgetAnnualSummary, resolve_review_year};
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;
use ledger_transaction::amount::{Measure, contributing_kinds_sql, expense_net_expr};

pub fn annual_budget_total_cents(conn: &Connection) -> Result<i64> {
    Ok(conn.query_row(
        "SELECT COALESCE(SUM(CASE WHEN period='monthly' THEN amount_cents * 12 \
                              WHEN period='yearly' THEN amount_cents END), 0) \
         FROM budgets WHERE is_deleted=0",
        [],
        |r| r.get(0),
    )?)
}

pub fn budget_annual_summary(conn: &Connection, today: NaiveDate) -> Result<BudgetAnnualSummary> {
    budget_annual_summary_for_year(conn, today, None)
}

pub(crate) fn annual_summary_spent_sql() -> String {
    let kinds = contributing_kinds_sql(Measure::ExpenseNet);
    format!(
        "WITH covered_cats AS ( \
             SELECT tc.id AS id \
             FROM categories tc \
             JOIN budgets b ON b.category_id = tc.id AND b.is_deleted = 0 \
             UNION \
             SELECT tc.id AS id \
             FROM categories tc \
             JOIN budgets bp ON bp.category_id = tc.parent_id AND bp.is_deleted = 0 \
         ) \
         SELECT COALESCE(SUM({expense_net}), 0) \
         FROM transactions t \
         JOIN covered_cats cc ON cc.id = t.category_id \
         WHERE t.kind IN ({kinds}) AND t.is_deleted = 0 \
           AND t.date >= ?1 AND t.date <= ?2",
        expense_net = expense_net_expr("t"),
    )
}

pub fn budget_annual_summary_for_year(
    conn: &Connection,
    today: NaiveDate,
    year: Option<i32>,
) -> Result<BudgetAnnualSummary> {
    let review_year = resolve_review_year(today, year)?;
    ensure_transaction(conn, || {
        let annual_budget_total_cents = annual_budget_total_cents(conn)?;

        let year_start = format!("{:04}-01-01", review_year);
        let year_end = format!("{:04}-12-31", review_year);
        let sql = annual_summary_spent_sql();
        let spent_cents: i64 =
            conn.query_row(&sql, rusqlite::params![year_start, year_end], |r| r.get(0))?;

        Ok(BudgetAnnualSummary {
            annual_budget_total_cents,
            spent_cents,
            over_budget: spent_cents > annual_budget_total_cents,
        })
    })
}

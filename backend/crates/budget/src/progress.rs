use chrono::{Datelike, NaiveDate};
use rusqlite::Connection;

use super::model::{BudgetProgress, resolve_review_year};
use ledger_infra::db::query::query_all;
use ledger_infra::error::Result;
use ledger_transaction::amount::{Measure, contributing_kinds_sql, expense_net_expr};

pub fn budget_progress_rows(conn: &Connection, today: NaiveDate) -> Result<Vec<BudgetProgress>> {
    budget_progress_rows_for_year(conn, today, None)
}

pub(crate) fn budget_progress_sql() -> String {
    let kinds = contributing_kinds_sql(Measure::ExpenseNet);
    format!(
        "WITH cat_spend AS ( \
             SELECT t.category_id AS category_id, \
                    SUM({expense_net}) AS year_spent, \
                    SUM(CASE WHEN t.date >= ?1 AND t.date <= ?2 THEN {expense_net} ELSE 0 END) AS month_spent \
             FROM transactions t \
             WHERE t.kind IN ({kinds}) AND t.is_deleted = 0 \
               AND t.date >= ?3 AND t.date <= ?4 \
               AND t.category_id IS NOT NULL \
             GROUP BY t.category_id \
         ), \
         cat_totals AS ( \
             SELECT tc.id AS cat_id, cs.year_spent, cs.month_spent \
             FROM cat_spend cs \
             JOIN categories tc ON tc.id = cs.category_id \
             UNION ALL \
             SELECT tc.parent_id AS cat_id, cs.year_spent, cs.month_spent \
             FROM cat_spend cs \
             JOIN categories tc ON tc.id = cs.category_id \
             JOIN categories tp ON tp.id = tc.parent_id AND tp.is_deleted = 0 \
             LEFT JOIN budgets ob ON ob.category_id = tc.id AND ob.is_deleted = 0 \
             WHERE tc.parent_id IS NOT NULL \
               AND tc.parent_id != tc.id \
               AND (tc.is_deleted = 0 OR ob.id IS NULL) \
         ), \
         rolled AS ( \
             SELECT cat_id, SUM(year_spent) AS year_spent, SUM(month_spent) AS month_spent \
             FROM cat_totals \
             GROUP BY cat_id \
         ), \
         child_budgets AS ( \
             SELECT tc.parent_id AS parent_id, \
                    COUNT(*) AS child_count, \
                    SUM(CASE WHEN ?5 = 1 AND bc.period = 'monthly' THEN bc.amount_cents * 12 ELSE bc.amount_cents END) AS child_target_cents, \
                    COALESCE(SUM(CASE WHEN ?5 = 1 OR bc.period = 'yearly' THEN r.year_spent ELSE r.month_spent END), 0) AS child_spent_cents \
             FROM budgets bc \
             JOIN categories tc ON tc.id = bc.category_id AND tc.is_deleted = 0 \
             JOIN categories tp ON tp.id = tc.parent_id AND tp.is_deleted = 0 \
             LEFT JOIN rolled r ON r.cat_id = bc.category_id \
             WHERE bc.is_deleted = 0 \
               AND tc.parent_id IS NOT NULL \
               AND tc.parent_id != tc.id \
             GROUP BY tc.parent_id \
         ) \
         SELECT b.id,b.category_id,b.period,b.amount_cents,b.start_date,b.created_at,b.updated_at,b.version,b.device_id,b.is_deleted,c.name, \
                COALESCE(CASE WHEN ?5 = 1 OR b.period = 'yearly' THEN r.year_spent ELSE r.month_spent END, 0), \
                CASE WHEN ?5 = 1 AND b.period = 'monthly' THEN b.amount_cents * 12 ELSE b.amount_cents END, \
                CASE WHEN c.is_deleted = 0 AND p.id IS NOT NULL AND c.parent_id != c.id THEN p.id ELSE NULL END, \
                CASE WHEN c.is_deleted = 0 AND p.id IS NOT NULL AND c.parent_id != c.id THEN p.name ELSE NULL END, \
                CASE WHEN c.is_deleted = 0 THEN COALESCE(cb.child_count, 0) ELSE 0 END, \
                CASE WHEN c.is_deleted = 0 THEN COALESCE(cb.child_target_cents, 0) ELSE 0 END, \
                CASE WHEN c.is_deleted = 0 THEN COALESCE(cb.child_spent_cents, 0) ELSE 0 END \
         FROM budgets b \
         LEFT JOIN categories c ON c.id = b.category_id \
         LEFT JOIN categories p ON p.id = c.parent_id AND p.is_deleted = 0 \
         LEFT JOIN rolled r ON r.cat_id = b.category_id \
         LEFT JOIN child_budgets cb ON cb.parent_id = b.category_id \
         WHERE b.is_deleted = 0 \
         ORDER BY b.created_at",
        expense_net = expense_net_expr("t"),
    )
}

pub fn budget_progress_rows_for_year(
    conn: &Connection,
    today: NaiveDate,
    year: Option<i32>,
) -> Result<Vec<BudgetProgress>> {
    let review_year = resolve_review_year(today, year)?;
    let is_past_year = i64::from(review_year < today.year());
    let month_start = format!("{:04}-{:02}-01", today.year(), today.month());
    let month_end = format!("{:04}-{:02}-31", today.year(), today.month());
    let year_start = format!("{:04}-01-01", review_year);
    let year_end = format!("{:04}-12-31", review_year);
    let sql = budget_progress_sql();
    query_all(
        conn,
        &sql,
        rusqlite::params![month_start, month_end, year_start, year_end, is_past_year],
    )
}

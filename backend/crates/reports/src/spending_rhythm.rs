use chrono::{Datelike, NaiveDate};
use rusqlite::Connection;
use rusqlite::params;

use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;
use ledger_transaction::amount::{Measure, contributing_kinds_sql, expense_net_expr};

use super::model::{SpendingRhythmReport, TopExpenseRow, WeekdaySpend};
use super::parse_iso_date;

fn inclusive_month_count(from: NaiveDate, to: NaiveDate) -> i64 {
    if to < from {
        return 1;
    }
    let diff = (to.year() - from.year()) * 12 + (to.month() as i32 - from.month() as i32) + 1;
    i64::from(diff.max(1))
}

fn weekday_counts(from: NaiveDate, to: NaiveDate) -> [i64; 7] {
    let mut counts = [0i64; 7];
    if to < from {
        return counts;
    }
    let total_days = (to - from).num_days() + 1;
    let full_weeks = total_days / 7;
    counts.fill(full_weeks);
    let rem = total_days % 7;
    let start_idx = usize::from(from.weekday().number_from_monday() as u8 - 1);
    for offset in 0..rem {
        let idx = (start_idx + offset as usize) % 7;
        counts[idx] += 1;
    }
    counts
}

pub fn spending_rhythm_report(
    conn: &Connection,
    from: &str,
    to: &str,
    top_n: Option<i64>,
) -> Result<SpendingRhythmReport> {
    let from_date = parse_iso_date(from)?;
    let to_date = parse_iso_date(to)?;
    let days_in_period = if to_date >= from_date {
        (to_date - from_date).num_days() + 1
    } else {
        1
    };
    let active_month_count = inclusive_month_count(from_date, to_date);
    let counts = weekday_counts(from_date, to_date);
    let limit = top_n.unwrap_or(10).max(0) as usize;

    ensure_transaction(conn, || {
        let kinds = contributing_kinds_sql(Measure::ExpenseNet);
        let daily_sql = format!(
            "SELECT t.date, SUM({expr}) AS net \
             FROM transactions t \
             WHERE t.kind IN ({kinds}) AND t.is_deleted=0 AND t.date>=?1 AND t.date<=?2 \
             GROUP BY t.date \
             ORDER BY t.date ASC",
            expr = expense_net_expr("t"),
        );
        let mut daily_stmt = conn.prepare(&daily_sql)?;
        let daily_rows: Vec<(String, i64)> = daily_stmt
            .query_map(params![from, to], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                ))
            })?
            .collect::<std::result::Result<_, _>>()?;

        let mut total_net_expense_cents = 0i64;
        let mut weekday_amounts = [0i64; 7];
        let mut peak_date: Option<String> = None;
        let mut peak_amount_cents = 0i64;

        for (date_str, amount) in daily_rows {
            total_net_expense_cents += amount;
            if let Ok(d) = NaiveDate::parse_from_str(&date_str, "%Y-%m-%d") {
                let idx = usize::from(d.weekday().number_from_monday() as u8 - 1);
                weekday_amounts[idx] += amount;
            }
            if amount > peak_amount_cents {
                peak_amount_cents = amount;
                peak_date = Some(date_str);
            }
        }

        let top_expenses: Vec<TopExpenseRow> = if limit == 0 {
            Vec::new()
        } else {
            let mut top_stmt = conn.prepare(
                "WITH period_refunds AS ( \
                     SELECT refund_of_transaction_id AS tx_id, SUM(amount_native_cents) AS refund_cents \
                     FROM transactions \
                     WHERE kind='refund' AND is_deleted=0 \
                       AND refund_of_transaction_id IS NOT NULL \
                       AND date>=?1 AND date<=?2 \
                     GROUP BY refund_of_transaction_id \
                 ), \
                 top_rows AS ( \
                     SELECT t.id, t.date, \
                            t.amount_native_cents - COALESCE(r.refund_cents, 0) AS net_amount_cents, \
                            t.amount_native_cents AS gross_amount_cents, \
                            COALESCE(r.refund_cents, 0) AS refund_cents, \
                            t.category_id, t.merchant_id, t.note \
                     FROM transactions t \
                     LEFT JOIN period_refunds r ON r.tx_id = t.id \
                     WHERE t.kind='expense' AND t.is_deleted=0 AND t.date>=?1 AND t.date<=?2 \
                       AND (t.amount_native_cents - COALESCE(r.refund_cents, 0)) > 0 \
                     ORDER BY net_amount_cents DESC, t.date DESC, t.id ASC \
                     LIMIT ?3 \
                 ) \
                 SELECT tr.id, tr.date, tr.net_amount_cents, tr.gross_amount_cents, tr.refund_cents, \
                        tr.category_id, COALESCE(c.name, '未分类'), tr.merchant_id, m.name, tr.note \
                 FROM top_rows tr \
                 LEFT JOIN categories c ON c.id = tr.category_id \
                 LEFT JOIN merchants m ON m.id = tr.merchant_id \
                 ORDER BY tr.net_amount_cents DESC, tr.date DESC, tr.id ASC",
            )?;
            let sql_limit = i64::try_from(limit).unwrap_or(i64::MAX);
            top_stmt
                .query_map(params![from, to, sql_limit], |r| {
                    Ok(TopExpenseRow {
                        transaction_id: r.get(0)?,
                        date: r.get(1)?,
                        net_amount_cents: r.get(2)?,
                        gross_amount_cents: r.get(3)?,
                        refund_cents: r.get(4)?,
                        category_id: r.get(5)?,
                        category_name: r.get(6)?,
                        merchant_id: r.get(7)?,
                        merchant_name: r.get(8)?,
                        note: r.get(9)?,
                    })
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?
        };

        let weekday_rows = (0..7)
            .map(|i| WeekdaySpend {
                weekday: (i + 1) as i64,
                amount_cents: weekday_amounts[i],
                day_count: counts[i],
            })
            .collect();

        let daily_avg_cents =
            ((total_net_expense_cents as f64) / (days_in_period as f64)).round() as i64;
        let monthly_avg_cents =
            ((total_net_expense_cents as f64) / (active_month_count as f64)).round() as i64;

        Ok(SpendingRhythmReport {
            days_in_period,
            active_month_count,
            total_net_expense_cents,
            daily_avg_cents,
            monthly_avg_cents,
            peak_date,
            peak_amount_cents,
            weekday_rows,
            top_expenses,
        })
    })
}

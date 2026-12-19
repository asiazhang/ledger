use std::collections::HashMap;

use chrono::{Datelike, NaiveDate};
use rusqlite::Connection;
use rusqlite::params;

use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};
use ledger_transaction::amount::{Measure, contributing_kinds_sql, expense_net_expr};

use super::model::{SpendingRhythmReport, TopExpenseRow, WeekdaySpend};

fn parse_iso_date(value: &str) -> Result<NaiveDate> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| {
        AppError::codedp(
            "reports.date-invalid",
            format!("invalid date: {value}"),
            &[value],
        )
    })
}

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

        let mut refund_stmt = conn.prepare(
            "SELECT refund_of_transaction_id, SUM(amount_native_cents) \
             FROM transactions \
             WHERE kind='refund' AND is_deleted=0 \
               AND refund_of_transaction_id IS NOT NULL \
               AND date>=?1 AND date<=?2 \
             GROUP BY refund_of_transaction_id",
        )?;
        let refund_rows: Vec<(String, i64)> = refund_stmt
            .query_map(params![from, to], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                ))
            })?
            .collect::<std::result::Result<_, _>>()?;
        let mut refunds_by_expense: HashMap<String, i64> =
            HashMap::with_capacity(refund_rows.len());
        for (tx_id, amount) in refund_rows {
            refunds_by_expense.insert(tx_id, amount);
        }

        let mut exp_stmt = conn.prepare(
            "SELECT t.id, t.date, t.amount_native_cents, t.category_id, \
                    COALESCE(c.name, '未分类'), t.merchant_id, m.name, t.note \
             FROM transactions t \
             LEFT JOIN categories c ON c.id=t.category_id \
             LEFT JOIN merchants m ON m.id=t.merchant_id \
             WHERE t.kind='expense' AND t.is_deleted=0 AND t.date>=?1 AND t.date<=?2",
        )?;
        let mut candidates: Vec<TopExpenseRow> = Vec::new();
        let mut rows = exp_stmt.query(params![from, to])?;
        while let Some(r) = rows.next()? {
            let transaction_id: String = r.get(0)?;
            let gross_amount_cents: i64 = r.get(2)?;
            let refund_cents = refunds_by_expense
                .get(&transaction_id)
                .copied()
                .unwrap_or(0);
            let net_amount_cents = gross_amount_cents - refund_cents;
            if net_amount_cents <= 0 {
                continue;
            }
            candidates.push(TopExpenseRow {
                transaction_id,
                date: r.get(1)?,
                net_amount_cents,
                gross_amount_cents,
                refund_cents,
                category_id: r.get(3)?,
                category_name: r.get(4)?,
                merchant_id: r.get(5)?,
                merchant_name: r.get(6)?,
                note: r.get(7)?,
            });
        }
        candidates.sort_by(|a, b| {
            b.net_amount_cents
                .cmp(&a.net_amount_cents)
                .then_with(|| b.date.cmp(&a.date))
                .then_with(|| a.transaction_id.cmp(&b.transaction_id))
        });
        candidates.truncate(limit);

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
            top_expenses: candidates,
        })
    })
}

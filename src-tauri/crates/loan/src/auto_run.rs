use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

use chrono::{Local, NaiveDate};
use rusqlite::{Connection, params};

use ledger_infra::error::Result;

use crate::model::PayOccurrenceInput;

type AfterOccurrenceHook = fn(&Connection);

static AFTER_OCCURRENCE_HOOK: OnceLock<AfterOccurrenceHook> = OnceLock::new();

pub fn register_after_occurrence_hook(hook: AfterOccurrenceHook) {
    let _ = AFTER_OCCURRENCE_HOOK.set(hook);
}

pub fn catch_up_hook(conn: &Connection) -> usize {
    run_catch_up(conn, is_enabled(), Local::now().date_naive()).executed
}

static ENABLED: AtomicBool = AtomicBool::new(false);

pub fn set_enabled(enabled: bool) {
    ENABLED.store(enabled, Ordering::SeqCst);
    tracing::info!(enabled, "贷款自动执行开关镜像已更新");
}

pub fn is_enabled() -> bool {
    ENABLED.load(Ordering::SeqCst)
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct CatchUpSummary {
    pub due: usize,
    pub executed: usize,
    pub failed: usize,
    pub failures: Vec<(String, String)>,
}

pub fn run_catch_up(conn: &Connection, enabled: bool, today: NaiveDate) -> CatchUpSummary {
    let mut summary = CatchUpSummary::default();
    if !enabled {
        return summary;
    }
    let today = today.format("%Y-%m-%d").to_string();
    let due = match due_occurrences(conn, &today) {
        Ok(rows) => rows,
        Err(e) => {
            tracing::error!(error = %e, "追补到期贷款期次查询失败，本轮跳过");
            return summary;
        }
    };
    summary.due = due.len();
    let mut failed_loans: Vec<String> = Vec::new();
    for (occurrence_id, due_date, loan_id) in due {
        if failed_loans.contains(&loan_id) {
            continue;
        }
        match crate::pay_occurrence(
            conn,
            &occurrence_id,
            PayOccurrenceInput {
                actual_payment_cents: None,
                actual_interest_cents: None,
                date: Some(due_date),
            },
            &mut || {},
        ) {
            Ok(_) => {
                summary.executed += 1;
                match AFTER_OCCURRENCE_HOOK.get() {
                    Some(hook) => hook(conn),
                    None => tracing::error!(
                        occurrence_id = %occurrence_id,
                        "贷款期次落账后置钩子未注册：置脏被跳过（壳层启动接线缺失）"
                    ),
                }
            }
            Err(e) => {
                failed_loans.push(loan_id.clone());
                summary.failed += 1;
                summary
                    .failures
                    .push((occurrence_id.clone(), e.to_string()));
                tracing::warn!(
                    occurrence_id = %occurrence_id,
                    error = %e,
                    "贷款自动执行期次失败，保持 pending 留待用户手动处理"
                );
            }
        }
    }
    summary
}

fn due_occurrences(conn: &Connection, today: &str) -> Result<Vec<(String, String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT o.id,o.due_date,o.loan_id FROM loan_occurrences o \
         JOIN loans l ON l.id = o.loan_id \
         WHERE o.status='pending' AND o.is_deleted=0 AND o.due_date <= ?1 \
           AND l.status='active' AND l.is_deleted=0 \
         ORDER BY o.due_date ASC, o.period_number ASC",
    )?;
    let rows = stmt
        .query_map(params![today], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    Ok(rows)
}

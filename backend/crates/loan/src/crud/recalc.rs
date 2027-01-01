use rusqlite::{Connection, params};

use ledger_infra::db::now_iso;
use ledger_infra::db::query::query_all;
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;

use crate::engine::{EngineError, PlannedOccurrence, RateSegment, ScheduleInput, ScheduleTerm};
use crate::model::{Loan, LoanOccurrence};

use super::common::{OCCURRENCE_COLUMNS, parse_date, remaining_from_debt_balance};

fn pending_occurrences(conn: &Connection, loan_id: &str) -> Result<Vec<LoanOccurrence>> {
    let sql = format!(
        "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
         WHERE loan_id=?1 AND status='pending' AND is_deleted=0 ORDER BY period_number"
    );
    query_all(conn, &sql, [loan_id])
}

pub(crate) fn all_occurrences(conn: &Connection, loan_id: &str) -> Result<Vec<LoanOccurrence>> {
    let sql = format!(
        "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
         WHERE loan_id=?1 AND is_deleted=0 ORDER BY period_number"
    );
    query_all(conn, &sql, [loan_id])
}

pub(super) fn last_paid_period(rows: &[LoanOccurrence]) -> i64 {
    rows.iter()
        .filter(|o| o.status.as_str() == "paid")
        .map(|o| o.period_number)
        .max()
        .unwrap_or(0)
}

pub(super) fn build_rate_segments(
    conn: &Connection,
    loan: &Loan,
    candidates: &[LoanOccurrence],
) -> Result<Vec<RateSegment>> {
    let first_period = candidates.first().map(|o| o.period_number).unwrap_or(1);
    let mut segments = vec![RateSegment {
        effective_from_period: first_period,
        annual_rate_bps: loan.annual_rate_bps,
    }];
    let mut stmt = conn.prepare(
        "SELECT effective_date,annual_rate_bps FROM loan_rate_changes \
         WHERE loan_id=?1 AND is_deleted=0 ORDER BY effective_date,created_at,id",
    )?;
    let events = stmt
        .query_map(params![loan.id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    drop(stmt);
    for (effective, bps) in events {
        let effective_date = parse_date(&effective)?;
        let mapped = candidates
            .iter()
            .find(|o| parse_date(&o.due_date).unwrap_or(effective_date) >= effective_date);
        if let Some(candidate) = mapped {
            segments.push(RateSegment {
                effective_from_period: candidate.period_number,
                annual_rate_bps: bps,
            });
        }
    }
    Ok(segments)
}

pub(super) fn recalc_pending(
    conn: &Connection,
    loan: &Loan,
    target_end_period: i64,
) -> Result<usize> {
    recalc_pending_inner(conn, loan, target_end_period, None)
}

pub(super) fn recalc_pending_inner(
    conn: &Connection,
    loan: &Loan,
    target_end_period: i64,
    planned_override: Option<&[PlannedOccurrence]>,
) -> Result<usize> {
    let rows = all_occurrences(conn, &loan.id)?;
    let now = now_iso();
    let dev = device_id(conn)?;
    let last_paid = last_paid_period(&rows);
    for occ in &rows {
        if occ.period_number > target_end_period
            && occ.period_number > last_paid
            && occ.status.as_str() != "cancelled"
        {
            conn.execute(
                "UPDATE loan_occurrences SET status='cancelled', updated_at=?2, \
                 version=version+1, device_id=?3 WHERE id=?1",
                params![occ.id, now, dev],
            )?;
        }
    }
    let candidates: Vec<LoanOccurrence> = rows
        .iter()
        .filter(|o| o.period_number > last_paid && o.period_number <= target_end_period)
        .cloned()
        .collect();
    if candidates.is_empty() {
        return Ok(0);
    }
    let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
    if remaining <= 0 {
        for occ in &candidates {
            if occ.status.as_str() != "cancelled" {
                conn.execute(
                    "UPDATE loan_occurrences SET status='cancelled', updated_at=?2, \
                     version=version+1, device_id=?3 WHERE id=?1",
                    params![occ.id, now, dev],
                )?;
            }
        }
        return Ok(0);
    }
    let first_period = candidates[0].period_number;
    let expected_count = target_end_period - first_period + 1;
    if candidates.len() as i64 != expected_count {
        return Err(AppError::coded(
            "loan.schedule-invalid",
            "待重算期次不连续，无法生成还款计划",
        ));
    }
    for (index, occ) in candidates.iter().enumerate() {
        if occ.period_number != first_period + index as i64 {
            return Err(AppError::coded(
                "loan.schedule-invalid",
                "待重算期次不连续，无法生成还款计划",
            ));
        }
    }
    let schedule: Vec<PlannedOccurrence> = match planned_override {
        Some(planned) => {
            if planned.len() != candidates.len() {
                return Err(AppError::coded(
                    "loan.schedule-invalid",
                    "预生成计划期数与待重算期数不一致",
                ));
            }
            planned.to_vec()
        }
        None => {
            let segments = build_rate_segments(conn, loan, &candidates)?;
            crate::engine::build_schedule(&ScheduleInput {
                method: loan.repayment_method,
                start_principal_cents: remaining,
                start_period_number: first_period,
                term: ScheduleTerm::Periods(candidates.len() as i64),
                rate_segments: segments,
                first_repayment_date: parse_date(&candidates[0].due_date)?,
                repayment_day: loan.repayment_day as u32,
            })
            .map_err(|e: EngineError| AppError::coded("loan.schedule-invalid", e.to_string()))?
        }
    };
    let principal_sum: i64 = schedule.iter().map(|r| r.planned_principal_cents).sum();
    if principal_sum != remaining {
        return Err(AppError::codedp(
            "loan.schedule-invalid",
            format!("计划本金之和（{principal_sum}）与剩余债务（{remaining}）不一致"),
            &[
                principal_sum.to_string().as_str(),
                remaining.to_string().as_str(),
            ],
        ));
    }
    for (occ, planned) in candidates.iter().zip(schedule.iter()) {
        if occ.period_number != planned.period_number {
            return Err(AppError::coded(
                "loan.schedule-invalid",
                "计划期号与既有期次不一致",
            ));
        }
        conn.execute(
            "UPDATE loan_occurrences SET status='pending', planned_payment_cents=?2, \
             planned_principal_cents=?3, planned_interest_cents=?4, updated_at=?5, \
             version=version+1, device_id=?6 WHERE id=?1",
            params![
                occ.id,
                planned.planned_payment_cents,
                planned.planned_principal_cents,
                planned.planned_interest_cents,
                now,
                dev,
            ],
        )?;
    }
    Ok(candidates.len())
}

pub(crate) fn recalc_to_last_pending(conn: &Connection, loan: &Loan) -> Result<usize> {
    let pending = pending_occurrences(conn, &loan.id)?;
    let target = match pending.last() {
        Some(occ) => occ.period_number,
        None => last_paid_period(&all_occurrences(conn, &loan.id)?),
    };
    recalc_pending(conn, loan, target)
}

pub(crate) fn maybe_mark_paid_off(conn: &Connection, loan: &Loan) -> Result<()> {
    let still_pending = !pending_occurrences(conn, &loan.id)?.is_empty();
    if still_pending {
        return Ok(());
    }
    let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
    if remaining == 0 && loan.status.as_str() == "active" {
        conn.execute(
            "UPDATE loans SET status='paid_off', updated_at=?2, version=version+1, device_id=?3 \
             WHERE id=?1 AND is_deleted=0",
            params![loan.id, now_iso(), device_id(conn)?],
        )?;
    }
    Ok(())
}

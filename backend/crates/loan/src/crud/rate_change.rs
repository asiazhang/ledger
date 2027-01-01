use rusqlite::{Connection, OptionalExtension, params};

use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::db::{new_uuid, now_iso};
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;

use crate::command::{LoanCommand, RateChangeCommandRow, record_with_snapshot};

use super::common::{parse_date, require_active_loan, require_loan_row};
use super::recalc::recalc_to_last_pending;

pub fn apply_rate_change(
    conn: &Connection,
    loan_id: &str,
    effective_date: &str,
    annual_rate_bps: i64,
    note: Option<&str>,
    notify: &mut dyn FnMut(),
) -> Result<String> {
    let event_id = ensure_transaction(conn, || {
        let loan = require_active_loan(conn, loan_id)?;
        parse_date(effective_date)?;
        if annual_rate_bps < 0 {
            return Err(AppError::coded("loan.rate-invalid", "年利率不能为负"));
        }
        let event_id = new_uuid();
        conn.execute(
            "INSERT INTO loan_rate_changes \
             (id,loan_id,effective_date,annual_rate_bps,note,is_deleted,version,device_id,created_at,updated_at) \
             VALUES (?1,?2,?3,?4,?5,0,1,?6,?7,?7)",
            params![
                event_id,
                loan_id,
                effective_date,
                annual_rate_bps,
                note,
                device_id(conn)?,
                now_iso(),
            ],
        )?;
        recalc_to_last_pending(conn, &loan)?;
        record_with_snapshot(conn, loan_id, |occurrences, loan_status| {
            LoanCommand::AddRateChange {
                event: RateChangeCommandRow {
                    id: event_id.clone(),
                    loan_id: loan_id.to_string(),
                    effective_date: effective_date.to_string(),
                    annual_rate_bps,
                    note: note.map(str::to_string),
                },
                occurrences,
                loan_status,
            }
        })?;
        Ok(event_id)
    })?;
    notify();
    Ok(event_id)
}

pub fn revoke_rate_change(
    conn: &Connection,
    event_id: &str,
    notify: &mut dyn FnMut(),
) -> Result<()> {
    ensure_transaction(conn, || {
        let loan_id: Option<String> = conn
            .query_row(
                "SELECT loan_id FROM loan_rate_changes WHERE id=?1 AND is_deleted=0",
                params![event_id],
                |r| r.get(0),
            )
            .optional()?;
        let loan_id = loan_id.ok_or_else(|| {
            AppError::codedp_not_found(
                "loan.rate-change-not-found",
                format!("利率变更事件不存在: {event_id}"),
                &[event_id],
            )
        })?;
        let loan = require_loan_row(conn, &loan_id, false)?;
        conn.execute(
            "UPDATE loan_rate_changes SET is_deleted=1, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
            params![event_id, now_iso(), device_id(conn)?],
        )?;
        recalc_to_last_pending(conn, &loan)?;
        record_with_snapshot(conn, &loan.id, |occurrences, loan_status| {
            LoanCommand::RevokeRateChange {
                event_id: event_id.to_string(),
                loan_id: loan.id.clone(),
                occurrences,
                loan_status,
            }
        })?;
        Ok(())
    })?;
    notify();
    Ok(())
}

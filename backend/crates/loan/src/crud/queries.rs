use rusqlite::{Connection, OptionalExtension, params};

use ledger_infra::db::query::query_all;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;

use crate::model::{Loan, LoanOccurrence, LoanPrepayment, LoanRateChange};

use super::common::{
    LOAN_COLUMNS, OCCURRENCE_COLUMNS, all_occurrences, remaining_from_debt_balance,
    require_loan_row,
};

pub fn get_loan(conn: &Connection, loan_id: &str) -> Result<Loan> {
    ensure_transaction(conn, || require_loan_row(conn, loan_id, false))
}

pub fn list_occurrences(conn: &Connection, loan_id: &str) -> Result<Vec<LoanOccurrence>> {
    ensure_transaction(conn, || {
        require_loan_row(conn, loan_id, true)?;
        let sql = format!(
            "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
             WHERE loan_id=?1 AND is_deleted=0 ORDER BY period_number"
        );
        query_all(conn, &sql, [loan_id])
    })
}

pub fn list_loans(conn: &Connection) -> Result<Vec<Loan>> {
    ensure_transaction(conn, || {
        let sql =
            format!("SELECT {LOAN_COLUMNS} FROM loans WHERE is_deleted=0 ORDER BY created_at, id");
        query_all(conn, &sql, [])
    })
}

pub fn list_rate_changes(conn: &Connection, loan_id: &str) -> Result<Vec<LoanRateChange>> {
    ensure_transaction(conn, || {
        require_loan_row(conn, loan_id, true)?;
        query_all(
            conn,
            "SELECT id,loan_id,effective_date,annual_rate_bps,note,created_at,updated_at,version,device_id,is_deleted \
             FROM loan_rate_changes WHERE loan_id=?1 AND is_deleted=0 ORDER BY effective_date, created_at",
            [loan_id],
        )
    })
}

pub fn list_prepayments(conn: &Connection, loan_id: &str) -> Result<Vec<LoanPrepayment>> {
    ensure_transaction(conn, || {
        require_loan_row(conn, loan_id, true)?;
        query_all(
            conn,
            "SELECT id,loan_id,prepayment_date,kind,principal_cents,accrued_interest_cents,fee_cents,strategy,payment_tx_id,interest_tx_id,fee_tx_id,created_at,updated_at,version,device_id,is_deleted \
             FROM loan_prepayments WHERE loan_id=?1 AND is_deleted=0 ORDER BY prepayment_date, created_at",
            [loan_id],
        )
    })
}

pub fn remaining_principal_cents(conn: &Connection, loan_id: &str) -> Result<i64> {
    ensure_transaction(conn, || {
        let loan = require_loan_row(conn, loan_id, false)?;
        remaining_from_debt_balance(conn, &loan.debt_account_id)
    })
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct LoanSummary {
    pub loan: Loan,
    pub current_annual_rate_bps: i64,
    pub remaining_principal_cents: i64,
    pub next_due_date: Option<String>,
    pub next_planned_payment_cents: Option<i64>,
    pub paid_principal_cents: i64,
    pub paid_interest_cents: i64,
    pub paid_periods: i64,
    pub pending_periods: i64,
    pub has_anomaly: bool,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct LoanDetail {
    pub loan: Loan,
    pub current_annual_rate_bps: i64,
    pub occurrences: Vec<LoanOccurrence>,
    pub rate_changes: Vec<LoanRateChange>,
    pub prepayments: Vec<LoanPrepayment>,
    pub reconciliation: crate::reconcile::LoanReconciliation,
    pub remaining_principal_cents: i64,
}

fn current_rate_bps(conn: &Connection, loan: &Loan) -> Result<i64> {
    let latest: Option<i64> = conn
        .query_row(
            "SELECT annual_rate_bps FROM loan_rate_changes \
             WHERE loan_id=?1 AND is_deleted=0 \
             ORDER BY effective_date DESC, created_at DESC, id DESC LIMIT 1",
            params![loan.id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(latest.unwrap_or(loan.annual_rate_bps))
}

fn prepayment_rows(prepayments: &[LoanPrepayment]) -> Vec<crate::reconcile::PrepaymentRow> {
    prepayments
        .iter()
        .map(|pre| crate::reconcile::PrepaymentRow {
            id: pre.id.clone(),
            principal_cents: pre.principal_cents,
            accrued_interest_cents: pre.accrued_interest_cents,
            fee_cents: pre.fee_cents,
            payment_tx_id: pre.payment_tx_id.clone(),
            interest_tx_id: pre.interest_tx_id.clone(),
            fee_tx_id: pre.fee_tx_id.clone(),
        })
        .collect()
}

fn summarize_inner(conn: &Connection, loan: Loan) -> Result<LoanSummary> {
    let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
    let occurrences = all_occurrences(conn, &loan.id)?;
    let next = occurrences
        .iter()
        .find(|occ| occ.status.as_str() == "pending");
    let mut paid_principal_cents = 0i64;
    let mut paid_interest_cents = 0i64;
    let mut paid_periods = 0i64;
    let mut pending_periods = 0i64;
    for occ in &occurrences {
        if occ.status.as_str() == "pending" {
            pending_periods += 1;
        } else if occ.status.as_str() == "paid" {
            paid_periods += 1;
            let interest = occ
                .actual_interest_cents
                .unwrap_or(occ.planned_interest_cents);
            let payment = occ
                .actual_payment_cents
                .unwrap_or(occ.planned_payment_cents);
            paid_interest_cents += interest;
            paid_principal_cents += payment - interest;
        }
    }
    let prepayments = list_prepayments(conn, &loan.id)?;
    for pre in &prepayments {
        paid_principal_cents += pre.principal_cents;
        paid_interest_cents += pre.accrued_interest_cents;
    }
    let reconciliation = crate::reconcile::detect_with_rows(
        conn,
        &loan.id,
        &occurrences,
        &prepayment_rows(&prepayments),
        remaining,
    )?;
    let current = current_rate_bps(conn, &loan)?;
    Ok(LoanSummary {
        next_due_date: next.map(|occ| occ.due_date.clone()),
        next_planned_payment_cents: next.map(|occ| occ.planned_payment_cents),
        paid_principal_cents,
        paid_interest_cents,
        paid_periods,
        pending_periods,
        has_anomaly: !reconciliation.anomalous_occurrences.is_empty()
            || !reconciliation.anomalous_prepayments.is_empty()
            || reconciliation.balance_deviates,
        current_annual_rate_bps: current,
        loan,
        remaining_principal_cents: remaining,
    })
}

pub fn list_loan_summaries(conn: &Connection) -> Result<Vec<LoanSummary>> {
    ensure_transaction(conn, || {
        let loans = list_loans(conn)?;
        loans
            .into_iter()
            .map(|loan| summarize_inner(conn, loan))
            .collect()
    })
}

pub fn get_loan_detail(conn: &Connection, loan_id: &str) -> Result<LoanDetail> {
    ensure_transaction(conn, || {
        let loan = require_loan_row(conn, loan_id, false)?;
        let current = current_rate_bps(conn, &loan)?;
        let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
        let occ_sql = format!(
            "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
             WHERE loan_id=?1 AND is_deleted=0 ORDER BY period_number"
        );
        let occurrences: Vec<LoanOccurrence> = query_all(conn, &occ_sql, [loan_id])?;
        let rate_changes: Vec<LoanRateChange> = query_all(
            conn,
            "SELECT id,loan_id,effective_date,annual_rate_bps,note,created_at,updated_at,version,device_id,is_deleted \
             FROM loan_rate_changes WHERE loan_id=?1 AND is_deleted=0 ORDER BY effective_date, created_at",
            [loan_id],
        )?;
        let prepayments: Vec<LoanPrepayment> = query_all(
            conn,
            "SELECT id,loan_id,prepayment_date,kind,principal_cents,accrued_interest_cents,fee_cents,strategy,payment_tx_id,interest_tx_id,fee_tx_id,created_at,updated_at,version,device_id,is_deleted \
             FROM loan_prepayments WHERE loan_id=?1 AND is_deleted=0 ORDER BY prepayment_date, created_at",
            [loan_id],
        )?;
        let reconciliation = crate::reconcile::detect_reconciliation(conn, loan_id)?;
        Ok(LoanDetail {
            current_annual_rate_bps: current,
            occurrences,
            rate_changes,
            prepayments,
            reconciliation,
            remaining_principal_cents: remaining,
            loan,
        })
    })
}

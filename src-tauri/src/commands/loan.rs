#![allow(clippy::unreachable)]

use serde::Serialize;
use tauri::{AppHandle, Runtime, State};

use crate::shell_support::read_entry::read_entry;
use crate::shell_support::write_entry::{Outcome, write_entry};
use ledger_infra::db::DbState;
use ledger_infra::error::Result;
use ledger_infra::signals::WriteOp;
use ledger_loan::{
    self as loan_domain, CreateLoanInput, CreateLoanPreview, CreateLoanResult, Loan,
    LoanOccurrence, LoanPrepayment, LoanRateChange, LoanReconciliation, PayOccurrenceInput,
    PayOccurrenceResult, PrepayInput, PrepayResult, PrepaymentPreview, PrepaymentStrategy,
    ReconcileLeg, RepairDriftMode, RepairDriftResult, RepairMissingLegResult,
};

#[derive(Debug, Serialize)]
pub struct LoanSummary {
    pub loan: Loan,
    pub remaining_principal_cents: i64,
    pub next_due_date: Option<String>,
    pub next_planned_payment_cents: Option<i64>,
    pub paid_principal_cents: i64,
    pub paid_interest_cents: i64,
    pub has_anomaly: bool,
}

#[derive(Debug, Serialize)]
pub struct LoanDetail {
    pub loan: Loan,
    pub occurrences: Vec<LoanOccurrence>,
    pub rate_changes: Vec<LoanRateChange>,
    pub prepayments: Vec<LoanPrepayment>,
    pub reconciliation: LoanReconciliation,
    pub remaining_principal_cents: i64,
}

fn summarize(conn: &rusqlite::Connection, loan: Loan) -> Result<LoanSummary> {
    let remaining_principal_cents = loan_domain::remaining_principal_cents(conn, &loan.id)?;
    let occurrences = loan_domain::list_occurrences(conn, &loan.id)?;
    let next = occurrences
        .iter()
        .find(|occ| occ.status.as_str() == "pending");
    let mut paid_principal_cents = 0i64;
    let mut paid_interest_cents = 0i64;
    for occ in occurrences
        .iter()
        .filter(|occ| occ.status.as_str() == "paid")
    {
        let interest = occ
            .actual_interest_cents
            .unwrap_or(occ.planned_interest_cents);
        let payment = occ
            .actual_payment_cents
            .unwrap_or(occ.planned_payment_cents);
        paid_interest_cents += interest;
        paid_principal_cents += payment - interest;
    }
    let reconciliation = loan_domain::detect_reconciliation(conn, &loan.id)?;
    let has_anomaly = !reconciliation.anomalous_occurrences.is_empty()
        || !reconciliation.anomalous_prepayments.is_empty()
        || reconciliation.balance_deviates;
    Ok(LoanSummary {
        next_due_date: next.map(|occ| occ.due_date.clone()),
        next_planned_payment_cents: next.map(|occ| occ.planned_payment_cents),
        paid_principal_cents,
        paid_interest_cents,
        has_anomaly,
        loan,
        remaining_principal_cents,
    })
}

#[tauri::command]
pub async fn list_loans(db: State<'_, DbState>) -> Result<Vec<LoanSummary>> {
    let conn = db.read_handle();
    read_entry("list_loans", conn, move |conn| {
        let loans = loan_domain::list_loans(conn)?;
        loans
            .into_iter()
            .map(|loan| summarize(conn, loan))
            .collect()
    })
    .await
}

#[tauri::command]
pub async fn get_loan(db: State<'_, DbState>, id: String) -> Result<LoanDetail> {
    let conn = db.read_handle();
    read_entry("get_loan", conn, move |conn| {
        let loan = loan_domain::get_loan(conn, &id)?;
        Ok(LoanDetail {
            occurrences: loan_domain::list_occurrences(conn, &id)?,
            rate_changes: loan_domain::list_rate_changes(conn, &id)?,
            prepayments: loan_domain::list_prepayments(conn, &id)?,
            reconciliation: loan_domain::detect_reconciliation(conn, &id)?,
            remaining_principal_cents: loan_domain::remaining_principal_cents(conn, &id)?,
            loan,
        })
    })
    .await
}

#[tauri::command]
pub async fn preview_prepayment(
    db: State<'_, DbState>,
    id: String,
    principal_cents: i64,
    strategy: PrepaymentStrategy,
    accrued_interest_cents: i64,
    fee_cents: i64,
) -> Result<PrepaymentPreview> {
    let conn = db.read_handle();
    read_entry("preview_prepayment", conn, move |conn| {
        loan_domain::preview_prepayment(
            conn,
            &id,
            principal_cents,
            strategy,
            accrued_interest_cents,
            fee_cents,
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_create_loan(
    db: State<'_, DbState>,
    input: CreateLoanInput,
) -> Result<CreateLoanPreview> {
    let conn = db.read_handle();
    read_entry("preview_create_loan", conn, move |_conn| {
        loan_domain::preview_create_loan(&input)
    })
    .await
}

#[tauri::command]
pub async fn create_loan<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    input: CreateLoanInput,
) -> Result<CreateLoanResult> {
    let conn = db.write_handle();
    write_entry(
        "create_loan",
        conn,
        Some(&app),
        WriteOp::CreateLoan,
        move |conn| loan_domain::create_loan(conn, input, &mut || {}).map(Outcome::Silent),
    )
    .await
}

#[tauri::command]
pub async fn change_default_payment_account<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
    account_id: String,
) -> Result<()> {
    let conn = db.write_handle();
    write_entry(
        "change_default_payment_account",
        conn,
        Some(&app),
        WriteOp::ChangeLoanDefaultPaymentAccount,
        move |conn| {
            loan_domain::change_default_payment_account(conn, &id, &account_id, &mut || {})
                .map(Outcome::Silent)
        },
    )
    .await
}

#[tauri::command]
pub async fn delete_loan<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
) -> Result<()> {
    let conn = db.write_handle();
    write_entry(
        "delete_loan",
        conn,
        Some(&app),
        WriteOp::DeleteLoan,
        move |conn| loan_domain::delete_loan(conn, &id, &mut || {}).map(Outcome::Silent),
    )
    .await
}

#[tauri::command]
pub async fn pay_occurrence<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
    input: PayOccurrenceInput,
) -> Result<PayOccurrenceResult> {
    let conn = db.write_handle();
    write_entry(
        "pay_occurrence",
        conn,
        Some(&app),
        WriteOp::PayLoanOccurrence,
        move |conn| loan_domain::pay_occurrence(conn, &id, input, &mut || {}).map(Outcome::Silent),
    )
    .await
}

#[tauri::command]
pub async fn cancel_paid_occurrence<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
) -> Result<()> {
    let conn = db.write_handle();
    write_entry(
        "cancel_paid_occurrence",
        conn,
        Some(&app),
        WriteOp::CancelPaidLoanOccurrence,
        move |conn| loan_domain::cancel_paid_occurrence(conn, &id, &mut || {}).map(Outcome::Silent),
    )
    .await
}

#[tauri::command]
pub async fn add_rate_change<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
    effective_date: String,
    annual_rate_bps: i64,
) -> Result<String> {
    let conn = db.write_handle();
    write_entry(
        "add_rate_change",
        conn,
        Some(&app),
        WriteOp::AddLoanRateChange,
        move |conn| {
            loan_domain::apply_rate_change(
                conn,
                &id,
                &effective_date,
                annual_rate_bps,
                None,
                &mut || {},
            )
            .map(Outcome::Silent)
        },
    )
    .await
}

#[tauri::command]
pub async fn revoke_rate_change<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
) -> Result<()> {
    let conn = db.write_handle();
    write_entry(
        "revoke_rate_change",
        conn,
        Some(&app),
        WriteOp::RevokeLoanRateChange,
        move |conn| loan_domain::revoke_rate_change(conn, &id, &mut || {}).map(Outcome::Silent),
    )
    .await
}

#[tauri::command]
pub async fn execute_prepayment<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
    input: PrepayInput,
) -> Result<PrepayResult> {
    let conn = db.write_handle();
    write_entry(
        "execute_prepayment",
        conn,
        Some(&app),
        WriteOp::ExecuteLoanPrepayment,
        move |conn| {
            loan_domain::execute_prepayment(conn, &id, input, &mut || {}).map(Outcome::Silent)
        },
    )
    .await
}

#[tauri::command]
pub async fn revoke_prepayment<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
) -> Result<()> {
    let conn = db.write_handle();
    write_entry(
        "revoke_prepayment",
        conn,
        Some(&app),
        WriteOp::RevokeLoanPrepayment,
        move |conn| loan_domain::revoke_prepayment(conn, &id, &mut || {}).map(Outcome::Silent),
    )
    .await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn settle_loan<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
    prepayment_date: String,
    accrued_interest_cents: i64,
    fee_cents: i64,
    fee_category_id: Option<String>,
    payment_account_id: Option<String>,
) -> Result<PrepayResult> {
    let conn = db.write_handle();
    write_entry(
        "settle_loan",
        conn,
        Some(&app),
        WriteOp::SettleLoan,
        move |conn| {
            loan_domain::settle_loan(
                conn,
                &id,
                &prepayment_date,
                accrued_interest_cents,
                fee_cents,
                fee_category_id.as_deref(),
                payment_account_id.as_deref(),
                &mut || {},
            )
            .map(Outcome::Silent)
        },
    )
    .await
}

#[tauri::command]
pub async fn repair_missing_leg<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
    leg: ReconcileLeg,
) -> Result<RepairMissingLegResult> {
    let conn = db.write_handle();
    write_entry(
        "repair_missing_leg",
        conn,
        Some(&app),
        WriteOp::RepairLoanMissingLeg,
        move |conn| {
            loan_domain::repair_missing_leg(conn, &id, leg, &mut || {}).map(Outcome::Silent)
        },
    )
    .await
}

#[tauri::command]
pub async fn repair_amount_drift<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
    mode: RepairDriftMode,
) -> Result<RepairDriftResult> {
    let conn = db.write_handle();
    write_entry(
        "repair_amount_drift",
        conn,
        Some(&app),
        WriteOp::RepairLoanAmountDrift,
        move |conn| {
            loan_domain::repair_amount_drift(conn, &id, mode, &mut || {}).map(Outcome::Silent)
        },
    )
    .await
}

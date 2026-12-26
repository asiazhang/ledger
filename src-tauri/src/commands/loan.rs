#![allow(clippy::unreachable)]

use tauri::{AppHandle, Runtime, State};

use crate::shell_support::read_entry::read_entry;
use crate::shell_support::write_entry::{Outcome, write_entry};
use ledger_infra::db::DbState;
use ledger_infra::error::Result;
use ledger_infra::signals::WriteOp;
use ledger_loan::{
    self as loan_domain, CreateLoanInput, CreateLoanPreview, CreateLoanResult, LoanDetail,
    LoanSummary, PayOccurrenceInput, PayOccurrenceResult, PrepayInput, PrepayResult,
    PrepaymentPreview, PrepaymentStrategy, ReconcileLeg, RepairDriftMode, RepairDriftResult,
    RepairMissingLegResult, RepairPrepaymentMissingLegResult,
};

#[tauri::command]
pub async fn list_loans(db: State<'_, DbState>) -> Result<Vec<LoanSummary>> {
    let conn = db.read_handle();
    read_entry("list_loans", conn, move |conn| {
        loan_domain::list_loan_summaries(conn)
    })
    .await
}

#[tauri::command]
pub async fn get_loan(db: State<'_, DbState>, id: String) -> Result<LoanDetail> {
    let conn = db.read_handle();
    read_entry("get_loan", conn, move |conn| {
        loan_domain::get_loan_detail(conn, &id)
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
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
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
        WriteOp::RepairLoanAmountDrift,
        move |conn| {
            loan_domain::repair_amount_drift(conn, &id, mode, &mut || {}).map(Outcome::Silent)
        },
    )
    .await
}

#[tauri::command]
pub async fn revoke_residual_leg<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
) -> Result<()> {
    let conn = db.write_handle();
    write_entry(
        "revoke_residual_leg",
        conn,
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
        WriteOp::RevokeLoanResidualLeg,
        move |conn| loan_domain::revoke_residual_leg(conn, &id, &mut || {}).map(Outcome::Silent),
    )
    .await
}

#[tauri::command]
pub async fn repair_prepayment_missing_leg<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    id: String,
    leg: ReconcileLeg,
) -> Result<RepairPrepaymentMissingLegResult> {
    let conn = db.write_handle();
    write_entry(
        "repair_prepayment_missing_leg",
        conn,
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
        WriteOp::RepairLoanPrepaymentMissingLeg,
        move |conn| {
            loan_domain::repair_prepayment_missing_leg(conn, &id, leg, &mut || {})
                .map(Outcome::Silent)
        },
    )
    .await
}

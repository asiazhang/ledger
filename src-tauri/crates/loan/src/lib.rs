#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::todo,
        clippy::unimplemented,
        clippy::unreachable
    )
)]

pub mod auto_run;
mod calendar;
mod command;
mod crud;
mod engine;
mod legs;
mod model;
mod reconcile;

#[cfg(test)]
mod tests;

pub use auto_run::{
    CatchUpSummary, catch_up_hook, is_enabled, register_after_occurrence_hook, run_catch_up,
    set_enabled,
};
pub use calendar::{days_in_month, due_date_for_offset};
pub use command::{
    DebtAccountCommandRow, LegCommandRow, LegDeleteRow, LoanCommand, LoanCommandRow,
    OccurrenceCommandRow, PrepaymentCommandRow, RateChangeCommandRow, disbursement_leg_id,
    interest_leg_id, occurrence_idempotency_key, occurrence_row_id, payment_leg_id, prepay_leg_id,
    replay_command,
};
pub use crud::{
    LoanDetail, LoanSummary, apply_rate_change, cancel_paid_occurrence,
    change_default_payment_account, create_loan, delete_loan, execute_prepayment, get_loan,
    get_loan_detail, list_loan_summaries, list_loans, list_occurrences, list_prepayments,
    list_rate_changes, pay_occurrence, preview_create_loan, preview_prepayment,
    remaining_principal_cents, revoke_prepayment, revoke_rate_change, settle_loan,
};
pub use engine::{
    EngineError, PlannedOccurrence, RateSegment, ScheduleInput, ScheduleTerm, ShortenTermOutcome,
    build_schedule, shorten_term,
};
pub use model::{
    BalanceDiscrepancy, CreateLoanInput, CreateLoanMode, CreateLoanPreview, CreateLoanResult,
    DisbursementTarget, Loan, LoanOccurrence, LoanPrepayment, LoanRateChange, LoanStatus,
    OccurrenceStatus, PayOccurrenceInput, PayOccurrenceResult, PrepayInput, PrepayResult,
    PrepaymentKind, PrepaymentPreview, PrepaymentStrategy, RepaymentMethod,
};
pub use reconcile::{
    EntityReconciliation, LoanReconciliation, ReconcileAnomalyCode, ReconcileLeg, RepairDriftMode,
    RepairDriftResult, RepairMissingLegResult, RepairPrepaymentMissingLegResult,
    detect_reconciliation, install_source_hook, repair_amount_drift, repair_missing_leg,
    repair_prepayment_missing_leg, revoke_residual_leg, source_display_by_transaction_ids,
};

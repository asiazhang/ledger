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

mod calendar;
mod crud;
mod engine;
mod model;
mod reconcile;

#[cfg(test)]
mod tests;

pub use calendar::{days_in_month, due_date_for_offset};
pub use crud::{
    cancel_paid_occurrence, change_default_payment_account, create_loan, delete_loan, get_loan,
    list_occurrences, pay_occurrence, remaining_principal_cents,
};
pub use engine::{
    EngineError, PlannedOccurrence, RateSegment, ScheduleInput, ScheduleTerm, ShortenTermOutcome,
    build_schedule, shorten_term,
};
pub use model::{
    BalanceDiscrepancy, CreateLoanInput, CreateLoanMode, CreateLoanResult, DisbursementTarget,
    Loan, LoanOccurrence, LoanStatus, OccurrenceStatus, PayOccurrenceInput, PayOccurrenceResult,
    PrepaymentKind, PrepaymentStrategy, RepaymentMethod,
};
pub use reconcile::{
    EntityReconciliation, LoanReconciliation, ReconcileAnomalyCode, ReconcileLeg, RepairDriftMode,
    RepairDriftResult, RepairMissingLegResult, detect_reconciliation, install_source_hook,
    repair_amount_drift, repair_missing_leg, source_display_by_transaction_ids,
};

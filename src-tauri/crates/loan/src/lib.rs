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

#[cfg(test)]
mod tests;

pub use calendar::{days_in_month, due_date_for_offset};
pub use crud::{
    apply_rate_change, cancel_paid_occurrence, change_default_payment_account, create_loan,
    delete_loan, execute_prepayment, get_loan, list_occurrences, pay_occurrence,
    preview_prepayment, remaining_principal_cents, revoke_prepayment, revoke_rate_change,
    settle_loan,
};
pub use engine::{
    EngineError, PlannedOccurrence, RateSegment, ScheduleInput, ScheduleTerm, ShortenTermOutcome,
    build_schedule, shorten_term,
};
pub use model::{
    BalanceDiscrepancy, CreateLoanInput, CreateLoanMode, CreateLoanResult, DisbursementTarget,
    Loan, LoanOccurrence, LoanStatus, OccurrenceStatus, PayOccurrenceInput, PayOccurrenceResult,
    PrepayInput, PrepayResult, PrepaymentKind, PrepaymentPreview, PrepaymentStrategy,
    RepaymentMethod,
};

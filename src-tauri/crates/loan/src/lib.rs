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
mod engine;
mod model;

#[cfg(test)]
mod tests;

pub use calendar::{days_in_month, due_date_for_offset};
pub use engine::{
    EngineError, PlannedOccurrence, RateSegment, ScheduleInput, ScheduleTerm, ShortenTermOutcome,
    build_schedule, shorten_term,
};
pub use model::{
    LoanStatus, OccurrenceStatus, PrepaymentKind, PrepaymentStrategy, RepaymentMethod,
};

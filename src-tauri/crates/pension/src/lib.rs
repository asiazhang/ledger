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

mod estimate;
mod model;
mod rules;
mod store;

pub use estimate::estimate_pension;
pub use model::{
    DelayedFulfillmentReference, ParticipantCategory, PensionEstimate, PensionProfile,
    PensionProfileInput, PensionProfileSnapshot, ReplacementRateTier, StatutoryRetirementSchedule,
};
pub use rules::{
    min_contribution_months, payment_divisor_months, statutory_retirement_age_total_months,
    statutory_retirement_schedule,
};
pub use store::{get_pension_profile, get_pension_profile_snapshot, save_pension_profile};

#[cfg(test)]
mod tests;

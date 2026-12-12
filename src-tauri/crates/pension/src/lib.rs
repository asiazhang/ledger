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

mod command;
mod estimate;
mod model;
mod rules;
mod source;
mod store;

pub use command::{PensionProfileCommand, replay_command};
pub use estimate::estimate_pension;
pub use model::{
    BoundEntityState, BoundEntityStatus, DelayedFulfillmentReference, ParticipantCategory,
    PensionEstimate, PensionProfile, PensionProfileInput, PensionProfileSnapshot,
    PersonalSavingsSource, ReplacementRateTier, StatutoryRetirementSchedule,
};
pub use rules::{
    min_contribution_months, payment_divisor_months, statutory_retirement_age_total_months,
    statutory_retirement_schedule,
};
pub use store::{
    get_pension_profile, get_pension_profile_snapshot, get_pension_profile_snapshot_as_of,
    save_pension_profile,
};

#[cfg(test)]
mod tests;

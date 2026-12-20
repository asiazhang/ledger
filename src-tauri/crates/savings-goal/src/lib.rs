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
mod crud;
mod model;
mod pace;
mod progress;
pub use command::{SavingsGoalCommand, replay_command};
pub use crud::{
    archive_savings_goal, create_savings_goal, delete_savings_goal, unarchive_savings_goal,
    update_savings_goal,
};
pub use model::{
    SavingsGoal, SavingsGoalInput, SavingsGoalPaceSource, SavingsGoalProgress, SavingsGoalStatus,
    SavingsGoalUpdateInput,
};
pub use pace::{SavingsGoalProjection, linked_plan_pace_monthly_for_accounts};
pub use progress::{list_savings_goal_progress, list_savings_goal_progress_for_ids};

#[cfg(test)]
mod tests;

use std::borrow::Cow;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use ledger_infra::error::Result;
use ledger_sync_protocol::command::SyncCommand;

fn deserialize_contributed_months<'de, D>(deserializer: D) -> std::result::Result<i32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Contributed {
        Months(i32),
        Years(f64),
    }
    match Contributed::deserialize(deserializer)? {
        Contributed::Months(months) => Ok(months),
        Contributed::Years(years) => Ok((years * 12.0).round() as i32),
    }
}
use ledger_sync_protocol::op::record_local as record_op;

use super::model::{ParticipantCategory, PensionProfileInput, PersonalSavingsSource};
use super::store::{SINGLETON_ID, replay_upsert_pension_profile};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum PensionProfileCommand {
    Upsert {
        birth_year_month: String,
        category: ParticipantCategory,
        #[serde(
            alias = "contributed_years",
            deserialize_with = "deserialize_contributed_months"
        )]
        contributed_months: i32,
        personal_account_balance_cents: i64,
        current_contribution_base_cents: i64,
        local_avg_wage_cents: i64,
        employment_end_year_month: Option<String>,
        flexible_contribution_index: Option<f64>,
        retirement_age_override: Option<i32>,
        wage_growth_rate: f64,
        base_growth_rate: f64,
        account_interest_rate: f64,
        historical_avg_index: Option<f64>,
        inflation_rate: f64,
        life_expectancy_age: i32,
        post_retirement_return_rate: f64,
        personal_savings_enabled: bool,
        #[serde(default)]
        personal_savings_source: PersonalSavingsSource,
        personal_savings_manual_balance_cents: i64,
        personal_savings_monthly_contribution_cents: i64,
        personal_savings_pre_return_rate: f64,
        #[serde(default)]
        bound_account_ids: Vec<String>,
        #[serde(default)]
        bound_goal_ids: Vec<String>,
        #[serde(default)]
        monthly_contribution_override_cents: Option<i64>,
        #[serde(default)]
        pre_retirement_monthly_income_cents: Option<i64>,
        #[serde(default)]
        target_monthly_expense_cents: Option<i64>,
    },
}

impl PensionProfileCommand {
    pub(crate) fn from_input(input: &PensionProfileInput) -> Self {
        Self::Upsert {
            birth_year_month: input.birth_year_month.clone(),
            category: input.category,
            contributed_months: input.contributed_months,
            personal_account_balance_cents: input.personal_account_balance_cents,
            current_contribution_base_cents: input.current_contribution_base_cents,
            local_avg_wage_cents: input.local_avg_wage_cents,
            employment_end_year_month: input.employment_end_year_month.clone(),
            flexible_contribution_index: input.flexible_contribution_index,
            retirement_age_override: input.retirement_age_override,
            wage_growth_rate: input.wage_growth_rate,
            base_growth_rate: input.base_growth_rate,
            account_interest_rate: input.account_interest_rate,
            historical_avg_index: input.historical_avg_index,
            inflation_rate: input.inflation_rate,
            life_expectancy_age: input.life_expectancy_age,
            post_retirement_return_rate: input.post_retirement_return_rate,
            personal_savings_enabled: input.personal_savings_enabled,
            personal_savings_source: input.personal_savings_source,
            personal_savings_manual_balance_cents: input.personal_savings_manual_balance_cents,
            personal_savings_monthly_contribution_cents: input
                .personal_savings_monthly_contribution_cents,
            personal_savings_pre_return_rate: input.personal_savings_pre_return_rate,
            bound_account_ids: input.bound_account_ids.clone(),
            bound_goal_ids: input.bound_goal_ids.clone(),
            monthly_contribution_override_cents: input.monthly_contribution_override_cents,
            pre_retirement_monthly_income_cents: input.pre_retirement_monthly_income_cents,
            target_monthly_expense_cents: input.target_monthly_expense_cents,
        }
    }

    pub(crate) fn to_input(&self) -> PensionProfileInput {
        match self {
            Self::Upsert {
                birth_year_month,
                category,
                contributed_months,
                personal_account_balance_cents,
                current_contribution_base_cents,
                local_avg_wage_cents,
                employment_end_year_month,
                flexible_contribution_index,
                retirement_age_override,
                wage_growth_rate,
                base_growth_rate,
                account_interest_rate,
                historical_avg_index,
                inflation_rate,
                life_expectancy_age,
                post_retirement_return_rate,
                personal_savings_enabled,
                personal_savings_source,
                personal_savings_manual_balance_cents,
                personal_savings_monthly_contribution_cents,
                personal_savings_pre_return_rate,
                bound_account_ids,
                bound_goal_ids,
                monthly_contribution_override_cents,
                pre_retirement_monthly_income_cents,
                target_monthly_expense_cents,
            } => PensionProfileInput {
                birth_year_month: birth_year_month.clone(),
                category: *category,
                contributed_months: *contributed_months,
                personal_account_balance_cents: *personal_account_balance_cents,
                current_contribution_base_cents: *current_contribution_base_cents,
                local_avg_wage_cents: *local_avg_wage_cents,
                employment_end_year_month: employment_end_year_month.clone(),
                flexible_contribution_index: *flexible_contribution_index,
                retirement_age_override: *retirement_age_override,
                wage_growth_rate: *wage_growth_rate,
                base_growth_rate: *base_growth_rate,
                account_interest_rate: *account_interest_rate,
                historical_avg_index: *historical_avg_index,
                inflation_rate: *inflation_rate,
                life_expectancy_age: *life_expectancy_age,
                post_retirement_return_rate: *post_retirement_return_rate,
                personal_savings_enabled: *personal_savings_enabled,
                personal_savings_source: *personal_savings_source,
                personal_savings_manual_balance_cents: *personal_savings_manual_balance_cents,
                personal_savings_monthly_contribution_cents:
                    *personal_savings_monthly_contribution_cents,
                personal_savings_pre_return_rate: *personal_savings_pre_return_rate,
                bound_account_ids: bound_account_ids.clone(),
                bound_goal_ids: bound_goal_ids.clone(),
                monthly_contribution_override_cents: *monthly_contribution_override_cents,
                pre_retirement_monthly_income_cents: *pre_retirement_monthly_income_cents,
                target_monthly_expense_cents: *target_monthly_expense_cents,
            },
        }
    }
}

impl SyncCommand for PensionProfileCommand {
    const ENTITY: &'static str = "pension_profile";

    fn subject(&self) -> Option<Cow<'_, str>> {
        Some(Cow::Borrowed(SINGLETON_ID))
    }
}

pub(crate) fn record_local(conn: &Connection, command: PensionProfileCommand) -> Result<()> {
    record_op(conn, &command)?;
    Ok(())
}

pub fn replay_command(conn: &Connection, command: &PensionProfileCommand) -> Result<()> {
    let input = command.to_input();
    replay_upsert_pension_profile(conn, &input)
}

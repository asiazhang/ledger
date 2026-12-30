use serde::{Deserialize, Serialize};
#[cfg(feature = "openapi")]
use utoipa::ToSchema;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum ParticipantCategory {
    Male,
    #[serde(rename = "female_55")]
    Female55,
    #[serde(rename = "female_50")]
    Female50,
}

impl ParticipantCategory {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Male => "male",
            Self::Female55 => "female_55",
            Self::Female50 => "female_50",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "male" => Some(Self::Male),
            "female_55" => Some(Self::Female55),
            "female_50" => Some(Self::Female50),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum ExpenseCoverageTier {
    Tight,
    Balanced,
    Comfortable,
}

impl ExpenseCoverageTier {
    pub fn from_rate(rate: f64) -> Self {
        if rate < 0.55 {
            Self::Tight
        } else if rate < 0.70 {
            Self::Balanced
        } else {
            Self::Comfortable
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum PersonalSavingsSource {
    #[default]
    Manual,
    Bound,
    InvestableAssets,
}

impl PersonalSavingsSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Bound => "bound",
            Self::InvestableAssets => "investable_assets",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "manual" => Some(Self::Manual),
            "bound" => Some(Self::Bound),
            "investable_assets" => Some(Self::InvestableAssets),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum BoundEntityState {
    Active,
    Archived,
    Deleted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct BoundEntityStatus {
    pub id: String,
    pub name: String,
    pub state: BoundEntityState,
    pub contribution_cny_cents: i64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct PensionProfileInput {
    pub birth_year_month: String,
    pub category: ParticipantCategory,
    pub contributed_months: i32,
    pub personal_account_balance_cents: i64,
    pub current_contribution_base_cents: i64,
    pub local_avg_wage_cents: i64,
    pub city_code: Option<String>,
    pub employment_end_year_month: Option<String>,
    pub flexible_contribution_index: Option<f64>,
    pub retirement_age_override: Option<i32>,
    pub wage_growth_rate: f64,
    pub base_growth_rate: f64,
    pub account_interest_rate: f64,
    pub historical_avg_index: Option<f64>,
    pub inflation_rate: f64,
    pub life_expectancy_age: i32,
    pub post_retirement_return_rate: f64,
    pub personal_savings_enabled: bool,
    pub personal_savings_source: PersonalSavingsSource,
    pub personal_savings_manual_balance_cents: i64,
    pub personal_savings_monthly_contribution_cents: i64,
    pub personal_savings_pre_return_rate: f64,
    pub bound_goal_ids: Vec<String>,
    #[serde(default)]
    pub legacy_bound_account_ids: Vec<String>,
    pub monthly_contribution_override_cents: Option<i64>,
    pub pre_retirement_monthly_expense_cents: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct PensionProfile {
    pub birth_year_month: String,
    pub category: ParticipantCategory,
    pub contributed_months: i32,
    pub personal_account_balance_cents: i64,
    pub current_contribution_base_cents: i64,
    pub local_avg_wage_cents: i64,
    pub city_code: Option<String>,
    pub employment_end_year_month: Option<String>,
    pub flexible_contribution_index: Option<f64>,
    pub retirement_age_override: Option<i32>,
    pub wage_growth_rate: f64,
    pub base_growth_rate: f64,
    pub account_interest_rate: f64,
    pub historical_avg_index: Option<f64>,
    pub inflation_rate: f64,
    pub life_expectancy_age: i32,
    pub post_retirement_return_rate: f64,
    pub personal_savings_enabled: bool,
    pub personal_savings_source: PersonalSavingsSource,
    pub personal_savings_manual_balance_cents: i64,
    pub personal_savings_monthly_contribution_cents: i64,
    pub personal_savings_pre_return_rate: f64,
    pub bound_goal_ids: Vec<String>,
    pub legacy_bound_account_ids: Vec<String>,
    pub monthly_contribution_override_cents: Option<i64>,
    pub pre_retirement_monthly_expense_cents: Option<i64>,
    pub version: i64,
    pub device_id: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct StatutoryRetirementSchedule {
    pub statutory_age_years: i32,
    pub statutory_age_months: i32,
    pub statutory_retirement_year_month: String,
    pub effective_age_years: i32,
    pub effective_age_months: i32,
    pub effective_retirement_year_month: String,
    pub is_overridden: bool,
    pub min_contribution_years: f64,
    pub divisor_months: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct DelayedFulfillmentReference {
    pub shortfall_months: i32,
    pub delayed_retirement_year_month: String,
    pub delayed_retirement_age_years: i32,
    pub delayed_retirement_age_months: i32,
    pub divisor_months: i32,
    pub basic_pension_nominal_cents: i64,
    pub basic_pension_pv_cents: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct PensionEstimate {
    pub schedule: StatutoryRetirementSchedule,
    pub already_retired: bool,
    pub months_to_retirement: i32,
    pub derived_current_index: f64,
    pub combined_avg_index: f64,
    pub total_contributed_months_at_retirement: i32,
    pub projected_local_avg_wage_cents: i64,
    pub projected_personal_account_cents: i64,
    pub basic_pension_base_nominal_cents: i64,
    pub basic_pension_personal_nominal_cents: i64,
    pub basic_pension_nominal_cents: i64,
    pub basic_pension_base_pv_cents: i64,
    pub basic_pension_personal_pv_cents: i64,
    pub basic_pension_pv_cents: i64,
    pub insufficient_contribution_years: bool,
    pub shortfall_months: i32,
    pub delayed_fulfillment: Option<DelayedFulfillmentReference>,
    pub current_contributed_months: i32,
    pub current_personal_account_cents: i64,
    pub personal_savings_enabled: bool,
    pub personal_savings_source: PersonalSavingsSource,
    pub life_expectancy_age: i32,
    pub personal_savings_payout_months: i32,
    pub life_expectancy_not_greater_than_retirement: bool,
    pub current_personal_savings_cents: i64,
    pub derived_bound_monthly_contribution_cents: i64,
    pub effective_personal_savings_monthly_contribution_cents: i64,
    pub unpriced_holdings_count: i64,
    pub bound_goal_statuses: Vec<BoundEntityStatus>,
    pub projected_personal_savings_cents: i64,
    pub personal_savings_monthly_nominal_cents: i64,
    pub personal_savings_monthly_pv_cents: i64,
    pub total_monthly_nominal_cents: i64,
    pub total_monthly_pv_cents: i64,
    pub basic_pension_base_share: f64,
    pub basic_pension_personal_share: f64,
    pub personal_savings_share: f64,
    pub projected_pre_retirement_monthly_expense_nominal_cents: Option<i64>,
    pub projected_pre_retirement_monthly_expense_pv_cents: Option<i64>,
    pub basic_expense_coverage_rate: Option<f64>,
    pub total_expense_coverage_rate: Option<f64>,
    pub basic_expense_coverage_tier: Option<ExpenseCoverageTier>,
    pub total_expense_coverage_tier: Option<ExpenseCoverageTier>,
    pub monthly_surplus_pv_cents: Option<i64>,
    pub reserve_gap_pv_cents: Option<i64>,
    pub reserve_gap_nominal_cents: Option<i64>,
    pub employment_end_year_month: Option<String>,
    pub flexible_contribution_index: Option<f64>,
    pub flexible_employment_monthly_cents_at_switch: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct PensionProfileSnapshot {
    pub profile: Option<PensionProfile>,
    pub recent_monthly_income_reference_cents: i64,
    pub recent_monthly_expense_reference_cents: i64,
}

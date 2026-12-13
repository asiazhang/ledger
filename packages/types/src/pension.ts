export type ParticipantCategory = "male" | "female_55" | "female_50";
export type PersonalSavingsSource = "manual" | "bound" | "investable_assets";
export type BoundEntityState = "active" | "archived" | "deleted";

export interface BoundEntityStatus {
  id: string;
  name: string;
  state: BoundEntityState;
  contribution_cny_cents: number;
}

export type ReplacementRateTier = "tight" | "balanced" | "comfortable";

export interface PensionProfileInput {
  birth_year_month: string;
  category: ParticipantCategory;
  contributed_months: number;
  personal_account_balance_cents: number;
  current_contribution_base_cents: number;
  local_avg_wage_cents: number;
  employment_end_year_month: string | null;
  flexible_contribution_index: number | null;
  retirement_age_override: number | null;
  wage_growth_rate: number;
  base_growth_rate: number;
  account_interest_rate: number;
  historical_avg_index: number | null;
  inflation_rate: number;
  life_expectancy_age: number;
  post_retirement_return_rate: number;
  personal_savings_enabled: boolean;
  personal_savings_source: PersonalSavingsSource;
  personal_savings_manual_balance_cents: number;
  personal_savings_monthly_contribution_cents: number;
  personal_savings_pre_return_rate: number;
  bound_account_ids: string[];
  bound_goal_ids: string[];
  monthly_contribution_override_cents: number | null;
  pre_retirement_monthly_income_cents: number | null;
  target_monthly_expense_cents: number | null;
}

export interface PensionProfile extends PensionProfileInput {
  version: number;
  device_id: string;
  created_at: string;
  updated_at: string;
}

export interface PensionProfileSnapshot {
  profile: PensionProfile | null;
  annual_budget_monthly_reference_cents: number;
  recent_monthly_income_reference_cents: number;
  recent_monthly_expense_reference_cents: number;
}

export interface StatutoryRetirementSchedule {
  statutory_age_years: number;
  statutory_age_months: number;
  statutory_retirement_year_month: string;
  effective_age_years: number;
  effective_age_months: number;
  effective_retirement_year_month: string;
  is_overridden: boolean;
  min_contribution_years: number;
  divisor_months: number;
}

export interface DelayedFulfillmentReference {
  shortfall_months: number;
  delayed_retirement_year_month: string;
  delayed_retirement_age_years: number;
  delayed_retirement_age_months: number;
  divisor_months: number;
  basic_pension_nominal_cents: number;
  basic_pension_pv_cents: number;
}

export interface PensionEstimate {
  schedule: StatutoryRetirementSchedule;
  already_retired: boolean;
  months_to_retirement: number;
  derived_current_index: number;
  combined_avg_index: number;
  total_contributed_months_at_retirement: number;
  projected_local_avg_wage_cents: number;
  projected_personal_account_cents: number;
  basic_pension_base_nominal_cents: number;
  basic_pension_personal_nominal_cents: number;
  basic_pension_nominal_cents: number;
  basic_pension_base_pv_cents: number;
  basic_pension_personal_pv_cents: number;
  basic_pension_pv_cents: number;
  insufficient_contribution_years: boolean;
  shortfall_months: number;
  delayed_fulfillment: DelayedFulfillmentReference | null;
  current_contributed_months: number;
  current_personal_account_cents: number;
  personal_savings_enabled: boolean;
  personal_savings_source: PersonalSavingsSource;
  life_expectancy_age: number;
  personal_savings_payout_months: number;
  life_expectancy_not_greater_than_retirement: boolean;
  current_personal_savings_cents: number;
  derived_bound_monthly_contribution_cents: number;
  effective_personal_savings_monthly_contribution_cents: number;
  unpriced_holdings_count: number;
  bound_account_statuses: BoundEntityStatus[];
  bound_goal_statuses: BoundEntityStatus[];
  projected_personal_savings_cents: number;
  personal_savings_monthly_nominal_cents: number;
  personal_savings_monthly_pv_cents: number;
  total_monthly_nominal_cents: number;
  total_monthly_pv_cents: number;
  basic_pension_base_share: number;
  basic_pension_personal_share: number;
  personal_savings_share: number;
  projected_pre_retirement_monthly_income_nominal_cents: number | null;
  projected_pre_retirement_monthly_income_pv_cents: number | null;
  basic_replacement_rate: number | null;
  total_replacement_rate: number | null;
  basic_replacement_tier: ReplacementRateTier | null;
  total_replacement_tier: ReplacementRateTier | null;
  target_monthly_expense_pv_cents: number | null;
  monthly_surplus_pv_cents: number | null;
  reserve_gap_pv_cents: number | null;
  reserve_gap_nominal_cents: number | null;
  employment_end_year_month: string | null;
  flexible_contribution_index: number | null;
  flexible_employment_monthly_cents_at_switch: number | null;
}

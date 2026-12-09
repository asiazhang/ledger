use chrono::NaiveDate;
use rusqlite::Connection;

use super::model::{ParticipantCategory, PensionProfileInput, ReplacementRateTier};
use super::{
    estimate_pension, get_pension_profile, get_pension_profile_snapshot, min_contribution_months,
    payment_divisor_months, save_pension_profile, statutory_retirement_age_total_months,
    statutory_retirement_schedule,
};

fn setup() -> Connection {
    tauri_app_lib::test_support::open()
}

fn base_input() -> PensionProfileInput {
    PensionProfileInput {
        birth_year_month: "1990-06".to_string(),
        category: ParticipantCategory::Male,
        contributed_years: 10.0,
        personal_account_balance_cents: 10_000_000,
        current_contribution_base_cents: 1_000_000,
        local_avg_wage_cents: 1_000_000,
        continue_contributing: true,
        retirement_age_override: None,
        wage_growth_rate: 0.04,
        base_growth_rate: 0.04,
        account_interest_rate: 0.03,
        historical_avg_index: None,
        inflation_rate: 0.025,
        life_expectancy_age: 85,
        post_retirement_return_rate: 0.02,
        personal_savings_enabled: false,
        personal_savings_manual_balance_cents: 0,
        personal_savings_monthly_contribution_cents: 0,
        personal_savings_pre_return_rate: 0.05,
        pre_retirement_monthly_income_cents: None,
        target_monthly_expense_cents: None,
    }
}

fn as_of_2026() -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, 11, 22).unwrap()
}

#[test]
fn delayed_retirement_matrix_covers_male_and_female_cohorts() {
    let cases = [
        (1964, 12, ParticipantCategory::Male, 720, "2024-12"),
        (1965, 1, ParticipantCategory::Male, 721, "2025-02"),
        (1965, 4, ParticipantCategory::Male, 721, "2025-05"),
        (1965, 5, ParticipantCategory::Male, 722, "2025-07"),
        (1976, 8, ParticipantCategory::Male, 755, "2039-07"),
        (1976, 9, ParticipantCategory::Male, 756, "2039-09"),
        (1977, 1, ParticipantCategory::Male, 756, "2040-01"),
        (1969, 12, ParticipantCategory::Female55, 660, "2024-12"),
        (1970, 1, ParticipantCategory::Female55, 661, "2025-02"),
        (1970, 5, ParticipantCategory::Female55, 662, "2025-07"),
        (1981, 9, ParticipantCategory::Female55, 696, "2039-09"),
        (1982, 1, ParticipantCategory::Female55, 696, "2040-01"),
        (1974, 12, ParticipantCategory::Female50, 600, "2024-12"),
        (1975, 1, ParticipantCategory::Female50, 601, "2025-02"),
        (1975, 2, ParticipantCategory::Female50, 601, "2025-03"),
        (1975, 3, ParticipantCategory::Female50, 602, "2025-05"),
        (1984, 11, ParticipantCategory::Female50, 660, "2039-11"),
        (1985, 1, ParticipantCategory::Female50, 660, "2040-01"),
    ];
    for (year, month, cat, expected_months, expected_ym) in cases {
        let months = statutory_retirement_age_total_months(year, month, cat);
        assert_eq!(
            months, expected_months,
            "{year}-{month:02} ({cat:?}) total months"
        );
        let schedule = statutory_retirement_schedule(year, month, cat, None);
        assert_eq!(
            schedule.statutory_retirement_year_month, expected_ym,
            "{year}-{month:02} ({cat:?}) retirement YM"
        );
    }
}

#[test]
fn min_contribution_years_transitions_from_2030_to_2039() {
    assert_eq!(min_contribution_months(2025), 180);
    assert_eq!(min_contribution_months(2029), 180);
    assert_eq!(min_contribution_months(2030), 186);
    assert_eq!(min_contribution_months(2034), 210);
    assert_eq!(min_contribution_months(2039), 240);
    assert_eq!(min_contribution_months(2050), 240);
}

#[test]
fn divisor_table_and_manual_age_override_match_standard_months() {
    assert_eq!(payment_divisor_months(40), 233);
    assert_eq!(payment_divisor_months(50), 195);
    assert_eq!(payment_divisor_months(55), 170);
    assert_eq!(payment_divisor_months(60), 139);
    assert_eq!(payment_divisor_months(63), 117);
    assert_eq!(payment_divisor_months(65), 101);
    assert_eq!(payment_divisor_months(70), 56);

    let mut input = base_input();
    input.retirement_age_override = Some(60);
    let est = estimate_pension(&input, as_of_2026()).unwrap();
    assert!(est.schedule.is_overridden);
    assert_eq!(est.schedule.effective_age_years, 60);
    assert_eq!(est.schedule.effective_age_months, 0);
    assert_eq!(est.schedule.divisor_months, 139);
    assert_eq!(est.schedule.effective_retirement_year_month, "2050-06");
}

#[test]
fn two_leg_basic_pension_matches_hand_calculated_zero_growth_case() {
    let mut input = base_input();
    input.birth_year_month = "1980-01".to_string();
    input.category = ParticipantCategory::Male;
    input.retirement_age_override = Some(60);
    input.contributed_years = 15.0;
    input.personal_account_balance_cents = 13_900_000;
    input.current_contribution_base_cents = 1_000_000;
    input.local_avg_wage_cents = 1_000_000;
    input.wage_growth_rate = 0.0;
    input.base_growth_rate = 0.0;
    input.account_interest_rate = 0.0;
    input.inflation_rate = 0.0;
    let as_of = NaiveDate::from_ymd_opt(2030, 1, 1).unwrap();
    let est = estimate_pension(&input, as_of).unwrap();

    assert_eq!(est.months_to_retirement, 120);
    assert!((est.total_contributed_years_at_retirement - 25.0).abs() < 1e-6);
    assert!((est.combined_avg_index - 1.0).abs() < 1e-6);
    assert_eq!(est.basic_pension_base_nominal_cents, 250_000);
    assert_eq!(est.projected_personal_account_cents, 23_500_000);
    let expected_personal = (23_500_000.0_f64 / 139.0).round() as i64;
    assert_eq!(est.basic_pension_personal_nominal_cents, expected_personal);
    assert_eq!(est.basic_pension_nominal_cents, 250_000 + expected_personal);
    assert_eq!(est.basic_pension_pv_cents, est.basic_pension_nominal_cents);
}

#[test]
fn inflation_discounts_nominal_to_present_value() {
    let input = base_input();
    let est = estimate_pension(&input, as_of_2026()).unwrap();
    assert!(!est.insufficient_contribution_years);
    assert!(est.basic_pension_nominal_cents > est.basic_pension_pv_cents);
    assert_eq!(
        est.basic_pension_nominal_cents,
        est.basic_pension_base_nominal_cents + est.basic_pension_personal_nominal_cents
    );
    assert_eq!(
        est.basic_pension_pv_cents,
        est.basic_pension_base_pv_cents + est.basic_pension_personal_pv_cents
    );
}

#[test]
fn contribution_index_clamps_and_historical_index_overrides_past_weight() {
    let mut low = base_input();
    low.current_contribution_base_cents = 300_000;
    low.local_avg_wage_cents = 1_000_000;
    let est_low = estimate_pension(&low, as_of_2026()).unwrap();
    assert!((est_low.derived_current_index - 0.6).abs() < 1e-6);

    let mut high = base_input();
    high.current_contribution_base_cents = 5_000_000;
    high.local_avg_wage_cents = 1_000_000;
    let est_high = estimate_pension(&high, as_of_2026()).unwrap();
    assert!((est_high.derived_current_index - 3.0).abs() < 1e-6);

    let mut with_hist = base_input();
    with_hist.continue_contributing = false;
    with_hist.contributed_years = 22.0;
    with_hist.historical_avg_index = Some(2.0);
    let est_hist = estimate_pension(&with_hist, as_of_2026()).unwrap();
    assert!((est_hist.combined_avg_index - 2.0).abs() < 1e-6);
}

#[test]
fn stop_contributing_keeps_years_fixed_while_compounding_account() {
    let mut cont = base_input();
    cont.contributed_years = 20.0;
    cont.continue_contributing = true;
    let est_cont = estimate_pension(&cont, as_of_2026()).unwrap();

    let mut stopped = cont.clone();
    stopped.continue_contributing = false;
    let est_stop = estimate_pension(&stopped, as_of_2026()).unwrap();

    assert!((est_stop.total_contributed_years_at_retirement - 20.0).abs() < 1e-6);
    assert!(est_stop.projected_personal_account_cents > stopped.personal_account_balance_cents);
    assert!(est_stop.projected_personal_account_cents < est_cont.projected_personal_account_cents);
    assert!(est_stop.basic_pension_nominal_cents < est_cont.basic_pension_nominal_cents);
}

#[test]
fn insufficient_years_zeros_main_result_and_provides_delayed_reference() {
    let mut input = base_input();
    input.continue_contributing = false;
    input.contributed_years = 12.0;
    let est = estimate_pension(&input, as_of_2026()).unwrap();

    assert!(est.insufficient_contribution_years);
    assert!((est.shortfall_years - 8.0).abs() < 1e-6);
    assert_eq!(est.basic_pension_nominal_cents, 0);
    assert_eq!(est.basic_pension_pv_cents, 0);
    assert_eq!(est.basic_pension_base_nominal_cents, 0);
    assert_eq!(est.basic_pension_personal_nominal_cents, 0);

    let mut sufficient = input.clone();
    sufficient.contributed_years = 20.0;
    let est_sufficient = estimate_pension(&sufficient, as_of_2026()).unwrap();
    assert_eq!(
        est.projected_personal_account_cents,
        est_sufficient.projected_personal_account_cents
    );

    let delayed = est.delayed_fulfillment.expect("应提供延缴参考");
    assert!((delayed.shortfall_years - 8.0).abs() < 1e-6);
    assert_eq!(delayed.delayed_retirement_year_month, "2061-06");
    assert_eq!(delayed.delayed_retirement_age_years, 71);
    assert!(delayed.basic_pension_nominal_cents > 0);
    assert!(delayed.basic_pension_pv_cents > 0);
    assert!(delayed.basic_pension_nominal_cents > delayed.basic_pension_pv_cents);

    let mut ramp_input = base_input();
    ramp_input.birth_year_month = "1969-01".to_string();
    ramp_input.continue_contributing = false;
    ramp_input.contributed_years = 14.5;
    let ramp_est = estimate_pension(&ramp_input, as_of_2026()).unwrap();
    assert!(ramp_est.insufficient_contribution_years);
    assert!((ramp_est.shortfall_years - 1.0).abs() < 1e-6);
    let ramp_delayed = ramp_est.delayed_fulfillment.expect("应提供延缴参考");
    assert_eq!(ramp_delayed.delayed_retirement_year_month, "2031-08");
    assert!((ramp_delayed.shortfall_years - 1.5).abs() < 1e-6);
}

#[test]
fn already_retired_skips_future_contributions_and_discounting() {
    let mut input = base_input();
    input.birth_year_month = "1960-01".to_string();
    input.contributed_years = 25.0;
    let est = estimate_pension(&input, as_of_2026()).unwrap();

    assert!(est.already_retired);
    assert_eq!(est.months_to_retirement, 0);
    assert!((est.total_contributed_years_at_retirement - 25.0).abs() < 1e-6);
    assert_eq!(
        est.projected_personal_account_cents,
        input.personal_account_balance_cents
    );
    assert_eq!(est.basic_pension_nominal_cents, est.basic_pension_pv_cents);
    assert_eq!(
        est.basic_pension_base_nominal_cents,
        est.basic_pension_base_pv_cents
    );
    assert_eq!(
        est.basic_pension_personal_nominal_cents,
        est.basic_pension_personal_pv_cents
    );
}

#[test]
fn validation_rejects_invalid_inputs_with_coded_errors() {
    type Mutator = fn(&mut PensionProfileInput);
    let cases: [(&str, Mutator); 14] = [
        ("pension.invalid-birth-year-month", |i| {
            i.birth_year_month = "1990/06".to_string()
        }),
        ("pension.invalid-birth-year-month", |i| {
            i.birth_year_month = "1990-13".to_string()
        }),
        ("pension.invalid-contributed-years", |i| {
            i.contributed_years = -1.0;
        }),
        ("pension.invalid-personal-account-balance", |i| {
            i.personal_account_balance_cents = -1;
        }),
        ("pension.invalid-contribution-base", |i| {
            i.current_contribution_base_cents = -100;
        }),
        ("pension.invalid-local-avg-wage", |i| {
            i.local_avg_wage_cents = 0;
        }),
        ("pension.invalid-retirement-age", |i| {
            i.retirement_age_override = Some(39);
        }),
        ("pension.invalid-rate", |i| i.inflation_rate = 0.8),
        ("pension.invalid-historical-index", |i| {
            i.historical_avg_index = Some(3.5);
        }),
        ("pension.invalid-life-expectancy", |i| {
            i.life_expectancy_age = 39;
        }),
        ("pension.invalid-rate", |i| {
            i.post_retirement_return_rate = 0.6
        }),
        ("pension.invalid-personal-savings-balance", |i| {
            i.personal_savings_manual_balance_cents = -1;
        }),
        ("pension.invalid-personal-savings-contribution", |i| {
            i.personal_savings_monthly_contribution_cents = -1;
        }),
        ("pension.invalid-rate", |i| {
            i.personal_savings_pre_return_rate = -0.6;
        }),
    ];
    for (expected_code, mutate) in cases {
        let mut input = base_input();
        mutate(&mut input);
        let err = estimate_pension(&input, as_of_2026()).unwrap_err();
        assert!(
            err.is_code(expected_code),
            "期望错误码 {expected_code}，实际 {err:?}"
        );
    }
}

#[test]
fn singleton_profile_persists_and_updates_without_creating_extra_rows() {
    let conn = setup();
    assert!(get_pension_profile(&conn).unwrap().is_none());

    let mut input = base_input();
    input.retirement_age_override = Some(62);
    input.historical_avg_index = Some(1.25);
    input.life_expectancy_age = 90;
    input.post_retirement_return_rate = 0.025;
    input.personal_savings_enabled = true;
    input.personal_savings_manual_balance_cents = 50_000_000;
    input.personal_savings_monthly_contribution_cents = 300_000;
    input.personal_savings_pre_return_rate = 0.06;
    let saved = save_pension_profile(&conn, &input).unwrap();
    assert_eq!(saved.version, 1);
    assert_eq!(saved.retirement_age_override, Some(62));
    assert_eq!(saved.historical_avg_index, Some(1.25));
    assert_eq!(saved.life_expectancy_age, 90);
    assert!((saved.post_retirement_return_rate - 0.025).abs() < 1e-9);
    assert!(saved.personal_savings_enabled);
    assert_eq!(saved.personal_savings_manual_balance_cents, 50_000_000);
    assert_eq!(saved.personal_savings_monthly_contribution_cents, 300_000);
    assert!((saved.personal_savings_pre_return_rate - 0.06).abs() < 1e-9);

    let fetched = get_pension_profile(&conn).unwrap().expect("保存后应可读");
    assert_eq!(fetched.birth_year_month, "1990-06");
    assert_eq!(fetched.category, ParticipantCategory::Male);
    assert_eq!(fetched.version, 1);
    assert!(fetched.personal_savings_enabled);
    assert_eq!(fetched.life_expectancy_age, 90);
    assert_eq!(fetched.personal_savings_manual_balance_cents, 50_000_000);

    input.continue_contributing = false;
    input.contributed_years = 18.5;
    input.personal_savings_enabled = false;
    let updated = save_pension_profile(&conn, &input).unwrap();
    assert_eq!(updated.version, 2);
    assert!(!updated.continue_contributing);
    assert!(!updated.personal_savings_enabled);
    assert_eq!(updated.personal_savings_manual_balance_cents, 50_000_000);
    assert!((updated.contributed_years - 18.5).abs() < 1e-6);

    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM pension_profile", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 1);
}

#[test]
fn personal_savings_disabled_falls_back_to_basic_pension_even_with_draft_values() {
    let mut input = base_input();
    input.personal_savings_enabled = false;
    input.personal_savings_manual_balance_cents = 50_000_000;
    input.personal_savings_monthly_contribution_cents = 500_000;
    let est = estimate_pension(&input, as_of_2026()).unwrap();

    assert!(!est.personal_savings_enabled);
    assert_eq!(est.current_personal_savings_cents, 0);
    assert_eq!(est.projected_personal_savings_cents, 0);
    assert_eq!(est.personal_savings_monthly_nominal_cents, 0);
    assert_eq!(est.personal_savings_monthly_pv_cents, 0);
    assert_eq!(
        est.total_monthly_nominal_cents,
        est.basic_pension_nominal_cents
    );
    assert_eq!(est.total_monthly_pv_cents, est.basic_pension_pv_cents);
    assert!((est.personal_savings_share - 0.0).abs() < 1e-9);
    let share_sum = est.basic_pension_base_share + est.basic_pension_personal_share;
    assert!((share_sum - 1.0).abs() < 1e-6);
}

#[test]
fn personal_savings_positive_returns_compound_and_annuitize_with_pmt() {
    let mut input = base_input();
    input.personal_savings_enabled = true;
    input.personal_savings_manual_balance_cents = 20_000_000;
    input.personal_savings_monthly_contribution_cents = 300_000;
    input.personal_savings_pre_return_rate = 0.05;
    input.post_retirement_return_rate = 0.02;
    input.life_expectancy_age = 85;
    let est = estimate_pension(&input, as_of_2026()).unwrap();

    assert!(est.personal_savings_enabled);
    assert!(!est.life_expectancy_not_greater_than_retirement);
    assert_eq!(est.current_personal_savings_cents, 20_000_000);
    assert_eq!(est.personal_savings_payout_months, (85 - 63) * 12);

    let no_return_total = 20_000_000 + i64::from(est.months_to_retirement) * 300_000;
    assert!(est.projected_personal_savings_cents > no_return_total);

    let equal_division =
        est.projected_personal_savings_cents as f64 / f64::from(est.personal_savings_payout_months);
    assert!(est.personal_savings_monthly_nominal_cents as f64 > equal_division);
    assert!(est.personal_savings_monthly_nominal_cents > est.personal_savings_monthly_pv_cents);

    let r_post_m = (1.0 + input.post_retirement_return_rate).powf(1.0 / 12.0) - 1.0;
    let mut remaining = est.projected_personal_savings_cents as f64;
    let pmt = est.personal_savings_monthly_nominal_cents as f64;
    for _ in 0..est.personal_savings_payout_months {
        remaining = remaining * (1.0 + r_post_m) - pmt;
    }
    assert!(
        remaining.abs() < 5_000.0,
        "PMT drawdown remainder={remaining}"
    );

    assert_eq!(
        est.total_monthly_nominal_cents,
        est.basic_pension_nominal_cents + est.personal_savings_monthly_nominal_cents
    );
    assert_eq!(
        est.total_monthly_pv_cents,
        est.basic_pension_pv_cents + est.personal_savings_monthly_pv_cents
    );
    let share_sum = est.basic_pension_base_share
        + est.basic_pension_personal_share
        + est.personal_savings_share;
    assert!((share_sum - 1.0).abs() < 1e-6);
    assert!(est.personal_savings_share > 0.0);
}

#[test]
fn personal_savings_has_no_cap_no_tax_and_zero_post_return_degenerates_to_equal_division() {
    let mut input = base_input();
    input.birth_year_month = "1980-01".to_string();
    input.retirement_age_override = Some(60);
    input.inflation_rate = 0.0;
    input.life_expectancy_age = 80;
    input.post_retirement_return_rate = 0.0;
    input.personal_savings_enabled = true;
    input.personal_savings_manual_balance_cents = 12_000_000;
    input.personal_savings_monthly_contribution_cents = 500_000;
    input.personal_savings_pre_return_rate = 0.0;
    let as_of = NaiveDate::from_ymd_opt(2030, 1, 1).unwrap();
    let est = estimate_pension(&input, as_of).unwrap();

    assert_eq!(est.months_to_retirement, 120);
    assert_eq!(est.personal_savings_payout_months, 240);
    assert_eq!(est.projected_personal_savings_cents, 72_000_000);
    assert_eq!(est.personal_savings_monthly_nominal_cents, 300_000);
    assert_eq!(est.personal_savings_monthly_pv_cents, 300_000);
}

#[test]
fn already_retired_annuitizes_current_personal_savings_without_compounding_or_discounting() {
    let mut input = base_input();
    input.birth_year_month = "1960-01".to_string();
    input.contributed_years = 25.0;
    input.life_expectancy_age = 85;
    input.post_retirement_return_rate = 0.0;
    input.personal_savings_enabled = true;
    input.personal_savings_manual_balance_cents = 21_800_000;
    input.personal_savings_monthly_contribution_cents = 500_000;
    input.personal_savings_pre_return_rate = 0.08;
    let est = estimate_pension(&input, as_of_2026()).unwrap();

    assert!(est.already_retired);
    assert_eq!(est.months_to_retirement, 0);
    assert_eq!(est.projected_personal_savings_cents, 21_800_000);
    assert_eq!(est.personal_savings_payout_months, 218);
    assert_eq!(est.personal_savings_monthly_nominal_cents, 100_000);
    assert_eq!(est.personal_savings_monthly_pv_cents, 100_000);
}

#[test]
fn retirement_age_not_less_than_life_expectancy_returns_boundary_flag_without_div_zero() {
    let cases = [
        ("1990-06", None, 63),
        ("1990-06", Some(65), 65),
        ("1990-06", Some(65), 60),
        ("1965-05", None, 60),
        ("1940-01", None, 85),
    ];
    for (birth_ym, age_override, life_exp) in cases {
        let mut input = base_input();
        input.birth_year_month = birth_ym.to_string();
        input.contributed_years = 25.0;
        input.retirement_age_override = age_override;
        input.life_expectancy_age = life_exp;
        input.personal_savings_enabled = true;
        input.personal_savings_manual_balance_cents = 20_000_000;
        input.personal_savings_monthly_contribution_cents = 200_000;

        let est = estimate_pension(&input, as_of_2026()).unwrap();
        assert!(est.life_expectancy_not_greater_than_retirement);
        assert_eq!(est.personal_savings_payout_months, 0);
        assert_eq!(est.personal_savings_monthly_nominal_cents, 0);
        assert_eq!(est.personal_savings_monthly_pv_cents, 0);
        assert_eq!(
            est.total_monthly_nominal_cents,
            est.basic_pension_nominal_cents
        );
        assert!(est.basic_pension_nominal_cents > 0);
    }
}

#[test]
fn insufficient_years_still_includes_personal_savings_in_total_and_share() {
    let mut input = base_input();
    input.continue_contributing = false;
    input.contributed_years = 12.0;
    input.personal_savings_enabled = true;
    input.personal_savings_manual_balance_cents = 20_000_000;
    input.personal_savings_monthly_contribution_cents = 0;
    let est = estimate_pension(&input, as_of_2026()).unwrap();

    assert!(est.insufficient_contribution_years);
    assert_eq!(est.basic_pension_nominal_cents, 0);
    assert!(est.personal_savings_monthly_nominal_cents > 0);
    assert_eq!(
        est.total_monthly_nominal_cents,
        est.personal_savings_monthly_nominal_cents
    );
    assert!((est.personal_savings_share - 1.0).abs() < 1e-6);
    assert!((est.basic_pension_base_share - 0.0).abs() < 1e-9);
    assert!((est.basic_pension_personal_share - 0.0).abs() < 1e-9);
}

#[test]
fn replacement_rate_absent_without_income_or_with_zero_income() {
    let mut input = base_input();
    input.pre_retirement_monthly_income_cents = None;
    let est_none = estimate_pension(&input, as_of_2026()).unwrap();
    assert!(
        est_none
            .projected_pre_retirement_monthly_income_nominal_cents
            .is_none()
    );
    assert!(est_none.basic_replacement_rate.is_none());
    assert!(est_none.total_replacement_rate.is_none());
    assert!(est_none.basic_replacement_tier.is_none());
    assert!(est_none.total_replacement_tier.is_none());

    input.pre_retirement_monthly_income_cents = Some(0);
    let est_zero = estimate_pension(&input, as_of_2026()).unwrap();
    assert!(
        est_zero
            .projected_pre_retirement_monthly_income_nominal_cents
            .is_none()
    );
    assert!(est_zero.basic_replacement_rate.is_none());
    assert!(est_zero.total_replacement_rate.is_none());
}

#[test]
fn dual_tier_replacement_rate_reflects_basic_vs_with_personal_savings() {
    let mut input = base_input();
    input.birth_year_month = "1980-01".to_string();
    input.category = ParticipantCategory::Male;
    input.retirement_age_override = Some(60);
    input.contributed_years = 15.0;
    input.personal_account_balance_cents = 13_900_000;
    input.current_contribution_base_cents = 1_000_000;
    input.local_avg_wage_cents = 1_000_000;
    input.wage_growth_rate = 0.0;
    input.base_growth_rate = 0.0;
    input.account_interest_rate = 0.0;
    input.inflation_rate = 0.0;
    input.pre_retirement_monthly_income_cents = Some(1_000_000);
    input.personal_savings_enabled = true;
    input.personal_savings_manual_balance_cents = 70_000_000;
    input.personal_savings_monthly_contribution_cents = 0;
    input.personal_savings_pre_return_rate = 0.0;
    input.post_retirement_return_rate = 0.0;
    input.life_expectancy_age = 85;
    let as_of = NaiveDate::from_ymd_opt(2030, 1, 1).unwrap();

    let est = estimate_pension(&input, as_of).unwrap();
    assert_eq!(
        est.projected_pre_retirement_monthly_income_nominal_cents,
        Some(1_000_000)
    );
    let basic_rate = est.basic_replacement_rate.unwrap();
    let total_rate = est.total_replacement_rate.unwrap();
    assert!((basic_rate - 0.419_065).abs() < 1e-4);
    assert_eq!(est.basic_replacement_tier, Some(ReplacementRateTier::Tight));
    assert!((total_rate - 0.652_398).abs() < 1e-4);
    assert_eq!(
        est.total_replacement_tier,
        Some(ReplacementRateTier::Balanced)
    );

    input.personal_savings_manual_balance_cents = 120_000_000;
    let est_comfort = estimate_pension(&input, as_of).unwrap();
    assert!(est_comfort.total_replacement_rate.unwrap() >= 0.70);
    assert_eq!(
        est_comfort.total_replacement_tier,
        Some(ReplacementRateTier::Comfortable)
    );
}

#[test]
fn target_expense_computes_pv_surplus_gap_and_pmt_reserve_gap() {
    let mut input = base_input();
    input.birth_year_month = "1980-01".to_string();
    input.category = ParticipantCategory::Male;
    input.retirement_age_override = Some(60);
    input.contributed_years = 15.0;
    input.personal_account_balance_cents = 13_900_000;
    input.current_contribution_base_cents = 1_000_000;
    input.local_avg_wage_cents = 1_000_000;
    input.wage_growth_rate = 0.0;
    input.base_growth_rate = 0.0;
    input.account_interest_rate = 0.0;
    input.inflation_rate = 0.0;
    input.post_retirement_return_rate = 0.0;
    input.life_expectancy_age = 85;
    let as_of = NaiveDate::from_ymd_opt(2030, 1, 1).unwrap();

    input.target_monthly_expense_cents = Some(300_000);
    let est_surplus = estimate_pension(&input, as_of).unwrap();
    assert!(est_surplus.monthly_surplus_pv_cents.unwrap() > 0);
    assert!(est_surplus.reserve_gap_pv_cents.is_none());
    assert!(est_surplus.reserve_gap_nominal_cents.is_none());

    let gap_per_month = 100_000;
    input.target_monthly_expense_cents = Some(est_surplus.total_monthly_pv_cents + gap_per_month);
    let est_gap = estimate_pension(&input, as_of).unwrap();
    assert_eq!(est_gap.monthly_surplus_pv_cents, Some(-gap_per_month));
    assert_eq!(est_gap.reserve_gap_pv_cents, Some(gap_per_month * 300));
    assert_eq!(est_gap.reserve_gap_nominal_cents, Some(gap_per_month * 300));
}

#[test]
fn snapshot_persists_income_expense_and_includes_annual_budget_monthly_reference() {
    let conn = setup();
    let empty_snap = get_pension_profile_snapshot(&conn).unwrap();
    assert!(empty_snap.profile.is_none());
    assert_eq!(empty_snap.annual_budget_monthly_reference_cents, 0);

    let mut stmt = conn
        .prepare("SELECT id FROM categories WHERE kind = 'expense' AND is_deleted = 0 LIMIT 2")
        .unwrap();
    let cat_ids: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(cat_ids.len(), 2);

    ledger_budget::create_budget(
        &conn,
        &ledger_budget::BudgetInput {
            category_id: cat_ids[0].clone(),
            period: Some(ledger_budget::BudgetPeriod::Monthly),
            amount_cents: 100_000,
            start_date: "2026-01-01".to_string(),
        },
    )
    .unwrap();
    ledger_budget::create_budget(
        &conn,
        &ledger_budget::BudgetInput {
            category_id: cat_ids[1].clone(),
            period: Some(ledger_budget::BudgetPeriod::Yearly),
            amount_cents: 600_000,
            start_date: "2026-01-01".to_string(),
        },
    )
    .unwrap();

    let mut input = base_input();
    input.pre_retirement_monthly_income_cents = Some(2_000_000);
    input.target_monthly_expense_cents = Some(150_000);
    save_pension_profile(&conn, &input).unwrap();

    let snap = get_pension_profile_snapshot(&conn).unwrap();
    assert_eq!(snap.annual_budget_monthly_reference_cents, 150_000);
    let profile = snap.profile.unwrap();
    assert_eq!(profile.pre_retirement_monthly_income_cents, Some(2_000_000));
    assert_eq!(profile.target_monthly_expense_cents, Some(150_000));
}

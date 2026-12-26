use chrono::NaiveDate;
use rusqlite::Connection;

use super::model::{
    BoundEntityState, ExpenseCoverageTier, ParticipantCategory, PensionProfileInput,
    PersonalSavingsSource,
};
use super::{
    PensionProfileCommand, estimate_pension, get_pension_profile,
    get_pension_profile_snapshot_as_of, min_contribution_months, payment_divisor_months,
    replay_command, save_pension_profile, statutory_retirement_age_total_months,
    statutory_retirement_schedule,
};
use ledger_test_support::snapshot_probe::{self, InjectionOutcome};
use ledger_test_support::{
    ScratchDir, seed_account, seed_exchange_rate, seed_fx_history_weeks, seed_instrument,
    seed_market_price,
};

fn setup() -> Connection {
    ledger_currencies::install_base_currency_hook();
    ledger_investment::install_transaction_hooks();
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_test_support::open_bare()
}

fn open_file(db_dir: &std::path::Path) -> Connection {
    ledger_currencies::install_base_currency_hook();
    ledger_investment::install_transaction_hooks();
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_test_support::open_file_bare(db_dir)
}

fn base_input() -> PensionProfileInput {
    PensionProfileInput {
        birth_year_month: "1990-06".to_string(),
        category: ParticipantCategory::Male,
        contributed_months: 120,
        personal_account_balance_cents: 10_000_000,
        current_contribution_base_cents: 1_000_000,
        local_avg_wage_cents: 1_000_000,
        city_code: None,
        employment_end_year_month: None,
        flexible_contribution_index: None,
        retirement_age_override: None,
        wage_growth_rate: 0.04,
        base_growth_rate: 0.04,
        account_interest_rate: 0.03,
        historical_avg_index: None,
        inflation_rate: 0.025,
        life_expectancy_age: 85,
        post_retirement_return_rate: 0.02,
        personal_savings_enabled: false,
        personal_savings_source: PersonalSavingsSource::Manual,
        personal_savings_manual_balance_cents: 0,
        personal_savings_monthly_contribution_cents: 0,
        personal_savings_pre_return_rate: 0.05,
        bound_goal_ids: Vec::new(),
        legacy_bound_account_ids: Vec::new(),
        monthly_contribution_override_cents: None,
        pre_retirement_monthly_expense_cents: None,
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
    let est = estimate_pension(&setup(), &input, as_of_2026()).unwrap();
    assert!(est.schedule.is_overridden);
    assert_eq!(est.schedule.effective_age_years, 60);
    assert_eq!(est.schedule.effective_age_months, 0);
    assert_eq!(est.schedule.divisor_months, 139);
    assert_eq!(est.schedule.effective_retirement_year_month, "2050-06");
}

#[test]
fn legacy_sync_payload_contributed_years_deserializes_to_months() {
    let legacy = r#"{
        "action": "upsert",
        "birth_year_month": "1990-05",
        "category": "male",
        "contributed_years": 10.5,
        "personal_account_balance_cents": 5000000,
        "current_contribution_base_cents": 1200000,
        "local_avg_wage_cents": 1000000,
        "employment_end_year_month": null,
        "flexible_contribution_index": null,
        "retirement_age_override": null,
        "wage_growth_rate": 0.04,
        "base_growth_rate": 0.04,
        "account_interest_rate": 0.03,
        "historical_avg_index": null,
        "inflation_rate": 0.025,
        "life_expectancy_age": 85,
        "post_retirement_return_rate": 0.02,
        "personal_savings_enabled": false,
        "personal_savings_manual_balance_cents": 0,
        "personal_savings_monthly_contribution_cents": 0,
        "personal_savings_pre_return_rate": 0.05
    }"#;
    let command: crate::command::PensionProfileCommand =
        serde_json::from_str(legacy).expect("旧同步负载应可反序列化");
    let input = command.to_input();
    assert_eq!(input.contributed_months, 126);
    let serialized = serde_json::to_string(&command).unwrap();
    assert!(serialized.contains("\"contributed_months\":126"));
    assert!(!serialized.contains("contributed_years"));
}

#[test]
fn two_leg_basic_pension_matches_hand_calculated_zero_growth_case() {
    let mut input = base_input();
    input.birth_year_month = "1980-01".to_string();
    input.category = ParticipantCategory::Male;
    input.retirement_age_override = Some(60);
    input.contributed_months = 180;
    input.personal_account_balance_cents = 13_900_000;
    input.current_contribution_base_cents = 1_000_000;
    input.local_avg_wage_cents = 1_000_000;
    input.wage_growth_rate = 0.0;
    input.base_growth_rate = 0.0;
    input.account_interest_rate = 0.0;
    input.inflation_rate = 0.0;
    let as_of = NaiveDate::from_ymd_opt(2030, 1, 1).unwrap();
    let est = estimate_pension(&setup(), &input, as_of).unwrap();

    assert_eq!(est.months_to_retirement, 120);
    assert_eq!(est.total_contributed_months_at_retirement, 300);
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
    let est = estimate_pension(&setup(), &input, as_of_2026()).unwrap();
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
    let est_low = estimate_pension(&setup(), &low, as_of_2026()).unwrap();
    assert!((est_low.derived_current_index - 0.6).abs() < 1e-6);

    let mut high = base_input();
    high.current_contribution_base_cents = 5_000_000;
    high.local_avg_wage_cents = 1_000_000;
    let est_high = estimate_pension(&setup(), &high, as_of_2026()).unwrap();
    assert!((est_high.derived_current_index - 3.0).abs() < 1e-6);

    let mut with_hist = base_input();
    with_hist.employment_end_year_month = Some("2026-11".to_string());
    with_hist.contributed_months = 264;
    with_hist.historical_avg_index = Some(2.0);
    let est_hist = estimate_pension(&setup(), &with_hist, as_of_2026()).unwrap();
    assert!((est_hist.combined_avg_index - 2.0).abs() < 1e-6);
}

#[test]
fn stop_contributing_keeps_years_fixed_while_compounding_account() {
    let mut cont = base_input();
    cont.contributed_months = 240;
    let est_cont = estimate_pension(&setup(), &cont, as_of_2026()).unwrap();

    let mut stopped = cont.clone();
    stopped.employment_end_year_month = Some("2026-11".to_string());
    let est_stop = estimate_pension(&setup(), &stopped, as_of_2026()).unwrap();

    assert_eq!(est_stop.total_contributed_months_at_retirement, 240);
    assert!(est_stop.projected_personal_account_cents > stopped.personal_account_balance_cents);
    assert!(est_stop.projected_personal_account_cents < est_cont.projected_personal_account_cents);
    assert!(est_stop.basic_pension_nominal_cents < est_cont.basic_pension_nominal_cents);
}

fn flex_zero_growth_input() -> PensionProfileInput {
    let mut input = base_input();
    input.birth_year_month = "1980-01".to_string();
    input.category = ParticipantCategory::Male;
    input.retirement_age_override = Some(60);
    input.contributed_months = 180;
    input.personal_account_balance_cents = 13_900_000;
    input.current_contribution_base_cents = 1_000_000;
    input.local_avg_wage_cents = 1_000_000;
    input.wage_growth_rate = 0.0;
    input.base_growth_rate = 0.0;
    input.account_interest_rate = 0.0;
    input.inflation_rate = 0.0;
    input
}

#[test]
fn flexible_employment_after_employment_end_contributes_at_chosen_index() {
    let as_of = NaiveDate::from_ymd_opt(2030, 1, 1).unwrap();
    let mut input = flex_zero_growth_input();
    input.employment_end_year_month = Some("2035-01".to_string());
    input.flexible_contribution_index = Some(0.6);
    let est = estimate_pension(&setup(), &input, as_of).unwrap();

    assert_eq!(est.total_contributed_months_at_retirement, 300);
    assert!((est.combined_avg_index - 0.92).abs() < 1e-6);
    assert_eq!(est.basic_pension_base_nominal_cents, 240_000);
    assert_eq!(est.projected_personal_account_cents, 21_580_000);
    assert_eq!(
        est.flexible_employment_monthly_cents_at_switch,
        Some(120_000)
    );
    assert_eq!(est.employment_end_year_month.as_deref(), Some("2035-01"));
}

#[test]
fn stopped_after_employment_end_adds_no_years_or_deposits() {
    let as_of = NaiveDate::from_ymd_opt(2030, 1, 1).unwrap();
    let mut input = flex_zero_growth_input();
    input.employment_end_year_month = Some("2035-01".to_string());
    let est = estimate_pension(&setup(), &input, as_of).unwrap();

    assert_eq!(est.total_contributed_months_at_retirement, 240);
    assert!((est.combined_avg_index - 1.0).abs() < 1e-6);
    assert_eq!(est.projected_personal_account_cents, 18_700_000);
    assert_eq!(est.flexible_employment_monthly_cents_at_switch, None);
}

#[test]
fn delayed_reference_follows_post_switch_path() {
    let as_of = NaiveDate::from_ymd_opt(2030, 1, 1).unwrap();
    let mut flex_input = flex_zero_growth_input();
    flex_input.contributed_months = 100;
    flex_input.employment_end_year_month = Some("2035-01".to_string());
    flex_input.flexible_contribution_index = Some(1.0);
    let flex_est = estimate_pension(&setup(), &flex_input, as_of).unwrap();
    assert!(flex_est.insufficient_contribution_years);
    let flex_delayed = flex_est.delayed_fulfillment.expect("应提供延缴参考");

    let mut stopped_input = flex_input.clone();
    stopped_input.flexible_contribution_index = None;
    stopped_input.contributed_months = 160;
    let stopped_est = estimate_pension(&setup(), &stopped_input, as_of).unwrap();
    let stopped_delayed = stopped_est.delayed_fulfillment.expect("应提供延缴参考");

    assert_eq!(
        flex_delayed.delayed_retirement_year_month,
        stopped_delayed.delayed_retirement_year_month
    );
    assert!(
        flex_delayed.basic_pension_nominal_cents > stopped_delayed.basic_pension_nominal_cents,
        "灵活就业延缴段应按同档指数 1.0 推演而非下限 0.6"
    );
}

#[test]
fn insufficient_years_zeros_main_result_and_provides_delayed_reference() {
    let mut input = base_input();
    input.employment_end_year_month = Some("2026-11".to_string());
    input.contributed_months = 144;
    let est = estimate_pension(&setup(), &input, as_of_2026()).unwrap();

    assert!(est.insufficient_contribution_years);
    assert_eq!(est.shortfall_months, 96);
    assert_eq!(est.basic_pension_nominal_cents, 0);
    assert_eq!(est.basic_pension_pv_cents, 0);
    assert_eq!(est.basic_pension_base_nominal_cents, 0);
    assert_eq!(est.basic_pension_personal_nominal_cents, 0);

    let mut sufficient = input.clone();
    sufficient.contributed_months = 240;
    let est_sufficient = estimate_pension(&setup(), &sufficient, as_of_2026()).unwrap();
    assert_eq!(
        est.projected_personal_account_cents,
        est_sufficient.projected_personal_account_cents
    );

    let delayed = est.delayed_fulfillment.expect("应提供延缴参考");
    assert_eq!(delayed.shortfall_months, 96);
    assert_eq!(delayed.delayed_retirement_year_month, "2061-06");
    assert_eq!(delayed.delayed_retirement_age_years, 71);
    assert!(delayed.basic_pension_nominal_cents > 0);
    assert!(delayed.basic_pension_pv_cents > 0);
    assert!(delayed.basic_pension_nominal_cents > delayed.basic_pension_pv_cents);

    let mut ramp_input = base_input();
    ramp_input.birth_year_month = "1969-01".to_string();
    ramp_input.employment_end_year_month = Some("2026-11".to_string());
    ramp_input.contributed_months = 174;
    let ramp_est = estimate_pension(&setup(), &ramp_input, as_of_2026()).unwrap();
    assert!(ramp_est.insufficient_contribution_years);
    assert_eq!(ramp_est.shortfall_months, 12);
    let ramp_delayed = ramp_est.delayed_fulfillment.expect("应提供延缴参考");
    assert_eq!(ramp_delayed.delayed_retirement_year_month, "2031-08");
    assert_eq!(ramp_delayed.shortfall_months, 18);
}

#[test]
fn already_retired_skips_future_contributions_and_discounting() {
    let mut input = base_input();
    input.birth_year_month = "1960-01".to_string();
    input.contributed_months = 300;
    let est = estimate_pension(&setup(), &input, as_of_2026()).unwrap();

    assert!(est.already_retired);
    assert_eq!(est.months_to_retirement, 0);
    assert_eq!(est.total_contributed_months_at_retirement, 300);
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
    let cases: [(&str, Mutator); 17] = [
        ("pension.invalid-birth-year-month", |i| {
            i.birth_year_month = "1990/06".to_string()
        }),
        ("pension.invalid-birth-year-month", |i| {
            i.birth_year_month = "1990-13".to_string()
        }),
        ("pension.invalid-contributed-months", |i| {
            i.contributed_months = -12;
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
        ("pension.invalid-flexible-index", |i| {
            i.employment_end_year_month = Some("2035-01".to_string());
            i.flexible_contribution_index = Some(0.5);
        }),
        ("pension.flexible-index-requires-employment-end", |i| {
            i.flexible_contribution_index = Some(1.0);
        }),
        ("pension.employment-end-after-retirement", |i| {
            i.employment_end_year_month = Some("2060-01".to_string());
        }),
    ];
    for (expected_code, mutate) in cases {
        let mut input = base_input();
        mutate(&mut input);
        let err = estimate_pension(&setup(), &input, as_of_2026()).unwrap_err();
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
    input.city_code = Some("beijing".to_string());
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
    assert_eq!(saved.city_code.as_deref(), Some("beijing"));

    let fetched = get_pension_profile(&conn).unwrap().expect("保存后应可读");
    assert_eq!(fetched.birth_year_month, "1990-06");
    assert_eq!(fetched.category, ParticipantCategory::Male);
    assert_eq!(fetched.version, 1);
    assert!(fetched.personal_savings_enabled);
    assert_eq!(fetched.life_expectancy_age, 90);
    assert_eq!(fetched.personal_savings_manual_balance_cents, 50_000_000);
    assert_eq!(fetched.city_code.as_deref(), Some("beijing"));

    input.employment_end_year_month = Some("2026-11".to_string());
    input.contributed_months = 222;
    input.personal_savings_enabled = false;
    input.city_code = None;
    let updated = save_pension_profile(&conn, &input).unwrap();
    assert_eq!(updated.version, 2);
    assert_eq!(
        updated.employment_end_year_month.as_deref(),
        Some("2026-11")
    );
    assert!(!updated.personal_savings_enabled);
    assert_eq!(updated.personal_savings_manual_balance_cents, 50_000_000);
    assert_eq!(updated.contributed_months, 222);
    assert_eq!(updated.city_code, None);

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
    let est = estimate_pension(&setup(), &input, as_of_2026()).unwrap();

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
    let est = estimate_pension(&setup(), &input, as_of_2026()).unwrap();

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
    let est = estimate_pension(&setup(), &input, as_of).unwrap();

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
    input.contributed_months = 300;
    input.life_expectancy_age = 85;
    input.post_retirement_return_rate = 0.0;
    input.personal_savings_enabled = true;
    input.personal_savings_manual_balance_cents = 21_800_000;
    input.personal_savings_monthly_contribution_cents = 500_000;
    input.personal_savings_pre_return_rate = 0.08;
    let est = estimate_pension(&setup(), &input, as_of_2026()).unwrap();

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
        input.contributed_months = 300;
        input.retirement_age_override = age_override;
        input.life_expectancy_age = life_exp;
        input.personal_savings_enabled = true;
        input.personal_savings_manual_balance_cents = 20_000_000;
        input.personal_savings_monthly_contribution_cents = 200_000;

        let est = estimate_pension(&setup(), &input, as_of_2026()).unwrap();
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
    input.employment_end_year_month = Some("2026-11".to_string());
    input.contributed_months = 144;
    input.personal_savings_enabled = true;
    input.personal_savings_manual_balance_cents = 20_000_000;
    input.personal_savings_monthly_contribution_cents = 0;
    let est = estimate_pension(&setup(), &input, as_of_2026()).unwrap();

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
fn expense_coverage_absent_without_expense_base_or_with_zero_expense() {
    let conn = setup();
    let mut input = base_input();
    input.pre_retirement_monthly_expense_cents = None;
    let est_none = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    assert!(
        est_none
            .projected_pre_retirement_monthly_expense_nominal_cents
            .is_none()
    );
    assert!(est_none.basic_expense_coverage_rate.is_none());
    assert!(est_none.total_expense_coverage_rate.is_none());
    assert!(est_none.basic_expense_coverage_tier.is_none());
    assert!(est_none.total_expense_coverage_tier.is_none());

    input.pre_retirement_monthly_expense_cents = Some(0);
    let est_zero = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    assert!(
        est_zero
            .projected_pre_retirement_monthly_expense_nominal_cents
            .is_none()
    );
    assert!(est_zero.basic_expense_coverage_rate.is_none());
    assert!(est_zero.total_expense_coverage_rate.is_none());
}

#[test]
fn dual_tier_expense_coverage_reflects_basic_vs_with_personal_savings() {
    let conn = setup();
    let mut input = base_input();
    input.birth_year_month = "1980-01".to_string();
    input.category = ParticipantCategory::Male;
    input.retirement_age_override = Some(60);
    input.contributed_months = 180;
    input.personal_account_balance_cents = 13_900_000;
    input.current_contribution_base_cents = 1_000_000;
    input.local_avg_wage_cents = 1_000_000;
    input.wage_growth_rate = 0.0;
    input.base_growth_rate = 0.0;
    input.account_interest_rate = 0.0;
    input.inflation_rate = 0.0;
    input.pre_retirement_monthly_expense_cents = Some(1_000_000);
    input.personal_savings_enabled = true;
    input.personal_savings_manual_balance_cents = 70_000_000;
    input.personal_savings_monthly_contribution_cents = 0;
    input.personal_savings_pre_return_rate = 0.0;
    input.post_retirement_return_rate = 0.0;
    input.life_expectancy_age = 85;
    let as_of = NaiveDate::from_ymd_opt(2030, 1, 1).unwrap();

    let est = estimate_pension(&conn, &input, as_of).unwrap();
    assert_eq!(
        est.projected_pre_retirement_monthly_expense_nominal_cents,
        Some(1_000_000)
    );
    let basic_rate = est.basic_expense_coverage_rate.unwrap();
    let total_rate = est.total_expense_coverage_rate.unwrap();
    assert!((basic_rate - 0.419_065).abs() < 1e-4);
    assert_eq!(
        est.basic_expense_coverage_tier,
        Some(ExpenseCoverageTier::Tight)
    );
    assert!((total_rate - 0.652_398).abs() < 1e-4);
    assert_eq!(
        est.total_expense_coverage_tier,
        Some(ExpenseCoverageTier::Balanced)
    );

    input.personal_savings_manual_balance_cents = 120_000_000;
    let est_comfort = estimate_pension(&conn, &input, as_of).unwrap();
    assert!(est_comfort.total_expense_coverage_rate.unwrap() >= 0.70);
    assert_eq!(
        est_comfort.total_expense_coverage_tier,
        Some(ExpenseCoverageTier::Comfortable)
    );
}

#[test]
fn expense_base_computes_pv_surplus_gap_and_pmt_reserve_gap() {
    let conn = setup();
    let mut input = base_input();
    input.birth_year_month = "1980-01".to_string();
    input.category = ParticipantCategory::Male;
    input.retirement_age_override = Some(60);
    input.contributed_months = 180;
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

    input.pre_retirement_monthly_expense_cents = Some(300_000);
    let est_surplus = estimate_pension(&conn, &input, as_of).unwrap();
    assert!(est_surplus.monthly_surplus_pv_cents.unwrap() > 0);
    assert!(est_surplus.reserve_gap_pv_cents.is_none());
    assert!(est_surplus.reserve_gap_nominal_cents.is_none());

    let gap_per_month = 100_000;
    input.pre_retirement_monthly_expense_cents =
        Some(est_surplus.total_monthly_pv_cents + gap_per_month);
    let est_gap = estimate_pension(&conn, &input, as_of).unwrap();
    assert_eq!(est_gap.monthly_surplus_pv_cents, Some(-gap_per_month));
    assert_eq!(est_gap.reserve_gap_pv_cents, Some(gap_per_month * 300));
    assert_eq!(est_gap.reserve_gap_nominal_cents, Some(gap_per_month * 300));
}

fn seed_buy_holding(
    conn: &Connection,
    account_id: &str,
    instrument_id: &str,
    qty: f64,
    price_cents: i64,
) {
    use ledger_transaction::{TransactionInput, TransactionKind, create_transaction_internal};
    create_transaction_internal(
        conn,
        TransactionInput {
            merchant_name: None,
            policy_id: None,
            loan_id: None,
            kind: TransactionKind::Buy,
            amount_cents: 0,
            currency_code: "USD".into(),
            account_id: Some(account_id.into()),
            funding: Vec::new(),
            to_account_id: None,
            funding_account_id: None,
            category_id: None,
            merchant_id: None,
            refund_of_transaction_id: None,
            source_order_no: None,
            note: None,
            date: "2026-01-10".into(),
            instrument_id: Some(instrument_id.into()),
            quantity: Some(qty),
            price_cents: Some(price_cents),
            fee_cents: Some(0),
            to_instrument_id: None,
            to_quantity: None,
            out_amount_cents: None,
            in_amount_cents: None,
            idempotency_key: None,
            origin: None,
            fx_rate: None,
            purchases: Vec::new(),
        },
    )
    .unwrap();
}

#[test]
fn three_mutually_exclusive_sources_switch_cleanly_without_double_counting() {
    let conn = setup();
    seed_exchange_rate(&conn, "USD", "CNY", 7.0);
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.0, &["2026-01-05"]);
    seed_account(&conn, "acc-cash", "养老现金户", "cash", "CNY", 1_000_000);
    seed_account(&conn, "acc-inv", "美股账户", "investment", "USD", 500_000);
    seed_instrument(&conn, "inst-aapl", "AAPL", "Apple", "USD", "nasdaq");
    seed_buy_holding(&conn, "acc-inv", "inst-aapl", 10.0, 20_000);
    seed_market_price(&conn, "inst-aapl", 25_000, "USD");
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_id = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "养老目标".into(),
            target_amount_cents: 100_000_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["acc-cash".into(), "acc-inv".into()],
        },
    )
    .unwrap();

    let mut input = base_input();
    input.personal_savings_enabled = true;
    input.personal_savings_manual_balance_cents = 5_000_000;
    input.personal_savings_monthly_contribution_cents = 100_000;
    input.bound_goal_ids = vec![goal_id];

    input.personal_savings_source = PersonalSavingsSource::Manual;
    let manual_est = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    assert_eq!(manual_est.current_personal_savings_cents, 5_000_000);
    assert_eq!(
        manual_est.effective_personal_savings_monthly_contribution_cents,
        100_000
    );

    input.personal_savings_source = PersonalSavingsSource::Bound;
    let bound_est = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    let inv_est_expected = ledger_investment::query_investable_assets_cents(&conn).unwrap();
    assert_eq!(
        bound_est.current_personal_savings_cents,
        1_000_000 + inv_est_expected
    );

    input.personal_savings_source = PersonalSavingsSource::InvestableAssets;
    let inv_est = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    assert_eq!(inv_est.current_personal_savings_cents, inv_est_expected);
}

#[test]
fn bound_investment_account_skips_unpriced_holdings_and_reports_count() {
    let conn = setup();
    seed_exchange_rate(&conn, "USD", "CNY", 7.2);
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.2, &["2026-01-05"]);
    seed_account(&conn, "acc-inv", "美股券商", "investment", "USD", 200_000);
    seed_instrument(&conn, "inst-priced", "MSFT", "Microsoft", "USD", "nasdaq");
    seed_instrument(&conn, "inst-unpriced", "NVDA", "Nvidia", "USD", "nasdaq");
    seed_buy_holding(&conn, "acc-inv", "inst-priced", 2.0, 10_000);
    seed_buy_holding(&conn, "acc-inv", "inst-unpriced", 3.0, 10_000);
    seed_market_price(&conn, "inst-priced", 15_000, "USD");
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_id = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "投资目标".into(),
            target_amount_cents: 100_000_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["acc-inv".into()],
        },
    )
    .unwrap();

    let mut input = base_input();
    input.personal_savings_enabled = true;
    input.personal_savings_source = PersonalSavingsSource::Bound;
    input.bound_goal_ids = vec![goal_id];

    let est = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    let inv_cny = ledger_investment::query_investable_assets_cents(&conn).unwrap();
    assert_eq!(est.current_personal_savings_cents, inv_cny);
    assert_eq!(est.unpriced_holdings_count, 1);
}

#[test]
fn bound_missing_cny_exchange_rate_returns_coded_error() {
    let conn = setup();
    seed_account(&conn, "acc-usd", "美元户", "cash", "USD", 100_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_id = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "美元目标".into(),
            target_amount_cents: 100_000_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["acc-usd".into()],
        },
    )
    .unwrap();

    let mut input = base_input();
    input.personal_savings_enabled = true;
    input.personal_savings_source = PersonalSavingsSource::Bound;
    input.bound_goal_ids = vec![goal_id];

    let err = estimate_pension(&conn, &input, as_of_2026()).unwrap_err();
    assert!(err.is_code("fx.rate-missing"), "实际错误: {err:?}");
}

#[test]
fn bound_goal_sums_pace_with_override() {
    let conn = setup();
    seed_account(&conn, "goal-acc", "目标关联户", "cash", "CNY", 0);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_id = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "退休备用金".into(),
            target_amount_cents: 10_000_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["goal-acc".into()],
        },
    )
    .unwrap();
    ledger_savings_goal::update_savings_goal(
        &conn,
        &goal_id,
        &ledger_savings_goal::SavingsGoalUpdateInput {
            name: "退休备用金".into(),
            target_amount_cents: 10_000_000,
            deadline: None,
            planned_monthly_cents: Some(250_000),
            account_ids: vec!["goal-acc".into()],
        },
    )
    .unwrap();
    let goal_acc_id = "goal-acc";
    ledger_accounts::adjust_account_balance(
        &conn,
        goal_acc_id,
        &ledger_accounts::AccountBalanceAdjustInput {
            target_balance_cents: 1_200_000,
            date: "2026-01-01".into(),
            note: None,
        },
    )
    .unwrap();

    let mut good_input = base_input();
    good_input.personal_savings_enabled = true;
    good_input.personal_savings_source = PersonalSavingsSource::Bound;
    good_input.bound_goal_ids = vec![goal_id.clone()];
    let est_default = estimate_pension(&conn, &good_input, as_of_2026()).unwrap();
    assert_eq!(est_default.current_personal_savings_cents, 1_200_000);
    assert_eq!(
        est_default.derived_bound_monthly_contribution_cents,
        250_000
    );
    assert_eq!(
        est_default.effective_personal_savings_monthly_contribution_cents,
        250_000
    );

    good_input.monthly_contribution_override_cents = Some(400_000);
    let est_override = estimate_pension(&conn, &good_input, as_of_2026()).unwrap();
    assert_eq!(
        est_override.derived_bound_monthly_contribution_cents,
        250_000
    );
    assert_eq!(
        est_override.effective_personal_savings_monthly_contribution_cents,
        400_000
    );
}

#[test]
fn bound_archived_goal_released_account_counted_once_via_active_goal() {
    let conn = setup();
    seed_account(&conn, "card-x", "工资卡", "bank", "CNY", 0);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_a = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "旧目标A".into(),
            target_amount_cents: 5_000_000,
            deadline: None,
            planned_monthly_cents: Some(900_000),
            account_ids: vec!["card-x".into()],
        },
    )
    .unwrap();
    ledger_accounts::adjust_account_balance(
        &conn,
        "card-x",
        &ledger_accounts::AccountBalanceAdjustInput {
            target_balance_cents: 1_200_000,
            date: "2026-01-01".into(),
            note: None,
        },
    )
    .unwrap();
    ledger_savings_goal::archive_savings_goal(&conn, &goal_a).unwrap();
    let goal_b = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "新目标B".into(),
            target_amount_cents: 5_000_000,
            deadline: None,
            planned_monthly_cents: Some(100_000),
            account_ids: vec!["card-x".into()],
        },
    )
    .unwrap();

    let mut input = base_input();
    input.personal_savings_enabled = true;
    input.personal_savings_source = PersonalSavingsSource::Bound;
    input.bound_goal_ids = vec![goal_a.clone(), goal_b.clone()];
    let est = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    assert_eq!(est.current_personal_savings_cents, 1_200_000);
    assert_eq!(est.bound_goal_statuses.len(), 2);
    assert_eq!(est.bound_goal_statuses[0].state, BoundEntityState::Archived);
    assert_eq!(est.bound_goal_statuses[0].contribution_cny_cents, 0);
    assert_eq!(est.bound_goal_statuses[1].state, BoundEntityState::Active);
    assert_eq!(est.bound_goal_statuses[1].contribution_cny_cents, 1_200_000);
    assert_eq!(est.derived_bound_monthly_contribution_cents, 100_000);
}

#[test]
fn legacy_pension_command_replays_without_bound_accounts() {
    let conn = setup();
    let mut value = serde_json::to_value(base_input()).unwrap();
    value["action"] = serde_json::json!("upsert");
    value["bound_account_ids"] = serde_json::json!(["acc-legacy"]);
    value["bound_goal_ids"] = serde_json::json!(["goal-legacy"]);
    let command: PensionProfileCommand = serde_json::from_value(value).unwrap();
    replay_command(&conn, &command).unwrap();
    let profile = get_pension_profile(&conn).unwrap().unwrap();
    assert_eq!(profile.bound_goal_ids, vec!["goal-legacy".to_string()]);
    assert_eq!(
        profile.legacy_bound_account_ids,
        vec!["acc-legacy".to_string()],
        "回放历史 op 的非空 bound_account_ids 须置手动改绑提示标记"
    );
}

#[test]
fn v041_migration_preserves_legacy_bound_account_ids_as_reminder_marker() {
    let dir = ScratchDir::new("pension-v041-legacy-marker");
    let mut conn = ledger_infra::db::open_connection_unmounted(dir.path().join("main.db")).unwrap();
    conn.execute("ATTACH DATABASE ':memory:' AS sync", [])
        .unwrap();
    ledger_infra::db::migrations()
        .to_version(&mut conn, 39)
        .expect("停在 V040 形状");
    conn.execute("PRAGMA foreign_keys = OFF", []).unwrap();
    let legacy_json = serde_json::to_string(&vec!["acc-legacy"]).unwrap();
    conn.execute(
        "INSERT INTO pension_profile (id,birth_year_month,category,contributed_months,personal_account_balance_cents,current_contribution_base_cents,local_avg_wage_cents,bound_account_ids,device_id,created_at,updated_at) VALUES ('default','1990-06','male',120,1000000,1000000,1000000,?2, 'dev-1',?1,?1)",
        rusqlite::params![ledger_test_support::FIXED_NOW, legacy_json],
    )
    .unwrap();
    conn.execute("PRAGMA foreign_keys = OFF", []).unwrap();
    ledger_infra::db::migrations()
        .to_latest(&mut conn)
        .expect("迁移到最新应成功");
    let marker: String = conn
        .query_row(
            "SELECT legacy_bound_account_ids FROM pension_profile WHERE id='default'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        marker, "[\"acc-legacy\"]",
        "旧直绑清单原样转为手动改绑提示标记"
    );
    let cols: Vec<String> = {
        let mut stmt = conn.prepare("PRAGMA table_info(pension_profile)").unwrap();
        let rows = stmt.query_map([], |r| r.get::<_, String>(1)).unwrap();
        rows.map(|r| r.unwrap()).collect()
    };
    assert!(
        !cols.iter().any(|c| c == "bound_account_ids"),
        "旧直绑列已移除: {cols:?}"
    );
}

#[test]
fn bound_legacy_bound_account_ids_payload_is_not_summed() {
    let conn = setup();
    seed_account(&conn, "acc-cash", "现金户", "cash", "CNY", 500_000);
    seed_account(&conn, "goal-acc", "目标关联户", "cash", "CNY", 300_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_id = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "退休金".into(),
            target_amount_cents: 5_000_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["goal-acc".into()],
        },
    )
    .unwrap();
    let mut value = serde_json::to_value(base_input()).unwrap();
    value["personal_savings_enabled"] = serde_json::json!(true);
    value["personal_savings_source"] = serde_json::json!("bound");
    value["bound_account_ids"] = serde_json::json!(["acc-cash"]);
    value["bound_goal_ids"] = serde_json::json!([goal_id]);
    let input: PensionProfileInput = serde_json::from_value(value).unwrap();
    let est = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    assert_eq!(est.current_personal_savings_cents, 300_000);
}

#[test]
fn bound_archived_and_deleted_goals_contribute_zero_without_blocking() {
    let conn = setup();
    seed_account(&conn, "acc-arch", "已归档专户", "cash", "CNY", 500_000);
    seed_account(&conn, "acc-del", "已删专户", "cash", "CNY", 900_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    ledger_accounts::set_account_archived(&conn, "acc-arch", true).unwrap();
    conn.execute(
        "UPDATE accounts SET is_deleted = 1 WHERE id = 'acc-del'",
        [],
    )
    .unwrap();

    seed_account(&conn, "arch-goal-acc", "归档目标关联户", "cash", "CNY", 0);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_arch = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "已归档目标".into(),
            target_amount_cents: 2_000_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["arch-goal-acc".into()],
        },
    )
    .unwrap();
    let goal_arch_acc = "arch-goal-acc";
    ledger_accounts::adjust_account_balance(
        &conn,
        goal_arch_acc,
        &ledger_accounts::AccountBalanceAdjustInput {
            target_balance_cents: 300_000,
            date: "2026-01-01".into(),
            note: None,
        },
    )
    .unwrap();
    ledger_savings_goal::archive_savings_goal(&conn, &goal_arch).unwrap();

    seed_account(&conn, "del-goal-acc", "已删目标关联户", "cash", "CNY", 0);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_del = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "已删目标".into(),
            target_amount_cents: 1_000_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["del-goal-acc".into()],
        },
    )
    .unwrap();
    ledger_savings_goal::delete_savings_goal(&conn, &goal_del).unwrap();

    let mut input = base_input();
    input.personal_savings_enabled = true;
    input.personal_savings_source = PersonalSavingsSource::Bound;
    input.bound_goal_ids = vec![goal_arch.clone(), goal_del.clone()];

    let est = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    assert_eq!(est.current_personal_savings_cents, 0);
    assert_eq!(est.bound_goal_statuses.len(), 2);
    assert_eq!(est.bound_goal_statuses[0].state, BoundEntityState::Archived);
    assert_eq!(est.bound_goal_statuses[0].contribution_cny_cents, 0);
    assert_eq!(est.bound_goal_statuses[1].state, BoundEntityState::Deleted);
    assert_eq!(est.bound_goal_statuses[1].contribution_cny_cents, 0);
}

#[test]
fn read_snapshot_probe_keeps_cross_table_bound_estimate_consistent() {
    let dir = ScratchDir::new("pension-read-snapshot");
    let mut conn = open_file(dir.path());
    seed_exchange_rate(&conn, "USD", "CNY", 7.0);
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.0, &["2026-01-05"]);
    seed_account(&conn, "acc-snap", "美股账户", "investment", "USD", 100_000);
    seed_instrument(&conn, "inst-snap", "SPY", "SPY", "USD", "nyse");
    seed_buy_holding(&conn, "acc-snap", "inst-snap", 2.0, 10_000);
    seed_market_price(&conn, "inst-snap", 15_000, "USD");
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_id = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "快照目标".into(),
            target_amount_cents: 100_000_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["acc-snap".into()],
        },
    )
    .unwrap();

    let mut input = base_input();
    input.personal_savings_enabled = true;
    input.personal_savings_source = PersonalSavingsSource::Bound;
    input.bound_goal_ids = vec![goal_id];

    let before = estimate_pension(&conn, &input, as_of_2026()).unwrap();

    snapshot_probe::arm(
        &mut conn,
        dir.path(),
        "FROM v_holdings WHERE account_id",
        &["UPDATE exchange_rates SET rate = 14.0 WHERE base_code = 'USD' AND quote_code = 'CNY'"],
    );

    let after = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    let outcome = snapshot_probe::outcome();
    assert!(
        outcome != InjectionOutcome::NotFired,
        "探针未命中 v_holdings 查询，断言失去意义：{outcome:?}"
    );
    assert_eq!(
        before.current_personal_savings_cents, after.current_personal_savings_cents,
        "跨表只读聚合必须在同一读事务内完成，不能读到中途并发写入的新汇率"
    );
}

struct CashTx<'a> {
    kind: ledger_transaction::TransactionKind,
    amount_cents: i64,
    currency_code: &'a str,
    account_id: &'a str,
    category_id: Option<&'a str>,
    date: &'a str,
    refund_of_transaction_id: Option<String>,
}

fn seed_cash_tx(conn: &Connection, tx: CashTx<'_>) -> String {
    use ledger_transaction::{TransactionInput, create_transaction_internal};
    create_transaction_internal(
        conn,
        TransactionInput {
            merchant_name: None,
            policy_id: None,
            loan_id: None,
            kind: tx.kind,
            amount_cents: tx.amount_cents,
            currency_code: tx.currency_code.into(),
            account_id: Some(tx.account_id.into()),
            funding: Vec::new(),
            to_account_id: None,
            funding_account_id: None,
            category_id: tx.category_id.map(str::to_string),
            merchant_id: None,
            refund_of_transaction_id: tx.refund_of_transaction_id,
            source_order_no: None,
            note: None,
            date: tx.date.into(),
            instrument_id: None,
            quantity: None,
            price_cents: None,
            fee_cents: None,
            to_instrument_id: None,
            to_quantity: None,
            out_amount_cents: None,
            in_amount_cents: None,
            idempotency_key: None,
            origin: None,
            fx_rate: None,
            purchases: Vec::new(),
        },
    )
    .unwrap()
    .id
}

#[test]
fn snapshot_derives_trailing_12m_income_and_net_expense_averages() {
    use ledger_transaction::TransactionKind;

    let conn = setup();
    let empty_snap = get_pension_profile_snapshot_as_of(&conn, as_of_2026()).unwrap();
    assert_eq!(empty_snap.recent_monthly_income_reference_cents, 0);
    assert_eq!(empty_snap.recent_monthly_expense_reference_cents, 0);

    seed_account(&conn, "acc-main", "工资卡", "cash", "CNY", 0);
    let exp_cat: String = conn
        .query_row(
            "SELECT id FROM categories WHERE kind = 'expense' AND is_deleted = 0 LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let inc_cat: String = conn
        .query_row(
            "SELECT id FROM categories WHERE kind = 'income' AND is_deleted = 0 LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap();

    seed_cash_tx(
        &conn,
        CashTx {
            kind: TransactionKind::Income,
            amount_cents: 1_200_000,
            currency_code: "CNY",
            account_id: "acc-main",
            category_id: Some(&inc_cat),
            date: "2026-09-10",
            refund_of_transaction_id: None,
        },
    );
    seed_cash_tx(
        &conn,
        CashTx {
            kind: TransactionKind::Income,
            amount_cents: 1_800_000,
            currency_code: "CNY",
            account_id: "acc-main",
            category_id: Some(&inc_cat),
            date: "2026-10-10",
            refund_of_transaction_id: None,
        },
    );
    seed_cash_tx(
        &conn,
        CashTx {
            kind: TransactionKind::Income,
            amount_cents: 9_900_000,
            currency_code: "CNY",
            account_id: "acc-main",
            category_id: Some(&inc_cat),
            date: "2025-11-10",
            refund_of_transaction_id: None,
        },
    );
    let del_tx = seed_cash_tx(
        &conn,
        CashTx {
            kind: TransactionKind::Income,
            amount_cents: 5_000_000,
            currency_code: "CNY",
            account_id: "acc-main",
            category_id: Some(&inc_cat),
            date: "2026-11-10",
            refund_of_transaction_id: None,
        },
    );
    conn.execute(
        "UPDATE transactions SET is_deleted = 1 WHERE id = ?1",
        [&del_tx],
    )
    .unwrap();

    let exp_id = seed_cash_tx(
        &conn,
        CashTx {
            kind: TransactionKind::Expense,
            amount_cents: 600_000,
            currency_code: "CNY",
            account_id: "acc-main",
            category_id: Some(&exp_cat),
            date: "2026-10-12",
            refund_of_transaction_id: None,
        },
    );
    seed_cash_tx(
        &conn,
        CashTx {
            kind: TransactionKind::Refund,
            amount_cents: 100_000,
            currency_code: "CNY",
            account_id: "acc-main",
            category_id: Some(&exp_cat),
            date: "2026-10-15",
            refund_of_transaction_id: Some(exp_id),
        },
    );
    seed_cash_tx(
        &conn,
        CashTx {
            kind: TransactionKind::Expense,
            amount_cents: 700_000,
            currency_code: "CNY",
            account_id: "acc-main",
            category_id: Some(&exp_cat),
            date: "2026-11-05",
            refund_of_transaction_id: None,
        },
    );
    seed_cash_tx(
        &conn,
        CashTx {
            kind: TransactionKind::Expense,
            amount_cents: 900_000,
            currency_code: "CNY",
            account_id: "acc-main",
            category_id: Some(&exp_cat),
            date: "2025-11-18",
            refund_of_transaction_id: None,
        },
    );

    let snap = get_pension_profile_snapshot_as_of(&conn, as_of_2026()).unwrap();
    assert_eq!(snap.recent_monthly_income_reference_cents, 1_500_000);
    assert_eq!(snap.recent_monthly_expense_reference_cents, 700_000);
}

#[test]
fn snapshot_converts_non_cny_native_references_and_falls_back_to_zero_when_fx_missing() {
    use ledger_transaction::TransactionKind;

    let conn = setup();
    ledger_infra::settings::set(
        &conn,
        ledger_infra::settings::SettingKey::LedgerBaseCurrency,
        &"USD",
    )
    .unwrap();
    seed_account(&conn, "acc-usd", "USD Cash", "cash", "USD", 0);
    let inc_cat: String = conn
        .query_row(
            "SELECT id FROM categories WHERE kind = 'income' AND is_deleted = 0 LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    seed_cash_tx(
        &conn,
        CashTx {
            kind: TransactionKind::Income,
            amount_cents: 500_000,
            currency_code: "USD",
            account_id: "acc-usd",
            category_id: Some(&inc_cat),
            date: "2026-10-10",
            refund_of_transaction_id: None,
        },
    );

    let missing_fx_snap = get_pension_profile_snapshot_as_of(&conn, as_of_2026()).unwrap();
    assert_eq!(missing_fx_snap.recent_monthly_income_reference_cents, 0);

    seed_exchange_rate(&conn, "USD", "CNY", 7.0);
    let converted_snap = get_pension_profile_snapshot_as_of(&conn, as_of_2026()).unwrap();
    assert_eq!(
        converted_snap.recent_monthly_income_reference_cents,
        3_500_000
    );
}

#[test]
fn bound_estimate_ignores_unbound_goal_missing_fx_rate() {
    let conn = setup();
    seed_account(&conn, "acc-cny", "本位币户", "cash", "CNY", 300_000);
    seed_account(&conn, "acc-usd", "美元户", "cash", "USD", 100_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let bound_goal = ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "绑定目标".into(),
            target_amount_cents: 5_000_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["acc-cny".into()],
        },
    )
    .unwrap();
    ledger_savings_goal::create_savings_goal(
        &conn,
        &ledger_savings_goal::SavingsGoalInput {
            name: "未绑定美元目标".into(),
            target_amount_cents: 5_000_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["acc-usd".into()],
        },
    )
    .unwrap();

    let mut input = base_input();
    input.personal_savings_enabled = true;
    input.personal_savings_source = PersonalSavingsSource::Bound;
    input.bound_goal_ids = vec![bound_goal];
    let est = estimate_pension(&conn, &input, as_of_2026()).unwrap();
    assert_eq!(
        est.current_personal_savings_cents, 300_000,
        "未绑定目标缺汇率不得阻断养老测算"
    );
}

#[test]
fn participant_category_serde_matches_as_str_and_db_values() {
    for (variant, expected) in [
        (ParticipantCategory::Male, "male"),
        (ParticipantCategory::Female55, "female_55"),
        (ParticipantCategory::Female50, "female_50"),
    ] {
        assert_eq!(variant.as_str(), expected);
        assert_eq!(ParticipantCategory::parse(expected), Some(variant));
        let json = serde_json::to_string(&variant).unwrap();
        assert_eq!(json, format!("\"{expected}\""));
        let decoded: ParticipantCategory = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, variant);
    }
}

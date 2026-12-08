use ledger_pension::{ParticipantCategory, PensionProfileInput};
use tauri::Manager;
use tauri_app_lib::commands::pension::{
    estimate_pension, get_pension_profile, save_pension_profile,
};
use tauri_app_lib::test_support::ScratchDir;

type AppHandle = tauri::AppHandle<tauri::test::MockRuntime>;

fn app_with_db() -> (AppHandle, ScratchDir) {
    let app = tauri::test::mock_app();
    ledger_accounts::balance::install_balance_refresh_hook();
    tauri_app_lib::transaction_wiring::install_all();
    let dir = ScratchDir::new("pension-commands-it");
    app.manage(ledger_infra::db::open_db_in(&dir).expect("文件库应可建"));
    (app.handle().clone(), dir)
}

fn sample_input() -> PensionProfileInput {
    PensionProfileInput {
        birth_year_month: "1990-06".into(),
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
    }
}

#[tokio::test]
async fn get_pension_profile_returns_none_on_fresh_db() {
    let (app, _dir) = app_with_db();
    let profile = get_pension_profile(app.state())
        .await
        .expect("读取命令应成功");
    assert!(profile.is_none());
}

#[tokio::test]
async fn draft_estimate_does_not_write_database() {
    let (app, _dir) = app_with_db();
    let _ = estimate_pension(sample_input())
        .await
        .expect("草稿试算应成功");

    let after = get_pension_profile(app.state())
        .await
        .expect("读取命令应成功");
    assert!(after.is_none(), "草稿试算绝不可落库");
}

#[tokio::test]
async fn invalid_inputs_return_coded_errors_and_leave_db_untouched() {
    let (app, _dir) = app_with_db();

    let mut bad_wage = sample_input();
    bad_wage.local_avg_wage_cents = 0;
    let est_err = estimate_pension(bad_wage.clone())
        .await
        .expect_err("非法社平工资应被拒绝");
    assert!(
        est_err.is_code("pension.invalid-local-avg-wage"),
        "期望 pension.invalid-local-avg-wage，实际 {est_err:?}"
    );

    let mut bad_birth = sample_input();
    bad_birth.birth_year_month = "bad".into();
    let save_err = save_pension_profile(app.state(), app.clone(), bad_birth)
        .await
        .expect_err("非法出生年月应被拒绝");
    assert!(
        save_err.is_code("pension.invalid-birth-year-month"),
        "期望 pension.invalid-birth-year-month，实际 {save_err:?}"
    );

    let mut bad_life_exp = sample_input();
    bad_life_exp.life_expectancy_age = 35;
    let life_err = estimate_pension(bad_life_exp)
        .await
        .expect_err("非法预期寿命应被拒绝");
    assert!(
        life_err.is_code("pension.invalid-life-expectancy"),
        "期望 pension.invalid-life-expectancy，实际 {life_err:?}"
    );

    let mut bad_savings = sample_input();
    bad_savings.personal_savings_manual_balance_cents = -100;
    let savings_err = save_pension_profile(app.state(), app.clone(), bad_savings)
        .await
        .expect_err("负个人养老储蓄应被拒绝");
    assert!(
        savings_err.is_code("pension.invalid-personal-savings-balance"),
        "期望 pension.invalid-personal-savings-balance，实际 {savings_err:?}"
    );

    let after = get_pension_profile(app.state())
        .await
        .expect("读取命令应成功");
    assert!(after.is_none());
}

#[tokio::test]
async fn save_pension_profile_persists_and_updates_singleton() {
    let (app, _dir) = app_with_db();
    save_pension_profile(app.state(), app.clone(), sample_input())
        .await
        .expect("保存养老档案应成功");

    let fetched = get_pension_profile(app.state())
        .await
        .expect("读取命令应成功")
        .expect("保存后应可读");
    assert_eq!(fetched.birth_year_month, "1990-06");

    let mut next_input = sample_input();
    next_input.birth_year_month = "1989-12".into();
    next_input.personal_savings_enabled = true;
    next_input.personal_savings_manual_balance_cents = 50_000_000;
    next_input.personal_savings_monthly_contribution_cents = 200_000;
    next_input.personal_savings_pre_return_rate = 0.06;
    next_input.life_expectancy_age = 88;
    next_input.post_retirement_return_rate = 0.015;
    save_pension_profile(app.state(), app.clone(), next_input)
        .await
        .expect("更新养老档案应成功");

    let updated = get_pension_profile(app.state())
        .await
        .expect("读取命令应成功")
        .expect("更新后应可读");
    assert_eq!(updated.birth_year_month, "1989-12");
    assert!(updated.personal_savings_enabled);
    assert_eq!(updated.personal_savings_manual_balance_cents, 50_000_000);
    assert_eq!(updated.life_expectancy_age, 88);
}

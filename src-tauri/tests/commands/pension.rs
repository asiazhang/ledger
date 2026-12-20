use ledger_pension::{ParticipantCategory, PensionProfileInput, PersonalSavingsSource};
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
        bound_account_ids: Vec::new(),
        bound_goal_ids: Vec::new(),
        monthly_contribution_override_cents: None,
        pre_retirement_monthly_expense_cents: None,
    }
}

#[tokio::test]
async fn get_pension_profile_returns_none_on_fresh_db() {
    let (app, _dir) = app_with_db();
    let snap = get_pension_profile(app.state())
        .await
        .expect("读取命令应成功");
    assert!(snap.profile.is_none());
}

#[tokio::test]
async fn draft_estimate_does_not_write_database() {
    let (app, _dir) = app_with_db();
    let _ = estimate_pension(app.state(), sample_input())
        .await
        .expect("草稿试算应成功");

    let after = get_pension_profile(app.state())
        .await
        .expect("读取命令应成功");
    assert!(after.profile.is_none(), "草稿试算绝不可落库");
}

#[tokio::test]
async fn invalid_inputs_return_coded_errors_and_leave_db_untouched() {
    let (app, _dir) = app_with_db();

    let mut bad_wage = sample_input();
    bad_wage.local_avg_wage_cents = 0;
    let est_err = estimate_pension(app.state(), bad_wage.clone())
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

    let after = get_pension_profile(app.state())
        .await
        .expect("读取命令应成功");
    assert!(after.profile.is_none());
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
        .profile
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
    next_input.pre_retirement_monthly_expense_cents = Some(1_500_000);
    save_pension_profile(app.state(), app.clone(), next_input)
        .await
        .expect("更新养老档案应成功");

    let updated = get_pension_profile(app.state())
        .await
        .expect("读取命令应成功")
        .profile
        .expect("更新后应可读");
    assert_eq!(updated.birth_year_month, "1989-12");
    assert!(updated.personal_savings_enabled);
    assert_eq!(updated.personal_savings_manual_balance_cents, 50_000_000);
    assert_eq!(updated.life_expectancy_age, 88);
    assert_eq!(
        updated.pre_retirement_monthly_expense_cents,
        Some(1_500_000)
    );
}

#[tokio::test]
async fn bound_mode_persists_config_and_rejects_goal_dedicated_account() {
    let (app, _dir) = app_with_db();
    let acc_id = tauri_app_lib::commands::accounts::create_account(
        app.state(),
        app.clone(),
        ledger_accounts::AccountInput {
            name: "个人养老金专户".into(),
            kind: ledger_accounts::AccountType::Cash,
            currency_code: "CNY".into(),
            initial_balance_cents: Some(100_000),
            credit_limit_cents: None,
            statement_day: None,
            due_day: None,
        },
    )
    .await
    .expect("创建普通账户应成功");
    let goal_account_id = tauri_app_lib::commands::accounts::create_account(
        app.state(),
        app.clone(),
        ledger_accounts::AccountInput {
            name: "目标关联户".into(),
            kind: ledger_accounts::AccountType::Cash,
            currency_code: "CNY".into(),
            initial_balance_cents: Some(0),
            credit_limit_cents: None,
            statement_day: None,
            due_day: None,
        },
    )
    .await
    .expect("创建目标关联账户应成功");
    let goal_id = tauri_app_lib::commands::savings_goal::create_savings_goal(
        app.state(),
        app.clone(),
        ledger_savings_goal::SavingsGoalInput {
            name: "养老储备目标".into(),
            target_amount_cents: 500_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec![goal_account_id.clone()],
        },
    )
    .await
    .expect("创建储蓄目标应成功");

    let mut bad_input = sample_input();
    bad_input.personal_savings_enabled = true;
    bad_input.personal_savings_source = PersonalSavingsSource::Bound;
    bad_input.bound_account_ids = vec![goal_account_id];
    let err = save_pension_profile(app.state(), app.clone(), bad_input.clone())
        .await
        .expect_err("保存绑定目标专属账户应被拒绝");
    assert!(err.is_code("pension.goal-bound-account-excluded"));

    let est_err = estimate_pension(app.state(), bad_input)
        .await
        .expect_err("试算绑定目标专属账户应被拒绝");
    assert!(est_err.is_code("pension.goal-bound-account-excluded"));

    let mut good_input = sample_input();
    good_input.personal_savings_enabled = true;
    good_input.personal_savings_source = PersonalSavingsSource::Bound;
    good_input.bound_account_ids = vec![acc_id.clone()];
    good_input.bound_goal_ids = vec![goal_id.clone()];
    good_input.monthly_contribution_override_cents = Some(150_000);

    save_pension_profile(app.state(), app.clone(), good_input.clone())
        .await
        .expect("保存组合绑定配置应成功");
    let fetched = get_pension_profile(app.state())
        .await
        .expect("读取命令应成功")
        .profile
        .expect("应存在档案");
    assert_eq!(
        fetched.personal_savings_source,
        PersonalSavingsSource::Bound
    );
    assert_eq!(fetched.bound_account_ids, vec![acc_id]);
    assert_eq!(fetched.bound_goal_ids, vec![goal_id]);
    assert_eq!(fetched.monthly_contribution_override_cents, Some(150_000));

    let est = estimate_pension(app.state(), good_input)
        .await
        .expect("组合绑定估算应成功");
    assert_eq!(est.current_personal_savings_cents, 100_000);
    assert_eq!(
        est.effective_personal_savings_monthly_contribution_cents,
        150_000
    );
}

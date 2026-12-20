use cucumber::{then, when};

use ledger_pension::{
    ParticipantCategory, PensionEstimate, PensionProfile, PensionProfileInput,
    PersonalSavingsSource, estimate_pension, get_pension_profile, save_pension_profile,
};

use crate::world::LedgerWorld;

fn profile_to_input(profile: &PensionProfile) -> PensionProfileInput {
    PensionProfileInput {
        birth_year_month: profile.birth_year_month.clone(),
        category: profile.category,
        contributed_months: profile.contributed_months,
        personal_account_balance_cents: profile.personal_account_balance_cents,
        current_contribution_base_cents: profile.current_contribution_base_cents,
        local_avg_wage_cents: profile.local_avg_wage_cents,
        city_code: profile.city_code.clone(),
        employment_end_year_month: profile.employment_end_year_month.clone(),
        flexible_contribution_index: profile.flexible_contribution_index,
        retirement_age_override: profile.retirement_age_override,
        wage_growth_rate: profile.wage_growth_rate,
        base_growth_rate: profile.base_growth_rate,
        account_interest_rate: profile.account_interest_rate,
        historical_avg_index: profile.historical_avg_index,
        inflation_rate: profile.inflation_rate,
        life_expectancy_age: profile.life_expectancy_age,
        post_retirement_return_rate: profile.post_retirement_return_rate,
        personal_savings_enabled: profile.personal_savings_enabled,
        personal_savings_source: profile.personal_savings_source,
        personal_savings_manual_balance_cents: profile.personal_savings_manual_balance_cents,
        personal_savings_monthly_contribution_cents: profile
            .personal_savings_monthly_contribution_cents,
        personal_savings_pre_return_rate: profile.personal_savings_pre_return_rate,
        bound_goal_ids: profile.bound_goal_ids.clone(),
        legacy_bound_account_ids: profile.legacy_bound_account_ids.clone(),
        monthly_contribution_override_cents: profile.monthly_contribution_override_cents,
        pre_retirement_monthly_expense_cents: profile.pre_retirement_monthly_expense_cents,
    }
}

fn last_estimate(world: &LedgerWorld) -> &PensionEstimate {
    world
        .report
        .last_pension_estimate
        .as_ref()
        .expect("应先测算养老档案")
}

fn prev_estimate(world: &LedgerWorld) -> &PensionEstimate {
    world
        .report
        .previous_pension_estimate
        .as_ref()
        .expect("应先有上一次养老测算结果")
}

fn assert_monthly_payout_increased(cur: &PensionEstimate, prev: &PensionEstimate) {
    assert!(
        cur.personal_savings_monthly_nominal_cents > prev.personal_savings_monthly_nominal_cents,
        "个人养老储蓄月领应较上次上升：{} vs {}",
        cur.personal_savings_monthly_nominal_cents,
        prev.personal_savings_monthly_nominal_cents
    );
    assert!(
        cur.total_monthly_nominal_cents > prev.total_monthly_nominal_cents,
        "退休后预估总月领名义额应较上次上升：{} vs {}",
        cur.total_monthly_nominal_cents,
        prev.total_monthly_nominal_cents
    );
    assert_eq!(
        cur.basic_pension_nominal_cents, prev.basic_pension_nominal_cents,
        "基本养老金应与账本资产变动隔离"
    );
}

#[when(expr = "保存绑定投资账户 {string} 与储蓄目标 {string} 的养老档案")]
fn save_bound_pension_profile(world: &mut LedgerWorld, account_name: String, goal_name: String) {
    let account_id = world.account_id(&account_name);
    let goal_id = world.goal_id(&goal_name);
    world_write!(world, |conn| {
        let progress = ledger_savings_goal::list_savings_goal_progress(
            conn,
            chrono::Local::now().date_naive(),
        )?
        .into_iter()
        .find(|p| p.goal.id == goal_id)
        .expect("储蓄目标应存在");
        let mut account_ids = progress.goal.account_ids.clone();
        if !account_ids.contains(&account_id) {
            account_ids.push(account_id.clone());
        }
        ledger_savings_goal::update_savings_goal(
            conn,
            &goal_id,
            &ledger_savings_goal::SavingsGoalUpdateInput {
                name: progress.goal.name.clone(),
                target_amount_cents: progress.goal.target_amount_cents,
                deadline: progress.goal.deadline.clone(),
                planned_monthly_cents: progress.goal.planned_monthly_cents,
                account_ids,
            },
        )
    })
    .expect("关联投资账户到储蓄目标失败");
    save_bound_pension_profile_with_goals(world, vec![goal_id]);
}

#[when(expr = "保存仅绑定储蓄目标 {string} 与 {string} 的养老档案")]
fn save_pension_profile_with_two_goals(
    world: &mut LedgerWorld,
    first_goal_name: String,
    second_goal_name: String,
) {
    let goal_ids = vec![
        world.goal_id(&first_goal_name),
        world.goal_id(&second_goal_name),
    ];
    save_bound_pension_profile_with_goals(world, goal_ids);
}

fn save_bound_pension_profile_with_goals(world: &mut LedgerWorld, bound_goal_ids: Vec<String>) {
    let input = PensionProfileInput {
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
        personal_savings_enabled: true,
        personal_savings_source: PersonalSavingsSource::Bound,
        personal_savings_manual_balance_cents: 0,
        personal_savings_monthly_contribution_cents: 0,
        personal_savings_pre_return_rate: 0.05,
        bound_goal_ids,
        legacy_bound_account_ids: Vec::new(),
        monthly_contribution_override_cents: None,
        pre_retirement_monthly_expense_cents: Some(1_500_000),
    };
    world_write!(world, |conn| save_pension_profile(conn, &input)).expect("保存养老档案失败");
}

#[when(expr = "按基准日 {string} 测算已保存养老档案")]
fn estimate_saved_pension_profile(world: &mut LedgerWorld, date: String) {
    let as_of =
        chrono::NaiveDate::parse_from_str(&date, "%Y-%m-%d").expect("基准日格式应为 YYYY-MM-DD");
    let profile = get_pension_profile(&world_conn!(world))
        .expect("读取养老档案失败")
        .expect("应已保存养老档案");
    let est = estimate_pension(&world_conn!(world), &profile_to_input(&profile), as_of)
        .expect("测算养老档案失败");
    world.report.previous_pension_estimate = world.report.last_pension_estimate.take();
    world.report.last_pension_estimate = Some(est);
}

#[then(expr = "当前个人养老储蓄应为 {int}")]
fn assert_current_personal_savings(world: &mut LedgerWorld, expected: i64) {
    assert_eq!(
        last_estimate(world).current_personal_savings_cents,
        expected,
        "当前个人养老储蓄折算 CNY 不符"
    );
}

#[then(expr = "绑定目标推导月存应为 {int}")]
fn assert_derived_bound_monthly(world: &mut LedgerWorld, expected: i64) {
    let est = last_estimate(world);
    assert_eq!(
        est.derived_bound_monthly_contribution_cents, expected,
        "绑定目标推导月存不符"
    );
    assert_eq!(
        est.effective_personal_savings_monthly_contribution_cents, expected,
        "生效个人养老储蓄月存不符"
    );
}

#[then(expr = "绑定目标 {string} 状态应为 {word} 贡献 {int}")]
fn assert_bound_goal_status(
    world: &mut LedgerWorld,
    goal_name: String,
    state_word: String,
    expected_contribution: i64,
) {
    let expected_state = match state_word.as_str() {
        "进行中" => ledger_pension::BoundEntityState::Active,
        "已归档" => ledger_pension::BoundEntityState::Archived,
        "已删除" => ledger_pension::BoundEntityState::Deleted,
        other => panic!("绑定目标状态仅支持 进行中/已归档/已删除，实际 '{other}'"),
    };
    let status = last_estimate(world)
        .bound_goal_statuses
        .iter()
        .find(|s| s.name == goal_name)
        .unwrap_or_else(|| panic!("养老估算应含绑定目标 '{goal_name}' 的状态行"));
    assert_eq!(
        status.state, expected_state,
        "绑定目标 '{goal_name}' 状态不符"
    );
    assert_eq!(
        status.contribution_cny_cents, expected_contribution,
        "绑定目标 '{goal_name}' 贡献不符"
    );
}

#[then(expr = "退休后预估月领应大于基本养老金")]
fn assert_total_exceeds_basic(world: &mut LedgerWorld) {
    let est = last_estimate(world);
    assert!(est.basic_pension_nominal_cents > 0, "基本养老金应大于 0");
    assert!(
        est.personal_savings_monthly_nominal_cents > 0,
        "个人养老储蓄月领应大于 0"
    );
    assert!(
        est.total_monthly_nominal_cents > est.basic_pension_nominal_cents,
        "总月领应大于基本养老金"
    );
}

#[then(expr = "个人养老储蓄与退休后预估月领均应较上次测算上升")]
fn assert_savings_and_payout_increased(world: &mut LedgerWorld) {
    let cur = last_estimate(world);
    let prev = prev_estimate(world);
    assert!(
        cur.current_personal_savings_cents > prev.current_personal_savings_cents,
        "个人养老储蓄应较上次上升：{} vs {}",
        cur.current_personal_savings_cents,
        prev.current_personal_savings_cents
    );
    assert!(
        cur.total_monthly_pv_cents > prev.total_monthly_pv_cents,
        "退休后预估总月领现值应较上次上升：{} vs {}",
        cur.total_monthly_pv_cents,
        prev.total_monthly_pv_cents
    );
    assert_monthly_payout_increased(cur, prev);
}

#[then(expr = "退休后预估月领应较上次测算上升")]
fn assert_payout_increased(world: &mut LedgerWorld) {
    let cur = last_estimate(world);
    let prev = prev_estimate(world);
    assert!(
        cur.projected_personal_savings_cents > prev.projected_personal_savings_cents,
        "退休时个人养老储蓄应较上次上升：{} vs {}",
        cur.projected_personal_savings_cents,
        prev.projected_personal_savings_cents
    );
    assert_monthly_payout_increased(cur, prev);
}

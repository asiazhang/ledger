use chrono::NaiveDate;
use ledger_backup::{BackupKind, backup_db_to, expected_schema_version, restore_db_from};
use ledger_infra::db::{self, open_connection};
use ledger_pension::{
    ParticipantCategory, PensionProfileInput, PersonalSavingsSource, estimate_pension,
    get_pension_profile, save_pension_profile,
};
use ledger_savings_goal::{SavingsGoalInput, create_savings_goal};
use tauri_app_lib::test_support::{self, ScratchDir, ScratchFile, seed_account};

use super::super::{DomainCommand, OpOutcome, ingest_ops, parked_ops, read_ops};
use super::common::{seed_device, wire_in, wire_out};

fn sample_profile_input() -> PensionProfileInput {
    PensionProfileInput {
        birth_year_month: "1990-05".into(),
        category: ParticipantCategory::Male,
        contributed_months: 126,
        personal_account_balance_cents: 8_500_000,
        current_contribution_base_cents: 1_500_000,
        local_avg_wage_cents: 1_100_000,
        employment_end_year_month: None,
        flexible_contribution_index: None,
        retirement_age_override: Some(62),
        wage_growth_rate: 0.045,
        base_growth_rate: 0.04,
        account_interest_rate: 0.032,
        historical_avg_index: Some(1.2),
        inflation_rate: 0.025,
        life_expectancy_age: 86,
        post_retirement_return_rate: 0.022,
        personal_savings_enabled: true,
        personal_savings_source: PersonalSavingsSource::Manual,
        personal_savings_manual_balance_cents: 20_000_000,
        personal_savings_monthly_contribution_cents: 300_000,
        personal_savings_pre_return_rate: 0.055,
        bound_account_ids: Vec::new(),
        bound_goal_ids: Vec::new(),
        monthly_contribution_override_cents: Some(250_000),
        pre_retirement_monthly_income_cents: Some(2_800_000),
        target_monthly_expense_cents: Some(1_800_000),
    }
}

fn pension_ops(conn: &rusqlite::Connection) -> Vec<super::super::SyncOp> {
    read_ops(conn)
        .unwrap()
        .into_iter()
        .filter(|op| op.command.subject().0 == "pension_profile")
        .collect()
}

fn assert_profile_matches_input(
    profile: &ledger_pension::PensionProfile,
    input: &PensionProfileInput,
) {
    assert_eq!(profile.birth_year_month, input.birth_year_month);
    assert_eq!(profile.category, input.category);
    assert_eq!(profile.contributed_months, input.contributed_months);
    assert_eq!(
        profile.personal_account_balance_cents,
        input.personal_account_balance_cents
    );
    assert_eq!(
        profile.current_contribution_base_cents,
        input.current_contribution_base_cents
    );
    assert_eq!(profile.local_avg_wage_cents, input.local_avg_wage_cents);
    assert_eq!(
        profile.employment_end_year_month,
        input.employment_end_year_month
    );
    assert_eq!(
        profile.flexible_contribution_index,
        input.flexible_contribution_index
    );
    assert_eq!(
        profile.retirement_age_override,
        input.retirement_age_override
    );
    assert!((profile.wage_growth_rate - input.wage_growth_rate).abs() < 1e-9);
    assert!((profile.base_growth_rate - input.base_growth_rate).abs() < 1e-9);
    assert!((profile.account_interest_rate - input.account_interest_rate).abs() < 1e-9);
    assert_eq!(profile.historical_avg_index, input.historical_avg_index);
    assert!((profile.inflation_rate - input.inflation_rate).abs() < 1e-9);
    assert_eq!(profile.life_expectancy_age, input.life_expectancy_age);
    assert!((profile.post_retirement_return_rate - input.post_retirement_return_rate).abs() < 1e-9);
    assert_eq!(
        profile.personal_savings_enabled,
        input.personal_savings_enabled
    );
    assert_eq!(
        profile.personal_savings_source,
        input.personal_savings_source
    );
    assert_eq!(
        profile.personal_savings_manual_balance_cents,
        input.personal_savings_manual_balance_cents
    );
    assert_eq!(
        profile.personal_savings_monthly_contribution_cents,
        input.personal_savings_monthly_contribution_cents
    );
    assert!(
        (profile.personal_savings_pre_return_rate - input.personal_savings_pre_return_rate).abs()
            < 1e-9
    );
    assert_eq!(profile.bound_account_ids, input.bound_account_ids);
    assert_eq!(profile.bound_goal_ids, input.bound_goal_ids);
    assert_eq!(
        profile.monthly_contribution_override_cents,
        input.monthly_contribution_override_cents
    );
    assert_eq!(
        profile.pre_retirement_monthly_income_cents,
        input.pre_retirement_monthly_income_cents
    );
    assert_eq!(
        profile.target_monthly_expense_cents,
        input.target_monthly_expense_cents
    );
}

#[test]
fn save_pension_profile_emits_op_and_replays_deterministically_without_emitting_ops() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");
    seed_account(&conn_a, "acc-retire", "养老券商", "investment", "CNY", 0);
    let goal_id = create_savings_goal(
        &conn_a,
        &SavingsGoalInput {
            name: "养老专户".into(),
            target_amount_cents: 50_000_000,
            deadline: None,
        },
    )
    .unwrap();

    let mut input = sample_profile_input();
    input.personal_savings_source = PersonalSavingsSource::Bound;
    input.bound_account_ids = vec!["acc-retire".into()];
    input.bound_goal_ids = vec![goal_id];

    save_pension_profile(&conn_a, &input).unwrap();

    let ops_a = pension_ops(&conn_a);
    assert_eq!(
        ops_a.len(),
        1,
        "save_pension_profile 写库后应在同一事务内追加单条本地 op（删除 record_local 接线即变红）"
    );
    assert_eq!(
        ops_a[0].command.subject(),
        (
            "pension_profile",
            Some(std::borrow::Cow::Borrowed("default"))
        )
    );
    assert!(matches!(
        &ops_a[0].command,
        DomainCommand::PensionProfile(ledger_pension::PensionProfileCommand::Upsert { .. })
    ));

    let wire = wire_out(&conn_a);
    let reports = wire_in(&conn_b, &wire);
    assert!(
        reports.iter().all(|r| r.outcome == OpOutcome::Applied),
        "对端应成功重放全部 op：{reports:?}"
    );

    let local_ops_on_b: Vec<_> = pension_ops(&conn_b)
        .into_iter()
        .filter(|op| op.device_id == "dev-b")
        .collect();
    assert!(local_ops_on_b.is_empty(), "重放端不应再次产出本地 op");

    let replayed = get_pension_profile(&conn_b)
        .unwrap()
        .expect("重放后应可读到养老档案");
    assert_profile_matches_input(&replayed, &input);

    let repeat_reports = wire_in(&conn_b, &wire);
    assert!(
        repeat_reports
            .iter()
            .all(|r| r.outcome == OpOutcome::Skipped),
        "重复投递同一 wire 应幂等跳过：{repeat_reports:?}"
    );
}

#[test]
fn concurrent_pension_profile_edits_converge_via_total_order_lww() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");

    let mut input_a = sample_profile_input();
    input_a.birth_year_month = "1985-03".into();
    input_a.target_monthly_expense_cents = Some(1_200_000);
    input_a.personal_savings_source = PersonalSavingsSource::InvestableAssets;

    let mut input_b = sample_profile_input();
    input_b.birth_year_month = "1992-08".into();
    input_b.target_monthly_expense_cents = Some(2_000_000);
    input_b.personal_savings_source = PersonalSavingsSource::Manual;

    save_pension_profile(&conn_a, &input_a).unwrap();
    save_pension_profile(&conn_b, &input_b).unwrap();

    let reports_b = wire_in(&conn_b, &wire_out(&conn_a));
    let reports_a = wire_in(&conn_a, &wire_out(&conn_b));

    assert!(
        reports_b.iter().any(|r| r.outcome == OpOutcome::Superseded),
        "A 的修改在 B 端应为 LWW 输者：{reports_b:?}"
    );
    assert!(
        reports_a.iter().any(|r| r.outcome == OpOutcome::Applied),
        "B 的修改在 A 端应为序末者执行：{reports_a:?}"
    );

    let profile_a = get_pension_profile(&conn_a).unwrap().unwrap();
    let profile_b = get_pension_profile(&conn_b).unwrap().unwrap();
    assert_profile_matches_input(&profile_a, &input_b);
    assert_profile_matches_input(&profile_b, &input_b);

    let mut input_a2 = input_a.clone();
    input_a2.target_monthly_expense_cents = Some(2_500_000);
    save_pension_profile(&conn_a, &input_a2).unwrap();

    let reports_b2 = wire_in(&conn_b, &wire_out(&conn_a));
    assert!(
        reports_b2.iter().any(|r| r.outcome == OpOutcome::Applied),
        "更高逻辑时钟的修改应胜出并覆盖对端：{reports_b2:?}"
    );
    let final_a = get_pension_profile(&conn_a).unwrap().unwrap();
    let final_b = get_pension_profile(&conn_b).unwrap().unwrap();
    assert_profile_matches_input(&final_a, &input_a2);
    assert_profile_matches_input(&final_b, &input_a2);
}

#[test]
fn unknown_pension_variant_and_schema_ahead_park_cleanly() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");

    let input = sample_profile_input();
    save_pension_profile(&conn_a, &input).unwrap();
    let mut op = read_ops(&conn_a).unwrap().remove(0);
    op.schema_version += 1;
    let ahead_raw = serde_json::to_string(&op).unwrap();

    let unknown_variant = r#"{"op_id":"op-pension-future","device_id":"dev-x","clock":9,"schema_version":20,"command":{"entity":"pension_profile","payload":{"action":"future_patch","extra":true}}}"#;

    let reports = ingest_ops(&conn_b, &[ahead_raw, unknown_variant.into()]).unwrap();
    assert!(matches!(
        &reports[0].outcome,
        OpOutcome::Parked { code, .. } if code == "sync-engine.schema-ahead"
    ));
    assert!(matches!(
        &reports[1].outcome,
        OpOutcome::Parked { code, .. } if code == "sync-engine.op-undecodable"
    ));
    assert_eq!(parked_ops(&conn_b).unwrap().len(), 2);
    assert!(get_pension_profile(&conn_b).unwrap().is_none());
}

#[test]
fn pension_profile_survives_backup_and_restore() {
    let conn = test_support::open();
    seed_device(&conn, "dev-a");
    let input = sample_profile_input();
    save_pension_profile(&conn, &input).unwrap();

    let backup_file = ScratchFile::new(
        "pension-backup",
        format!("ledger-pension-backup-{}.zip", db::new_uuid()),
    );
    backup_db_to(&conn, backup_file.path(), "0.11.3", BackupKind::Manual).unwrap();

    let target_db = ScratchFile::new(
        "pension-restore-target",
        format!("ledger-pension-restore-{}.db", db::new_uuid()),
    );
    let safety_dir = ScratchDir::new("pension-restore-safety");
    let expected = expected_schema_version().unwrap();
    restore_db_from(
        backup_file.path(),
        target_db.path(),
        safety_dir.path(),
        expected,
        None,
    )
    .unwrap();

    let restored_conn = open_connection(target_db.path()).unwrap();
    let restored = get_pension_profile(&restored_conn)
        .unwrap()
        .expect("恢复后养老档案应完整保留");
    assert_profile_matches_input(&restored, &input);
}

#[test]
fn estimate_pension_draft_never_emits_sync_ops() {
    let conn = test_support::open();
    seed_device(&conn, "dev-a");
    let input = sample_profile_input();
    let as_of = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();

    for _ in 0..5 {
        estimate_pension(&conn, &input, as_of).unwrap();
    }

    assert!(
        read_ops(&conn).unwrap().is_empty(),
        "纯只读草稿试算 estimate_pension 绝不能产出任何本地 sync_ops"
    );
    assert!(get_pension_profile(&conn).unwrap().is_none());
}

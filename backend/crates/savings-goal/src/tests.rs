use chrono::NaiveDate;
use rusqlite::Connection;

use super::model::{
    SavingsGoalInput, SavingsGoalPaceSource, SavingsGoalStatus, SavingsGoalUpdateInput,
};
use super::{create_savings_goal, list_savings_goal_progress, update_savings_goal};
use ledger_transaction::{TransactionInput, TransactionKind};

fn setup() -> Connection {
    ledger_currencies::install_base_currency_hook();
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_investment::install_transaction_hooks();
    ledger_test_support::open_bare()
}

fn open_file(db_dir: &std::path::Path) -> Connection {
    ledger_currencies::install_base_currency_hook();
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_investment::install_transaction_hooks();
    ledger_test_support::open_file_bare(db_dir)
}

fn today() -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, 9, 23).unwrap()
}

fn create_transfer_plan(
    conn: &Connection,
    from: &str,
    to: &str,
    amount_cents: i64,
    recurrence_type: &str,
    recurrence_interval: i64,
) -> String {
    ledger_scheduled::create_plan(
        conn,
        ledger_scheduled::CreateScheduledInput {
            kind: ledger_scheduled::ScheduledKind::ScheduledTransfer,
            account_id: from.into(),
            category_id: None,
            amount_cents,
            currency_code: "CNY".into(),
            recurrence_type: recurrence_type.parse().unwrap(),
            recurrence_interval,
            recurrence_day: None,
            start_date: "2026-09-01".into(),
            note: None,
            merchant_id: None,
            policy_id: None,
            total_amount_cents: None,
            total_interest_cents: None,
            total_occurrences: None,
            to_account_id: Some(to.into()),
        },
    )
    .unwrap()
}

fn goal_input(name: &str, target_amount_cents: i64, deadline: Option<&str>) -> SavingsGoalInput {
    SavingsGoalInput {
        name: name.to_string(),
        target_amount_cents,
        deadline: deadline.map(str::to_string),
        planned_monthly_cents: None,
        account_ids: Vec::new(),
    }
}
fn update_input(
    name: &str,
    target_amount_cents: i64,
    deadline: Option<&str>,
    planned_monthly_cents: Option<i64>,
) -> SavingsGoalUpdateInput {
    SavingsGoalUpdateInput {
        name: name.to_string(),
        target_amount_cents,
        deadline: deadline.map(str::to_string),
        planned_monthly_cents,
        account_ids: Vec::new(),
    }
}
fn linked_goal_input(
    name: &str,
    target_amount_cents: i64,
    deadline: Option<&str>,
) -> SavingsGoalInput {
    SavingsGoalInput {
        account_ids: vec!["gacc".to_string()],
        ..goal_input(name, target_amount_cents, deadline)
    }
}
fn linked_update_input(
    name: &str,
    target_amount_cents: i64,
    deadline: Option<&str>,
    planned_monthly_cents: Option<i64>,
) -> SavingsGoalUpdateInput {
    SavingsGoalUpdateInput {
        account_ids: vec!["gacc".to_string()],
        ..update_input(name, target_amount_cents, deadline, planned_monthly_cents)
    }
}
fn seed_gacc(conn: &Connection) {
    ledger_test_support::seed_account(conn, "gacc", "目标户", "bank", "CNY", 0);
    ledger_accounts::balance::refresh_all_account_balances(conn).unwrap();
}

fn only_progress(conn: &Connection) -> SavingsGoalProgressRow {
    let rows = list_savings_goal_progress(conn, today()).expect("进度读取应成功");
    assert_eq!(rows.len(), 1, "夹具应只有一个目标");
    rows.into_iter().next().unwrap()
}

type SavingsGoalProgressRow = super::model::SavingsGoalProgress;

fn count(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |r| r.get(0)).unwrap()
}

fn transfer(conn: &Connection, from: &str, to: &str, amount_cents: i64) {
    ledger_transaction::create(
        conn,
        TransactionInput {
            funding: Vec::new(),
            kind: TransactionKind::Transfer,
            amount_cents,
            currency_code: "CNY".into(),
            account_id: Some(from.into()),
            to_account_id: Some(to.into()),
            funding_account_id: None,
            category_id: None,
            merchant_id: None,
            merchant_name: None,
            policy_id: None,
            loan_id: None,
            refund_of_transaction_id: None,
            source_order_no: None,
            note: None,
            date: "2026-07-01".into(),
            instrument_id: None,
            quantity: None,
            price_cents: None,
            fee_cents: None,
            to_instrument_id: None,
            to_quantity: None,
            out_amount_cents: None,
            in_amount_cents: None,
            origin: None,
            fx_rate: None,
            idempotency_key: None,
            purchases: Vec::new(),
        },
    )
    .expect("转账应成功");
}

fn spend(conn: &Connection, account_id: &str, amount_cents: i64) {
    ledger_transaction::create(
        conn,
        TransactionInput {
            funding: Vec::new(),
            kind: TransactionKind::Expense,
            amount_cents,
            currency_code: "CNY".into(),
            account_id: Some(account_id.into()),
            to_account_id: None,
            funding_account_id: None,
            category_id: None,
            merchant_id: None,
            merchant_name: None,
            policy_id: None,
            loan_id: None,
            refund_of_transaction_id: None,
            source_order_no: None,
            note: None,
            date: "2026-07-02".into(),
            instrument_id: None,
            quantity: None,
            price_cents: None,
            fee_cents: None,
            to_instrument_id: None,
            to_quantity: None,
            out_amount_cents: None,
            in_amount_cents: None,
            origin: None,
            fx_rate: None,
            idempotency_key: None,
            purchases: Vec::new(),
        },
    )
    .expect("支出应成功");
}

#[test]
fn create_goal_builds_bound_other_account() {
    let conn = setup();
    let accounts_before = count(&conn, "SELECT COUNT(*) FROM accounts");
    let goal_id = create_savings_goal(&conn, &goal_input("买车基金", 500_000, Some("2027-06-30")))
        .expect("创建目标应成功");
    assert_eq!(
        count(&conn, "SELECT COUNT(*) FROM accounts"),
        accounts_before,
        "创建不再新建账户"
    );

    let row = only_progress(&conn);
    assert_eq!(row.goal.id, goal_id);
    assert_eq!(row.goal.name, "买车基金");
    assert_eq!(row.goal.target_amount_cents, 500_000);
    assert_eq!(row.goal.deadline.as_deref(), Some("2027-06-30"));
    assert_eq!(row.goal.status, SavingsGoalStatus::Active);
    assert!(row.goal.account_ids.is_empty(), "无账户空目标");
    assert_eq!(row.currency_code, "CNY", "币种 = 账本本位币");

    create_savings_goal(&conn, &goal_input("教育金", 100_000, None)).expect("第二个目标创建应成功");
    let rows = list_savings_goal_progress(&conn, today()).expect("进度读取应成功");
    assert_eq!(rows.len(), 2);
}

#[test]
fn edit_goal_renames_bound_account() {
    let conn = setup();
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 500_000, None))
        .expect("创建目标应成功");
    let before = only_progress(&conn);

    update_savings_goal(
        &conn,
        &before.goal.id.clone(),
        &linked_update_input("换车基金", 500_000, None, None),
    )
    .expect("编辑目标应成功");

    let row = only_progress(&conn);
    assert_eq!(row.goal.name, "换车基金");
    assert_eq!(
        row.goal.account_ids,
        vec!["gacc".to_string()],
        "改名不改绑定"
    );
    let accounts = ledger_accounts::list_accounts(&conn).expect("账户域读命令应成功");
    let bound = accounts
        .iter()
        .find(|a| a.id == "gacc")
        .expect("账户应可读");
    assert_eq!(bound.name, "目标户", "改名不联动账户名");

    update_savings_goal(
        &conn,
        &row.goal.id.clone(),
        &linked_update_input("换车基金", 600_000, None, None),
    )
    .expect("名称未变的编辑应成功");
    assert_eq!(only_progress(&conn).goal.target_amount_cents, 600_000);
}

#[test]
fn edit_goal_amount_and_deadline_reflect_in_progress() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 2_000_000);
    seed_gacc(&conn);
    create_savings_goal(
        &conn,
        &linked_goal_input("买车基金", 500_000, Some("2027-06-30")),
    )
    .expect("创建目标应成功");
    let goal_id = only_progress(&conn).goal.id;
    let account_id = "gacc".to_string();
    transfer(&conn, "src", &account_id, 300_000);

    let row = only_progress(&conn);
    assert!(!row.achieved, "已存 300000 < 目标 500000 未达成");

    update_savings_goal(
        &conn,
        &goal_id,
        &linked_update_input("买车基金", 200_000, Some("2027-06-30"), None),
    )
    .expect("改小目标额应成功");
    let row = only_progress(&conn);
    assert_eq!(row.goal.target_amount_cents, 200_000);
    assert!(row.achieved, "改小目标额后立即呈现达成态");
    assert_eq!(row.remaining_cents, -100_000, "还差为带符号差值");

    update_savings_goal(
        &conn,
        &goal_id,
        &linked_update_input("买车基金", 200_000, None, None),
    )
    .expect("清除截止日应成功");
    let row = only_progress(&conn);
    assert_eq!(row.goal.deadline, None, "截止日可清空");
    assert!(row.achieved);

    update_savings_goal(
        &conn,
        &goal_id,
        &linked_update_input("买车基金", 200_000, Some("2028-12-31"), None),
    )
    .expect("回设截止日应成功");
    assert_eq!(
        only_progress(&conn).goal.deadline.as_deref(),
        Some("2028-12-31")
    );

    update_savings_goal(
        &conn,
        &goal_id,
        &linked_update_input("买车基金", 600_000, Some("2028-12-31"), None),
    )
    .expect("调大目标额应成功");
    let row = only_progress(&conn);
    assert!(!row.achieved);
    assert_eq!(row.remaining_cents, 300_000);
}

#[test]
fn edit_goal_rejects_invalid_input_matrix() {
    let conn = setup();
    create_savings_goal(&conn, &goal_input("买车基金", 500_000, Some("2027-06-30")))
        .expect("创建目标应成功");
    update_savings_goal(
        &conn,
        &only_progress(&conn).goal.id,
        &update_input("买车基金", 500_000, Some("2027-06-30"), Some(50_000)),
    )
    .expect("基线编辑应成功");
    let baseline = only_progress(&conn);

    let matrix = [
        (
            "目标额为零",
            "买车基金",
            0_i64,
            None,
            "savings-goal.target-amount-positive",
        ),
        (
            "目标额为负",
            "买车基金",
            -1,
            None,
            "savings-goal.target-amount-positive",
        ),
        ("名称为空", "", 500_000, None, "savings-goal.name-required"),
        (
            "名称全空白",
            "   ",
            500_000,
            None,
            "savings-goal.name-required",
        ),
        (
            "计划月存为零",
            "买车基金",
            500_000,
            Some(0),
            "savings-goal.planned-monthly-positive",
        ),
        (
            "计划月存为负",
            "买车基金",
            500_000,
            Some(-100),
            "savings-goal.planned-monthly-positive",
        ),
    ];
    for (label, name, target, planned, expected_code) in matrix {
        let err = match update_savings_goal(
            &conn,
            &baseline.goal.id,
            &update_input(name, target, None, planned),
        ) {
            Err(e) => e,
            Ok(()) => panic!("[{label}] 应被码化拒绝"),
        };
        assert!(
            err.is_code(expected_code),
            "[{label}] 应报 {expected_code}，实际 {err:?}"
        );
    }

    let after = only_progress(&conn);
    assert_eq!(after.goal.name, baseline.goal.name);
    assert_eq!(
        after.goal.target_amount_cents,
        baseline.goal.target_amount_cents
    );
    assert_eq!(after.goal.deadline, baseline.goal.deadline);
    assert_eq!(
        after.goal.planned_monthly_cents,
        baseline.goal.planned_monthly_cents
    );
}

#[test]
fn edit_missing_goal_reports_not_found() {
    let conn = setup();
    let err = update_savings_goal(
        &conn,
        "no-such-goal",
        &update_input("幽灵", 100, None, None),
    )
    .expect_err("不存在的目标应被拒绝");
    assert!(
        err.is_code("savings-goal.not-found"),
        "应报码化错误 savings-goal.not-found，实际 {err:?}"
    );
    assert_eq!(
        count(&conn, "SELECT COUNT(*) FROM goals"),
        0,
        "拒绝不应新建目标行"
    );
}
#[test]
fn progress_follows_goal_account_balance() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 2_000_000);
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 500_000, None))
        .expect("创建目标应成功");
    let goal_account_id = "gacc".to_string();

    let row = only_progress(&conn);
    assert_eq!(row.saved_cents, 0);
    assert_eq!(row.remaining_cents, 500_000);
    assert!(!row.achieved);
    assert_eq!(row.currency_code, "CNY");

    transfer(&conn, "src", &goal_account_id, 200_000);
    let row = only_progress(&conn);
    assert_eq!(row.saved_cents, 200_000, "已存 = 关联账户余额汇总");
    assert_eq!(row.remaining_cents, 300_000);
    assert!(!row.achieved);

    transfer(&conn, "src", &goal_account_id, 300_000);
    let row = only_progress(&conn);
    assert_eq!(row.saved_cents, 500_000);
    assert_eq!(row.remaining_cents, 0);
    assert!(row.achieved, "余额 ≥ 目标额即达成");

    transfer(&conn, "src", &goal_account_id, 50_000);
    let row = only_progress(&conn);
    assert_eq!(row.saved_cents, 550_000);
    assert_eq!(row.remaining_cents, -50_000);
    assert!(row.achieved);

    spend(&conn, &goal_account_id, 100_000);
    let row = only_progress(&conn);
    assert_eq!(row.saved_cents, 450_000);
    assert_eq!(row.remaining_cents, 50_000);
    assert!(!row.achieved, "余额跌破目标额即退出达成态");
}

#[test]
fn projection_no_deadline_uses_linked_plan_pace() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 2_000_000);
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 1_200_000, None))
        .expect("创建目标应成功");
    let goal_account = "gacc".to_string();
    create_transfer_plan(&conn, "src", &goal_account, 100_000, "monthly", 1);

    let row = only_progress(&conn);
    assert_eq!(
        row.pace_monthly_cents,
        Some(100_000),
        "节奏 = 计划每期金额折算月存"
    );
    assert_eq!(row.pace_source, Some(SavingsGoalPaceSource::Plan));
    assert_eq!(
        row.eta_months,
        Some(12),
        "还差 1_200_000 ÷ 100_000 = 12 个月"
    );
    assert_eq!(
        row.eta_month,
        Some("2027-09".to_string()),
        "预计年月 = 2026-09 + 12 月"
    );
    assert_eq!(row.required_monthly_cents, None, "无截止日不反推所需月存");
    assert_eq!(row.pace_delta_cents, None);
}

#[test]
fn projection_pace_source_closed_set_and_zero_pace_no_fabrication() {
    let conn = setup();
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 1_200_000, None))
        .expect("创建目标应成功");

    let row = only_progress(&conn);
    assert_eq!(row.pace_monthly_cents, None, "无计划且未手填 = 节奏为零");
    assert_eq!(row.pace_source, None);
    assert_eq!(row.eta_months, None, "节奏为零不虚构 ETA 月数");
    assert_eq!(row.eta_month, None, "节奏为零不虚构预计年月");
    assert_eq!(row.required_monthly_cents, None);
    assert_eq!(row.pace_delta_cents, None);

    update_savings_goal(
        &conn,
        &row.goal.id.clone(),
        &linked_update_input("买车基金", 1_200_000, None, Some(50_000)),
    )
    .expect("手填计划月存应成功");
    let row = only_progress(&conn);
    assert_eq!(row.pace_monthly_cents, Some(50_000), "无计划时节奏取手填值");
    assert_eq!(row.pace_source, Some(SavingsGoalPaceSource::Manual));
    assert_eq!(row.eta_months, Some(24));
    assert_eq!(row.eta_month, Some("2028-09".to_string()));

    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 2_000_000);
    create_transfer_plan(&conn, "src", "gacc", 100_000, "monthly", 1);
    let row = only_progress(&conn);
    assert_eq!(
        row.pace_monthly_cents,
        Some(50_000),
        "手填优先于计划（手动覆盖）"
    );
    assert_eq!(row.pace_source, Some(SavingsGoalPaceSource::Manual));
    assert_eq!(row.eta_months, Some(24), "ETA 按手填节奏");
}

#[test]
fn projection_plan_pace_recurrence_conversion_matrix() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 9_999_999);
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 10_000_000, None))
        .expect("创建目标应成功");
    let goal_account = "gacc".to_string();

    create_transfer_plan(&conn, "src", &goal_account, 10_000, "weekly", 1);
    create_transfer_plan(&conn, "src", &goal_account, 120_000, "yearly", 1);
    create_transfer_plan(&conn, "src", &goal_account, 90_000, "monthly", 3);
    create_transfer_plan(&conn, "src", &goal_account, 1_000, "daily", 1);
    let row = only_progress(&conn);
    assert_eq!(
        row.pace_monthly_cents,
        Some(43_333 + 10_000 + 30_000 + 30_000),
        "逐计划先折算再舍入、最后求和（订阅花费先例同款舍入口径）"
    );

    create_savings_goal(&conn, &goal_input("教育金", 500_000, None)).expect("第二个目标创建应成功");
    let rows = list_savings_goal_progress(&conn, today()).expect("进度读取应成功");
    let other = rows.iter().find(|r| r.goal.name == "教育金").unwrap();
    assert_eq!(
        other.pace_monthly_cents, None,
        "他目标的手填值缺席 = 节奏为零（不共享他目标的计划节奏）"
    );
    assert_eq!(other.eta_months, None, "节奏为零不虚构 ETA");
}

#[test]
fn projection_excludes_paused_and_cancelled_plans() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 2_000_000);
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 1_200_000, None))
        .expect("创建目标应成功");
    let plan_id = create_transfer_plan(&conn, "src", "gacc", 100_000, "monthly", 1);
    assert_eq!(only_progress(&conn).pace_monthly_cents, Some(100_000));

    ledger_scheduled::update_plan_status(
        &conn,
        &plan_id,
        ledger_scheduled::ScheduledStatus::Paused,
    )
    .unwrap();
    let row = only_progress(&conn);
    assert_eq!(row.pace_monthly_cents, None, "暂停计划不再计入");
    assert_eq!(row.pace_source, None);

    ledger_scheduled::update_plan_status(
        &conn,
        &plan_id,
        ledger_scheduled::ScheduledStatus::Active,
    )
    .unwrap();
    assert_eq!(
        only_progress(&conn).pace_monthly_cents,
        Some(100_000),
        "恢复在用重新计入"
    );
    ledger_scheduled::update_plan_status(
        &conn,
        &plan_id,
        ledger_scheduled::ScheduledStatus::Cancelled,
    )
    .unwrap();
    let row = only_progress(&conn);
    assert_eq!(row.pace_monthly_cents, None, "取消计划不再计入");
}

#[test]
fn projection_deadline_required_monthly_and_delta_tracks_progress() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 5_000_000);
    seed_gacc(&conn);
    create_savings_goal(
        &conn,
        &linked_goal_input("上大学", 1_200_000, Some("2027-06-30")),
    )
    .expect("创建目标应成功");
    let goal_id = only_progress(&conn).goal.id;
    let goal_account = "gacc".to_string();
    update_savings_goal(
        &conn,
        &goal_id,
        &linked_update_input("上大学", 1_200_000, Some("2027-06-30"), Some(100_000)),
    )
    .expect("手填节奏应成功");
    transfer(&conn, "src", &goal_account, 200_000);

    let row = only_progress(&conn);
    assert_eq!(
        row.required_monthly_cents,
        Some(111_112),
        "1_000_000 ÷ 9 上取整"
    );
    assert_eq!(
        row.pace_delta_cents,
        Some(100_000 - 111_112),
        "节奏 10 万 < 所需 = 落后"
    );
    assert_eq!(row.eta_months, None, "有截止日不正推 ETA");

    transfer(&conn, "src", &goal_account, 400_000);
    let row = only_progress(&conn);
    assert_eq!(
        row.required_monthly_cents,
        Some(66_667),
        "600_000 ÷ 9 上取整"
    );
    assert_eq!(
        row.pace_delta_cents,
        Some(100_000 - 66_667),
        "节奏所需差值随蓄水转正（超前）"
    );

    ledger_scheduled::update_plan_status(
        &conn,
        &create_transfer_plan(&conn, "src", &goal_account, 100_000, "monthly", 1),
        ledger_scheduled::ScheduledStatus::Cancelled,
    )
    .unwrap();
    update_savings_goal(
        &conn,
        &goal_id,
        &linked_update_input("上大学", 1_200_000, Some("2027-06-30"), None),
    )
    .expect("清除手填节奏应成功");
    let row = only_progress(&conn);
    assert_eq!(row.pace_monthly_cents, None, "节奏为零");
    assert_eq!(
        row.required_monthly_cents,
        Some(66_667),
        "所需月存是纯目标参数算术，不依赖节奏"
    );
    assert_eq!(row.pace_delta_cents, None, "无节奏不虚构差值");

    transfer(&conn, "src", &goal_account, 800_000);
    let row = only_progress(&conn);
    assert!(row.achieved);
    assert_eq!(row.eta_months, None);
    assert_eq!(row.required_monthly_cents, None);
    assert_eq!(row.pace_delta_cents, None);
}

#[test]
fn projection_past_deadline_projects_nothing() {
    let conn = setup();
    create_savings_goal(&conn, &goal_input("旧目标", 1_200_000, Some("2026-01-31")))
        .expect("创建目标应成功");
    update_savings_goal(
        &conn,
        &only_progress(&conn).goal.id,
        &update_input("旧目标", 1_200_000, Some("2026-01-31"), Some(100_000)),
    )
    .expect("手填节奏应成功");
    let row = only_progress(&conn);
    assert_eq!(row.pace_monthly_cents, Some(100_000), "节奏照常回显");
    assert_eq!(row.required_monthly_cents, None, "截止日已过不虚构所需月存");
    assert_eq!(row.pace_delta_cents, None);
    assert_eq!(row.eta_months, None, "有截止日不走无截止正推");
}

#[test]
fn projection_deadline_in_current_month_counts_one_month() {
    let conn = setup();
    create_savings_goal(
        &conn,
        &goal_input("当月目标", 1_200_000, Some("2026-09-30")),
    )
    .expect("创建目标应成功");
    let row = only_progress(&conn);
    assert_eq!(
        row.required_monthly_cents,
        Some(1_200_000),
        "截止当月（2026-09-30 vs 今天 2026-09-23）按 1 个整月计：所需 = 剩余"
    );
    assert_eq!(row.pace_delta_cents, None, "节奏为零不虚构差值");
}

#[test]
fn progress_and_linked_plan_share_one_snapshot() {
    use ledger_test_support::ScratchDir;
    use ledger_test_support::snapshot_probe::{self, InjectionOutcome};

    let dir = ScratchDir::new("savings-goal-read-snapshot");
    let mut conn = open_file(dir.path());
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 2_000_000);
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 1_200_000, None))
        .expect("创建目标应成功");
    let goal_account = "gacc".to_string();
    create_transfer_plan(&conn, "src", &goal_account, 100_000, "monthly", 1);

    let before = only_progress(&conn);
    assert_eq!(
        before.pace_monthly_cents,
        Some(100_000),
        "种子节奏应为计划折算 100000（否则口径断言空转）"
    );

    snapshot_probe::arm(
        &mut conn,
        dir.path(),
        "FROM scheduled_transactions",
        &[
            "UPDATE scheduled_transactions SET amount_cents = amount_cents*2 WHERE kind='scheduled_transfer'",
        ],
    );
    let after = only_progress(&conn);

    let outcome = snapshot_probe::outcome();
    assert!(
        outcome != InjectionOutcome::NotFired,
        "探针未命中关联计划读取（marker 漂移或未臂装），断言失去意义：{outcome:?}"
    );

    assert_eq!(
        before.pace_monthly_cents, after.pace_monthly_cents,
        "节奏必须与基线同时点（计划金额落在语句间翻倍即漂移）"
    );
    assert_eq!(
        after.eta_months, before.eta_months,
        "ETA 由同快照的余额与节奏派生，两者异快照即口径矛盾"
    );
}

use super::{archive_savings_goal, delete_savings_goal, unarchive_savings_goal};

#[test]
fn archive_exits_default_state_and_unarchive_restores() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 2_000_000);
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 500_000, None))
        .expect("创建目标应成功");
    let goal_id = only_progress(&conn).goal.id.clone();
    let account_id = "gacc".to_string();
    transfer(&conn, "src", &account_id, 200_000);

    archive_savings_goal(&conn, &goal_id).expect("归档应成功");

    let row = only_progress(&conn);
    assert_eq!(
        row.goal.status,
        SavingsGoalStatus::Archived,
        "归档后状态 archived"
    );
    assert_eq!(row.saved_cents, 200_000, "归档快照 = 归档时刻余额");
    assert_eq!(row.goal.archived_saved_cents, Some(200_000));

    unarchive_savings_goal(&conn, &goal_id).expect("取消归档应成功");
    let row = only_progress(&conn);
    assert_eq!(
        row.goal.status,
        SavingsGoalStatus::Active,
        "取消归档恢复进行中"
    );
    assert_eq!(row.saved_cents, 200_000);
}

#[test]
fn archive_deletes_nothing() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 2_000_000);
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 500_000, None))
        .expect("创建目标应成功");
    let account_id = "gacc".to_string();
    transfer(&conn, "src", &account_id, 200_000);
    create_transfer_plan(&conn, "src", &account_id, 100_000, "monthly", 1);
    let tx_before = count(
        &conn,
        &format!(
            "SELECT COUNT(*) FROM transactions \
             WHERE account_id='{account_id}' OR to_account_id='{account_id}'"
        ),
    );

    archive_savings_goal(&conn, &only_progress(&conn).goal.id).expect("归档应成功");

    assert_eq!(
        count(
            &conn,
            &format!(
                "SELECT COUNT(*) FROM transactions \
                 WHERE account_id='{account_id}' OR to_account_id='{account_id}'"
            ),
        ),
        tx_before,
        "归档不删流水"
    );
    let accounts = ledger_accounts::list_accounts(&conn).expect("账户读命令应成功");
    assert!(
        accounts.iter().any(|a| a.id == account_id),
        "归档不删关联账户"
    );
    let row = only_progress(&conn);
    assert_eq!(
        row.pace_source,
        Some(SavingsGoalPaceSource::Plan),
        "关联计划不受归档影响"
    );
    assert_eq!(row.pace_monthly_cents, Some(100_000));
}

#[test]
fn archive_missing_goal_reports_not_found() {
    let conn = setup();
    let err = archive_savings_goal(&conn, "no-such-goal").expect_err("不存在目标应被拒绝");
    assert!(
        err.is_code("savings-goal.not-found"),
        "应报码化 NotFound，实际 {err:?}"
    );
    let err = unarchive_savings_goal(&conn, "no-such-goal").expect_err("同上");
    assert!(err.is_code("savings-goal.not-found"), "实际 {err:?}");
}

#[test]
fn delete_goal_rejects_nonzero_balance() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 2_000_000);
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 500_000, None))
        .expect("创建目标应成功");
    let goal_id = only_progress(&conn).goal.id.clone();
    transfer(&conn, "src", "gacc", 200_000);

    delete_savings_goal(&conn, &goal_id).expect("有余额目标可删");

    assert_eq!(
        count(&conn, "SELECT COUNT(*) FROM goals WHERE is_deleted=0"),
        0,
        "目标行软删"
    );
    let accounts = ledger_accounts::list_accounts(&conn).expect("账户读命令应成功");
    assert!(accounts.iter().any(|a| a.id == "gacc"), "删除不删真实账户");
    assert_eq!(
        count(
            &conn,
            "SELECT COUNT(*) FROM accounts WHERE id='gacc' AND is_deleted=0"
        ),
        1
    );
}

#[test]
fn delete_goal_zero_balance_cascades_account_soft_delete() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "src", "活期卡", "bank", "CNY", 2_000_000);
    seed_gacc(&conn);
    create_savings_goal(&conn, &linked_goal_input("买车基金", 500_000, None))
        .expect("创建目标应成功");
    let goal_id = only_progress(&conn).goal.id.clone();
    transfer(&conn, "src", "gacc", 200_000);
    spend(&conn, "gacc", 200_000);
    assert_eq!(only_progress(&conn).saved_cents, 0, "夹具应清零余额");
    let tx_before = count(
        &conn,
        "SELECT COUNT(*) FROM transactions WHERE account_id='gacc' OR to_account_id='gacc'",
    );
    assert!(tx_before > 0, "夹具应留下历史交易");

    delete_savings_goal(&conn, &goal_id).expect("余额为零应可删除");

    assert_eq!(
        count(&conn, "SELECT COUNT(*) FROM goals WHERE is_deleted=0"),
        0,
        "目标行软删"
    );
    assert_eq!(
        count(&conn, "SELECT COUNT(*) FROM goals WHERE is_deleted=1"),
        1,
        "软删而非物理删除"
    );
    assert_eq!(
        count(
            &conn,
            "SELECT COUNT(*) FROM accounts WHERE id='gacc' AND is_deleted=0"
        ),
        1,
        "真实账户保留（不再级联删）"
    );
    assert_eq!(
        count(
            &conn,
            "SELECT COUNT(*) FROM transactions WHERE account_id='gacc' OR to_account_id='gacc'"
        ),
        tx_before,
        "历史交易保留可查"
    );
    assert!(
        list_savings_goal_progress(&conn, today())
            .expect("进度读取应成功")
            .is_empty()
    );
}

#[test]
fn delete_missing_goal_reports_not_found() {
    let conn = setup();
    let err = delete_savings_goal(&conn, "no-such-goal").expect_err("不存在目标应被拒绝");
    assert!(err.is_code("savings-goal.not-found"), "实际 {err:?}");
    assert_eq!(
        count(&conn, "SELECT COUNT(*) FROM accounts WHERE is_deleted=1"),
        0
    );
}

fn new_goal_input(
    name: &str,
    target_amount_cents: i64,
    account_ids: &[&str],
    planned_monthly_cents: Option<i64>,
) -> SavingsGoalInput {
    SavingsGoalInput {
        name: name.to_string(),
        target_amount_cents,
        deadline: None,
        planned_monthly_cents,
        account_ids: account_ids.iter().map(|s| s.to_string()).collect(),
    }
}

fn new_update_input(
    name: &str,
    target_amount_cents: i64,
    account_ids: &[&str],
    planned_monthly_cents: Option<i64>,
) -> SavingsGoalUpdateInput {
    SavingsGoalUpdateInput {
        name: name.to_string(),
        target_amount_cents,
        deadline: None,
        planned_monthly_cents,
        account_ids: account_ids.iter().map(|s| s.to_string()).collect(),
    }
}

fn seed_buy_holding_new_path(
    conn: &Connection,
    account_id: &str,
    instrument_id: &str,
    qty: f64,
    price_cents: i64,
    currency: &str,
) {
    ledger_transaction::create_transaction_internal(
        conn,
        TransactionInput {
            merchant_name: None,
            policy_id: None,
            loan_id: None,
            kind: TransactionKind::Buy,
            amount_cents: 0,
            currency_code: currency.into(),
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
fn v040_migration_preserves_v032_goal_account_and_transactions() {
    let dir = ledger_test_support::ScratchDir::new("savings-goal-v040-migration");
    let mut conn = ledger_infra::db::open_connection_unmounted(dir.path().join("main.db")).unwrap();
    ledger_infra::db::migrations()
        .to_version(&mut conn, 31)
        .expect("停在 V032 形状");
    conn.execute("PRAGMA foreign_keys = OFF", []).unwrap();
    ledger_test_support::seed_account(&conn, "old-acc", "旧专属户", "other", "CNY", 0);
    conn.execute(
        "INSERT INTO goals (id,name,target_amount_cents,deadline,status,planned_monthly_cents,account_id,is_deleted,version,device_id,created_at,updated_at) VALUES ('goal-old','旧目标',500000,NULL,'active',10000,'old-acc',0,1,'dev-1',?1,?1)",
        [ledger_test_support::FIXED_NOW],
    )
    .unwrap();
    conn.execute("ATTACH DATABASE ':memory:' AS sync", [])
        .unwrap();
    conn.execute("PRAGMA foreign_keys = OFF", []).unwrap();
    ledger_infra::db::migrations()
        .to_latest(&mut conn)
        .expect("迁移到最新应成功");
    let linked: String = conn
        .query_row(
            "SELECT account_id FROM goal_accounts WHERE goal_id='goal-old'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(linked, "old-acc", "旧 account_id 原样迁入关联表");
    let account_alive: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM accounts WHERE id='old-acc' AND is_deleted=0",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(account_alive, 1, "原账户保留");
    let cols: Vec<String> = {
        let mut stmt = conn.prepare("PRAGMA table_info(goals)").unwrap();
        let rows = stmt.query_map([], |r| r.get::<_, String>(1)).unwrap();
        rows.map(|r| r.unwrap()).collect()
    };
    assert!(
        !cols.iter().any(|c| c == "account_id"),
        "goals 不再有 account_id 列: {cols:?}"
    );
    assert!(
        cols.iter().any(|c| c == "archived_saved_cents"),
        "新增归档快照列: {cols:?}"
    );
}

#[test]
fn create_goal_no_account_creation_empty_and_planned_atomic() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "card1", "工资卡", "bank", "CNY", 100_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let accounts_before = count(&conn, "SELECT COUNT(*) FROM accounts");
    let id = create_savings_goal(
        &conn,
        &new_goal_input("买车", 500_000, &["card1"], Some(20_000)),
    )
    .expect("带账户与手填月存创建应成功");
    assert_eq!(
        count(&conn, "SELECT COUNT(*) FROM accounts"),
        accounts_before,
        "创建不新建账户"
    );
    let row = only_progress(&conn);
    assert_eq!(row.goal.id, id);
    assert_eq!(row.goal.account_ids, vec!["card1".to_string()]);
    assert_eq!(
        row.goal.planned_monthly_cents,
        Some(20_000),
        "手填月存原子落库"
    );
    assert_eq!(row.saved_cents, 100_000);
    assert_eq!(row.pace_monthly_cents, Some(20_000));
    assert_eq!(row.pace_source, Some(SavingsGoalPaceSource::Manual));

    let conn2 = setup();
    let empty_id = create_savings_goal(&conn2, &new_goal_input("空目标", 100_000, &[], None))
        .expect("0 账户空目标应成功");
    let row2 = only_progress(&conn2);
    assert_eq!(row2.goal.id, empty_id);
    assert!(row2.goal.account_ids.is_empty());
    assert_eq!(row2.saved_cents, 0);

    let err = create_savings_goal(&conn2, &new_goal_input("   ", 100_000, &[], None))
        .expect_err("空名称应被拒绝");
    assert!(err.is_code("savings-goal.name-required"), "实际 {err:?}");
}

#[test]
fn create_goal_rejects_ineligible_and_mutex_accounts() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "cred", "信用卡", "credit", "CNY", 0);
    ledger_test_support::seed_account(&conn, "debt1", "借入", "debt", "CNY", 0);
    ledger_test_support::seed_account(&conn, "recv", "应收", "receivable", "CNY", 0);
    ledger_test_support::seed_account(&conn, "arch", "已归档", "cash", "CNY", 0);
    conn.execute("UPDATE accounts SET is_archived=1 WHERE id='arch'", [])
        .unwrap();
    ledger_test_support::seed_account(&conn, "dark", "黑洞", "cash", "CNY", 0);
    conn.execute("UPDATE accounts SET is_hidden=1 WHERE id='dark'", [])
        .unwrap();
    ledger_test_support::seed_account(&conn, "gone", "已删", "cash", "CNY", 0);
    conn.execute("UPDATE accounts SET is_deleted=1 WHERE id='gone'", [])
        .unwrap();
    ledger_test_support::seed_account(&conn, "ok1", "现金", "cash", "CNY", 1000);
    for bad in ["cred", "debt1", "recv", "arch", "dark", "gone"] {
        let err = create_savings_goal(&conn, &new_goal_input("目标", 100_000, &[bad], None))
            .expect_err("不合格账户应被拒绝");
        assert!(
            err.is_code("savings-goal.account-type-not-allowed"),
            "[{bad}] 应报 account-type-not-allowed，实际 {err:?}"
        );
    }
    let err = create_savings_goal(
        &conn,
        &new_goal_input("目标", 100_000, &["missing-acc"], None),
    )
    .expect_err("不存在账户应被拒绝");
    assert!(
        err.is_code("savings-goal.account-not-found"),
        "实际 {err:?}"
    );

    create_savings_goal(&conn, &new_goal_input("目标A", 100_000, &["ok1"], None)).unwrap();
    let err = create_savings_goal(&conn, &new_goal_input("目标B", 100_000, &["ok1"], None))
        .expect_err("活跃目标互斥应被拒绝");
    assert!(
        err.is_code("savings-goal.account-already-bound"),
        "实际 {err:?}"
    );
}

#[test]
fn progress_aggregates_cash_investment_fx_and_excluded() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "cash1", "现金", "cash", "CNY", 100_000);
    ledger_test_support::seed_account(&conn, "inv1", "投资", "investment", "CNY", 50_300);
    ledger_test_support::seed_instrument(&conn, "inst1", "AAA", "甲", "CNY", "unknown");
    ledger_test_support::seed_instrument(&conn, "inst2", "BBB", "乙", "CNY", "unknown");
    seed_buy_holding_new_path(&conn, "inv1", "inst1", 2.0, 10_000, "CNY");
    seed_buy_holding_new_path(&conn, "inv1", "inst2", 1.0, 10_000, "CNY");
    ledger_test_support::seed_market_price(&conn, "inst1", 3_000_000, "CNY");
    ledger_test_support::seed_account(&conn, "usd1", "美元", "bank", "USD", 10_000);
    ledger_test_support::seed_exchange_rate(&conn, "USD", "CNY", 7.0);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    create_savings_goal(
        &conn,
        &new_goal_input("聚合", 10_000_000, &["cash1", "inv1", "usd1"], None),
    )
    .unwrap();
    let row = only_progress(&conn);
    assert_eq!(
        row.saved_cents,
        100_000 + 50_000 + 60_000 + 70_000,
        "现金+投资现金+市值+外币折本位币"
    );
    assert_eq!(row.unpriced_holdings_count, 1);
    assert_eq!(row.currency_code, "CNY");
    assert!(row.excluded_account_ids.is_empty());

    conn.execute("UPDATE accounts SET is_archived=1 WHERE id='usd1'", [])
        .unwrap();
    let row = only_progress(&conn);
    assert_eq!(
        row.saved_cents,
        100_000 + 50_000 + 60_000,
        "归档关联户不计入"
    );
    assert_eq!(row.excluded_account_ids, vec!["usd1".to_string()]);
}

#[test]
fn pace_manual_overrides_and_excludes_internal_transfers() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "ext", "外部", "bank", "CNY", 9_999_999);
    ledger_test_support::seed_account(&conn, "in1", "内一", "bank", "CNY", 0);
    ledger_test_support::seed_account(&conn, "in2", "内二", "bank", "CNY", 0);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    create_savings_goal(
        &conn,
        &new_goal_input("节奏", 10_000_000, &["in1", "in2"], None),
    )
    .unwrap();
    create_transfer_plan(&conn, "ext", "in1", 100_000, "monthly", 1);
    create_transfer_plan(&conn, "in1", "in2", 50_000, "monthly", 1);
    let row = only_progress(&conn);
    assert_eq!(
        row.pace_monthly_cents,
        Some(100_000),
        "留空回退外部定时，内部互转剔除"
    );
    assert_eq!(row.pace_source, Some(SavingsGoalPaceSource::Plan));

    let id = row.goal.id.clone();
    update_savings_goal(
        &conn,
        &id,
        &new_update_input("节奏", 10_000_000, &["in1", "in2"], Some(30_000)),
    )
    .unwrap();
    let row = only_progress(&conn);
    assert_eq!(row.pace_monthly_cents, Some(30_000), "手填覆盖定时转账");
    assert_eq!(row.pace_source, Some(SavingsGoalPaceSource::Manual));
}

#[test]
fn archive_snapshot_releases_and_unarchive_conflict() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "card1", "卡", "bank", "CNY", 200_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_a =
        create_savings_goal(&conn, &new_goal_input("A", 500_000, &["card1"], None)).unwrap();
    archive_savings_goal(&conn, &goal_a).unwrap();
    let row = only_progress(&conn);
    assert_eq!(row.goal.archived_saved_cents, Some(200_000));
    assert_eq!(row.saved_cents, 200_000);
    ledger_test_support::seed_account(&conn, "other", "其他", "bank", "CNY", 300_000);
    spend(&conn, "card1", 50_000);
    let row = only_progress(&conn);
    assert_eq!(row.saved_cents, 200_000, "归档快照不随原账户变动");

    let goal_b = create_savings_goal(&conn, &new_goal_input("B", 500_000, &["card1"], None))
        .expect("归档释放后可被新目标关联");
    let err = unarchive_savings_goal(&conn, &goal_a).expect_err("取消归档冲突应被拒绝");
    assert!(
        err.is_code("savings-goal.unarchive-account-conflict"),
        "实际 {err:?}"
    );
    delete_savings_goal(&conn, &goal_b).unwrap();
    unarchive_savings_goal(&conn, &goal_a).expect("占用释放后取消归档应成功");
    let rows = list_savings_goal_progress(&conn, today()).unwrap();
    let a = rows.iter().find(|r| r.goal.id == goal_a).unwrap();
    assert_eq!(a.goal.archived_saved_cents, None, "取消归档清空快照");
    assert_eq!(a.saved_cents, 150_000);
}

#[test]
fn delete_goal_with_balance_keeps_account_and_update_replaces_accounts() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "card1", "卡", "bank", "CNY", 200_000);
    ledger_test_support::seed_account(&conn, "card2", "卡二", "bank", "CNY", 10_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let id = create_savings_goal(&conn, &new_goal_input("删", 500_000, &["card1"], None)).unwrap();
    update_savings_goal(
        &conn,
        &id,
        &new_update_input("改名", 500_000, &["card2"], None),
    )
    .unwrap();
    let row = only_progress(&conn);
    assert_eq!(row.goal.account_ids, vec!["card2".to_string()]);
    assert_eq!(row.saved_cents, 10_000);
    let card1_name: String = conn
        .query_row("SELECT name FROM accounts WHERE id='card1'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(card1_name, "卡", "更新不再联动重命名账户");
    delete_savings_goal(&conn, &id).expect("有余额目标可删");
    assert_eq!(
        count(
            &conn,
            "SELECT COUNT(*) FROM accounts WHERE id='card2' AND is_deleted=0"
        ),
        1,
        "不删真实账户"
    );
    let linked: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM goal_accounts WHERE goal_id=?1",
            rusqlite::params![id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(linked, 0, "删除清关联关系");
}

#[test]
fn multi_account_aggregation_shares_one_read_snapshot() {
    use ledger_test_support::ScratchDir;
    use ledger_test_support::snapshot_probe::{self, InjectionOutcome};

    let dir = ScratchDir::new("savings-goal-multi-account-snapshot");
    let mut conn = open_file(dir.path());
    ledger_test_support::seed_account(&conn, "acc-a", "甲户", "bank", "CNY", 100_000);
    ledger_test_support::seed_account(&conn, "acc-b", "乙户", "bank", "CNY", 200_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    create_savings_goal(
        &conn,
        &new_goal_input("双户", 1_000_000, &["acc-a", "acc-b"], None),
    )
    .unwrap();
    let before = only_progress(&conn);
    assert_eq!(before.saved_cents, 300_000, "种子汇总两户余额");

    snapshot_probe::arm(
        &mut conn,
        dir.path(),
        "FROM account_balance_cache",
        &[
            "UPDATE account_balance_cache SET balance_cents = balance_cents + 50000 WHERE account_id = 'acc-b'",
        ],
    );
    let after = only_progress(&conn);
    let outcome = snapshot_probe::outcome();
    assert!(
        outcome != InjectionOutcome::NotFired,
        "探针未命中余额缓存读取，断言失去意义：{outcome:?}"
    );
    assert_eq!(
        after.saved_cents, before.saved_cents,
        "多账户聚合须共享同一读事务快照（第二户读取不得见语句间写入）"
    );
}

#[test]
fn archive_twice_rejected_and_snapshot_not_rewritten() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "card1", "卡", "bank", "CNY", 200_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let goal_id =
        create_savings_goal(&conn, &new_goal_input("A", 500_000, &["card1"], None)).unwrap();
    archive_savings_goal(&conn, &goal_id).unwrap();
    spend(&conn, "card1", 50_000);
    let err = archive_savings_goal(&conn, &goal_id).expect_err("重复归档应被拒绝");
    assert!(err.is_code("savings-goal.already-archived"), "实际 {err:?}");
    let row = only_progress(&conn);
    assert_eq!(
        row.goal.archived_saved_cents,
        Some(200_000),
        "重复归档不得以实时余额改写快照"
    );
    assert_eq!(row.saved_cents, 200_000);
}

#[test]
fn unarchive_active_goal_rejected() {
    let conn = setup();
    let goal_id = create_savings_goal(&conn, &goal_input("A", 500_000, None)).unwrap();
    let err = unarchive_savings_goal(&conn, &goal_id).expect_err("进行中目标取消归档应被拒绝");
    assert!(err.is_code("savings-goal.already-active"), "实际 {err:?}");
}

#[test]
fn delete_twice_reports_not_found() {
    let conn = setup();
    let goal_id = create_savings_goal(&conn, &goal_input("A", 500_000, None)).unwrap();
    delete_savings_goal(&conn, &goal_id).unwrap();
    let err = delete_savings_goal(&conn, &goal_id).expect_err("二次删除应报不存在");
    assert!(err.is_code("savings-goal.not-found"), "实际 {err:?}");
}

#[test]
fn v040_migration_backfills_archived_snapshot_from_balance_cache() {
    let dir = ledger_test_support::ScratchDir::new("savings-goal-v040-backfill");
    let mut conn = ledger_infra::db::open_connection_unmounted(dir.path().join("main.db")).unwrap();
    ledger_infra::db::migrations()
        .to_version(&mut conn, 31)
        .expect("停在 V032 形状");
    conn.execute("PRAGMA foreign_keys = OFF", []).unwrap();
    ledger_test_support::seed_account(&conn, "old-acc", "旧专属户", "other", "CNY", 0);
    ledger_test_support::seed_account(&conn, "old-acc2", "旧活跃户", "other", "CNY", 0);
    conn.execute(
        "INSERT INTO account_balance_cache (account_id,balance_cents,updated_at) VALUES ('old-acc',123456,?1),('old-acc2',123456,?1)",
        [ledger_test_support::FIXED_NOW],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO goals (id,name,target_amount_cents,deadline,status,planned_monthly_cents,account_id,is_deleted,version,device_id,created_at,updated_at) VALUES ('goal-arch','旧归档',500000,NULL,'archived',NULL,'old-acc',0,1,'dev-1',?1,?1),('goal-act','旧活跃',500000,NULL,'active',NULL,'old-acc2',0,1,'dev-1',?1,?1)",
        [ledger_test_support::FIXED_NOW],
    )
    .unwrap();
    conn.execute("ATTACH DATABASE ':memory:' AS sync", [])
        .unwrap();
    conn.execute("PRAGMA foreign_keys = OFF", []).unwrap();
    ledger_infra::db::migrations()
        .to_latest(&mut conn)
        .expect("迁移到最新应成功");
    let archived_snapshot: Option<i64> = conn
        .query_row(
            "SELECT archived_saved_cents FROM goals WHERE id='goal-arch'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        archived_snapshot,
        Some(123_456),
        "存量已归档行快照回填为旧专属账户缓存余额"
    );
    let active_snapshot: Option<i64> = conn
        .query_row(
            "SELECT archived_saved_cents FROM goals WHERE id='goal-act'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(active_snapshot, None, "活跃行不回填快照");
}

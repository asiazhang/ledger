use super::super::{DomainCommand, OpOutcome, ingest_ops, parked_ops, read_ops};
use super::common::{seed_device, wire_in, wire_out};
use ledger_integration_test_support as test_support;
use ledger_savings_goal::{
    SavingsGoalCommand, SavingsGoalInput, SavingsGoalUpdateInput, archive_savings_goal,
    create_savings_goal, delete_savings_goal, unarchive_savings_goal, update_savings_goal,
};

fn goal_input(name: &str, amount_cents: i64) -> SavingsGoalInput {
    SavingsGoalInput {
        name: name.into(),
        target_amount_cents: amount_cents,
        deadline: None,
        planned_monthly_cents: None,
        account_ids: vec![],
    }
}

#[allow(clippy::type_complexity)]
fn read_goal(
    conn: &rusqlite::Connection,
    id: &str,
) -> Option<(
    String,
    i64,
    Option<String>,
    Option<i64>,
    String,
    i64,
    Option<i64>,
)> {
    conn.query_row(
        "SELECT name,target_amount_cents,deadline,planned_monthly_cents,status,is_deleted,archived_saved_cents \
         FROM goals WHERE id=?1",
        [id],
        |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        },
    )
    .ok()
}

fn goal_ops(conn: &rusqlite::Connection) -> Vec<super::super::SyncOp> {
    read_ops(conn)
        .unwrap()
        .into_iter()
        .filter(|op| op.command.subject().0 == "goal")
        .collect()
}

fn goal_account_ids(conn: &rusqlite::Connection, id: &str) -> Vec<String> {
    let mut stmt = conn
        .prepare("SELECT account_id FROM goal_accounts WHERE goal_id=?1 ORDER BY rowid")
        .unwrap();
    stmt.query_map([id], |r| r.get::<_, String>(0))
        .unwrap()
        .map(|r| r.unwrap())
        .collect()
}

#[test]
fn goal_lifecycle_ops_replay_and_converge() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");

    let id = create_savings_goal(&conn_a, &goal_input("买车", 100_000)).unwrap();
    update_savings_goal(
        &conn_a,
        &id,
        &SavingsGoalUpdateInput {
            name: "买车基金".into(),
            target_amount_cents: 120_000,
            deadline: Some("2027-12-31".into()),
            planned_monthly_cents: Some(10_000),
            account_ids: vec![],
        },
    )
    .unwrap();
    archive_savings_goal(&conn_a, &id).unwrap();
    unarchive_savings_goal(&conn_a, &id).unwrap();

    let ops_on_a = goal_ops(&conn_a);
    assert_eq!(
        ops_on_a.len(),
        4,
        "创建/编辑/归档/取消归档各产出一条 op（删除即变红：移除任一写入口的 \
         record_local 接线，此断言即红）"
    );
    assert!(matches!(
        &ops_on_a[0].command,
        DomainCommand::Goal(SavingsGoalCommand::Create { .. })
    ));

    let reports = wire_in(&conn_b, &wire_out(&conn_a));
    assert!(
        !reports
            .iter()
            .any(|r| matches!(r.outcome, OpOutcome::Parked { .. })),
        "目标 op 全部落地：{reports:?}"
    );
    assert_eq!(
        read_goal(&conn_a, &id),
        read_goal(&conn_b, &id),
        "重放后目标状态一致"
    );
    assert_eq!(
        read_ops(&conn_a).unwrap(),
        read_ops(&conn_b).unwrap(),
        "重放端零本地 op（两端日志逐条相等）"
    );

    delete_savings_goal(&conn_a, &id).unwrap();
    let reports = wire_in(&conn_b, &wire_out(&conn_a));
    assert!(
        !reports
            .iter()
            .any(|r| matches!(r.outcome, OpOutcome::Parked { .. })),
        "删除 op 落地：{reports:?}"
    );
    assert_eq!(
        goal_ops(&conn_a).len(),
        5,
        "删除入口同样产出一条 op（删除即变红）"
    );
    assert_eq!(read_goal(&conn_a, &id), read_goal(&conn_b, &id));
    assert_eq!(read_ops(&conn_a).unwrap(), read_ops(&conn_b).unwrap());
}

#[test]
fn goal_delete_with_balance_replays_and_keeps_account() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");
    test_support::seed_account(&conn_a, "acc-1", "工资卡", "bank", "CNY", 500);
    test_support::seed_account(&conn_b, "acc-1", "工资卡", "bank", "CNY", 500);
    ledger_accounts::balance::refresh_all_account_balances(&conn_a).unwrap();
    ledger_accounts::balance::refresh_all_account_balances(&conn_b).unwrap();

    let id = create_savings_goal(
        &conn_a,
        &SavingsGoalInput {
            name: "买车".into(),
            target_amount_cents: 100_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec!["acc-1".into()],
        },
    )
    .unwrap();
    wire_in(&conn_b, &wire_out(&conn_a));
    assert_eq!(goal_account_ids(&conn_b, &id), vec!["acc-1".to_string()]);

    delete_savings_goal(&conn_a, &id).expect("有余额目标可删");
    let full = wire_out(&conn_a);
    let goal_delete = full.last().unwrap().clone();

    let reports = wire_in(&conn_b, std::slice::from_ref(&goal_delete));
    assert!(
        matches!(reports[0].outcome, OpOutcome::Applied | OpOutcome::Skipped),
        "删除 op 直接落地（不再因余额挂起）：{reports:?}"
    );
    assert!(parked_ops(&conn_b).unwrap().is_empty());
    assert_eq!(read_goal(&conn_b, &id).unwrap().5, 1, "目标行软删");
    assert!(goal_account_ids(&conn_b, &id).is_empty(), "关联关系清除");
    let account_alive: i64 = conn_b
        .query_row(
            "SELECT COUNT(*) FROM accounts WHERE id='acc-1' AND is_deleted=0",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(account_alive, 1, "真实账户保留");
}

#[test]
fn goal_replay_guards_park_with_same_coded_error() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");

    let id = create_savings_goal(&conn_a, &goal_input("买车", 100_000)).unwrap();
    let wire = wire_out(&conn_a);
    let bad_create: serde_json::Value = serde_json::from_str(&wire[0]).unwrap();
    let bad_create = serde_json::to_string(&{
        let mut v = bad_create;
        v["command"]["payload"]["target_amount_cents"] = serde_json::json!(-5);
        v
    })
    .unwrap();
    let reports = wire_in(&conn_b, &[bad_create]);
    assert!(
        matches!(
            &reports[0].outcome,
            OpOutcome::Parked { code, .. } if code == "savings-goal.target-amount-positive"
        ),
        "重放侧金额守卫与本地同码：{reports:?}"
    );
    assert!(read_goal(&conn_b, &id).is_none(), "非正金额创建不落地");
    assert_eq!(parked_ops(&conn_b).unwrap().len(), 1);

    let reports = wire_in(&conn_b, &wire_out(&conn_a));
    assert!(
        reports
            .iter()
            .all(|r| matches!(r.outcome, OpOutcome::Applied | OpOutcome::Skipped)),
    );
    assert!(read_goal(&conn_b, &id).is_some());
    assert!(parked_ops(&conn_b).unwrap().is_empty());

    update_savings_goal(
        &conn_a,
        &id,
        &SavingsGoalUpdateInput {
            name: "买车基金".into(),
            target_amount_cents: 120_000,
            deadline: None,
            planned_monthly_cents: None,
            account_ids: vec![],
        },
    )
    .unwrap();
    let wire = wire_out(&conn_a);
    let update_op = wire.last().unwrap().clone();
    let tamper = |field: &str, value: serde_json::Value| {
        let mut v: serde_json::Value = serde_json::from_str(&update_op).unwrap();
        v["command"]["payload"][field] = value;
        serde_json::to_string(&v).unwrap()
    };

    let reports = wire_in(&conn_b, &[tamper("name", serde_json::json!(""))]);
    assert!(
        matches!(
            &reports[0].outcome,
            OpOutcome::Parked { code, .. } if code == "savings-goal.name-required"
        ),
        "重放侧名称守卫与本地同码：{reports:?}"
    );
    let reports = wire_in(
        &conn_b,
        &[tamper("target_amount_cents", serde_json::json!(-5))],
    );
    assert!(
        matches!(
            &reports[0].outcome,
            OpOutcome::Parked { code, .. } if code == "savings-goal.target-amount-positive"
        ),
        "编辑侧金额守卫与本地同码（重复失败投递按 op 幂等覆盖挂起行）：{reports:?}"
    );
    assert_eq!(parked_ops(&conn_b).unwrap().len(), 1, "重复投递不堆积");
    assert_eq!(
        read_goal(&conn_b, &id).unwrap(),
        ("买车".into(), 100_000, None, None, "active".into(), 0, None),
        "守卫挂起不落地，目标行保持合法旧值"
    );

    let reports = wire_in(&conn_b, &wire_out(&conn_a));
    assert!(
        reports
            .iter()
            .all(|r| matches!(r.outcome, OpOutcome::Applied | OpOutcome::Skipped)),
        "合法编辑 op 落地：{reports:?}"
    );
    assert!(parked_ops(&conn_b).unwrap().is_empty(), "成功即出队");
    assert_eq!(read_goal(&conn_a, &id), read_goal(&conn_b, &id));
    assert_eq!(read_ops(&conn_a).unwrap(), read_ops(&conn_b).unwrap());
}

#[test]
fn goal_schema_ahead_op_parks_and_self_heals_after_upgrade() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");

    let id = create_savings_goal(&conn_a, &goal_input("买车", 100_000)).unwrap();
    let wire = wire_out(&conn_a);
    let mut op: serde_json::Value = serde_json::from_str(&wire[0]).unwrap();
    op["schema_version"] = serde_json::json!(op["schema_version"].as_i64().unwrap() + 1);
    let ahead = serde_json::to_string(&op).unwrap();

    let reports = wire_in(&conn_b, &[ahead]);
    assert!(
        matches!(
            &reports[0].outcome,
            OpOutcome::Parked { code, .. } if code == "sync-engine.schema-ahead"
        ),
        "schema 超前挂起并携带码化原因：{reports:?}"
    );
    assert!(read_goal(&conn_b, &id).is_none(), "未执行不落地");
    assert_eq!(parked_ops(&conn_b).unwrap().len(), 1);

    let reports = wire_in(&conn_b, &wire_out(&conn_a));
    assert!(
        reports
            .iter()
            .all(|r| matches!(r.outcome, OpOutcome::Applied | OpOutcome::Skipped)),
        "升级后目标 op 落地：{reports:?}"
    );
    assert!(parked_ops(&conn_b).unwrap().is_empty(), "成功即出队");
    assert!(read_goal(&conn_b, &id).is_some(), "目标行落地");
    assert_eq!(read_ops(&conn_a).unwrap(), read_ops(&conn_b).unwrap());
}

#[test]
fn goal_payload_undecodable_parks_and_never_drops() {
    let conn = test_support::open();
    seed_device(&conn, "dev-b");

    let unknown_action = r#"{"op_id":"op-goal-future","device_id":"dev-x","clock":9,"schema_version":20,"command":{"entity":"goal","payload":{"action":"future_action","id":"g-1"}}}"#;
    let reports = ingest_ops(&conn, &[unknown_action.into()]).unwrap();
    assert!(
        matches!(
            &reports[0].outcome,
            OpOutcome::Parked { code, .. } if code == "sync-engine.op-undecodable"
        ),
        "不可解码挂起并携带码化原因：{reports:?}"
    );
    let parked = parked_ops(&conn).unwrap();
    assert_eq!(parked.len(), 1, "全部入队，零静默丢弃");
    assert_eq!(parked[0].op_id, "op-goal-future", "信封可读则身份保留");
    assert_eq!(parked[0].entity, "goal");
    assert_eq!(parked[0].payload, unknown_action, "载荷原样保存供裁决");
    assert!(read_ops(&conn).unwrap().is_empty(), "挂起不进日志");
}

#[test]
fn goal_legacy_create_payload_replays_with_bound_account() {
    let conn_b = test_support::open();
    seed_device(&conn_b, "dev-b");
    test_support::seed_account(&conn_b, "old-acc", "旧专户", "other", "CNY", 0);
    ledger_accounts::balance::refresh_all_account_balances(&conn_b).unwrap();
    let legacy = r#"{"op_id":"op-goal-legacy","device_id":"dev-x","clock":9,"lww_clock":9,"schema_version":20,"command":{"entity":"goal","payload":{"action":"create","id":"g-legacy","account_id":"old-acc","name":"旧目标","target_amount_cents":100000,"deadline":null}}}"#;
    let reports = ingest_ops(&conn_b, &[legacy.into()]).unwrap();
    assert!(
        matches!(reports[0].outcome, OpOutcome::Applied),
        "旧载荷应落地：{reports:?}"
    );
    assert_eq!(
        goal_account_ids(&conn_b, "g-legacy"),
        vec!["old-acc".to_string()]
    );
}

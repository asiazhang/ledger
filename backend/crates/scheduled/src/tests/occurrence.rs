use super::super::*;
use super::common::{
    create_installment, create_installment_with_interest, create_subscription,
    create_transfer_plan, first_pending_occurrence, occurrence_status, read_txn,
};
use ledger_test_support as test_support;
use rusqlite::{Connection, params};

#[test]
fn execute_occurrence_converts_non_default_currency_to_native() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc-usd", "acc-usd", "cash", "USD", 0);
    test_support::seed_fx_rate_history(&conn, "fxh-occ", "USD", "CNY", "2026-01-12", 7.2);
    let plan_id = create_subscription(&conn, "acc-usd", "USD", 10000, Some("国际订阅"));
    let occ_id = first_pending_occurrence(&conn, &plan_id);

    let txn_id = execute_occurrence(&conn, &occ_id).unwrap();

    let txn = read_txn(&conn, &txn_id);
    assert_eq!(txn.kind, "expense");
    assert_eq!(txn.amount_cents, 10000, "原始币种金额保留");
    assert_eq!(txn.currency_code, "USD");
    assert_eq!(
        txn.amount_native_cents, 72000,
        "本位币金额应经 convert_to_native_on_trade_date 按交易日折算"
    );
    assert_eq!(txn.account_id, "acc-usd");
    assert_eq!(txn.to_account_id, None);
    assert_eq!(txn.note.as_deref(), Some("国际订阅"));
    assert_eq!(txn.date, "2026-01-15");
}

fn inject_txn_insert_failure(conn: &Connection) {
    conn.execute(
        "CREATE TRIGGER block_txn_insert BEFORE INSERT ON transactions \
         BEGIN SELECT RAISE(ABORT, '测试注入：期次落库失败'); END",
        [],
    )
    .unwrap();
}

#[test]
fn execute_occurrence_mid_failure_rolls_back_to_pending() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let plan_id = create_subscription(&conn, "acc", "CNY", 3000, Some("回滚订阅"));
    let occ_id = first_pending_occurrence(&conn, &plan_id);
    inject_txn_insert_failure(&conn);

    let err = execute_occurrence(&conn, &occ_id).unwrap_err();
    assert!(
        err.to_string().contains("测试注入"),
        "应上抛注入的落库错误，实际: {err:?}"
    );

    let txn_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM transactions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(txn_count, 0, "中途失败不应残留交易行");
    let (status, backfilled) = occurrence_status(&conn, &occ_id);
    assert_eq!(status, "pending", "期次应回原状态可重试，不滞留 processing");
    assert_eq!(backfilled, None, "失败不应回填交易 id");

    conn.execute("DROP TRIGGER block_txn_insert", []).unwrap();
    let txn_id = execute_occurrence(&conn, &occ_id).unwrap();
    let (status, backfilled) = occurrence_status(&conn, &occ_id);
    assert_eq!(status, "completed");
    assert_eq!(backfilled.as_deref(), Some(txn_id.as_str()));
}

#[test]
fn execute_subscription_maps_expense_and_completes_occurrence() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let plan_id = create_subscription(&conn, "acc", "CNY", 3000, Some("云服务"));
    let occ_id = first_pending_occurrence(&conn, &plan_id);

    let txn_id = execute_occurrence(&conn, &occ_id).unwrap();

    let txn = read_txn(&conn, &txn_id);
    assert_eq!(txn.kind, "expense");
    assert_eq!(txn.account_id, "acc");
    assert_eq!(txn.category_id, None);
    assert_eq!(txn.note.as_deref(), Some("云服务"));
    assert_eq!(txn.date, "2026-01-15");
    assert_eq!(txn.refund_of_transaction_id, None);

    let (status, backfilled) = occurrence_status(&conn, &occ_id);
    assert_eq!(status, "completed", "期次应流转为 completed");
    assert_eq!(
        backfilled.as_deref(),
        Some(txn_id.as_str()),
        "期次应回填交易 id"
    );
}

#[test]
fn execute_occurrence_keeps_plan_policy_after_soft_delete() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    conn.execute(
        "INSERT INTO insurers (id,name,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('ins-1','人保',?1,?1,1,'test',0)",
        params![test_support::FIXED_NOW],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO policies (id,insurer_id,policy_number,product_name,start_date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('pol-1','ins-1','P001','重疾险','2026-01-01',?1,?1,1,'test',0)",
        params![test_support::FIXED_NOW],
    )
    .unwrap();
    let plan_id = create_plan(
        &conn,
        CreateScheduledInput {
            kind: ScheduledKind::Subscription,
            account_id: "acc".into(),
            category_id: None,
            amount_cents: 3000,
            currency_code: "CNY".into(),
            recurrence_type: RecurrenceType::Monthly,
            recurrence_interval: 1,
            recurrence_day: None,
            start_date: "2026-01-15".into(),
            note: None,
            merchant_id: None,
            policy_id: Some("pol-1".into()),
            total_amount_cents: None,
            total_interest_cents: None,
            total_occurrences: None,
            to_account_id: None,
        },
    )
    .unwrap();
    conn.execute("UPDATE policies SET is_deleted=1 WHERE id='pol-1'", [])
        .unwrap();

    let txn_id = execute_occurrence(&conn, &first_pending_occurrence(&conn, &plan_id)).unwrap();
    let policy_id: Option<String> = conn
        .query_row(
            "SELECT policy_id FROM transactions WHERE id=?1",
            [&txn_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        policy_id.as_deref(),
        Some("pol-1"),
        "模板保单软删后历史引用应继续复制"
    );
}

#[test]
fn execute_transfer_maps_out_and_in_accounts() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc-a", "acc-a", "cash", "CNY", 0);
    test_support::seed_account(&conn, "acc-b", "acc-b", "cash", "CNY", 0);
    let plan_id = create_transfer_plan(&conn, "acc-a", "acc-b", 50000);
    let occ_id = first_pending_occurrence(&conn, &plan_id);

    let txn_id = execute_occurrence(&conn, &occ_id).unwrap();

    let txn = read_txn(&conn, &txn_id);
    assert_eq!(txn.kind, "transfer");
    assert_eq!(txn.account_id, "acc-a", "转出账户");
    assert_eq!(txn.to_account_id.as_deref(), Some("acc-b"), "转入账户");
    assert_eq!(txn.category_id, None);
    assert_eq!(txn.amount_native_cents, 50000);
}

#[test]
fn execute_installments_all_marks_plan_completed() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let plan_id = create_installment(&conn, "acc", 3100, 3);
    let occ_ids: Vec<String> = get_plan_detail(&conn, &plan_id)
        .unwrap()
        .pending_occurrences
        .into_iter()
        .map(|o| o.id)
        .collect();
    assert_eq!(occ_ids.len(), 3);

    let mut txns = Vec::new();
    for occ_id in &occ_ids {
        txns.push(execute_occurrence(&conn, occ_id).unwrap());
    }

    let amounts: Vec<i64> = txns
        .iter()
        .map(|id| read_txn(&conn, id).amount_cents)
        .collect();
    assert_eq!(amounts, vec![1033, 1033, 1034]);
    let mut distinct = txns.clone();
    distinct.dedup();
    assert_eq!(distinct.len(), 3, "每期应落独立交易");

    let plan_status: String = conn
        .query_row(
            "SELECT status FROM scheduled_transactions WHERE id=?1",
            params![plan_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(plan_status, "completed", "全部期次完成应置计划为 completed");
    for occ_id in &occ_ids {
        assert_eq!(occurrence_status(&conn, occ_id).0, "completed");
    }
}

#[test]
fn execute_occurrence_rejects_paused_plan() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let plan_id = create_subscription(&conn, "acc", "CNY", 3000, None);
    update_plan_status(&conn, &plan_id, ScheduledStatus::Paused).unwrap();
    let occ_id = first_pending_occurrence(&conn, &plan_id);

    let err = execute_occurrence(&conn, &occ_id).unwrap_err();
    assert_eq!(err.to_string(), "关联计划未处于活跃状态");
}

#[test]
fn execute_occurrence_with_preexisting_landing_completes_without_second_row() {
    use ledger_transaction::write::writer;

    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc-a", "现金", "cash", "CNY", 0);
    let plan_id = create_subscription(&conn, "acc-a", "CNY", 3000, None);
    let occ_id = first_pending_occurrence(&conn, &plan_id);
    let date: String = conn
        .query_row(
            "SELECT scheduled_date FROM scheduled_transaction_occurrences WHERE id=?1",
            [&occ_id],
            |r| r.get(0),
        )
        .unwrap();
    let landing = occurrence_transaction_id(&plan_id, &date);

    let norm = writer::normalize(
        &conn,
        &writer::Input {
            funding: Vec::new(),
            kind: ledger_transaction::amount::TransactionKind::Expense,
            amount_cents: 3000,
            currency_code: "CNY".into(),
            account_id: Some("acc-a".into()),
            to_account_id: None,
            category_id: None,
            merchant_id: None,
            policy_id: None,
            loan_id: None,
            refund_of_transaction_id: None,
            funding_account_id: None,
            source_order_no: None,
            note: None,
            date: date.clone(),
            fx_rate: None,
            baseline: None,
            purchases: Vec::new(),
        },
    )
    .unwrap();
    writer::insert_row_with_id(&conn, &landing, &norm).unwrap();

    let again = execute_occurrence(&conn, &occ_id).unwrap();
    assert_eq!(again, landing, "执行复用确定性落地身份");
    assert_eq!(
        occurrence_status(&conn, &occ_id),
        ("completed".into(), Some(landing)),
        "期次完成并回填既有落地"
    );
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM transactions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 1, "同一期次只落一笔");
    assert!(
        !ledger_sync_engine::read_ops(&conn)
            .unwrap()
            .iter()
            .any(|op| matches!(
                &op.command,
                ledger_sync_engine::DomainCommand::Scheduled(
                    ledger_scheduled::ScheduledCommand::ExecuteOccurrence { .. }
                )
            )),
        "已落地路径不产出期次 op"
    );
}

#[test]
fn list_plans_aggregates_only_active_failed_occurrences() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let plan_with_failed = create_subscription(&conn, "acc", "CNY", 3000, Some("含失败期次"));
    let clean_plan = create_subscription(&conn, "acc", "CNY", 2000, Some("正常订阅"));
    let occ_ids: Vec<String> = get_plan_detail(&conn, &plan_with_failed)
        .unwrap()
        .pending_occurrences
        .into_iter()
        .take(3)
        .map(|o| o.id)
        .collect();

    conn.execute(
        "UPDATE scheduled_transaction_occurrences SET status='failed' WHERE id IN (?1, ?2)",
        params![occ_ids[0], occ_ids[1]],
    )
    .unwrap();
    conn.execute(
        "UPDATE scheduled_transaction_occurrences SET status='failed', is_deleted=1 WHERE id=?1",
        params![occ_ids[2]],
    )
    .unwrap();

    let plans = list_plans(&conn).unwrap();
    let failed_row = plans
        .iter()
        .find(|p| p.core.id == plan_with_failed)
        .unwrap();
    let clean_row = plans.iter().find(|p| p.core.id == clean_plan).unwrap();
    assert_eq!(failed_row.failed_occurrences, 2);
    assert_eq!(clean_row.failed_occurrences, 0);

    execute_occurrence(&conn, &occ_ids[0]).unwrap();
    let after = list_plans(&conn).unwrap();
    assert_eq!(
        after
            .iter()
            .find(|p| p.core.id == plan_with_failed)
            .unwrap()
            .failed_occurrences,
        1
    );
}

#[test]
fn list_plans_aggregates_completed_occurrences_and_amount() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let plan_id = create_subscription(&conn, "acc", "CNY", 3000, Some("含已完成期次"));
    let clean_plan = create_subscription(&conn, "acc", "CNY", 2000, Some("无已完成期次"));
    let occ_ids: Vec<String> = get_plan_detail(&conn, &plan_id)
        .unwrap()
        .pending_occurrences
        .into_iter()
        .take(4)
        .map(|o| o.id)
        .collect();

    conn.execute(
        "UPDATE scheduled_transaction_occurrences SET status='completed', amount_cents=1111 WHERE id=?1",
        params![occ_ids[0]],
    )
    .unwrap();
    conn.execute(
        "UPDATE scheduled_transaction_occurrences SET status='completed', amount_cents=2222, is_deleted=1 WHERE id=?1",
        params![occ_ids[1]],
    )
    .unwrap();
    conn.execute(
        "UPDATE scheduled_transaction_occurrences SET status='failed', amount_cents=3333 WHERE id=?1",
        params![occ_ids[2]],
    )
    .unwrap();
    conn.execute(
        "UPDATE scheduled_transaction_occurrences SET amount_cents=4444 WHERE id=?1",
        params![occ_ids[3]],
    )
    .unwrap();

    let plans = list_plans(&conn).unwrap();
    let row = plans.iter().find(|p| p.core.id == plan_id).unwrap();
    assert_eq!(row.completed_occurrences, 1, "仅非删除已完成期次计入");
    assert_eq!(row.completed_amount_cents, 1111);
    let clean_row = plans.iter().find(|p| p.core.id == clean_plan).unwrap();
    assert_eq!(clean_row.completed_occurrences, 0);
    assert_eq!(clean_row.completed_amount_cents, 0);

    execute_occurrence(&conn, &occ_ids[3]).unwrap();
    let after = list_plans(&conn).unwrap();
    let after_row = after.iter().find(|p| p.core.id == plan_id).unwrap();
    assert_eq!(
        after_row.completed_occurrences, 2,
        "执行一期后计数应随之更新"
    );
    assert_eq!(after_row.completed_amount_cents, 1111 + 4444);
}

#[test]
fn list_plans_aggregates_earliest_active_pending_occurrence() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let active_plan = create_subscription(&conn, "acc", "CNY", 3000, Some("含待执行期次"));
    let empty_plan = create_subscription(&conn, "acc", "CNY", 2000, Some("无待执行期次"));
    let detail = get_plan_detail(&conn, &active_plan).unwrap();
    let occ0 = &detail.pending_occurrences[0];
    let occ1 = &detail.pending_occurrences[1];

    conn.execute(
        "UPDATE scheduled_transaction_occurrences SET is_deleted=1 WHERE id=?1",
        params![occ0.id],
    )
    .unwrap();
    conn.execute(
        "UPDATE scheduled_transaction_occurrences SET amount_cents=4567 WHERE id=?1",
        params![occ1.id],
    )
    .unwrap();
    conn.execute(
        "UPDATE scheduled_transaction_occurrences SET status='cancelled' WHERE scheduled_transaction_id=?1",
        params![empty_plan],
    )
    .unwrap();

    let plans = list_plans(&conn).unwrap();
    let active_row = plans.iter().find(|p| p.core.id == active_plan).unwrap();
    let empty_row = plans.iter().find(|p| p.core.id == empty_plan).unwrap();
    assert_eq!(
        active_row.next_pending_occurrence,
        Some(NextPendingOccurrence {
            scheduled_date: occ1.scheduled_date.clone(),
            amount_cents: 4567,
        })
    );
    assert_eq!(empty_row.next_pending_occurrence, None);

    execute_occurrence(&conn, &occ1.id).unwrap();
    let after = list_plans(&conn).unwrap();
    let occ2 = &detail.pending_occurrences[2];
    assert_eq!(
        after
            .iter()
            .find(|p| p.core.id == active_plan)
            .unwrap()
            .next_pending_occurrence,
        Some(NextPendingOccurrence {
            scheduled_date: occ2.scheduled_date.clone(),
            amount_cents: occ2.amount_cents,
        })
    );
}

#[test]
fn list_plans_next_pending_breaks_same_date_ties_by_id_asc() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let plan_id = create_subscription(&conn, "acc", "CNY", 3000, Some("同日多期"));
    let detail = get_plan_detail(&conn, &plan_id).unwrap();
    let keep_b = &detail.pending_occurrences[0].id;
    let keep_a = &detail.pending_occurrences[1].id;

    conn.execute(
        "UPDATE scheduled_transaction_occurrences SET is_deleted=1 \
         WHERE scheduled_transaction_id=?1 AND id NOT IN (?2, ?3)",
        params![plan_id, keep_b, keep_a],
    )
    .unwrap();
    conn.execute(
        "UPDATE scheduled_transaction_occurrences \
         SET id='occ-b', scheduled_date='2026-06-01', amount_cents=2222 WHERE id=?1",
        params![keep_b],
    )
    .unwrap();
    conn.execute(
        "UPDATE scheduled_transaction_occurrences \
         SET id='occ-a', scheduled_date='2026-06-01', amount_cents=1111 WHERE id=?1",
        params![keep_a],
    )
    .unwrap();

    let plans = list_plans(&conn).unwrap();
    assert_eq!(
        plans
            .iter()
            .find(|p| p.core.id == plan_id)
            .unwrap()
            .next_pending_occurrence,
        Some(NextPendingOccurrence {
            scheduled_date: "2026-06-01".to_string(),
            amount_cents: 1111,
        })
    );
}

#[test]
fn installment_with_interest_keeps_single_expense_per_occurrence_and_exposes_total_interest() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let plan_id = create_installment_with_interest(&conn, "acc", 10102, Some(101), 3);

    let list = list_plans(&conn).unwrap();
    let row = list.iter().find(|p| p.core.id == plan_id).unwrap();
    assert_eq!(row.total_amount_cents, Some(10102));
    assert_eq!(row.total_interest_cents, Some(101));

    let detail = get_plan_detail(&conn, &plan_id).unwrap();
    assert_eq!(detail.extension["total_amount_cents"], 10102);
    assert_eq!(detail.extension["total_interest_cents"], 101);
    let occ_ids: Vec<String> = detail
        .pending_occurrences
        .into_iter()
        .map(|o| o.id)
        .collect();
    let txns: Vec<String> = occ_ids
        .iter()
        .map(|id| execute_occurrence(&conn, id).unwrap())
        .collect();
    let amounts: Vec<i64> = txns
        .iter()
        .map(|id| read_txn(&conn, id).amount_cents)
        .collect();
    assert_eq!(amounts, vec![3367, 3367, 3368]);
    let total_txns: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transactions WHERE is_deleted=0",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(total_txns, 3);
}

#[test]
fn installment_interest_validates_bounds_and_defaults_legacy_json_to_zero() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);

    let base_input = |interest: Option<i64>| CreateScheduledInput {
        kind: ScheduledKind::Installment,
        account_id: "acc".into(),
        category_id: None,
        amount_cents: 1000,
        currency_code: "CNY".into(),
        recurrence_type: RecurrenceType::Monthly,
        recurrence_interval: 1,
        recurrence_day: None,
        start_date: "2026-01-15".into(),
        note: None,
        merchant_id: None,
        policy_id: None,
        total_amount_cents: Some(3000),
        total_interest_cents: interest,
        total_occurrences: Some(3),
        to_account_id: None,
    };

    let neg_err = create_plan(&conn, base_input(Some(-1))).unwrap_err();
    assert_eq!(
        neg_err.code(),
        Some("scheduled-plan.installment-interest-negative")
    );

    let eq_err = create_plan(&conn, base_input(Some(3000))).unwrap_err();
    assert_eq!(
        eq_err.code(),
        Some("scheduled-plan.installment-interest-exceeds-total")
    );

    let over_err = create_plan(&conn, base_input(Some(3500))).unwrap_err();
    assert_eq!(
        over_err.code(),
        Some("scheduled-plan.installment-interest-exceeds-total")
    );

    let legacy_json = r#"{
        "kind":"installment",
        "account_id":"acc",
        "category_id":null,
        "amount_cents":1000,
        "currency_code":"CNY",
        "recurrence_type":"monthly",
        "recurrence_interval":1,
        "recurrence_day":null,
        "start_date":"2026-01-15",
        "note":null,
        "merchant_id":null,
        "policy_id":null,
        "total_amount_cents":3000,
        "total_occurrences":3,
        "to_account_id":null
    }"#;
    let legacy: CreateScheduledInput = serde_json::from_str(legacy_json).unwrap();
    assert_eq!(legacy.total_interest_cents, None);
    let legacy_id = create_plan(&conn, legacy).unwrap();
    let detail = get_plan_detail(&conn, &legacy_id).unwrap();
    assert_eq!(detail.extension["total_interest_cents"], 0);
}

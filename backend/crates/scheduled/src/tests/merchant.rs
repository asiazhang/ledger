use super::super::*;
use super::common::{first_pending_occurrence, read_txn};
use ledger_test_support as test_support;
use rusqlite::Connection;
use rusqlite::params;

fn insert_merchant(conn: &Connection, name: &str) -> String {
    let id = format!("mer-{name}");
    conn.execute(
        "INSERT INTO merchants (id,name,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,?3,?3,1,'test',0)",
        params![id, name, test_support::FIXED_NOW],
    )
    .unwrap();
    id
}

fn soft_delete_merchant(conn: &Connection, id: &str) {
    ledger_merchants::delete_merchant(conn, id).unwrap();
}

fn create_subscription_with_merchant(
    conn: &Connection,
    account_id: &str,
    merchant_id: &str,
) -> String {
    create_plan(
        conn,
        CreateScheduledInput {
            kind: ScheduledKind::Subscription,
            account_id: account_id.into(),
            category_id: None,
            amount_cents: 3000,
            currency_code: "CNY".into(),
            recurrence_type: RecurrenceType::Monthly,
            recurrence_interval: 1,
            recurrence_day: None,
            start_date: "2026-01-15".into(),
            note: None,
            merchant_id: Some(merchant_id.into()),
            policy_id: None,
            total_amount_cents: None,
            total_interest_cents: None,
            total_occurrences: None,
            to_account_id: None,
        },
    )
    .unwrap()
}

#[test]
fn occurrence_keeps_plan_merchant_after_soft_delete() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let merchant_id = insert_merchant(&conn, "京东");
    let plan_id = create_subscription_with_merchant(&conn, "acc", &merchant_id);

    let txn1 = execute_occurrence(&conn, &first_pending_occurrence(&conn, &plan_id)).unwrap();
    assert_eq!(
        read_txn(&conn, &txn1).merchant_id.as_deref(),
        Some(merchant_id.as_str())
    );

    soft_delete_merchant(&conn, &merchant_id);
    let occ_ids: Vec<String> = get_plan_detail(&conn, &plan_id)
        .unwrap()
        .pending_occurrences
        .into_iter()
        .map(|o| o.id)
        .collect();
    let txn2 = execute_occurrence(&conn, &occ_ids[0]).unwrap();
    assert_eq!(
        read_txn(&conn, &txn2).merchant_id.as_deref(),
        Some(merchant_id.as_str()),
        "软删后历史引用应继续复制"
    );
}

fn update_subscription_input(
    conn: &Connection,
    plan_id: &str,
    merchant_id: Option<String>,
) -> UpdateSubscriptionInput {
    let (account_id, category_id, note): (String, Option<String>, Option<String>) = conn
        .query_row(
            "SELECT account_id,category_id,note FROM scheduled_transactions WHERE id=?1",
            params![plan_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    UpdateSubscriptionInput {
        id: plan_id.into(),
        account_id,
        category_id,
        note,
        merchant_id,
        amount_cents: false,
        total_amount_cents: false,
        total_interest_cents: false,
    }
}

#[test]
fn update_subscription_keeps_soft_deleted_merchant_reference() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let merchant_id = insert_merchant(&conn, "京东");
    let plan_id = create_subscription_with_merchant(&conn, "acc", &merchant_id);
    soft_delete_merchant(&conn, &merchant_id);

    let mut input = update_subscription_input(&conn, &plan_id, Some(merchant_id.clone()));
    input.note = Some("改备注".into());
    update_subscription(&conn, input).expect("保持软删商户引用不应失败");
    let kept: Option<String> = conn
        .query_row(
            "SELECT merchant_id FROM subscription_plans WHERE scheduled_transaction_id=?1",
            params![plan_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(kept.as_deref(), Some(merchant_id.as_str()));
}

#[test]
fn update_subscription_rejects_soft_deleted_new_merchant() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let mer_a = insert_merchant(&conn, "商户A");
    let mer_b = insert_merchant(&conn, "商户B");
    let plan_id = create_subscription_with_merchant(&conn, "acc", &mer_a);
    soft_delete_merchant(&conn, &mer_b);

    let err = update_subscription(
        &conn,
        update_subscription_input(&conn, &plan_id, Some(mer_b)),
    )
    .expect_err("改到软删商户应被拒绝");
    assert!(
        err.to_string().contains("商户不存在或已删除"),
        "实际: {err}"
    );
}

#[test]
fn update_subscription_clears_merchant() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let merchant_id = insert_merchant(&conn, "京东");
    let plan_id = create_subscription_with_merchant(&conn, "acc", &merchant_id);

    update_subscription(&conn, update_subscription_input(&conn, &plan_id, None)).unwrap();
    let cleared: Option<String> = conn
        .query_row(
            "SELECT merchant_id FROM subscription_plans WHERE scheduled_transaction_id=?1",
            params![plan_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(cleared, None, "清空商户应置空扩展表 merchant_id");
}

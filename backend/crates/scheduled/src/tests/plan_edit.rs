use super::super::*;
use super::common::create_subscription;
use ledger_test_support as test_support;
use rusqlite::params;

#[test]
fn update_subscription_rejects_amount_field_including_explicit_null() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc", "acc", "cash", "CNY", 0);
    let plan_id = create_subscription(&conn, "acc", "CNY", 3000, Some("视频会员"));

    let payloads = [
        r#"{"id":"{id}","account_id":"acc","note":"x","amount_cents":5000}"#,
        r#"{"id":"{id}","account_id":"acc","note":"x","amount_cents":null}"#,
        r#"{"id":"{id}","account_id":"acc","note":"x","total_amount_cents":null}"#,
        r#"{"id":"{id}","account_id":"acc","note":"x","total_interest_cents":null}"#,
        r#"{"id":"{id}","account_id":"acc","note":"x","total_interest_cents":100}"#,
    ];
    for payload in payloads {
        let json = payload.replace("{id}", &plan_id);
        let input: UpdateSubscriptionInput = serde_json::from_str(&json)
            .unwrap_or_else(|e| panic!("反序列化应成功（拒绝发生在领域层）: {e}"));
        let err =
            update_subscription(&conn, input).expect_err("携带金额字段的编辑请求应被显式拒绝");
        assert!(
            err.to_string().contains("改价 = 取消旧计划 + 新建"),
            "拒绝信息应提示改价路径: {err}"
        );
    }

    let (note, amount): (Option<String>, i64) = conn
        .query_row(
            "SELECT note,amount_cents FROM scheduled_transactions WHERE id=?1",
            params![plan_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(note.as_deref(), Some("视频会员"), "备注不应被改动");
    assert_eq!(amount, 3000, "金额不应被改动");
}

#[test]
fn update_subscription_rejects_cross_currency_account_and_allows_same_currency() {
    let conn = crate::tests::common::open();
    test_support::seed_account(&conn, "acc-cny", "acc-cny", "cash", "CNY", 0);
    test_support::seed_account(&conn, "acc-cny-2", "acc-cny-2", "cash", "CNY", 0);
    test_support::seed_account(&conn, "acc-usd", "acc-usd", "cash", "USD", 0);
    let plan_id = create_subscription(&conn, "acc-cny", "CNY", 3000, Some("视频会员"));

    let err = update_subscription(
        &conn,
        UpdateSubscriptionInput {
            id: plan_id.clone(),
            account_id: "acc-usd".into(),
            category_id: None,
            note: Some("改道美元账户".into()),
            merchant_id: None,
            amount_cents: false,
            total_amount_cents: false,
            total_interest_cents: false,
        },
    )
    .expect_err("异币种账户更新应被拒绝");
    assert_eq!(err.code(), Some("scheduled-plan.account-currency-mismatch"));

    let (account_id, note): (String, Option<String>) = conn
        .query_row(
            "SELECT account_id,note FROM scheduled_transactions WHERE id=?1",
            params![plan_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(account_id, "acc-cny", "被拒后账户不应被改动");
    assert_eq!(note.as_deref(), Some("视频会员"), "被拒后备注不应被改动");

    update_subscription(
        &conn,
        UpdateSubscriptionInput {
            id: plan_id.clone(),
            account_id: "acc-cny-2".into(),
            category_id: None,
            note: Some("改道同币种账户".into()),
            merchant_id: None,
            amount_cents: false,
            total_amount_cents: false,
            total_interest_cents: false,
        },
    )
    .expect("同币种账户更新应放行");
    let account_id: String = conn
        .query_row(
            "SELECT account_id FROM scheduled_transactions WHERE id=?1",
            params![plan_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(account_id, "acc-cny-2");
}

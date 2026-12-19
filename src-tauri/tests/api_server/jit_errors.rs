use axum::Router;
use axum::http::StatusCode;

use crate::common::{
    batch_body, create_account_via_api, create_account_via_api_with_type, get_json, get_status,
    post_batch, post_instrument, put_transaction_via_api, setup_app,
};

async fn assert_jit_message_and_pointer(
    app: &Router,
    message: &str,
    expected_hints: &[&str],
    expected_knowledge_path: &str,
) {
    for hint in expected_hints {
        assert!(
            message.contains(hint),
            "错误 message 应包含修正指引 {hint:?}，实际: {message:?}"
        );
    }
    assert!(
        message.contains(expected_knowledge_path),
        "错误 message 应指向真实知识端点 {expected_knowledge_path:?}，实际: {message:?}"
    );
    assert_eq!(
        get_status(app, expected_knowledge_path).await,
        StatusCode::OK,
        "引用的知识端点 {expected_knowledge_path} 必须真实可访问"
    );
}

async fn seed_expense_id(app: &Router, account_id: &str) -> String {
    let tx = format!(
        r#"{{"kind":"expense","amount_cents":1000,"currency_code":"CNY","account_id":"{account_id}","date":"2026-07-01"}}"#
    );
    let created = post_batch(app, batch_body(&[&tx], None)).await;
    assert_eq!(created[0]["success"], true, "{created:?}");
    created[0]["id"].as_str().unwrap().to_string()
}

async fn seed_split_tx(app: &Router) -> (String, String, String) {
    let inv = create_account_via_api_with_type(app, "证券账户", "investment").await;
    let (status, bytes) = post_instrument(
        app,
        r#"{"symbol":"000001","type":"fund","name":"测试基金"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{bytes:?}");
    let inst_id: String = serde_json::from_slice(&bytes).unwrap();
    let buy = format!(
        r#"{{"kind":"buy","amount_cents":10000,"currency_code":"CNY","account_id":"{inv}","instrument_id":"{inst_id}","quantity":100.0,"date":"2026-01-10"}}"#
    );
    let split = format!(
        r#"{{"kind":"split","amount_cents":0,"currency_code":"CNY","account_id":"{inv}","instrument_id":"{inst_id}","quantity":10.0,"date":"2026-02-01"}}"#
    );
    let created = post_batch(app, batch_body(&[&buy, &split], None)).await;
    assert_eq!(created[0]["success"], true, "{created:?}");
    assert_eq!(created[1]["success"], true, "{created:?}");
    let split_id = created[1]["id"].as_str().unwrap().to_string();
    (inv, inst_id, split_id)
}

#[tokio::test]
async fn funding_account_conflict_returns_jit_fix_and_pointer() {
    let (app, _) = setup_app();
    let cash = create_account_via_api(&app, "现金账户").await;
    let id = seed_expense_id(&app, &cash).await;

    let body = format!(
        r#"{{"kind":"expense","amount_cents":1000,"currency_code":"CNY","account_id":"{cash}","date":"2026-07-01","funding":[{{"account_id":"{cash}","amount_cents":1000}}]}}"#
    );
    let (status, bytes) = put_transaction_via_api(&app, &id, &body).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "transaction.funding-account-conflict");
    assert!(err.get("params").is_none());
    let msg = err["message"].as_str().unwrap();
    assert_jit_message_and_pointer(
        &app,
        msg,
        &["移除 account_id", "移除 funding"],
        "/api/v1/knowledge/orders",
    )
    .await;

    let batch = post_batch(&app, batch_body(&[&body], Some(false))).await;
    assert_eq!(batch[0]["success"], false);
    assert_jit_message_and_pointer(
        &app,
        batch[0]["error"].as_str().unwrap(),
        &["移除 account_id", "移除 funding"],
        "/api/v1/knowledge/orders",
    )
    .await;
}

#[tokio::test]
async fn merchant_id_and_name_conflict_returns_jit_fix_and_pointer() {
    let (app, _) = setup_app();
    let cash = create_account_via_api(&app, "现金账户").await;
    let id = seed_expense_id(&app, &cash).await;

    let body = format!(
        r#"{{"kind":"expense","amount_cents":1000,"currency_code":"CNY","account_id":"{cash}","date":"2026-07-01","merchant_id":"m1","merchant_name":"盒马"}}"#
    );
    let (status, bytes) = put_transaction_via_api(&app, &id, &body).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "transaction.merchant-id-and-name-conflict");
    assert!(err.get("params").is_none());
    assert_jit_message_and_pointer(
        &app,
        err["message"].as_str().unwrap(),
        &["只保留其中之一"],
        "/api/v1/knowledge",
    )
    .await;

    let batch = post_batch(&app, batch_body(&[&body], Some(false))).await;
    assert_eq!(batch[0]["success"], false);
    assert_jit_message_and_pointer(
        &app,
        batch[0]["error"].as_str().unwrap(),
        &["只保留其中之一"],
        "/api/v1/knowledge",
    )
    .await;
}

#[tokio::test]
async fn currency_mismatch_returns_jit_fix_and_pointer() {
    let (app, _) = setup_app();
    let cash = create_account_via_api(&app, "现金账户").await;
    let id = seed_expense_id(&app, &cash).await;

    let body = format!(
        r#"{{"kind":"expense","amount_cents":1000,"currency_code":"HKD","account_id":"{cash}","date":"2026-07-01"}}"#
    );
    let (status, bytes) = put_transaction_via_api(&app, &id, &body).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "transaction.currency-mismatch");
    assert_eq!(err["params"], serde_json::json!(["CNY", "HKD"]));
    assert_jit_message_and_pointer(
        &app,
        err["message"].as_str().unwrap(),
        &["GET /api/v1/accounts", "currency_code", "两笔"],
        "/api/v1/knowledge",
    )
    .await;

    let batch = post_batch(&app, batch_body(&[&body], None)).await;
    assert_eq!(batch[0]["success"], false);
    assert_jit_message_and_pointer(
        &app,
        batch[0]["error"].as_str().unwrap(),
        &["GET /api/v1/accounts", "currency_code", "两笔"],
        "/api/v1/knowledge",
    )
    .await;
}

#[tokio::test]
async fn investment_merchant_unsupported_returns_jit_fix_and_pointer() {
    let (app, _) = setup_app();
    let (inv, inst_id, split_id) = seed_split_tx(&app).await;

    let body = format!(
        r#"{{"kind":"split","amount_cents":0,"currency_code":"CNY","account_id":"{inv}","instrument_id":"{inst_id}","quantity":10.0,"date":"2026-02-01","merchant_name":"京东"}}"#
    );
    let (status, bytes) = put_transaction_via_api(&app, &split_id, &body).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "transaction.merchant-unsupported");
    assert_eq!(err["params"], serde_json::json!(["split"]));
    assert_jit_message_and_pointer(
        &app,
        err["message"].as_str().unwrap(),
        &["移除 merchant_name", "merchant_id"],
        "/api/v1/knowledge/investment",
    )
    .await;

    let batch = post_batch(&app, batch_body(&[&body], Some(false))).await;
    assert_eq!(batch[0]["success"], false);
    assert_jit_message_and_pointer(
        &app,
        batch[0]["error"].as_str().unwrap(),
        &["移除 merchant_name", "merchant_id"],
        "/api/v1/knowledge/investment",
    )
    .await;
}

#[tokio::test]
async fn fund_market_forbidden_returns_jit_fix_and_pointer() {
    let (app, _) = setup_app();

    let (status, bytes) = post_instrument(
        &app,
        r#"{"symbol":"000001","type":"fund","name":"测试基金","market":"sh"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "instrument.fund-market-forbidden");
    assert_eq!(err["params"], serde_json::json!(["sh"]));
    assert_jit_message_and_pointer(
        &app,
        err["message"].as_str().unwrap(),
        &["省略 market", "unknown"],
        "/api/v1/knowledge/investment",
    )
    .await;
}

#[tokio::test]
async fn split_field_guards_return_jit_fix_and_pointer() {
    let (app, _) = setup_app();
    let (inv, inst_id, split_id) = seed_split_tx(&app).await;

    let cases = [
        (
            format!(
                r#"{{"kind":"split","amount_cents":0,"currency_code":"CNY","account_id":"{inv}","instrument_id":"{inst_id}","quantity":10.0,"date":"2026-02-01","price_cents":10000}}"#
            ),
            "trade.split-price-forbidden",
            vec!["移除 price_cents"],
        ),
        (
            format!(
                r#"{{"kind":"split","amount_cents":0,"currency_code":"CNY","account_id":"{inv}","instrument_id":"{inst_id}","quantity":10.0,"date":"2026-02-01","fee_cents":1}}"#
            ),
            "trade.split-fee-forbidden",
            vec!["移除 fee_cents", "设为 0"],
        ),
        (
            format!(
                r#"{{"kind":"split","amount_cents":100,"currency_code":"CNY","account_id":"{inv}","instrument_id":"{inst_id}","quantity":10.0,"date":"2026-02-01"}}"#
            ),
            "trade.split-amount-forbidden",
            vec!["amount_cents 设为 0"],
        ),
    ];

    for (body, expected_code, hints) in cases {
        let (status, bytes) = put_transaction_via_api(&app, &split_id, &body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{expected_code}");
        let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(err["code"], expected_code);
        assert!(err.get("params").is_none());
        assert_jit_message_and_pointer(
            &app,
            err["message"].as_str().unwrap(),
            &hints,
            "/api/v1/knowledge/investment/split",
        )
        .await;

        let batch = post_batch(&app, batch_body(&[&body], Some(false))).await;
        assert_eq!(batch[0]["success"], false, "{expected_code}");
        assert_jit_message_and_pointer(
            &app,
            batch[0]["error"].as_str().unwrap(),
            &hints,
            "/api/v1/knowledge/investment/split",
        )
        .await;
    }
}

#[tokio::test]
async fn pagination_bounds_return_jit_fix_and_pointer() {
    let (app, _) = setup_app();

    let (status, err) = get_json(&app, "/api/v1/transactions?page_size=101").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(err["code"], "transaction.page-size-over-cap");
    assert_eq!(err["params"], serde_json::json!(["101", "100"]));
    assert_jit_message_and_pointer(
        &app,
        err["message"].as_str().unwrap(),
        &["<= 100", "page"],
        "/api/v1/knowledge",
    )
    .await;

    for limit in ["101", "-1"] {
        let (status, err) = get_json(&app, &format!("/api/v1/transactions?limit={limit}")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(err["code"], "transaction.limit-out-of-range");
        assert_eq!(err["params"], serde_json::json!([limit, "100"]));
        assert_jit_message_and_pointer(
            &app,
            err["message"].as_str().unwrap(),
            &["0..=100", "page/page_size"],
            "/api/v1/knowledge",
        )
        .await;
    }
}

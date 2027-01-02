use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use tower::ServiceExt;

use crate::common::{
    authed_builder, batch_body, body_to_bytes, create_account_via_api, create_category_via_api,
    get_json, post_batch, setup_app, setup_locked_app,
};

async fn create_item(app: &Router, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/items")
                .header("content-type", "application/json")
                .body(Body::from(body.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

async fn update_item(app: &Router, id: &str, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri(format!("/api/v1/items/{id}"))
                .header("content-type", "application/json")
                .body(Body::from(body.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

async fn dispose_item(app: &Router, id: &str, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri(format!("/api/v1/items/{id}/dispose"))
                .header("content-type", "application/json")
                .body(Body::from(body.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

async fn delete_item(app: &Router, id: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri(format!("/api/v1/items/{id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

async fn create_tx(app: &Router, kind: &str, date: &str, amount_cents: i64) -> String {
    let acct = create_account_via_api(app, &format!("acct-{kind}-{date}")).await;
    let cat_type = if kind == "income" {
        "income"
    } else {
        "expense"
    };
    let cat = create_category_via_api(
        app,
        &format!(r#"{{"name":"cat-{kind}-{date}","kind":"{cat_type}"}}"#),
    )
    .await;
    let tx_json = format!(
        r#"{{"kind":"{kind}","date":"{date}","amount_cents":{amount_cents},"currency_code":"CNY","account_id":"{acct}","category_id":"{cat}"}}"#
    );
    let results = post_batch(app, batch_body(&[tx_json.as_str()], None)).await;
    results[0]["id"].as_str().unwrap().to_string()
}

fn error_code(bytes: &[u8]) -> String {
    let v: serde_json::Value = serde_json::from_slice(bytes).unwrap();
    v["code"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn item_crud_cost_dispose_and_delete_flow() {
    let (app, _) = setup_app();
    let tx_id = create_tx(&app, "expense", "2026-01-01", 100000).await;

    let (status, bytes) = create_item(
        &app,
        &format!(
            r#"{{"name":"咖啡机","purchase_date":"2025-05-05","total_cost_cents":123,"currency_code":"USD","note":"购入","purchase_transaction_id":"{tx_id}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let item_id: String = serde_json::from_slice(&bytes).unwrap();

    let (status, items) = get_json(&app, "/api/v1/items").await;
    assert_eq!(status, StatusCode::OK);
    let list = items.as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["id"], item_id);
    assert_eq!(list[0]["name"], "咖啡机");
    assert_eq!(list[0]["purchase_date"], "2026-01-01");
    assert_eq!(list[0]["total_cost_cents"], 100000);
    assert_eq!(list[0]["currency_code"], "CNY");
    assert_eq!(list[0]["cost_native_cents"], 100000);
    assert_eq!(list[0]["status"], "in_use");
    assert_eq!(list[0]["purchase_transaction_id"], tx_id);
    assert!(list[0]["used_days"].as_i64().unwrap() >= 1);
    assert_eq!(list[0]["numerator_cents"], 100000);

    let (status, cost_ref) = get_json(
        &app,
        &format!("/api/v1/items/{item_id}/cost?reference_date=2026-01-10"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(cost_ref["used_days"], 10);
    assert_eq!(cost_ref["numerator_cents"], 100000);
    assert_eq!(cost_ref["per_day_cents"], 10000.0);

    let (status, cost_default) = get_json(&app, &format!("/api/v1/items/{item_id}/cost")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(cost_default["used_days"], list[0]["used_days"]);

    let (status, _) = update_item(
        &app,
        &item_id,
        r#"{"name":"咖啡机 Pro","purchase_date":"2026-01-01","total_cost_cents":120000,"currency_code":"CNY","note":"含维修配件","purchase_transaction_id":null}"#,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, items) = get_json(&app, "/api/v1/items").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(items[0]["name"], "咖啡机 Pro");
    assert_eq!(items[0]["total_cost_cents"], 120000);
    assert_eq!(items[0]["note"], "含维修配件");
    assert_eq!(items[0]["purchase_transaction_id"], tx_id);

    let (status, _) = dispose_item(
        &app,
        &item_id,
        r#"{"disposal_date":"2026-01-10","residual_value_cents":20000,"disposal_method":"sold"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, items) = get_json(&app, "/api/v1/items").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(items[0]["status"], "disposed");
    assert_eq!(items[0]["disposal_date"], "2026-01-10");
    assert_eq!(items[0]["residual_value_cents"], 20000);
    assert_eq!(items[0]["used_days"], 10);
    assert_eq!(items[0]["numerator_cents"], 100000);
    assert_eq!(items[0]["per_day_cents"], 10000.0);

    let (status, _) = delete_item(&app, &item_id).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, items) = get_json(&app, "/api/v1/items").await;
    assert_eq!(status, StatusCode::OK);
    assert!(items.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn item_create_negative_purchase_link_invariants() {
    let (app, _) = setup_app();

    let (status, bytes) = create_item(
        &app,
        r#"{"name":"无交易物品","purchase_date":"2026-01-01","total_cost_cents":1000,"currency_code":"CNY","note":null,"purchase_transaction_id":null}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code(&bytes), "item.purchase-link-required");

    let income_tx_id = create_tx(&app, "income", "2026-01-02", 50000).await;
    let (status, bytes) = create_item(
        &app,
        &format!(
            r#"{{"name":"收入绑定","purchase_date":"2026-01-02","total_cost_cents":50000,"currency_code":"CNY","note":null,"purchase_transaction_id":"{income_tx_id}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code(&bytes), "item.purchase-tx-not-expense");

    let (status, bytes) = create_item(
        &app,
        r#"{"name":"不存在交易","purchase_date":"2026-01-02","total_cost_cents":1000,"currency_code":"CNY","note":null,"purchase_transaction_id":"missing-tx-id"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code(&bytes), "item.purchase-tx-not-found");

    let deleted_tx_id = create_tx(&app, "expense", "2026-01-03", 20000).await;
    let del_res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri(format!("/api/v1/transactions/{deleted_tx_id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(del_res.status(), StatusCode::OK);
    let (status, bytes) = create_item(
        &app,
        &format!(
            r#"{{"name":"已删交易","purchase_date":"2026-01-03","total_cost_cents":20000,"currency_code":"CNY","note":null,"purchase_transaction_id":"{deleted_tx_id}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code(&bytes), "item.purchase-tx-not-found");

    let expense_tx_id = create_tx(&app, "expense", "2026-01-04", 30000).await;
    let (status, _) = create_item(
        &app,
        &format!(
            r#"{{"name":"首次绑定","purchase_date":"2026-01-04","total_cost_cents":30000,"currency_code":"CNY","note":null,"purchase_transaction_id":"{expense_tx_id}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, bytes) = create_item(
        &app,
        &format!(
            r#"{{"name":"重复绑定","purchase_date":"2026-01-04","total_cost_cents":30000,"currency_code":"CNY","note":null,"purchase_transaction_id":"{expense_tx_id}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code(&bytes), "item.purchase-link-taken");
}

#[tokio::test]
async fn item_missing_id_returns_404() {
    let (app, _) = setup_app();

    let (status, bytes) = {
        let res = app
            .clone()
            .oneshot(
                authed_builder()
                    .uri("/api/v1/items/missing-item/cost")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let s = res.status();
        let b = body_to_bytes(res.into_body()).await;
        (s, b)
    };
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(error_code(&bytes), "item.not-found");

    let (status, bytes) = update_item(
        &app,
        "missing-item",
        r#"{"name":"x","purchase_date":"2026-01-01","total_cost_cents":100,"currency_code":"CNY","note":null,"purchase_transaction_id":null}"#,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(error_code(&bytes), "item.not-found");

    let (status, bytes) = dispose_item(
        &app,
        "missing-item",
        r#"{"disposal_date":"2026-01-02","residual_value_cents":0,"disposal_method":"sold"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(error_code(&bytes), "item.not-found");

    let (status, bytes) = delete_item(&app, "missing-item").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(error_code(&bytes), "item.not-found");
}

#[tokio::test]
async fn item_endpoints_require_auth_and_respect_lock_gate() {
    let (app, _) = setup_app();
    let locked = setup_locked_app();
    let routes = [
        ("GET", "/api/v1/items"),
        ("GET", "/api/v1/items/x/cost"),
        ("POST", "/api/v1/items"),
        ("PUT", "/api/v1/items/x"),
        ("POST", "/api/v1/items/x/dispose"),
        ("DELETE", "/api/v1/items/x"),
        ("GET", "/api/v1/knowledge/item"),
    ];

    for (method, path) in routes {
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header("host", "127.0.0.1:9527")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED, "{method} {path}");

        let res = locked
            .clone()
            .oneshot(
                authed_builder()
                    .method(method)
                    .uri(path)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::BAD_REQUEST, "{method} {path}");
        let bytes = body_to_bytes(res.into_body()).await;
        assert_eq!(error_code(&bytes), "encryption.locked", "{method} {path}");
    }
}

#[tokio::test]
async fn item_contract_flattens_item_with_daily_cost_schema() {
    let (app, _) = setup_app();
    let (status, contract) = get_json(&app, "/api/v1/contract/item").await;
    assert_eq!(status, StatusCode::OK);
    let flattened = &contract["schemas"]["ItemWithDailyCost"];
    let obj = flattened
        .as_object()
        .expect("ItemWithDailyCost 应展平为对象字段映射");
    for field in [
        "id",
        "name",
        "purchase_date",
        "total_cost_cents",
        "currency_code",
        "cost_native_cents",
        "status",
        "used_days",
        "numerator_cents",
        "per_day_cents",
    ] {
        assert!(obj.contains_key(field), "缺少展平字段 {field}: {obj:?}");
    }
    assert!(obj.contains_key("purchase_transaction_id?"));
    assert!(obj.contains_key("category_id?"));
}

async fn update_tx(app: &Router, id: &str, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri(format!("/api/v1/transactions/{id}"))
                .header("content-type", "application/json")
                .body(Body::from(body.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

#[tokio::test]
async fn updating_linked_transaction_syncs_item_and_enforces_invariants() {
    let (app, _) = setup_app();
    let acct = create_account_via_api(&app, "item-sync-acct").await;
    let cat = create_category_via_api(&app, r#"{"name":"数码","kind":"expense"}"#).await;
    let inc_cat = create_category_via_api(&app, r#"{"name":"收入","kind":"income"}"#).await;
    let tx_json = format!(
        r#"{{"kind":"expense","date":"2026-01-10","amount_cents":100000,"currency_code":"CNY","account_id":"{acct}","category_id":"{cat}","note":"原备注"}}"#
    );
    let results = post_batch(&app, batch_body(&[tx_json.as_str()], None)).await;
    let tx_id = results[0]["id"].as_str().unwrap().to_string();

    let (status, bytes) = create_item(
        &app,
        &format!(
            r#"{{"name":"自定义物品名","purchase_date":"2026-01-10","total_cost_cents":100000,"currency_code":"CNY","purchase_transaction_id":"{tx_id}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let item_id: String = serde_json::from_slice(&bytes).unwrap();

    let (status, _) = update_tx(
        &app,
        &tx_id,
        &format!(
            r#"{{"kind":"expense","date":"2026-01-12","amount_cents":120000,"currency_code":"CNY","account_id":"{acct}","category_id":"{cat}","note":"原备注"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, list) = get_json(&app, "/api/v1/items").await;
    let item = list
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["id"] == item_id)
        .unwrap();
    assert_eq!(item["name"], "自定义物品名");
    assert_eq!(item["purchase_date"], "2026-01-12");
    assert_eq!(item["total_cost_cents"], 120000);
    assert_eq!(item["cost_native_cents"], 120000);

    let (status, _) = update_tx(
        &app,
        &tx_id,
        &format!(
            r#"{{"kind":"expense","date":"2026-01-12","amount_cents":120000,"currency_code":"CNY","account_id":"{acct}","category_id":"{cat}","note":"新咖啡机"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, list) = get_json(&app, "/api/v1/items").await;
    let item = list
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["id"] == item_id)
        .unwrap();
    assert_eq!(item["name"], "新咖啡机");

    let (status, bytes) = update_tx(
        &app,
        &tx_id,
        &format!(
            r#"{{"kind":"income","date":"2026-01-12","amount_cents":120000,"currency_code":"CNY","account_id":"{acct}","category_id":"{inc_cat}","note":"新咖啡机"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code(&bytes), "item.purchase-tx-not-expense");

    let (status, _) = dispose_item(
        &app,
        &item_id,
        r#"{"disposal_date":"2026-01-20","residual_value_cents":10000,"disposal_method":"sold","disposal_note":"二手平台"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, list) = get_json(&app, "/api/v1/items").await;
    let item = list
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["id"] == item_id)
        .unwrap();
    assert_eq!(item["disposal_method"], "sold");
    assert_eq!(item["disposal_note"], "二手平台");

    let (status, bytes) = update_tx(
        &app,
        &tx_id,
        &format!(
            r#"{{"kind":"expense","date":"2026-01-25","amount_cents":120000,"currency_code":"CNY","account_id":"{acct}","category_id":"{cat}","note":"新咖啡机"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code(&bytes), "item.purchase-after-disposal");

    let (_, list) = get_json(&app, "/api/v1/items").await;
    let item = list
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["id"] == item_id)
        .unwrap();
    assert_eq!(item["purchase_date"], "2026-01-12");

    let res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri(format!("/api/v1/items/{item_id}/restore"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NO_CONTENT);

    let (_, list) = get_json(&app, "/api/v1/items").await;
    let item = list
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["id"] == item_id)
        .unwrap();
    assert_eq!(item["status"], "in_use");
    assert!(item["disposal_date"].is_null());
    assert!(item["residual_value_cents"].is_null());
    assert!(item["disposal_method"].is_null());
    assert!(item["disposal_note"].is_null());
}

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use chrono::{Duration, Local};
use tower::ServiceExt;

use crate::common::{authed_builder, body_to_bytes, get_json, setup_app, setup_locked_app};

fn date_offset(days: i64) -> String {
    (Local::now().date_naive() + Duration::days(days))
        .format("%Y-%m-%d")
        .to_string()
}

async fn create_asset(app: &Router, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/physical-assets")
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

async fn update_asset(app: &Router, id: &str, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri(format!("/api/v1/physical-assets/{id}"))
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

async fn append_valuation(app: &Router, id: &str, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri(format!("/api/v1/physical-assets/{id}/valuations"))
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

async fn dispose_asset(app: &Router, id: &str, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri(format!("/api/v1/physical-assets/{id}/dispose"))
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

async fn delete_asset(app: &Router, id: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri(format!("/api/v1/physical-assets/{id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

#[tokio::test]
async fn create_get_list_update_delete_physical_asset() {
    let (app, _) = setup_app();
    let purchase_date = date_offset(-30);
    let valuation_date = date_offset(-10);

    let (status, body) = create_asset(
        &app,
        &format!(
            r#"{{"name":"MacBook Pro","purchase_date":"{purchase_date}","purchase_price_cents":1500000,"purchase_currency_code":"CNY","initial_valuation_cents":1200000,"initial_valuation_currency_code":"CNY","initial_valuation_date":"{valuation_date}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let id: String = serde_json::from_slice(&body).unwrap();

    let (status, asset) = get_json(&app, &format!("/api/v1/physical-assets/{id}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(asset["id"], id);
    assert_eq!(asset["name"], "MacBook Pro");
    assert_eq!(asset["status"], "holding");
    assert_eq!(asset["purchase_price_cents"], 1_500_000);
    assert_eq!(asset["current_valuation_cents"], 1_200_000);
    assert_eq!(asset["current_valuation_native_cents"], 1_200_000);
    assert_eq!(asset["current_valuation_date"], valuation_date);

    let (status, list) = get_json(&app, "/api/v1/physical-assets").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["holding_total_native_cents"], 1_200_000);
    let assets = list["assets"].as_array().expect("assets 应为数组");
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0]["id"], id);

    let (status, _) = update_asset(
        &app,
        &id,
        &format!(
            r#"{{"name":"MacBook Pro 16","purchase_date":"{purchase_date}","purchase_price_cents":1600000,"purchase_currency_code":"CNY"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, updated) = get_json(&app, &format!("/api/v1/physical-assets/{id}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["name"], "MacBook Pro 16");
    assert_eq!(updated["purchase_price_cents"], 1_600_000);

    let (status, _) = delete_asset(&app, &id).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, err) = get_json(&app, &format!("/api/v1/physical-assets/{id}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(err["code"], "physical-asset.not-found");

    let (status, list) = get_json(&app, "/api/v1/physical-assets").await;
    assert_eq!(status, StatusCode::OK);
    assert!(list["assets"].as_array().unwrap().is_empty());
    assert_eq!(list["holding_total_native_cents"], 0);

    let (status, body) = delete_asset(&app, &id).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "physical-asset.not-found");
}

#[tokio::test]
async fn valuation_append_updates_current_valuation_and_total() {
    let (app, _) = setup_app();
    let initial_date = date_offset(-20);
    let new_date = date_offset(-1);

    let (status, body) = create_asset(
        &app,
        &format!(
            r#"{{"name":"相机机身","purchase_date":null,"purchase_price_cents":null,"purchase_currency_code":null,"initial_valuation_cents":100000,"initial_valuation_currency_code":"CNY","initial_valuation_date":"{initial_date}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let id: String = serde_json::from_slice(&body).unwrap();

    let (status, _) = append_valuation(
        &app,
        &id,
        &format!(
            r#"{{"amount_cents":125000,"currency_code":"CNY","valuation_date":"{new_date}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, asset) = get_json(&app, &format!("/api/v1/physical-assets/{id}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(asset["current_valuation_cents"], 125_000);
    assert_eq!(asset["current_valuation_native_cents"], 125_000);
    assert_eq!(asset["current_valuation_date"], new_date);

    let (status, list) = get_json(&app, "/api/v1/physical-assets").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["holding_total_native_cents"], 125_000);
}

#[tokio::test]
async fn dispose_asset_preserves_holding_total_and_allows_post_dispose_updates() {
    let (app, _) = setup_app();
    let past = date_offset(-30);
    let dispose_date = date_offset(-5);
    let redispose_date = date_offset(-2);
    let post_val_date = date_offset(-1);

    let (status, body_a) = create_asset(
        &app,
        &format!(
            r#"{{"name":"旧手机","purchase_date":"{past}","purchase_price_cents":500000,"purchase_currency_code":"CNY","initial_valuation_cents":100000,"initial_valuation_currency_code":"CNY","initial_valuation_date":"{past}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let id_a: String = serde_json::from_slice(&body_a).unwrap();

    let (status, body_b) = create_asset(
        &app,
        &format!(
            r#"{{"name":"公路车","purchase_date":"{past}","purchase_price_cents":300000,"purchase_currency_code":"CNY","initial_valuation_cents":250000,"initial_valuation_currency_code":"CNY","initial_valuation_date":"{past}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let id_b: String = serde_json::from_slice(&body_b).unwrap();

    let (status, _) = dispose_asset(
        &app,
        &id_a,
        &format!(
            r#"{{"disposal_date":"{dispose_date}","disposal_price_cents":0,"disposal_currency_code":"CNY"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, holding) = get_json(&app, "/api/v1/physical-assets").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(holding["holding_total_native_cents"], 250_000);
    let holding_assets = holding["assets"].as_array().unwrap();
    assert_eq!(holding_assets.len(), 1);
    assert_eq!(holding_assets[0]["id"], id_b);

    let (status, disposed) = get_json(&app, "/api/v1/physical-assets?status=disposed").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(disposed["holding_total_native_cents"], 250_000);
    let disposed_assets = disposed["assets"].as_array().unwrap();
    assert_eq!(disposed_assets.len(), 1);
    assert_eq!(disposed_assets[0]["id"], id_a);
    assert!(disposed_assets[0]["current_valuation_native_cents"].is_null());
    assert_eq!(disposed_assets[0]["disposal_price_cents"], 0);

    let (status, _) = append_valuation(
        &app,
        &id_a,
        &format!(
            r#"{{"amount_cents":80000,"currency_code":"CNY","valuation_date":"{post_val_date}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, after_val) = get_json(&app, &format!("/api/v1/physical-assets/{id_a}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(after_val["current_valuation_cents"], 80_000);
    assert!(after_val["current_valuation_native_cents"].is_null());

    let (status, _) = dispose_asset(
        &app,
        &id_a,
        &format!(
            r#"{{"disposal_date":"{redispose_date}","disposal_price_cents":50000,"disposal_currency_code":"CNY"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, after_redispose) =
        get_json(&app, &format!("/api/v1/physical-assets/{id_a}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(after_redispose["disposal_date"], redispose_date);
    assert_eq!(after_redispose["disposal_price_cents"], 50_000);

    let (status, bad_status) = get_json(&app, "/api/v1/physical-assets?status=invalid").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(bad_status["code"], "physical-asset.status-invalid");
}

#[tokio::test]
async fn rejects_non_positive_or_missing_initial_valuation() {
    let (app, _) = setup_app();

    for cents in [0, -500] {
        let (status, body) = create_asset(
            &app,
            &format!(
                r#"{{"name":"异常估值","purchase_date":null,"purchase_price_cents":null,"purchase_currency_code":null,"initial_valuation_cents":{cents},"initial_valuation_currency_code":"CNY","initial_valuation_date":null}}"#
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(err["code"], "physical-asset.valuation-positive");
    }

    let (status, body) = create_asset(
        &app,
        r#"{"name":"缺失估值","purchase_date":null,"purchase_price_cents":null,"purchase_currency_code":null,"initial_valuation_cents":null,"initial_valuation_currency_code":"CNY","initial_valuation_date":null}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "physical-asset.valuation-required");
}

#[tokio::test]
async fn rejects_future_dates_and_disposal_before_purchase() {
    let (app, _) = setup_app();
    let tomorrow = date_offset(1);
    let purchase_date = date_offset(-10);
    let before_purchase = date_offset(-15);

    let (status, body) = create_asset(
        &app,
        &format!(
            r#"{{"name":"未来估值","purchase_date":null,"purchase_price_cents":null,"purchase_currency_code":null,"initial_valuation_cents":10000,"initial_valuation_currency_code":"CNY","initial_valuation_date":"{tomorrow}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "physical-asset.valuation-date-future");

    let (status, body) = create_asset(
        &app,
        &format!(
            r#"{{"name":"正常资产","purchase_date":"{purchase_date}","purchase_price_cents":50000,"purchase_currency_code":"CNY","initial_valuation_cents":40000,"initial_valuation_currency_code":"CNY","initial_valuation_date":"{purchase_date}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let id: String = serde_json::from_slice(&body).unwrap();

    let (status, body) = append_valuation(
        &app,
        &id,
        &format!(r#"{{"amount_cents":45000,"currency_code":"CNY","valuation_date":"{tomorrow}"}}"#),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "physical-asset.valuation-date-future");

    let (status, body) = dispose_asset(
        &app,
        &id,
        &format!(
            r#"{{"disposal_date":"{tomorrow}","disposal_price_cents":null,"disposal_currency_code":null}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "physical-asset.disposal-date-future");

    let (status, body) = dispose_asset(
        &app,
        &id,
        &format!(
            r#"{{"disposal_date":"{before_purchase}","disposal_price_cents":null,"disposal_currency_code":null}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "physical-asset.disposal-before-purchase");
}

#[tokio::test]
async fn auth_and_lock_gate_protect_physical_asset_endpoints() {
    let (app, _) = setup_app();
    for (method, path) in [
        ("GET", "/api/v1/physical-assets"),
        ("GET", "/api/v1/physical-assets/id"),
        ("POST", "/api/v1/physical-assets"),
        ("PUT", "/api/v1/physical-assets/id"),
        ("POST", "/api/v1/physical-assets/id/valuations"),
        ("POST", "/api/v1/physical-assets/id/dispose"),
        ("DELETE", "/api/v1/physical-assets/id"),
        ("GET", "/api/v1/knowledge/physical-asset"),
    ] {
        let resp = app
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
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "{method} {path}");
    }

    let locked = setup_locked_app();
    for path in [
        "/api/v1/physical-assets",
        "/api/v1/knowledge/physical-asset",
    ] {
        let (status, err) = get_json(&locked, path).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "GET {path}");
        assert_eq!(err["code"], "encryption.locked");
    }

    let (status, body) = create_asset(
        &locked,
        r#"{"name":"锁定期资产","purchase_date":null,"purchase_price_cents":null,"purchase_currency_code":null,"initial_valuation_cents":10000,"initial_valuation_currency_code":"CNY","initial_valuation_date":null}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "encryption.locked");
}

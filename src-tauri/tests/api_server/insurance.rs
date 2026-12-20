use axum::body::Body;
use axum::http::{Request, StatusCode};
use tower::ServiceExt;

use crate::common::{
    authed_builder, batch_body, body_to_bytes, get_json, post_batch, setup_app, setup_locked_app,
};

async fn send_json(
    app: &axum::Router,
    method: &str,
    uri: &str,
    payload: Option<serde_json::Value>,
) -> (StatusCode, Vec<u8>) {
    let builder = authed_builder().method(method).uri(uri);
    let request = match payload {
        Some(body) => builder
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap(),
        None => builder.body(Body::empty()).unwrap(),
    };
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

#[tokio::test]
async fn insurance_endpoints_require_auth_and_pass_lock_gate() {
    let (app, _) = setup_app();
    for (method, uri) in [
        ("GET", "/api/v1/policies"),
        ("GET", "/api/v1/policies/stats"),
        ("POST", "/api/v1/policies"),
        ("PUT", "/api/v1/policies/p1"),
        ("DELETE", "/api/v1/policies/p1"),
        ("GET", "/api/v1/insurers"),
        ("POST", "/api/v1/insurers"),
        ("PUT", "/api/v1/insurers/i1"),
        ("DELETE", "/api/v1/insurers/i1"),
    ] {
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(uri)
                    .header("host", "127.0.0.1:9527")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED, "{method} {uri}");
    }

    let locked = setup_locked_app();
    for (method, uri) in [
        ("GET", "/api/v1/policies"),
        ("GET", "/api/v1/policies/stats"),
        ("GET", "/api/v1/insurers"),
    ] {
        let (status, bytes) = send_json(&locked, method, uri, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{method} {uri}");
        let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(err["code"], "encryption.locked", "{method} {uri}");
    }
}

#[tokio::test]
async fn insurer_crud_include_deleted_and_coded_errors() {
    let (app, _) = setup_app();
    let (_, initial_list) = get_json(&app, "/api/v1/insurers").await;
    let initial_count = initial_list.as_array().unwrap().len();

    let (status, bytes) = send_json(
        &app,
        "POST",
        "/api/v1/insurers",
        Some(serde_json::json!({ "name": "  " })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "insurer.name-required");

    let (status, bytes) = send_json(
        &app,
        "POST",
        "/api/v1/insurers",
        Some(serde_json::json!({ "name": "测试保司甲" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let insurer_id: String = serde_json::from_slice(&bytes).unwrap();
    assert!(!insurer_id.is_empty());

    let (status, bytes) = send_json(
        &app,
        "POST",
        "/api/v1/insurers",
        Some(serde_json::json!({ "name": "测试保司甲" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "insurer.already-exists");

    let (status, list) = get_json(&app, "/api/v1/insurers").await;
    assert_eq!(status, StatusCode::OK);
    let rows = list.as_array().unwrap();
    assert_eq!(rows.len(), initial_count + 1);
    let created = rows.iter().find(|r| r["id"] == insurer_id).unwrap();
    assert_eq!(created["name"], "测试保司甲");
    assert_eq!(created["is_deleted"], false);

    let (status, bytes) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/insurers/{insurer_id}"),
        Some(serde_json::json!({ "name": "测试保司乙" })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(bytes.is_empty());

    let (_, list) = get_json(&app, "/api/v1/insurers").await;
    let updated = list
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == insurer_id)
        .unwrap();
    assert_eq!(updated["name"], "测试保司乙");

    let (status, bytes) = send_json(&app, "DELETE", "/api/v1/insurers/missing-id", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "insurer.not-found");

    let (status, bytes) = send_json(
        &app,
        "PUT",
        "/api/v1/insurers/missing-id",
        Some(serde_json::json!({ "name": "x" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "insurer.not-found");

    let (status, bytes) = send_json(
        &app,
        "DELETE",
        &format!("/api/v1/insurers/{insurer_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(bytes.is_empty());

    let (_, active_list) = get_json(&app, "/api/v1/insurers").await;
    assert_eq!(active_list.as_array().unwrap().len(), initial_count);
    assert!(
        !active_list
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["id"] == insurer_id)
    );

    let (_, all_list) = get_json(&app, "/api/v1/insurers?include_deleted=true").await;
    let deleted = all_list
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == insurer_id)
        .unwrap();
    assert_eq!(deleted["is_deleted"], true);
}

#[tokio::test]
async fn policy_crud_coded_errors_and_soft_delete_semantics() {
    let (app, _) = setup_app();

    let (status, bytes) = send_json(
        &app,
        "POST",
        "/api/v1/insurers",
        Some(serde_json::json!({ "name": "太平洋保险" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let insurer_id: String = serde_json::from_slice(&bytes).unwrap();

    let (status, bytes) = send_json(
        &app,
        "POST",
        "/api/v1/insurers",
        Some(serde_json::json!({ "name": "已删除保司" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let deleted_insurer_id: String = serde_json::from_slice(&bytes).unwrap();
    let (status, _) = send_json(
        &app,
        "DELETE",
        &format!("/api/v1/insurers/{deleted_insurer_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let invalid_cases = [
        (
            serde_json::json!({
                "insurer_id": "missing-insurer",
                "policy_number": "P1",
                "product_name": "重疾险",
                "start_date": "2026-01-01"
            }),
            "policy.insurer-not-found",
        ),
        (
            serde_json::json!({
                "insurer_id": insurer_id,
                "policy_number": "  ",
                "product_name": "重疾险",
                "start_date": "2026-01-01"
            }),
            "policy.number-required",
        ),
        (
            serde_json::json!({
                "insurer_id": insurer_id,
                "policy_number": "P1",
                "product_name": "  ",
                "start_date": "2026-01-01"
            }),
            "policy.product-required",
        ),
        (
            serde_json::json!({
                "insurer_id": insurer_id,
                "policy_number": "P1",
                "product_name": "重疾险",
                "start_date": "2026-05-01",
                "end_date": "2026-04-01"
            }),
            "policy.end-before-start",
        ),
        (
            serde_json::json!({
                "insurer_id": insurer_id,
                "policy_number": "P1",
                "product_name": "重疾险",
                "start_date": "2026-01-01",
                "coverage_amount_cents": 0,
                "coverage_currency_code": "CNY"
            }),
            "policy.amount-positive",
        ),
        (
            serde_json::json!({
                "insurer_id": insurer_id,
                "policy_number": "P1",
                "product_name": "重疾险",
                "start_date": "2026-01-01",
                "coverage_amount_cents": 10000
            }),
            "policy.currency-required",
        ),
        (
            serde_json::json!({
                "insurer_id": insurer_id,
                "policy_number": "P1",
                "product_name": "重疾险",
                "start_date": "2026-01-01",
                "coverage_amount_cents": 10000,
                "coverage_currency_code": "ZZZ"
            }),
            "policy.currency-not-found",
        ),
        (
            serde_json::json!({
                "insurer_id": insurer_id,
                "policy_number": "P1",
                "product_name": "重疾险",
                "start_date": "2026/01/01"
            }),
            "policy.date-invalid",
        ),
    ];

    for (payload, expected_code) in invalid_cases {
        let (status, bytes) = send_json(&app, "POST", "/api/v1/policies", Some(payload)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{expected_code}");
        let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(err["code"], expected_code);
    }

    let (status, bytes) = send_json(
        &app,
        "POST",
        "/api/v1/policies",
        Some(serde_json::json!({
            "insurer_id": insurer_id,
            "policy_number": "P2026-001",
            "product_name": "重疾险",
            "start_date": "2026-01-01",
            "end_date": "2036-01-01",
            "coverage_amount_cents": null,
            "coverage_currency_code": "USD",
            "note": "  主险  "
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let policy_id: String = serde_json::from_slice(&bytes).unwrap();

    let (status, list) = get_json(&app, "/api/v1/policies").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["id"], policy_id);
    assert_eq!(list[0]["coverage_amount_cents"], serde_json::Value::Null);
    assert_eq!(list[0]["coverage_currency_code"], serde_json::Value::Null);
    assert_eq!(list[0]["note"], "主险");

    let (status, _) = send_json(
        &app,
        "DELETE",
        &format!("/api/v1/insurers/{insurer_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, bytes) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/policies/{policy_id}"),
        Some(serde_json::json!({
            "insurer_id": insurer_id,
            "policy_number": "P2026-001",
            "product_name": "百万医疗险",
            "start_date": "2026-01-01",
            "end_date": "2036-01-01",
            "coverage_amount_cents": 50000000,
            "coverage_currency_code": "CNY"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(bytes.is_empty());

    let (_, list) = get_json(&app, "/api/v1/policies").await;
    assert_eq!(list[0]["product_name"], "百万医疗险");
    assert_eq!(list[0]["coverage_amount_cents"], 50000000);
    assert_eq!(list[0]["coverage_currency_code"], "CNY");

    let (status, bytes) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/policies/{policy_id}"),
        Some(serde_json::json!({
            "insurer_id": deleted_insurer_id,
            "policy_number": "P2026-001",
            "product_name": "百万医疗险",
            "start_date": "2026-01-01"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "policy.insurer-not-found");

    let (status, bytes) = send_json(
        &app,
        "PUT",
        "/api/v1/policies/missing-id",
        Some(serde_json::json!({
            "insurer_id": insurer_id,
            "policy_number": "P",
            "product_name": "X",
            "start_date": "2026-01-01"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "policy.not-found");

    let (status, bytes) = send_json(&app, "DELETE", "/api/v1/policies/missing-id", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "policy.not-found");

    let account_id = crate::common::create_account_via_api(&app, "保费支付卡").await;
    let tx_json = format!(
        r#"{{"kind":"expense","amount_cents":12000,"currency_code":"CNY","account_id":"{account_id}","date":"2026-02-01","policy_id":"{policy_id}"}}"#
    );
    post_batch(&app, batch_body(&[&tx_json], None)).await;

    let (status, bytes) = send_json(
        &app,
        "DELETE",
        &format!("/api/v1/policies/{policy_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(bytes.is_empty());

    let (_, list) = get_json(&app, "/api/v1/policies").await;
    assert!(list.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn policy_stats_reports_sums_expiry_and_readonly_next_charge_date() {
    let (app, conn) = setup_app();
    let account_id = crate::common::create_account_via_api(&app, "保单扣款卡").await;

    let (status, bytes) = send_json(
        &app,
        "POST",
        "/api/v1/insurers",
        Some(serde_json::json!({ "name": "人寿保险" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let insurer_id: String = serde_json::from_slice(&bytes).unwrap();

    let (status, bytes) = send_json(
        &app,
        "POST",
        "/api/v1/policies",
        Some(serde_json::json!({
            "insurer_id": insurer_id,
            "policy_number": "P-ACTIVE",
            "product_name": "年金险",
            "start_date": "2025-01-01",
            "end_date": "2999-01-01"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let active_policy_id: String = serde_json::from_slice(&bytes).unwrap();

    let (status, bytes) = send_json(
        &app,
        "POST",
        "/api/v1/policies",
        Some(serde_json::json!({
            "insurer_id": insurer_id,
            "policy_number": "P-EXPIRED",
            "product_name": "旧意外险",
            "start_date": "2019-01-01",
            "end_date": "2020-01-01"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let expired_policy_id: String = serde_json::from_slice(&bytes).unwrap();

    let paid_tx = format!(
        r#"{{"kind":"expense","amount_cents":50000,"currency_code":"CNY","account_id":"{account_id}","date":"2026-01-15","policy_id":"{active_policy_id}"}}"#
    );
    let inflow_tx = format!(
        r#"{{"kind":"income","amount_cents":8000,"currency_code":"CNY","account_id":"{account_id}","date":"2026-03-01","policy_id":"{active_policy_id}"}}"#
    );
    post_batch(&app, batch_body(&[&paid_tx, &inflow_tx], None)).await;

    {
        let db = conn.lock().unwrap();
        db.execute(
            "INSERT INTO scheduled_transactions \
             (id,kind,status,account_id,category_id,amount_cents,currency_code,\
              recurrence_type,recurrence_interval,recurrence_day,start_date,note,\
              created_at,updated_at,version,device_id,is_deleted) \
             VALUES ('st-1','subscription','active',?1,NULL,50000,'CNY',\
                     'yearly',1,15,'2025-01-15',NULL,'2025-01-15T00:00:00Z',\
                     '2025-01-15T00:00:00Z',1,'dev-1',0)",
            [&account_id],
        )
        .unwrap();
        db.execute(
            "INSERT INTO subscription_plans (scheduled_transaction_id, merchant_id, policy_id) \
             VALUES ('st-1', NULL, ?1)",
            [&active_policy_id],
        )
        .unwrap();
        db.execute(
            "INSERT INTO scheduled_transaction_occurrences \
             (id,scheduled_transaction_id,scheduled_date,status,transaction_id,amount_cents,\
              created_at,updated_at,version,device_id,is_deleted) \
             VALUES ('occ-1','st-1','2027-01-15','pending',NULL,50000,\
                     '2026-01-15T00:00:00Z','2026-01-15T00:00:00Z',1,'dev-1',0)",
            [],
        )
        .unwrap();
    }

    let (status, stats) = get_json(&app, "/api/v1/policies/stats").await;
    assert_eq!(status, StatusCode::OK);
    let rows = stats.as_array().unwrap();
    assert_eq!(rows.len(), 2);

    let active = rows
        .iter()
        .find(|r| r["policy_id"] == active_policy_id)
        .unwrap();
    assert_eq!(active["native_currency"], "CNY");
    assert_eq!(active["total_paid_native_cents"], 50000);
    assert_eq!(active["total_inflow_native_cents"], 8000);
    assert_eq!(active["next_charge_date"], "2027-01-15");
    assert_eq!(active["is_expired"], false);

    let expired = rows
        .iter()
        .find(|r| r["policy_id"] == expired_policy_id)
        .unwrap();
    assert_eq!(expired["total_paid_native_cents"], 0);
    assert_eq!(expired["total_inflow_native_cents"], 0);
    assert_eq!(expired["next_charge_date"], serde_json::Value::Null);
    assert_eq!(expired["is_expired"], true);
}

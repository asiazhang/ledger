use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use tower::ServiceExt;

use crate::common::{
    authed_builder, batch_body, body_to_bytes, create_account_via_api, delete_account_via_api,
    get_json, post_batch, read_account_by_id, setup_app, setup_locked_app,
};

async fn create_goal(app: &Router, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/savings-goals")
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

async fn update_goal(app: &Router, id: &str, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri(format!("/api/v1/savings-goals/{id}"))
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

async fn post_goal_action(app: &Router, id: &str, action: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri(format!("/api/v1/savings-goals/{id}/{action}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

async fn delete_goal(app: &Router, id: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri(format!("/api/v1/savings-goals/{id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

async fn put_account(app: &Router, id: &str, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri(format!("/api/v1/accounts/{id}"))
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
async fn create_goal_auto_creates_base_currency_other_account_and_lists_progress() {
    let (app, _) = setup_app();
    let acc = create_account_via_api(&app, "应急现金").await;
    let (status, body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"应急基金","target_amount_cents":1000000,"deadline":"2028-12-31","account_ids":["{acc}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let goal_id: String = serde_json::from_slice(&body).unwrap();

    let (status, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(status, StatusCode::OK);
    let items = list.as_array().expect("储蓄目标列表应为数组");
    assert_eq!(items.len(), 1);
    let row = &items[0];
    assert_eq!(row["goal"]["id"], goal_id);
    assert_eq!(row["goal"]["name"], "应急基金");
    assert_eq!(row["goal"]["target_amount_cents"], 1_000_000);
    assert_eq!(row["goal"]["deadline"], "2028-12-31");
    assert_eq!(row["goal"]["status"], "active");
    assert!(row["goal"]["planned_monthly_cents"].is_null());
    assert_eq!(row["saved_cents"], 0);
    assert_eq!(row["remaining_cents"], 1_000_000);
    assert_eq!(row["achieved"], false);
    assert_eq!(row["currency_code"], "CNY");

    assert_eq!(row["goal"]["account_ids"][0], acc);
    let account = read_account_by_id(&app, &acc).await;
    assert_eq!(account["name"], "应急现金", "创建目标不新建也不改名账户");
    assert_eq!(account["currency_code"], "CNY");
}

#[tokio::test]
async fn update_goal_syncs_account_rename_and_sets_planned_monthly_cents() {
    let (app, _) = setup_app();
    let acc = create_account_via_api(&app, "旅行卡").await;
    let (status, body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"旅行基金","target_amount_cents":500000,"deadline":null,"account_ids":["{acc}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let goal_id: String = serde_json::from_slice(&body).unwrap();

    let (status, _) = update_goal(
        &app,
        &goal_id,
        &format!(
            r#"{{"name":"  日本旅行基金  ","target_amount_cents":600000,"deadline":null,"planned_monthly_cents":50000,"account_ids":["{acc}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    let row = &list.as_array().unwrap()[0];
    assert_eq!(row["goal"]["name"], "日本旅行基金");
    assert_eq!(row["goal"]["target_amount_cents"], 600_000);
    assert_eq!(row["goal"]["planned_monthly_cents"], 50_000);
    assert_eq!(row["pace_monthly_cents"], 50_000);
    assert_eq!(row["pace_source"], "manual");
    assert_eq!(row["eta_months"], 12);

    let account = read_account_by_id(&app, &acc).await;
    assert_eq!(account["name"], "旅行卡", "编辑目标不联动重命名账户");
}

#[tokio::test]
async fn archive_unarchive_and_delete_zero_balance_goal_lifecycle() {
    let (app, _) = setup_app();
    let acc = create_account_via_api(&app, "购车卡").await;
    let (status, body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"购车基金","target_amount_cents":2000000,"deadline":null,"account_ids":["{acc}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let goal_id: String = serde_json::from_slice(&body).unwrap();

    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    let account_id = list[0]["goal"]["account_ids"][0]
        .as_str()
        .unwrap()
        .to_owned();

    let (status, _) = post_goal_action(&app, &goal_id, "archive").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(list[0]["goal"]["status"], "archived");

    let (status, _) = post_goal_action(&app, &goal_id, "unarchive").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(list[0]["goal"]["status"], "active");

    let (status, _) = delete_goal(&app, &goal_id).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert!(list.as_array().unwrap().is_empty());

    let (status, accounts) = get_json(&app, "/api/v1/accounts").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        accounts
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a["id"] == account_id),
        "删除目标不删真实账户"
    );
}

#[tokio::test]
async fn bound_account_can_archive_and_delete_via_accounts_api_and_progress_excludes_it() {
    let (app, _) = setup_app();
    let cash = create_account_via_api(&app, "工资卡").await;
    let bound = create_account_via_api(&app, "装修卡").await;

    let (status, body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"装修基金","target_amount_cents":1000000,"deadline":null,"account_ids":["{bound}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let goal_id: String = serde_json::from_slice(&body).unwrap();

    let tx = format!(
        r#"{{"kind":"transfer","amount_cents":5000,"currency_code":"CNY","account_id":"{cash}","to_account_id":"{bound}","date":"2026-12-01"}}"#
    );
    post_batch(&app, batch_body(&[&tx], None)).await;

    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(list[0]["saved_cents"], 5000, "关联账户余额计入进度");

    let (status, body) = put_account(&app, &bound, r#"{"is_archived":true}"#).await;
    assert_eq!(status, StatusCode::OK, "绑定活跃目标的账户可归档");
    let updated: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(updated["is_archived"], true, "归档落库");

    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(list[0]["saved_cents"], 0, "已归档账户不再计入进度");
    assert_eq!(list[0]["excluded_account_ids"][0], bound);

    let (status, _) = put_account(&app, &bound, r#"{"is_archived":false}"#).await;
    assert_eq!(status, StatusCode::OK);
    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(list[0]["saved_cents"], 5000, "取消归档后重新计入");

    let (status, _) = delete_account_via_api(&app, &bound).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "绑定活跃目标的账户可软删");

    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(list[0]["saved_cents"], 0, "已删账户不再计入进度");
    assert_eq!(list[0]["excluded_account_ids"][0], bound);

    let (status, _) = delete_goal(&app, &goal_id).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "有余额目标可删");
}

#[tokio::test]
async fn create_goal_with_planned_monthly_cents_is_atomically_readable() {
    let (app, _) = setup_app();
    let acc = create_account_via_api(&app, "月存卡").await;

    let (status, _body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"月存基金","target_amount_cents":1200000,"deadline":null,"planned_monthly_cents":30000,"account_ids":["{acc}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(
        list[0]["goal"]["planned_monthly_cents"], 30_000,
        "创建一次请求即落库 planned_monthly_cents"
    );
    assert_eq!(list[0]["pace_monthly_cents"], 30_000);
    assert_eq!(list[0]["pace_source"], "manual");
}

#[tokio::test]
async fn create_goal_rejects_empty_name_and_disallowed_or_occupied_accounts() {
    let (app, _) = setup_app();
    let credit = crate::common::create_account_via_api_with_type(&app, "信用卡", "credit").await;
    let bank = create_account_via_api(&app, "占用卡").await;

    let (status, body) = create_goal(
        &app,
        r#"{"name":"  ","target_amount_cents":1000,"deadline":null}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "savings-goal.name-required");

    let (status, body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"类型违规","target_amount_cents":1000,"deadline":null,"account_ids":["{credit}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "savings-goal.account-type-not-allowed");

    let (status, _) = create_goal(
        &app,
        &format!(
            r#"{{"name":"先占目标","target_amount_cents":1000,"deadline":null,"account_ids":["{bank}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"抢占目标","target_amount_cents":1000,"deadline":null,"account_ids":["{bank}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "savings-goal.account-already-bound");
}

#[tokio::test]
async fn archive_goal_snapshots_balance_and_unarchive_conflict_is_coded() {
    let (app, _) = setup_app();
    let acc = crate::common::create_account_via_api_with_initial(&app, "快照卡", 200_000).await;

    let (status, body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"快照基金","target_amount_cents":1000000,"deadline":null,"account_ids":["{acc}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let goal_id: String = serde_json::from_slice(&body).unwrap();

    let (status, _) = post_goal_action(&app, &goal_id, "archive").await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(
        list[0]["goal"]["archived_saved_cents"], 200_000,
        "归档记录余额快照"
    );
    assert_eq!(list[0]["saved_cents"], 200_000);

    let (status, _body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"接管基金","target_amount_cents":1000,"deadline":null,"account_ids":["{acc}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "归档释放账户互斥占用");

    let (status, body) = post_goal_action(&app, &goal_id, "unarchive").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "savings-goal.unarchive-account-conflict");
}

#[tokio::test]
async fn archive_unarchive_twice_and_delete_twice_are_coded_errors() {
    let (app, _) = setup_app();
    let acc = crate::common::create_account_via_api_with_initial(&app, "重复卡", 100_000).await;
    let (status, body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"重复基金","target_amount_cents":1000000,"deadline":null,"account_ids":["{acc}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let goal_id: String = serde_json::from_slice(&body).unwrap();

    let (status, _) = post_goal_action(&app, &goal_id, "archive").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, body) = post_goal_action(&app, &goal_id, "archive").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "savings-goal.already-archived");
    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(list[0]["goal"]["archived_saved_cents"], 100_000);

    let (status, _) = post_goal_action(&app, &goal_id, "unarchive").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, body) = post_goal_action(&app, &goal_id, "unarchive").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "savings-goal.already-active");

    let (status, _) = delete_goal(&app, &goal_id).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, body) = delete_goal(&app, &goal_id).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "savings-goal.not-found");
}

#[tokio::test]
async fn savings_goal_validation_errors_and_not_found() {
    let (app, _) = setup_app();

    let (status, body) = create_goal(
        &app,
        r#"{"name":"零目标","target_amount_cents":0,"deadline":null}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "savings-goal.target-amount-positive");

    let (status, body) = create_goal(
        &app,
        r#"{"name":"测试目标","target_amount_cents":1000,"deadline":null}"#,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let goal_id: String = serde_json::from_slice(&body).unwrap();

    let (status, body) = update_goal(
        &app,
        &goal_id,
        r#"{"name":"   ","target_amount_cents":1000,"deadline":null,"planned_monthly_cents":null}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "savings-goal.name-required");

    let (status, body) = update_goal(
        &app,
        &goal_id,
        r#"{"name":"测试目标","target_amount_cents":1000,"deadline":null,"planned_monthly_cents":0}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "savings-goal.planned-monthly-positive");

    for (status, body) in [
        update_goal(
            &app,
            "missing-id",
            r#"{"name":"测试","target_amount_cents":1000,"deadline":null,"planned_monthly_cents":null}"#,
        )
        .await,
        post_goal_action(&app, "missing-id", "archive").await,
        post_goal_action(&app, "missing-id", "unarchive").await,
        delete_goal(&app, "missing-id").await,
    ] {
        assert_eq!(status, StatusCode::NOT_FOUND);
        let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(err["code"], "savings-goal.not-found");
    }
}

#[tokio::test]
async fn savings_goal_endpoints_require_auth_and_respect_lock_gate() {
    let (app, _) = setup_app();
    let endpoints = [
        ("GET", "/api/v1/savings-goals"),
        ("POST", "/api/v1/savings-goals"),
        ("PUT", "/api/v1/savings-goals/id"),
        ("POST", "/api/v1/savings-goals/id/archive"),
        ("POST", "/api/v1/savings-goals/id/unarchive"),
        ("DELETE", "/api/v1/savings-goals/id"),
    ];
    for (method, uri) in endpoints {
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
    for (method, uri) in endpoints {
        let res = locked
            .clone()
            .oneshot(
                authed_builder()
                    .method(method)
                    .uri(uri)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::BAD_REQUEST, "{method} {uri}");
        let err: serde_json::Value =
            serde_json::from_slice(&body_to_bytes(res.into_body()).await).unwrap();
        assert_eq!(err["code"], "encryption.locked", "{method} {uri}");
    }
}

#[tokio::test]
async fn progress_prefers_linked_scheduled_transfer_plan_pace_readonly() {
    let (app, conn) = setup_app();
    let cash = create_account_via_api(&app, "工资卡").await;
    let bound = create_account_via_api(&app, "养老卡").await;

    let (status, body) = create_goal(
        &app,
        &format!(
            r#"{{"name":"养老备储","target_amount_cents":1200000,"deadline":null,"account_ids":["{bound}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let goal_id: String = serde_json::from_slice(&body).unwrap();

    let (status, _) = update_goal(
        &app,
        &goal_id,
        &format!(
            r#"{{"name":"养老备储","target_amount_cents":1200000,"deadline":null,"planned_monthly_cents":20000,"account_ids":["{bound}"]}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    let account_id = list[0]["goal"]["account_ids"][0]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(list[0]["pace_source"], "manual");
    assert_eq!(list[0]["pace_monthly_cents"], 20_000);

    {
        let db = conn.lock().unwrap();
        ledger_scheduled::create_plan(
            &db,
            ledger_scheduled::CreateScheduledInput {
                kind: ledger_scheduled::ScheduledKind::ScheduledTransfer,
                account_id: cash,
                category_id: None,
                amount_cents: 100_000,
                currency_code: "CNY".into(),
                recurrence_type: ledger_scheduled::RecurrenceType::Monthly,
                recurrence_interval: 1,
                recurrence_day: None,
                start_date: "2026-12-01".into(),
                note: None,
                merchant_id: None,
                policy_id: None,
                total_amount_cents: None,
                total_interest_cents: None,
                total_occurrences: None,
                to_account_id: Some(account_id),
            },
        )
        .unwrap();
    }

    let (_, list) = get_json(&app, "/api/v1/savings-goals").await;
    assert_eq!(list[0]["pace_source"], "manual", "手填优先于计划");
    assert_eq!(list[0]["pace_monthly_cents"], 20_000);
    assert_eq!(list[0]["eta_months"], 60);
}

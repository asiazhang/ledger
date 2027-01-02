use axum::body::Body;
use axum::http::{Request, StatusCode};
use chrono::Local;
use tower::ServiceExt;

use crate::common::{
    authed_builder, batch_body, body_to_bytes, create_account_via_api, create_category_via_api,
    get_json, post_batch, setup_app, setup_locked_app,
};

async fn post_budget(app: &axum::Router, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/budgets")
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

async fn put_budget(app: &axum::Router, id: &str, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri(format!("/api/v1/budgets/{id}"))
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

async fn delete_budget(app: &axum::Router, id: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri(format!("/api/v1/budgets/{id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

async fn put_category(app: &axum::Router, id: &str, body: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri(format!("/api/v1/categories/{id}"))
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
async fn budget_crud_lifecycle_and_silent_delete_on_missing_id() {
    let (app, _) = setup_app();
    let expense_cat =
        create_category_via_api(&app, r#"{"name":"餐饮测试","kind":"expense"}"#).await;

    let (status, empty_bytes) = get_json(&app, "/api/v1/budgets").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(empty_bytes.as_array().unwrap().len(), 0);

    let (status, body) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{expense_cat}","amount_cents":200000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let budget_id: String = serde_json::from_slice(&body).unwrap();
    assert!(!budget_id.is_empty());

    let (status, list) = get_json(&app, "/api/v1/budgets").await;
    assert_eq!(status, StatusCode::OK);
    let rows = list.as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["id"], budget_id);
    assert_eq!(rows[0]["category_id"], expense_cat);
    assert_eq!(rows[0]["period"], "monthly");
    assert_eq!(rows[0]["amount_cents"], 200000);
    assert_eq!(rows[0]["start_date"], "2026-01-01");
    assert_eq!(rows[0]["is_deleted"], false);

    let (status, body) = put_budget(
        &app,
        &budget_id,
        r#"{"amount_cents":350000,"period":"yearly"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let updated: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(updated["id"], budget_id);
    assert_eq!(updated["amount_cents"], 350000);
    assert_eq!(updated["period"], "yearly");

    let (status, body) = put_budget(&app, &budget_id, r#"{"amount_cents":400000}"#).await;
    assert_eq!(status, StatusCode::OK);
    let updated: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(updated["amount_cents"], 400000);
    assert_eq!(updated["period"], "yearly");

    let (status, body) = delete_budget(&app, &budget_id).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(body.is_empty());

    let (status, list) = get_json(&app, "/api/v1/budgets").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list.as_array().unwrap().len(), 0);

    let (status, body) = delete_budget(&app, &budget_id).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(body.is_empty());

    let (status, body) = delete_budget(&app, "nonexistent-budget-id").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(body.is_empty());
}

#[tokio::test]
async fn budget_validation_and_branch_guard_rejection() {
    let (app, _) = setup_app();
    let expense_cat =
        create_category_via_api(&app, r#"{"name":"交通测试","kind":"expense"}"#).await;
    let income_cat = create_category_via_api(&app, r#"{"name":"工资测试","kind":"income"}"#).await;

    let (status, body) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{income_cat}","period":"monthly","amount_cents":10000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "budget.category-not-expense");

    let (status, body) = post_budget(
        &app,
        r#"{"category_id":"missing-cat","period":"monthly","amount_cents":10000,"start_date":"2026-01-01"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "budget.category-not-found");

    let (status, body) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{expense_cat}","period":"monthly","amount_cents":0,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "budget.amount-positive");

    let (status, body) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{expense_cat}","period":"monthly","amount_cents":10000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let parent_budget_id: String = serde_json::from_slice(&body).unwrap();

    for period in ["monthly", "yearly"] {
        let (status, body) = post_budget(
            &app,
            &format!(
                r#"{{"category_id":"{expense_cat}","period":"{period}","amount_cents":20000,"start_date":"2026-01-01"}}"#
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{period}");
        let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(err["code"], "budget.duplicate-category", "{period}");
    }

    let child_a = create_category_via_api(
        &app,
        &format!(r#"{{"name":"打车测试","kind":"expense","parent_id":"{expense_cat}"}}"#),
    )
    .await;
    let child_b = create_category_via_api(
        &app,
        &format!(r#"{{"name":"地铁测试","kind":"expense","parent_id":"{expense_cat}"}}"#),
    )
    .await;

    let (status, body) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{child_a}","period":"yearly","amount_cents":120000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "budget.period-mismatch");

    let (status, body) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{child_a}","period":"monthly","amount_cents":8000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let child_a_budget_id: String = serde_json::from_slice(&body).unwrap();

    let (status, _) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{child_b}","period":"monthly","amount_cents":7000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, body) = put_budget(
        &app,
        &parent_budget_id,
        r#"{"amount_cents":10000,"period":"yearly"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "budget.period-mismatch");

    let (status, body) = put_budget(
        &app,
        &child_a_budget_id,
        r#"{"amount_cents":8000,"period":"yearly"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "budget.period-mismatch");

    let sib_parent = create_category_via_api(&app, r#"{"name":"无预算父","kind":"expense"}"#).await;
    let sib_1 = create_category_via_api(
        &app,
        &format!(r#"{{"name":"兄弟甲","kind":"expense","parent_id":"{sib_parent}"}}"#),
    )
    .await;
    let sib_2 = create_category_via_api(
        &app,
        &format!(r#"{{"name":"兄弟乙","kind":"expense","parent_id":"{sib_parent}"}}"#),
    )
    .await;
    let (status, _) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{sib_1}","period":"monthly","amount_cents":5000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, body) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{sib_2}","period":"yearly","amount_cents":60000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "budget.period-mismatch");

    let (status, body) = put_budget(&app, "missing-budget-id", r#"{"amount_cents":5000}"#).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "budget.not-found");
}

#[tokio::test]
async fn category_move_rejects_budget_period_mismatch_and_keeps_parent() {
    let (app, _) = setup_app();
    let target_parent =
        create_category_via_api(&app, r#"{"name":"月度父分支","kind":"expense"}"#).await;
    let moved_self =
        create_category_via_api(&app, r#"{"name":"年度独立分类","kind":"expense"}"#).await;

    let (status, _) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{target_parent}","period":"monthly","amount_cents":10000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{moved_self}","period":"yearly","amount_cents":120000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, body) = put_category(
        &app,
        &moved_self,
        &format!(r#"{{"parent_id":"{target_parent}"}}"#),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "category.budget-period-mismatch");

    let (status, cats) = get_json(&app, "/api/v1/categories").await;
    assert_eq!(status, StatusCode::OK);
    let row = cats
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == moved_self)
        .unwrap();
    assert!(row["parent_id"].is_null());

    let moved_parent =
        create_category_via_api(&app, r#"{"name":"待移无预算父","kind":"expense"}"#).await;
    let moved_child = create_category_via_api(
        &app,
        &format!(r#"{{"name":"待移年度子","kind":"expense","parent_id":"{moved_parent}"}}"#),
    )
    .await;
    let (status, _) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{moved_child}","period":"yearly","amount_cents":50000,"start_date":"2026-01-01"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, body) = put_category(
        &app,
        &moved_parent,
        &format!(r#"{{"parent_id":"{target_parent}"}}"#),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(err["code"], "category.budget-period-mismatch");

    let (status, cats) = get_json(&app, "/api/v1/categories").await;
    assert_eq!(status, StatusCode::OK);
    let parent_row = cats
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == moved_parent)
        .unwrap();
    assert!(parent_row["parent_id"].is_null());
}

#[tokio::test]
async fn budget_progress_and_annual_summary_aggregate_direct_children() {
    let (app, _) = setup_app();
    let account = create_account_via_api(&app, "预算现金").await;
    let parent_cat = create_category_via_api(&app, r#"{"name":"居家父项","kind":"expense"}"#).await;
    let child_cat = create_category_via_api(
        &app,
        &format!(r#"{{"name":"水电费","kind":"expense","parent_id":"{parent_cat}"}}"#),
    )
    .await;
    let yearly_cat = create_category_via_api(&app, r#"{"name":"旅行年度","kind":"expense"}"#).await;

    let today = Local::now().date_naive();
    let today_str = today.format("%Y-%m-%d").to_string();

    let (status, _) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{parent_cat}","period":"monthly","amount_cents":10000,"start_date":"{today_str}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, _) = post_budget(
        &app,
        &format!(
            r#"{{"category_id":"{yearly_cat}","period":"yearly","amount_cents":50000,"start_date":"{today_str}"}}"#
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let txs = [
        format!(
            r#"{{"kind":"expense","amount_cents":4000,"currency_code":"CNY","account_id":"{account}","category_id":"{parent_cat}","date":"{today_str}"}}"#
        ),
        format!(
            r#"{{"kind":"expense","amount_cents":8000,"currency_code":"CNY","account_id":"{account}","category_id":"{child_cat}","date":"{today_str}"}}"#
        ),
        format!(
            r#"{{"kind":"expense","amount_cents":20000,"currency_code":"CNY","account_id":"{account}","category_id":"{yearly_cat}","date":"{today_str}"}}"#
        ),
    ];
    let refs: Vec<&str> = txs.iter().map(String::as_str).collect();
    post_batch(&app, batch_body(&refs, None)).await;

    let (status, progress) = get_json(&app, "/api/v1/budgets/progress").await;
    assert_eq!(status, StatusCode::OK);
    let rows = progress.as_array().unwrap();
    assert_eq!(rows.len(), 2);

    let monthly_row = rows
        .iter()
        .find(|r| r["budget"]["category_id"] == parent_cat)
        .unwrap();
    assert_eq!(monthly_row["category_name"], "居家父项");
    assert_eq!(monthly_row["target_cents"], 10000);
    assert_eq!(monthly_row["spent_cents"], 12000);
    assert_eq!(monthly_row["over_budget"], true);

    let yearly_row = rows
        .iter()
        .find(|r| r["budget"]["category_id"] == yearly_cat)
        .unwrap();
    assert_eq!(yearly_row["category_name"], "旅行年度");
    assert_eq!(yearly_row["target_cents"], 50000);
    assert_eq!(yearly_row["spent_cents"], 20000);
    assert_eq!(yearly_row["over_budget"], false);

    let (status, summary) = get_json(&app, "/api/v1/budgets/annual-summary").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(summary["annual_budget_total_cents"], 10000 * 12 + 50000);
    assert_eq!(summary["spent_cents"], 32000);
    assert_eq!(summary["over_budget"], false);

    let prev_year = today.format("%Y").to_string().parse::<i32>().unwrap() - 1;
    let prev_tx = format!(
        r#"{{"kind":"expense","amount_cents":150000,"currency_code":"CNY","account_id":"{account}","category_id":"{parent_cat}","date":"{prev_year}-05-01"}}"#
    );
    post_batch(&app, batch_body(&[prev_tx.as_str()], None)).await;

    let (status, prev_progress) =
        get_json(&app, &format!("/api/v1/budgets/progress?year={prev_year}")).await;
    assert_eq!(status, StatusCode::OK);
    let prev_monthly = prev_progress
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["budget"]["category_id"] == parent_cat)
        .unwrap();
    assert_eq!(prev_monthly["budget"]["amount_cents"], 10000);
    assert_eq!(prev_monthly["target_cents"], 120000);
    assert_eq!(prev_monthly["spent_cents"], 150000);
    assert_eq!(prev_monthly["over_budget"], true);

    let (status, prev_summary) = get_json(
        &app,
        &format!("/api/v1/budgets/annual-summary?year={prev_year}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        prev_summary["annual_budget_total_cents"],
        10000 * 12 + 50000
    );
    assert_eq!(prev_summary["spent_cents"], 150000);
    assert_eq!(prev_summary["over_budget"], false);

    let future_year = prev_year + 2;
    let (status, err) = get_json(
        &app,
        &format!("/api/v1/budgets/progress?year={future_year}"),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(err["code"], "budget.year-in-future");

    let (status, err) = get_json(
        &app,
        &format!("/api/v1/budgets/annual-summary?year={future_year}"),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(err["code"], "budget.year-in-future");

    for bad_uri in [
        "/api/v1/budgets/progress?year=0",
        "/api/v1/budgets/progress?year=abc",
        "/api/v1/budgets/progress?year=",
        "/api/v1/budgets/annual-summary?year=abc",
    ] {
        let (status, err) = get_json(&app, bad_uri).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad_uri}");
        assert_eq!(err["code"], "budget.year-invalid", "{bad_uri}");
    }
}

#[tokio::test]
async fn budget_envelope_tree_progress_and_summary_contract() {
    let (app, _) = setup_app();
    let account = create_account_via_api(&app, "信封现金").await;
    let today = Local::now().date_naive();
    let today_str = today.format("%Y-%m-%d").to_string();

    let p_food = create_category_via_api(&app, r#"{"name":"餐饮信封","kind":"expense"}"#).await;
    let c_takeout = create_category_via_api(
        &app,
        &format!(r#"{{"name":"外卖","kind":"expense","parent_id":"{p_food}"}}"#),
    )
    .await;
    let c_dine = create_category_via_api(
        &app,
        &format!(r#"{{"name":"聚餐","kind":"expense","parent_id":"{p_food}"}}"#),
    )
    .await;
    let p_over = create_category_via_api(&app, r#"{"name":"超额信封","kind":"expense"}"#).await;
    let c_oa = create_category_via_api(
        &app,
        &format!(r#"{{"name":"超额子A","kind":"expense","parent_id":"{p_over}"}}"#),
    )
    .await;
    let c_ob = create_category_via_api(
        &app,
        &format!(r#"{{"name":"超额子B","kind":"expense","parent_id":"{p_over}"}}"#),
    )
    .await;
    let p_unb = create_category_via_api(&app, r#"{"name":"无预算父信封","kind":"expense"}"#).await;
    let c_ub = create_category_via_api(
        &app,
        &format!(r#"{{"name":"有预算子项","kind":"expense","parent_id":"{p_unb}"}}"#),
    )
    .await;

    for (cat, amount) in [
        (&p_food, 3000),
        (&c_takeout, 1000),
        (&p_over, 3000),
        (&c_oa, 2000),
        (&c_ob, 1500),
        (&c_ub, 1000),
    ] {
        let (status, _) = post_budget(
            &app,
            &format!(
                r#"{{"category_id":"{cat}","period":"monthly","amount_cents":{amount},"start_date":"{today_str}"}}"#
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
    }

    let txs = [
        format!(
            r#"{{"kind":"expense","amount_cents":800,"currency_code":"CNY","account_id":"{account}","category_id":"{c_takeout}","date":"{today_str}"}}"#
        ),
        format!(
            r#"{{"kind":"expense","amount_cents":500,"currency_code":"CNY","account_id":"{account}","category_id":"{p_food}","date":"{today_str}"}}"#
        ),
        format!(
            r#"{{"kind":"expense","amount_cents":400,"currency_code":"CNY","account_id":"{account}","category_id":"{c_dine}","date":"{today_str}"}}"#
        ),
        format!(
            r#"{{"kind":"expense","amount_cents":600,"currency_code":"CNY","account_id":"{account}","category_id":"{c_ub}","date":"{today_str}"}}"#
        ),
        format!(
            r#"{{"kind":"expense","amount_cents":500,"currency_code":"CNY","account_id":"{account}","category_id":"{p_unb}","date":"{today_str}"}}"#
        ),
    ];
    let refs: Vec<&str> = txs.iter().map(String::as_str).collect();
    post_batch(&app, batch_body(&refs, None)).await;

    let (status, progress) = get_json(&app, "/api/v1/budgets/progress").await;
    assert_eq!(status, StatusCode::OK);
    let rows = progress.as_array().unwrap();
    assert_eq!(rows.len(), 6);

    let food_row = rows
        .iter()
        .find(|r| r["budget"]["category_id"] == p_food)
        .unwrap();
    assert!(food_row["parent_id"].is_null());
    assert_eq!(food_row["target_cents"], 3000);
    assert_eq!(food_row["spent_cents"], 1700);
    assert_eq!(food_row["over_allocated_cents"], 0);
    assert_eq!(food_row["unallocated_pool"]["target_cents"], 2000);
    assert_eq!(food_row["unallocated_pool"]["spent_cents"], 900);
    assert_eq!(food_row["unallocated_pool"]["over_budget"], false);

    let takeout_row = rows
        .iter()
        .find(|r| r["budget"]["category_id"] == c_takeout)
        .unwrap();
    assert_eq!(takeout_row["parent_id"], p_food);
    assert_eq!(takeout_row["parent_name"], "餐饮信封");
    assert!(takeout_row["unallocated_pool"].is_null());

    let over_row = rows
        .iter()
        .find(|r| r["budget"]["category_id"] == p_over)
        .unwrap();
    assert_eq!(over_row["over_allocated_cents"], 500);
    assert!(over_row["unallocated_pool"].is_null());

    let ub_row = rows
        .iter()
        .find(|r| r["budget"]["category_id"] == c_ub)
        .unwrap();
    assert_eq!(ub_row["parent_id"], p_unb);
    assert_eq!(ub_row["parent_name"], "无预算父信封");
    assert_eq!(ub_row["spent_cents"], 600);

    let (status, summary) = get_json(&app, "/api/v1/budgets/annual-summary").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        summary["annual_budget_total_cents"],
        (3000 + 3000 + 1000) * 12
    );
    assert_eq!(summary["spent_cents"], 1700 + 600);
    assert_eq!(summary["over_budget"], false);
}

#[tokio::test]
async fn budget_endpoints_require_auth_and_respect_lock_gate() {
    let (app, _) = setup_app();
    for (method, uri) in [
        ("GET", "/api/v1/budgets"),
        ("POST", "/api/v1/budgets"),
        ("PUT", "/api/v1/budgets/some-id"),
        ("DELETE", "/api/v1/budgets/some-id"),
        ("GET", "/api/v1/budgets/progress"),
        ("GET", "/api/v1/budgets/annual-summary"),
        ("GET", "/api/v1/knowledge/budget"),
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
        ("GET", "/api/v1/budgets"),
        ("GET", "/api/v1/budgets/progress"),
        ("GET", "/api/v1/budgets/annual-summary"),
        ("GET", "/api/v1/knowledge/budget"),
    ] {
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

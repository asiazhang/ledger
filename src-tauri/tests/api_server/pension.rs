use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use tower::ServiceExt;

use crate::common::{
    authed_builder, body_to_bytes, create_account_via_api, get_json, setup_app, setup_locked_app,
};

fn base_input_json() -> serde_json::Value {
    serde_json::json!({
        "birth_year_month": "1990-06",
        "category": "male",
        "contributed_months": 120,
        "personal_account_balance_cents": 10_000_000,
        "current_contribution_base_cents": 1_000_000,
        "local_avg_wage_cents": 1_000_000,
        "city_code": null,
        "employment_end_year_month": null,
        "flexible_contribution_index": null,
        "retirement_age_override": null,
        "wage_growth_rate": 0.04,
        "base_growth_rate": 0.04,
        "account_interest_rate": 0.03,
        "historical_avg_index": null,
        "inflation_rate": 0.025,
        "life_expectancy_age": 85,
        "post_retirement_return_rate": 0.02,
        "personal_savings_enabled": false,
        "personal_savings_source": "manual",
        "personal_savings_manual_balance_cents": 0,
        "personal_savings_monthly_contribution_cents": 0,
        "personal_savings_pre_return_rate": 0.05,
        "bound_goal_ids": [],
        "monthly_contribution_override_cents": null,
        "pre_retirement_monthly_expense_cents": null
    })
}

async fn put_pension(app: &axum::Router, body: &serde_json::Value) -> (StatusCode, Vec<u8>) {
    let res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri("/api/v1/pension")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = res.status();
    let bytes = body_to_bytes(res.into_body()).await;
    (status, bytes)
}

async fn post_estimate(app: &axum::Router, body: &serde_json::Value) -> (StatusCode, Vec<u8>) {
    let res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/pension/estimate")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = res.status();
    let bytes = body_to_bytes(res.into_body()).await;
    (status, bytes)
}

async fn create_savings_goal_and_get_account_id(
    app: &axum::Router,
    name: &str,
) -> (String, String) {
    let acc_id = create_account_via_api(app, &format!("{name}卡")).await;
    let res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/savings-goals")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "name": name,
                        "target_amount_cents": 1_000_000,
                        "deadline": null,
                        "account_ids": [acc_id]
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::CREATED);
    let goal_id: String = serde_json::from_slice(&body_to_bytes(res.into_body()).await).unwrap();

    let (status, list) = get_json(app, "/api/v1/savings-goals").await;
    assert_eq!(status, StatusCode::OK);
    let account_id = list
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["goal"]["id"] == goal_id)
        .unwrap()["goal"]["account_ids"][0]
        .as_str()
        .unwrap()
        .to_owned();
    (goal_id, account_id)
}

#[tokio::test]
async fn pension_uninitialized_snapshot_returns_null_profile_and_references() {
    let (app, _) = setup_app();
    let (status, snapshot) = get_json(&app, "/api/v1/pension").await;
    assert_eq!(status, StatusCode::OK);
    assert!(snapshot["profile"].is_null());
    assert_eq!(snapshot["recent_monthly_income_reference_cents"], 0);
    assert_eq!(snapshot["recent_monthly_expense_reference_cents"], 0);
}

#[tokio::test]
async fn pension_save_and_readback_enforces_singleton_semantics() {
    let (app, _) = setup_app();
    let mut input = base_input_json();
    input["city_code"] = serde_json::json!("310000");
    input["bound_account_ids"] = serde_json::json!(["  acc-1  ", "acc-1", ""]);
    input["bound_goal_ids"] = serde_json::json!(["goal-1", "  goal-1 "]);

    let (status, body) = put_pension(&app, &input).await;
    assert_eq!(status, StatusCode::OK);
    let saved: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(saved["version"], 1);
    assert_eq!(saved["city_code"], "310000");
    assert!(
        saved.get("bound_account_ids").is_none(),
        "响应不应再暴露 bound_account_ids"
    );
    assert_eq!(saved["bound_goal_ids"], serde_json::json!(["goal-1"]));

    let (status, snapshot) = get_json(&app, "/api/v1/pension").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(snapshot["profile"]["version"], 1);
    assert_eq!(snapshot["profile"]["birth_year_month"], "1990-06");

    input["contributed_months"] = serde_json::json!(132);
    input["category"] = serde_json::json!("female_55");
    let (status, body) = put_pension(&app, &input).await;
    assert_eq!(status, StatusCode::OK);
    let updated: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(updated["version"], 2);
    assert_eq!(updated["contributed_months"], 132);
    assert_eq!(updated["category"], "female_55");

    let (status, snapshot) = get_json(&app, "/api/v1/pension").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(snapshot["profile"]["version"], 2);
    assert_eq!(snapshot["profile"]["contributed_months"], 132);
}

#[tokio::test]
async fn pension_estimate_is_readonly_and_returns_projection() {
    let (app, _) = setup_app();
    let mut input = base_input_json();
    input["personal_savings_enabled"] = serde_json::json!(true);
    input["personal_savings_source"] = serde_json::json!("manual");
    input["personal_savings_manual_balance_cents"] = serde_json::json!(5_000_000);
    input["personal_savings_monthly_contribution_cents"] = serde_json::json!(200_000);
    input["pre_retirement_monthly_expense_cents"] = serde_json::json!(800_000);

    let (status, body) = post_estimate(&app, &input).await;
    assert_eq!(status, StatusCode::OK);
    let estimate: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(estimate["current_contributed_months"], 120);
    assert_eq!(estimate["schedule"]["statutory_age_years"], 63);
    assert!(estimate["basic_pension_nominal_cents"].as_i64().unwrap() > 0);
    assert!(estimate["total_monthly_pv_cents"].as_i64().unwrap() > 0);
    assert!(estimate["basic_expense_coverage_rate"].as_f64().is_some());
    assert!(estimate["total_expense_coverage_tier"].is_string());

    let (status, snapshot) = get_json(&app, "/api/v1/pension").await;
    assert_eq!(status, StatusCode::OK);
    assert!(snapshot["profile"].is_null());
}

#[tokio::test]
async fn pension_validation_returns_coded_errors() {
    let (app, _) = setup_app();

    let cases: [(&str, serde_json::Value, &str); 5] = [
        (
            "invalid birth year month",
            {
                let mut v = base_input_json();
                v["birth_year_month"] = serde_json::json!("1990-13");
                v
            },
            "pension.invalid-birth-year-month",
        ),
        (
            "non-positive local avg wage",
            {
                let mut v = base_input_json();
                v["local_avg_wage_cents"] = serde_json::json!(0);
                v
            },
            "pension.invalid-local-avg-wage",
        ),
        (
            "rate out of bounds",
            {
                let mut v = base_input_json();
                v["wage_growth_rate"] = serde_json::json!(0.8);
                v
            },
            "pension.invalid-rate",
        ),
        (
            "flexible index without employment end",
            {
                let mut v = base_input_json();
                v["flexible_contribution_index"] = serde_json::json!(1.0);
                v
            },
            "pension.flexible-index-requires-employment-end",
        ),
        (
            "life expectancy out of range",
            {
                let mut v = base_input_json();
                v["life_expectancy_age"] = serde_json::json!(30);
                v
            },
            "pension.invalid-life-expectancy",
        ),
    ];

    for (label, input, expected_code) in cases {
        let (status, body) = put_pension(&app, &input).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "PUT {label}");
        let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(err["code"], expected_code, "PUT {label}");

        let (status, body) = post_estimate(&app, &input).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "POST estimate {label}");
        let err: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(err["code"], expected_code, "POST estimate {label}");
    }
}

#[tokio::test]
async fn pension_ignores_legacy_bound_account_ids() {
    let (app, _) = setup_app();
    let (goal_id, goal_account_id) = create_savings_goal_and_get_account_id(&app, "旅行基金").await;

    let mut save_input = base_input_json();
    save_input["personal_savings_source"] = serde_json::json!("manual");
    save_input["bound_account_ids"] = serde_json::json!([goal_account_id]);

    let (status, body) = put_pension(&app, &save_input).await;
    assert_eq!(status, StatusCode::OK);
    let saved: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(saved.get("bound_account_ids").is_none());

    let mut estimate_input = base_input_json();
    estimate_input["personal_savings_enabled"] = serde_json::json!(true);
    estimate_input["personal_savings_source"] = serde_json::json!("bound");
    estimate_input["bound_account_ids"] = serde_json::json!([goal_account_id]);
    estimate_input["bound_goal_ids"] = serde_json::json!([goal_id]);

    let (status, body) = post_estimate(&app, &estimate_input).await;
    assert_eq!(status, StatusCode::OK);
    let est: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(est.get("bound_account_statuses").is_none());
    assert_eq!(est["current_personal_savings_cents"], 0);
}

#[tokio::test]
async fn pension_endpoints_require_auth_and_respect_lock_gate() {
    let (app, _) = setup_app();
    let endpoints = [
        ("GET", "/api/v1/pension"),
        ("PUT", "/api/v1/pension"),
        ("POST", "/api/v1/pension/estimate"),
        ("GET", "/api/v1/knowledge/pension"),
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

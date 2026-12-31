use std::sync::Arc;

use axum::body::Body;
use axum::http::StatusCode;
use tower::ServiceExt;

use ledger_infra::test_utils::GatedEmitter;
use ledger_integration_test_support as test_support;

use crate::common::{
    authed_builder, batch_body, body_to_bytes, count_active_transactions, count_rows,
    create_account_via_api, create_category_via_api, delete_transaction_via_api, get_json,
    post_batch, setup_app, setup_app_with_emitter, setup_locked_app,
};
use axum::http::Request;

#[tokio::test]
async fn create_category_malformed_json_returns_coded_400() {
    let (app, _) = setup_app();
    let response = app
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/categories")
                .header("content-type", "application/json")
                .body(Body::from("{bad json"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let err: serde_json::Value =
        serde_json::from_slice(&body_to_bytes(response.into_body()).await).unwrap();
    assert_eq!(err["kind"], "Invalid");
    assert_eq!(err["code"], "api.invalid-json");
}

#[tokio::test]
async fn batch_dry_run_validates_without_persisting_or_emitting_signals() {
    let emitter = GatedEmitter::gated();
    let (app, conn) = setup_app_with_emitter(Arc::new(emitter.clone()));
    conn.lock()
        .unwrap()
        .execute("UPDATE sync_state SET enabled = 1 WHERE id = 1", [])
        .unwrap();
    let account_id = create_account_via_api(&app, "dry-run 现金户").await;

    let existing_tx = format!(
        r#"{{"kind":"expense","amount_cents":500,"currency_code":"CNY","account_id":"{account_id}","date":"2026-08-01","idempotency_key":"dry:dup"}}"#
    );
    let seeded = post_batch(&app, batch_body(&[&existing_tx], None)).await;
    let existing_id = seeded[0]["id"].as_str().unwrap().to_string();
    let baseline_posted = emitter.posted().len();

    let before_txs = count_active_transactions(&conn.lock().unwrap());
    let before_merchants = count_rows(&conn.lock().unwrap(), "merchants");
    let before_ops: i64 = conn
        .lock()
        .unwrap()
        .query_row("SELECT COUNT(*) FROM sync_dirty", [], |r| r.get(0))
        .unwrap();
    let before_dirty_seq: i64 = conn
        .lock()
        .unwrap()
        .query_row("SELECT dirty_seq FROM sync_state WHERE id = 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    let before_dirty: String = conn
        .lock()
        .unwrap()
        .query_row(
            "SELECT value FROM app_settings WHERE key='auto_backup_dirty'",
            [],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "false".to_string());

    let new_tx = format!(
        r#"{{"kind":"expense","amount_cents":1200,"currency_code":"CNY","account_id":"{account_id}","date":"2026-08-02","merchant_name":"DryRun临时商户","idempotency_key":"dry:new"}}"#
    );
    let bad_tx = format!(
        r#"{{"kind":"transfer","amount_cents":300,"currency_code":"CNY","account_id":"{account_id}","date":"2026-08-03","idempotency_key":"dry:bad"}}"#
    );
    let batch_payload = format!(
        r#"{{"transactions":[{new_tx},{existing_tx},{bad_tx}],"dedup":true,"dry_run":true}}"#
    );

    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/transactions/batch")
                .header("content-type", "application/json")
                .body(Body::from(batch_payload))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let results: Vec<serde_json::Value> =
        serde_json::from_slice(&body_to_bytes(response.into_body()).await).unwrap();
    assert_eq!(results.len(), 3);
    assert_eq!(results[0]["success"], true);
    assert_eq!(results[0]["duplicate"], false);
    assert!(results[0]["id"].as_str().is_some());
    assert_eq!(results[1]["success"], true);
    assert_eq!(results[1]["duplicate"], true);
    assert_eq!(results[1]["id"].as_str(), Some(existing_id.as_str()));
    assert_eq!(results[2]["success"], false);
    assert!(results[2]["error"].as_str().is_some());

    let after_txs = count_active_transactions(&conn.lock().unwrap());
    let after_merchants = count_rows(&conn.lock().unwrap(), "merchants");
    let after_ops: i64 = conn
        .lock()
        .unwrap()
        .query_row("SELECT COUNT(*) FROM sync_dirty", [], |r| r.get(0))
        .unwrap();
    let after_dirty_seq: i64 = conn
        .lock()
        .unwrap()
        .query_row("SELECT dirty_seq FROM sync_state WHERE id = 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    let after_dirty: String = conn
        .lock()
        .unwrap()
        .query_row(
            "SELECT value FROM app_settings WHERE key='auto_backup_dirty'",
            [],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "false".to_string());

    assert_eq!(after_txs, before_txs, "dry_run 不得写入 transactions");
    assert_eq!(after_merchants, before_merchants, "dry_run 不得创建新商户");
    assert_eq!(after_ops, before_ops, "dry_run 不得写入 sync_dirty");
    assert_eq!(
        after_dirty_seq, before_dirty_seq,
        "dry_run 不得推进 sync_state.dirty_seq"
    );
    assert_eq!(after_dirty, before_dirty, "dry_run 不得置脏自动备份标记");
    assert_eq!(
        emitter.posted().len(),
        baseline_posted,
        "dry_run 不得发送 ledger:changed 等任何信号"
    );
}

#[tokio::test]
async fn delete_partially_sold_buy_returns_200_with_exact_cascaded_sell_ids() {
    let (app, conn) = setup_app();
    {
        let guard = conn.lock().unwrap();
        test_support::seed_account(&guard, "acc-del-buy", "投资户", "investment", "CNY", 0);
        test_support::seed_instrument(
            &guard,
            "inst-del-buy",
            "000001",
            "测试标的",
            "CNY",
            "unknown",
        );
    }
    let buy = r#"{"kind":"buy","amount_cents":0,"currency_code":"CNY","account_id":"acc-del-buy","date":"2026-01-10","instrument_id":"inst-del-buy","quantity":10.0,"price_cents":10000,"fee_cents":0}"#;
    let sell1 = r#"{"kind":"sell","amount_cents":0,"currency_code":"CNY","account_id":"acc-del-buy","date":"2026-02-01","instrument_id":"inst-del-buy","quantity":3.0,"price_cents":12000,"fee_cents":0}"#;
    let sell2 = r#"{"kind":"sell","amount_cents":0,"currency_code":"CNY","account_id":"acc-del-buy","date":"2026-02-15","instrument_id":"inst-del-buy","quantity":2.0,"price_cents":13000,"fee_cents":0}"#;

    let created = post_batch(&app, batch_body(&[buy, sell1, sell2], None)).await;
    assert_eq!(created[0]["success"], true, "{created:?}");
    assert_eq!(created[1]["success"], true, "{created:?}");
    assert_eq!(created[2]["success"], true, "{created:?}");
    let buy_id = created[0]["id"].as_str().unwrap().to_string();
    let sell1_id = created[1]["id"].as_str().unwrap().to_string();
    let sell2_id = created[2]["id"].as_str().unwrap().to_string();

    let (status, bytes) = delete_transaction_via_api(&app, &buy_id).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "删除部分卖出买入应返回 200: {bytes:?}"
    );
    let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(body["deleted_id"], buy_id);
    let mut cascaded: Vec<String> = body["cascaded_sell_ids"]
        .as_array()
        .expect("应返回 cascaded_sell_ids 数组")
        .iter()
        .map(|v| v.as_str().unwrap().to_string())
        .collect();
    cascaded.sort();
    let mut expected = vec![sell1_id, sell2_id];
    expected.sort();
    assert_eq!(cascaded, expected, "应精确返回全部被级联软删的 sell ID");
}

#[tokio::test]
async fn base_currency_is_read_only() {
    let (app, _) = setup_app();
    let (status, body) = get_json(&app, "/api/v1/currencies/base").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["code"], "CNY");

    let put_res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri("/api/v1/currencies/base")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"code":"USD"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(put_res.status(), StatusCode::METHOD_NOT_ALLOWED);

    let post_res = app
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/currencies/base")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"code":"USD"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(post_res.status(), StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn account_get_includes_black_hole_and_balance_adjust_and_audit() {
    let (app, conn) = setup_app();
    let account_id = create_account_via_api(&app, "调账测试账户").await;

    let (status, detail) = get_json(&app, &format!("/api/v1/accounts/{account_id}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(detail["id"], account_id);
    assert_eq!(detail["is_hidden"], false);

    let (_, accounts) = get_json(&app, "/api/v1/accounts").await;
    let black_hole_id = accounts
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["is_hidden"] == true && a["currency_code"] == "CNY")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();

    let (bh_status, bh) = get_json(&app, &format!("/api/v1/accounts/{black_hole_id}")).await;
    assert_eq!(bh_status, StatusCode::OK);
    assert_eq!(bh["is_hidden"], true);

    let (missing_status, missing_err) = get_json(&app, "/api/v1/accounts/nonexistent").await;
    assert_eq!(missing_status, StatusCode::NOT_FOUND);
    assert_eq!(missing_err["code"], "account.not-found");

    let bh_adj = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri(format!(
                    "/api/v1/accounts/{black_hole_id}/balance-adjustments"
                ))
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"target_balance_cents":100,"date":"2026-08-01"}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bh_adj.status(), StatusCode::BAD_REQUEST);
    let bh_err: serde_json::Value =
        serde_json::from_slice(&body_to_bytes(bh_adj.into_body()).await).unwrap();
    assert_eq!(bh_err["code"], "account.black-hole-adjust-unsupported");

    let adj = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri(format!("/api/v1/accounts/{account_id}/balance-adjustments"))
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"target_balance_cents":5000,"date":"2026-08-01","note":"盘点"}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(adj.status(), StatusCode::CREATED);
    let adj_tx_id: String = serde_json::from_slice(&body_to_bytes(adj.into_body()).await).unwrap();
    assert!(!adj_tx_id.is_empty());

    let no_change = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri(format!("/api/v1/accounts/{account_id}/balance-adjustments"))
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"target_balance_cents":5000,"date":"2026-08-01"}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(no_change.status(), StatusCode::BAD_REQUEST);
    let nc_err: serde_json::Value =
        serde_json::from_slice(&body_to_bytes(no_change.into_body()).await).unwrap();
    assert_eq!(nc_err["code"], "account.balance-no-change");

    conn.lock()
        .unwrap()
        .execute(
            "UPDATE account_balance_cache SET balance_cents=1234 WHERE account_id=?1",
            rusqlite::params![account_id],
        )
        .unwrap();

    let (audit_status, audit) = get_json(&app, "/api/v1/accounts/balances/audit").await;
    assert_eq!(audit_status, StatusCode::OK);
    assert_eq!(audit["repaired"], true);
    assert!(
        audit["drifts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["account_id"] == account_id && d["actual_cents"] == 5000)
    );

    let (audit2_status, audit2) = get_json(&app, "/api/v1/accounts/balances/audit").await;
    assert_eq!(audit2_status, StatusCode::OK);
    assert_eq!(audit2["repaired"], false);
    assert!(audit2["drifts"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn category_put_renames_and_reparents_without_reorder_endpoint() {
    let (app, _) = setup_app();
    let parent_id =
        create_category_via_api(&app, r#"{"name":"餐饮","kind":"expense","parent_id":null}"#).await;
    let child_id =
        create_category_via_api(&app, r#"{"name":"午餐","kind":"expense","parent_id":null}"#).await;

    let res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri(format!("/api/v1/categories/{child_id}"))
                .header("content-type", "application/json")
                .body(Body::from(format!(
                    r#"{{"name":"工作日午餐","parent_id":"{parent_id}"}}"#
                )))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let updated: serde_json::Value =
        serde_json::from_slice(&body_to_bytes(res.into_body()).await).unwrap();
    assert_eq!(updated["name"], "工作日午餐");
    assert_eq!(updated["parent_id"], parent_id);

    let promote = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri(format!("/api/v1/categories/{child_id}"))
                .header("content-type", "application/json")
                .body(Body::from(r#"{"parent_id":null}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(promote.status(), StatusCode::OK);
    let promoted: serde_json::Value =
        serde_json::from_slice(&body_to_bytes(promote.into_body()).await).unwrap();
    assert!(promoted["parent_id"].is_null());

    let self_parent = app
        .clone()
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri(format!("/api/v1/categories/{child_id}"))
                .header("content-type", "application/json")
                .body(Body::from(format!(r#"{{"parent_id":"{child_id}"}}"#)))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(self_parent.status(), StatusCode::BAD_REQUEST);
    let err: serde_json::Value =
        serde_json::from_slice(&body_to_bytes(self_parent.into_body()).await).unwrap();
    assert_eq!(err["code"], "category.self-parent");

    let reorder = app
        .oneshot(
            authed_builder()
                .method("PUT")
                .uri("/api/v1/categories/reorder")
                .header("content-type", "application/json")
                .body(Body::from("[]"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_ne!(reorder.status(), StatusCode::OK);
}

#[tokio::test]
async fn merchant_create_counts_and_delete() {
    let (app, _) = setup_app();
    let account_id = create_account_via_api(&app, "商户测试户").await;

    let created = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/merchants")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"name":"咖啡馆"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(created.status(), StatusCode::CREATED);
    let merchant_id: String =
        serde_json::from_slice(&body_to_bytes(created.into_body()).await).unwrap();

    let dup = app
        .clone()
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/merchants")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"name":"咖啡馆"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(dup.status(), StatusCode::BAD_REQUEST);
    let dup_err: serde_json::Value =
        serde_json::from_slice(&body_to_bytes(dup.into_body()).await).unwrap();
    assert_eq!(dup_err["code"], "merchant.already-exists");

    let tx1 = format!(
        r#"{{"kind":"expense","amount_cents":3200,"currency_code":"CNY","account_id":"{account_id}","date":"2026-08-01","merchant_id":"{merchant_id}","idempotency_key":"m:1"}}"#
    );
    let tx2 = format!(
        r#"{{"kind":"expense","amount_cents":2800,"currency_code":"CNY","account_id":"{account_id}","date":"2026-08-02","merchant_id":"{merchant_id}","idempotency_key":"m:2"}}"#
    );
    post_batch(&app, batch_body(&[&tx1, &tx2], None)).await;

    let (count_status, counts) = get_json(&app, "/api/v1/merchants/transaction-counts").await;
    assert_eq!(count_status, StatusCode::OK);
    let entry = counts
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["merchant_id"] == merchant_id)
        .expect("应返回该商户引用计数");
    assert_eq!(entry["transaction_count"], 2);

    let del = app
        .clone()
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri(format!("/api/v1/merchants/{merchant_id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(del.status(), StatusCode::NO_CONTENT);

    let del_again = app
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri(format!("/api/v1/merchants/{merchant_id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(del_again.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn transaction_get_search_order_summary_and_no_single_create_route() {
    let (app, _) = setup_app();
    let account_id = create_account_via_api(&app, "交易检索户").await;
    let tx1 = format!(
        r#"{{"kind":"expense","amount_cents":1500,"currency_code":"CNY","account_id":"{account_id}","date":"2026-08-01","note":"蓝山咖啡豆","source_order_no":"ORD-42","idempotency_key":"s:1"}}"#
    );
    let tx2 = format!(
        r#"{{"kind":"expense","amount_cents":500,"currency_code":"CNY","account_id":"{account_id}","date":"2026-08-02","note":"咖啡滤纸","source_order_no":"ORD-42","idempotency_key":"s:2"}}"#
    );
    let created = post_batch(&app, batch_body(&[&tx1, &tx2], None)).await;
    let tx1_id = created[0]["id"].as_str().unwrap();

    let (get_status, tx) = get_json(&app, &format!("/api/v1/transactions/{tx1_id}")).await;
    assert_eq!(get_status, StatusCode::OK);
    assert_eq!(tx["id"], tx1_id);
    assert_eq!(tx["source_order_no"], "ORD-42");

    let (missing_status, missing_err) = get_json(&app, "/api/v1/transactions/nonexistent").await;
    assert_eq!(missing_status, StatusCode::NOT_FOUND);
    assert_eq!(missing_err["code"], "transaction.not-found");

    let (search_status, search) =
        get_json(&app, "/api/v1/transactions/search?query=%E8%93%9D%E5%B1%B1").await;
    assert_eq!(search_status, StatusCode::OK);
    assert_eq!(search["total"], 1);
    assert_eq!(search["items"][0]["id"], tx1_id);
    assert_eq!(search["summary"]["expense_net_cents"], 1500);

    let (over_cap_status, over_cap_err) =
        get_json(&app, "/api/v1/transactions/search?query=a&page_size=101").await;
    assert_eq!(over_cap_status, StatusCode::BAD_REQUEST);
    assert_eq!(over_cap_err["code"], "transaction.page-size-over-cap");

    let (order_status, order) = get_json(&app, "/api/v1/transactions/orders/ORD-42").await;
    assert_eq!(order_status, StatusCode::OK);
    assert_eq!(order["source_order_no"], "ORD-42");
    assert_eq!(order["row_count"], 2);
    assert_eq!(order["total_amount_cents"], 2000);
    assert_eq!(order["currency_code"], "CNY");

    let single_post = app
        .oneshot(
            authed_builder()
                .method("POST")
                .uri("/api/v1/transactions")
                .header("content-type", "application/json")
                .body(Body::from(tx1))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(single_post.status(), StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn new_endpoints_enforce_auth_and_lock_gate() {
    let locked = setup_locked_app();
    for (method, uri) in [
        ("GET", "/api/v1/currencies/base"),
        ("GET", "/api/v1/accounts/any-id"),
        ("POST", "/api/v1/accounts/any-id/balance-adjustments"),
        ("GET", "/api/v1/accounts/balances/audit"),
        ("PUT", "/api/v1/categories/any-id"),
        ("POST", "/api/v1/merchants"),
        ("DELETE", "/api/v1/merchants/any-id"),
        ("GET", "/api/v1/merchants/transaction-counts"),
        ("GET", "/api/v1/transactions/any-id"),
        ("GET", "/api/v1/transactions/search?query=a"),
        ("GET", "/api/v1/transactions/orders/ORD-1"),
    ] {
        let no_auth = locked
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
        assert_eq!(
            no_auth.status(),
            StatusCode::UNAUTHORIZED,
            "{method} {uri} 无令牌应 401"
        );

        let locked_res = locked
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
        assert_eq!(
            locked_res.status(),
            StatusCode::BAD_REQUEST,
            "{method} {uri} 锁定时应拒绝"
        );
        let err: serde_json::Value =
            serde_json::from_slice(&body_to_bytes(locked_res.into_body()).await).unwrap();
        assert_eq!(err["code"], "encryption.locked", "{method} {uri}");
    }
}

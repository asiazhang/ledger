use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use tower::ServiceExt;

use ledger_infra::test_utils::GatedEmitter;
use ledger_integration_test_support as test_support;
use ledger_investment::{
    InstrumentInput, InstrumentType, create_instrument, create_instrument_manual,
};

use crate::common::{
    authed_builder, batch_body, body_to_bytes, get_json, post_batch, setup_app,
    setup_app_with_emitter, setup_locked_app,
};

fn seed_any_instrument(
    conn: &rusqlite::Connection,
    symbol: &str,
    kind: InstrumentType,
    name: Option<&str>,
    market: &str,
) -> String {
    create_instrument(
        conn,
        InstrumentInput {
            symbol: symbol.to_string(),
            kind,
            name: name.map(str::to_string),
            currency_code: "CNY".to_string(),
            market: Some(market.to_string()),
        },
    )
    .unwrap()
}

fn seed_manual_instrument(
    conn: &rusqlite::Connection,
    symbol: &str,
    kind: InstrumentType,
    name: Option<&str>,
    market: &str,
) -> String {
    create_instrument_manual(
        conn,
        InstrumentInput {
            symbol: symbol.to_string(),
            kind,
            name: name.map(str::to_string),
            currency_code: "CNY".to_string(),
            market: Some(market.to_string()),
        },
    )
    .unwrap()
}

async fn send_json(
    app: &axum::Router,
    method: &str,
    uri: &str,
    body: &str,
) -> (StatusCode, serde_json::Value) {
    let res = app
        .clone()
        .oneshot(
            authed_builder()
                .method(method)
                .uri(uri)
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = res.status();
    let bytes = body_to_bytes(res.into_body()).await;
    let json = serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null);
    (status, json)
}

#[tokio::test]
async fn instrument_get_update_delete_manual_and_error_contracts() {
    let emitter = GatedEmitter::gated();
    let (app, conn) = setup_app_with_emitter(Arc::new(emitter.clone()));

    let manual_id = {
        let guard = conn.lock().unwrap();
        test_support::seed_instrument(&guard, "inst-sync-1", "600519", "贵州茅台", "CNY", "sh");
        seed_manual_instrument(
            &guard,
            "CUSTOM1",
            InstrumentType::Bond,
            Some("旧名称"),
            "sh",
        )
    };
    let baseline_posted = emitter.posted().len();

    let (status, got) = get_json(&app, &format!("/api/v1/instruments/{manual_id}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(got["id"], manual_id);
    assert_eq!(got["symbol"], "CUSTOM1");
    assert_eq!(got["name"], "旧名称");
    assert_eq!(got["market"], "sh");
    assert_eq!(got["source"], "manual");

    let (status, err) = get_json(&app, "/api/v1/instruments/no-such-inst").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(err["code"], "instrument.not-found");

    let (status, updated) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/instruments/{manual_id}"),
        r#"{"name":"新名称","market":"sz"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["id"], manual_id);
    assert_eq!(updated["name"], "新名称");
    assert_eq!(updated["market"], "sz");

    let (status, noop) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/instruments/{manual_id}"),
        r#"{"name":"新名称","market":"sz"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(noop["name"], "新名称");

    let (status, err) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/instruments/{manual_id}"),
        r#"{"name":"   ","market":"sz"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(err["code"], "instrument.name-required");

    let (status, err) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/instruments/{manual_id}"),
        r#"{"name":"合法名","market":"mars"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(err["code"], "instrument.market-unknown");

    let (status, err) = send_json(
        &app,
        "PUT",
        "/api/v1/instruments/inst-sync-1",
        r#"{"name":"篡改名","market":"sz"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(err["code"], "instrument.sync-update-forbidden");

    let (status, err) = send_json(
        &app,
        "PUT",
        "/api/v1/instruments/no-such-inst",
        r#"{"name":"新名称","market":"sz"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(err["code"], "instrument.not-found");

    let res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri("/api/v1/instruments/inst-sync-1")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    let err: serde_json::Value =
        serde_json::from_slice(&body_to_bytes(res.into_body()).await).unwrap();
    assert_eq!(err["code"], "instrument.sync-delete-forbidden");

    let res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri("/api/v1/instruments/no-such-inst")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    let err: serde_json::Value =
        serde_json::from_slice(&body_to_bytes(res.into_body()).await).unwrap();
    assert_eq!(err["code"], "instrument.not-found");

    let res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri(format!("/api/v1/instruments/{manual_id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NO_CONTENT);

    let (status, err) = get_json(&app, &format!("/api/v1/instruments/{manual_id}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(err["code"], "instrument.not-found");

    assert_eq!(
        emitter.posted().len(),
        baseline_posted,
        "UpdateInstrumentManual 与 DeleteInstrument 不得发送变更信号"
    );
}

#[tokio::test]
async fn delete_traded_manual_instrument_returns_coded_400() {
    let (app, conn) = setup_app();
    let inst_id = {
        let guard = conn.lock().unwrap();
        test_support::seed_account(&guard, "acc-inv", "投资户", "investment", "CNY", 0);
        seed_manual_instrument(
            &guard,
            "TRD001",
            InstrumentType::Bond,
            Some("已交易标的"),
            "sh",
        )
    };
    let buy = format!(
        r#"{{"kind":"buy","amount_cents":0,"currency_code":"CNY","account_id":"acc-inv","date":"2026-01-10","instrument_id":"{inst_id}","quantity":10.0,"price_cents":10000,"fee_cents":0}}"#
    );
    let imported = post_batch(&app, batch_body(&[&buy], None)).await;
    assert_eq!(imported[0]["success"], true, "{imported:?}");

    let res = app
        .clone()
        .oneshot(
            authed_builder()
                .method("DELETE")
                .uri(format!("/api/v1/instruments/{inst_id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    let err: serde_json::Value =
        serde_json::from_slice(&body_to_bytes(res.into_body()).await).unwrap();
    assert_eq!(err["code"], "instrument.traded-delete-forbidden");
}

#[tokio::test]
async fn investment_transaction_detail_readbacks_and_type_mismatch_errors() {
    let (app, conn) = setup_app();
    let (fund_a, fund_b) = {
        let guard = conn.lock().unwrap();
        test_support::seed_account(&guard, "acc-inv", "基金户", "investment", "CNY", 0);
        test_support::seed_account(&guard, "acc-cash", "现金户", "cash", "CNY", 0);
        let a = seed_any_instrument(
            &guard,
            "000001",
            InstrumentType::Fund,
            Some("基金甲"),
            "unknown",
        );
        let b = seed_any_instrument(
            &guard,
            "000002",
            InstrumentType::Fund,
            Some("基金乙"),
            "unknown",
        );
        (a, b)
    };

    let buy = format!(
        r#"{{"kind":"buy","amount_cents":10000,"currency_code":"CNY","account_id":"acc-inv","date":"2026-01-10","instrument_id":"{fund_a}","quantity":100.0,"fee_cents":10}}"#
    );
    let sell = format!(
        r#"{{"kind":"sell","amount_cents":2000,"currency_code":"CNY","account_id":"acc-inv","date":"2026-01-15","instrument_id":"{fund_a}","quantity":20.0,"fee_cents":5}}"#
    );
    let split = format!(
        r#"{{"kind":"split","amount_cents":0,"currency_code":"CNY","account_id":"acc-inv","date":"2026-01-20","instrument_id":"{fund_a}","quantity":10.0,"fee_cents":0}}"#
    );
    let convert = format!(
        r#"{{"kind":"convert","amount_cents":0,"currency_code":"CNY","account_id":"acc-inv","date":"2026-01-25","instrument_id":"{fund_a}","quantity":30.0,"to_instrument_id":"{fund_b}","to_quantity":25.0,"out_amount_cents":3000,"in_amount_cents":2990,"fee_cents":10}}"#
    );
    let dividend = format!(
        r#"{{"kind":"dividend","amount_cents":500,"currency_code":"CNY","account_id":"acc-inv","date":"2026-01-28","instrument_id":"{fund_a}","fee_cents":0}}"#
    );
    let expense = r#"{"kind":"expense","amount_cents":1200,"currency_code":"CNY","account_id":"acc-cash","date":"2026-01-29"}"#;

    let imported = post_batch(
        &app,
        batch_body(&[&buy, &sell, &split, &convert, &dividend, expense], None),
    )
    .await;
    for (i, row) in imported.iter().enumerate() {
        assert_eq!(row["success"], true, "row {i} failed: {row:?}");
    }
    let buy_id = imported[0]["id"].as_str().unwrap();
    let sell_id = imported[1]["id"].as_str().unwrap();
    let split_id = imported[2]["id"].as_str().unwrap();
    let convert_id = imported[3]["id"].as_str().unwrap();
    let dividend_id = imported[4]["id"].as_str().unwrap();
    let expense_id = imported[5]["id"].as_str().unwrap();

    let (status, trade_buy) = get_json(&app, &format!("/api/v1/transactions/{buy_id}/trade")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(trade_buy["instrument_id"], fund_a);
    assert_eq!(trade_buy["symbol"], "000001");
    assert_eq!(trade_buy["instrument_name"], "基金甲");
    assert_eq!(trade_buy["instrument_type"], "fund");
    assert_eq!(trade_buy["quantity"], 100.0);
    assert_eq!(trade_buy["fee_cents"], 10);

    let (status, trade_sell) =
        get_json(&app, &format!("/api/v1/transactions/{sell_id}/trade")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(trade_sell["quantity"], 20.0);
    assert_eq!(trade_sell["fee_cents"], 5);

    let (status, conv) =
        get_json(&app, &format!("/api/v1/transactions/{convert_id}/convert")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(conv["out_instrument_id"], fund_a);
    assert_eq!(conv["in_instrument_id"], fund_b);
    assert_eq!(conv["out_quantity"], 30.0);
    assert_eq!(conv["in_quantity"], 25.0);
    assert_eq!(conv["out_amount_cents"], 3000);
    assert_eq!(conv["in_amount_cents"], 2990);
    assert_eq!(conv["fee_cents"], 10);
    assert_eq!(conv["currency_code"], "CNY");

    let (status, spl) = get_json(&app, &format!("/api/v1/transactions/{split_id}/split")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(spl["instrument_id"], fund_a);
    assert_eq!(spl["quantity"], 10.0);

    for bad_id in [split_id, convert_id, dividend_id, expense_id, "missing"] {
        let (status, err) = get_json(&app, &format!("/api/v1/transactions/{bad_id}/trade")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "/trade on {bad_id}: {err}");
        assert_eq!(err["code"], "trade.detail-not-found");
    }
    for bad_id in [buy_id, split_id, dividend_id, expense_id, "missing"] {
        let (status, err) = get_json(&app, &format!("/api/v1/transactions/{bad_id}/convert")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "/convert on {bad_id}: {err}");
        assert_eq!(err["code"], "trade.convert-detail-not-found");
    }
    for bad_id in [buy_id, convert_id, dividend_id, expense_id, "missing"] {
        let (status, err) = get_json(&app, &format!("/api/v1/transactions/{bad_id}/split")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "/split on {bad_id}: {err}");
        assert_eq!(err["code"], "trade.split-detail-not-found");
    }
}

#[tokio::test]
async fn new_investment_endpoints_enforce_auth_and_lock_gate() {
    let (app, _) = setup_app();
    let locked = setup_locked_app();
    let cases = [
        ("GET", "/api/v1/instruments/x"),
        ("PUT", "/api/v1/instruments/x"),
        ("DELETE", "/api/v1/instruments/x"),
        ("GET", "/api/v1/transactions/x/trade"),
        ("GET", "/api/v1/transactions/x/convert"),
        ("GET", "/api/v1/transactions/x/split"),
    ];
    for (method, uri) in cases {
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

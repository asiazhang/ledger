use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::StatusCode;
use rusqlite::Connection;
use tower::ServiceExt;

use ledger_investment::create_instrument;
use ledger_investment::{InstrumentInput, InstrumentType};

use crate::common::{body_to_bytes, get_json, setup_app};

fn seed_instrument(
    conn: &Arc<Mutex<Connection>>,
    symbol: &str,
    kind: InstrumentType,
    name: Option<&str>,
    market: &str,
) {
    let conn = conn.lock().unwrap();
    create_instrument(
        &conn,
        InstrumentInput {
            symbol: symbol.to_string(),
            kind,
            name: name.map(str::to_string),
            currency_code: "CNY".to_string(),
            market: Some(market.to_string()),
        },
    )
    .unwrap();
}

fn seed_symbol_series(conn: &Arc<Mutex<Connection>>, prefix: &str, count: usize) {
    for i in 1..=count {
        seed_instrument(
            conn,
            &format!("{prefix}{i:06}"),
            InstrumentType::Stock,
            None,
            "sz",
        );
    }
}

fn q(term: &str) -> String {
    let mut out = String::new();
    for b in term.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn items_of_body(body: &serde_json::Value) -> &[serde_json::Value] {
    body["items"]
        .as_array()
        .expect("应返回 {items, total} 结构")
}

#[tokio::test]
async fn test_search_hits_by_symbol_substring_and_name_substring() {
    let (app, conn) = setup_app();
    seed_instrument(
        &conn,
        "000001",
        InstrumentType::Stock,
        Some("平安银行"),
        "sz",
    );
    seed_instrument(
        &conn,
        "600519",
        InstrumentType::Stock,
        Some("贵州茅台"),
        "sh",
    );
    seed_instrument(
        &conn,
        "00700",
        InstrumentType::Stock,
        Some("腾讯控股"),
        "hk",
    );

    let (status, body) = get_json(&app, "/api/v1/instruments?query=600519").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 1);
    let items = items_of_body(&body);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["symbol"], "600519");

    let (status, body) = get_json(&app, &format!("/api/v1/instruments?query={}", q("茅台"))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 1);
    let items = items_of_body(&body);
    assert_eq!(items[0]["name"], "贵州茅台");
}

#[tokio::test]
async fn test_search_hits_by_pinyin_initials() {
    let (app, conn) = setup_app();
    seed_instrument(
        &conn,
        "600519",
        InstrumentType::Stock,
        Some("贵州茅台"),
        "sh",
    );
    seed_instrument(
        &conn,
        "00700",
        InstrumentType::Stock,
        Some("腾讯控股"),
        "hk",
    );

    for (term, symbol) in [("gzmt", "600519"), ("txkg", "00700")] {
        let (status, body) = get_json(&app, &format!("/api/v1/instruments?query={term}")).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["total"], 1, "词条 {term} 应命中");
        assert_eq!(items_of_body(&body)[0]["symbol"], symbol);
    }

    let (status, body) = get_json(&app, "/api/v1/instruments?query=GZMT").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 1);
}

#[tokio::test]
async fn test_search_multi_terms_are_anded() {
    let (app, conn) = setup_app();
    seed_instrument(
        &conn,
        "600519",
        InstrumentType::Stock,
        Some("贵州茅台"),
        "sh",
    );
    seed_instrument(&conn, "000858", InstrumentType::Stock, Some("五粮液"), "sz");

    let uri = format!("/api/v1/instruments?query={}%20{}", q("贵州"), q("600519"));
    let (status, body) = get_json(&app, &uri).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 1);
    assert_eq!(items_of_body(&body)[0]["symbol"], "600519");
}

#[tokio::test]
async fn test_search_no_hit_returns_empty_items_with_zero_total() {
    let (app, conn) = setup_app();
    seed_instrument(
        &conn,
        "600519",
        InstrumentType::Stock,
        Some("贵州茅台"),
        "sh",
    );

    let (status, body) = get_json(&app, "/api/v1/instruments?query=不存在zzz").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 0);
    assert!(items_of_body(&body).is_empty());
}

#[tokio::test]
async fn test_search_default_limit_20_total_counts_all_hits() {
    let (app, conn) = setup_app();
    seed_symbol_series(&conn, "CAP", 25);

    let (status, body) = get_json(&app, "/api/v1/instruments?query=CAP").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        items_of_body(&body).len(),
        20,
        "limit 缺省应为 20（封顶返回）"
    );
    assert_eq!(body["total"], 25, "total 恒为命中总数，不受 limit 影响");
}

#[tokio::test]
async fn test_search_limit_truncates_items_but_not_total() {
    let (app, conn) = setup_app();
    seed_symbol_series(&conn, "CAP", 25);

    let (status, body) = get_json(&app, "/api/v1/instruments?query=CAP&limit=5").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(items_of_body(&body).len(), 5);
    assert_eq!(body["total"], 25);

    let (status, body) = get_json(&app, "/api/v1/instruments?query=CAP&limit=0").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(items_of_body(&body).len(), 1);
    assert_eq!(body["total"], 25);
}

#[tokio::test]
async fn test_search_limit_clamped_to_100() {
    let (app, conn) = setup_app();
    seed_symbol_series(&conn, "BIG", 105);

    let (status, body) = get_json(&app, "/api/v1/instruments?query=BIG&limit=500").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(items_of_body(&body).len(), 100, "limit 上限收敛 100");
    assert_eq!(body["total"], 105);
}

#[tokio::test]
async fn test_search_without_query_lists_all_within_limit() {
    let (app, conn) = setup_app();
    seed_symbol_series(&conn, "ALL", 25);

    let (status, body) = get_json(&app, "/api/v1/instruments").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(items_of_body(&body).len(), 20, "空 query 默认上限 20");
    assert_eq!(body["total"], 25);

    let (status, body) = get_json(&app, "/api/v1/instruments?limit=5").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(items_of_body(&body).len(), 5);
    assert_eq!(body["total"], 25);

    let (status, body) = get_json(&app, "/api/v1/instruments?limit=500").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(items_of_body(&body).len(), 25, "未超 100 时返回全量");
    assert_eq!(body["total"], 25);
}

#[tokio::test]
async fn test_search_empty_query_lists_all_capped_at_100() {
    let (app, conn) = setup_app();
    seed_symbol_series(&conn, "EMP", 105);

    let (status, body) = get_json(&app, "/api/v1/instruments?query=&limit=500").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        items_of_body(&body).len(),
        100,
        "空 query 仍受上限 100 保护"
    );
    assert_eq!(body["total"], 105);

    let (status, body) = get_json(&app, "/api/v1/instruments?query=%20%20&limit=500").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        items_of_body(&body).len(),
        100,
        "纯空白 query 仍受上限 100 保护"
    );
    assert_eq!(body["total"], 105);
}

#[tokio::test]
async fn test_search_invalid_type_param_returns_400() {
    let (app, _) = setup_app();
    let response = app
        .oneshot(
            crate::common::authed_builder()
                .uri("/api/v1/instruments?query=x&type=bogus")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(
        response.status(),
        StatusCode::BAD_REQUEST,
        "非法 type 枚举值应返回 400"
    );
    let _ = body_to_bytes(response.into_body()).await;
}

#[tokio::test]
async fn test_search_market_filter_narrows_hits() {
    let (app, conn) = setup_app();
    seed_instrument(&conn, "MKTAAA", InstrumentType::Stock, None, "sh");
    seed_instrument(&conn, "MKTBBB", InstrumentType::Stock, None, "hk");

    let (status, body) = get_json(&app, "/api/v1/instruments?query=MKT").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 2);

    let (status, body) = get_json(&app, "/api/v1/instruments?query=MKT&market=hk").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 1);
    assert_eq!(items_of_body(&body)[0]["symbol"], "MKTBBB");

    let (status, body) = get_json(&app, "/api/v1/instruments?query=MKT&market=").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 2);

    let (status, body) = get_json(&app, "/api/v1/instruments?query=MKT&market=us").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 0);
}

#[tokio::test]
async fn test_search_type_filter_disambiguates_same_symbol() {
    let (app, conn) = setup_app();
    seed_instrument(
        &conn,
        "000001",
        InstrumentType::Fund,
        Some("华夏成长混合"),
        "unknown",
    );
    seed_instrument(
        &conn,
        "000001",
        InstrumentType::Stock,
        Some("平安银行"),
        "sz",
    );

    let (status, body) = get_json(&app, "/api/v1/instruments?query=000001").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 2);

    let (status, body) = get_json(&app, "/api/v1/instruments?query=000001&type=fund").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 1);
    let items = items_of_body(&body);
    assert_eq!(items[0]["type"], "fund");
    assert_eq!(items[0]["name"], "华夏成长混合");

    let (status, body) = get_json(&app, "/api/v1/instruments?query=000001&type=stock").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 1);
    assert_eq!(items_of_body(&body)[0]["name"], "平安银行");

    let (status, body) = get_json(
        &app,
        "/api/v1/instruments?query=000001&type=stock&market=hk",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 0, "股票 000001 在深市，hk 过滤后无命中");
}

#[tokio::test]
async fn test_search_returns_full_instrument_shape_sorted_by_symbol() {
    let (app, conn) = setup_app();
    seed_instrument(&conn, "ORD003", InstrumentType::Bond, Some("丙债"), "sh");
    seed_instrument(&conn, "ORD001", InstrumentType::Stock, Some("甲股"), "sz");
    seed_instrument(&conn, "ORD002", InstrumentType::Etf, None, "sz");

    let (status, body) = get_json(&app, "/api/v1/instruments?query=ORD").await;
    assert_eq!(status, StatusCode::OK);
    let items = items_of_body(&body);
    let symbols: Vec<&str> = items
        .iter()
        .map(|i| i["symbol"].as_str().unwrap())
        .collect();
    assert_eq!(
        symbols,
        vec!["ORD001", "ORD002", "ORD003"],
        "应按 symbol 排序"
    );

    let first = &items[0];
    for field in [
        "id",
        "symbol",
        "type",
        "name",
        "currency_code",
        "market",
        "created_at",
        "updated_at",
        "version",
        "device_id",
        "price_cents",
        "invested",
    ] {
        assert!(first.get(field).is_some(), "Instrument 应包含字段 {field}");
    }
    assert_eq!(first["type"], "stock");
    assert_eq!(first["price_cents"], serde_json::Value::Null);
    assert_eq!(first["invested"], false);
}

#[tokio::test]
async fn test_openapi_doc_covers_instruments_search_endpoint() {
    let (app, _) = setup_app();
    let (_, doc) = get_json(&app, "/api/v1/openapi.json").await;

    let get = &doc["paths"]["/api/v1/instruments"]["get"];
    assert!(get["summary"].is_string(), "OpenAPI 应包含标的搜索端点");
    let description = get["description"].as_str().unwrap_or_default();
    assert!(
        description.contains("query"),
        "端点自述应说明 query 可选与模糊搜索语义"
    );

    let params = get["parameters"]
        .as_array()
        .expect("搜索端点应声明查询参数");
    let names: Vec<&str> = params.iter().map(|p| p["name"].as_str().unwrap()).collect();
    for expected in ["query", "limit", "market", "type"] {
        assert!(names.contains(&expected), "应声明查询参数 {expected}");
    }

    let responses = get["responses"].as_object().unwrap();
    assert!(responses.contains_key("200"), "应声明 200 响应");
    assert!(responses.contains_key("400"), "应声明 400 响应（非法参数）");
    let response_200 = &responses["200"]["content"]["application/json"]["schema"];
    assert_eq!(
        response_200["$ref"], "#/components/schemas/InstrumentListResult",
        "响应 schema 应为 InstrumentListResult"
    );

    let schemas = doc["components"]["schemas"].as_object().unwrap();
    let list_result = schemas
        .get("InstrumentListResult")
        .expect("应包含 InstrumentListResult schema");
    let props = list_result["properties"].as_object().unwrap();
    assert!(props.contains_key("items"));
    assert!(props.contains_key("total"));

    let instrument = schemas.get("Instrument").expect("应包含 Instrument schema");
    let props = instrument["properties"].as_object().unwrap();
    for field in [
        "id",
        "symbol",
        "type",
        "name",
        "currency_code",
        "market",
        "invested",
    ] {
        assert!(props.contains_key(field), "Instrument 应包含字段 {field}");
    }

    let kind = schemas
        .get("InstrumentType")
        .expect("应包含 InstrumentType schema");
    let enum_values: Vec<&str> = kind["enum"]
        .as_array()
        .expect("InstrumentType 应为字符串枚举")
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert_eq!(
        enum_values,
        vec!["stock", "fund", "bond", "etf", "other"],
        "类型枚举应为闭集 5 个小写字符串"
    );
}

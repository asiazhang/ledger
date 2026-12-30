use axum::body::Body;
use axum::http::StatusCode;
use tower::ServiceExt;

use crate::common::{body_to_bytes, get_json, setup_app};

#[tokio::test]
async fn test_openapi_doc_covers_delete_transaction_endpoint() {
    let (app, _) = setup_app();
    let (_, doc) = get_json(&app, "/api/v1/openapi.json").await;
    let delete = &doc["paths"]["/api/v1/transactions/{id}"]["delete"];
    assert!(delete["summary"].is_string(), "OpenAPI 应包含 DELETE 端点");
    let params = delete["parameters"]
        .as_array()
        .expect("DELETE 应声明 path 参数");
    assert!(
        params.iter().any(|p| p["name"] == "id"),
        "DELETE 端点应声明 id 路径参数"
    );
    let responses = delete["responses"].as_object().unwrap();
    assert!(responses.contains_key("200"), "应声明 200 响应");
    assert!(responses.contains_key("404"), "应声明 404 响应");
}

#[tokio::test]
async fn test_openapi_json_endpoint_returns_doc() {
    let (app, _) = setup_app();

    let response = app
        .oneshot(
            crate::common::authed_builder()
                .uri("/api/v1/openapi.json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);

    let bytes = body_to_bytes(response.into_body()).await;
    let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(doc["openapi"].as_str(), Some("3.1.0"));
    assert!(doc["info"]["title"].is_string());
    assert_eq!(doc["info"]["version"].as_str(), Some("0.1.0"));
}

#[tokio::test]
async fn test_openapi_declares_bearer_security_scheme() {
    let (app, _) = setup_app();
    let (_, doc) = get_json(&app, "/api/v1/openapi.json").await;
    let scheme = &doc["components"]["securitySchemes"]["bearer_auth"];
    assert_eq!(
        scheme["type"], "http",
        "OpenAPI 应声明 bearer_auth 安全方案"
    );
    assert_eq!(scheme["scheme"], "bearer", "安全方案应为 Bearer");
    let security = doc["security"]
        .as_array()
        .expect("OpenAPI 应声明全局安全要求");
    assert!(
        security.iter().any(|req| req.get("bearer_auth").is_some()),
        "全局 security 应要求 bearer_auth，实际: {security:?}"
    );
}

#[tokio::test]
async fn test_openapi_doc_covers_all_endpoints() {
    let (app, _) = setup_app();

    let response = app
        .oneshot(
            crate::common::authed_builder()
                .uri("/api/v1/openapi.json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let bytes = body_to_bytes(response.into_body()).await;
    let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let paths = doc["paths"].as_object().expect("应包含 paths 对象");

    let expected: &[(&str, &str)] = &[
        ("/api/v1/accounts", "get"),
        ("/api/v1/accounts", "post"),
        ("/api/v1/accounts/{id}", "get"),
        ("/api/v1/accounts/{id}", "put"),
        ("/api/v1/accounts/{id}", "delete"),
        ("/api/v1/accounts/{id}/balance-adjustments", "post"),
        ("/api/v1/accounts/balances", "get"),
        ("/api/v1/accounts/balances/audit", "get"),
        ("/api/v1/budgets", "get"),
        ("/api/v1/budgets", "post"),
        ("/api/v1/budgets/{id}", "put"),
        ("/api/v1/budgets/{id}", "delete"),
        ("/api/v1/budgets/progress", "get"),
        ("/api/v1/budgets/annual-summary", "get"),
        ("/api/v1/categories", "get"),
        ("/api/v1/categories", "post"),
        ("/api/v1/categories/{id}", "put"),
        ("/api/v1/categories/{id}", "delete"),
        ("/api/v1/currencies", "get"),
        ("/api/v1/currencies/base", "get"),
        ("/api/v1/instruments", "get"),
        ("/api/v1/instruments", "post"),
        ("/api/v1/instruments/{id}", "get"),
        ("/api/v1/instruments/{id}", "put"),
        ("/api/v1/instruments/{id}", "delete"),
        ("/api/v1/funds/{code}", "get"),
        ("/api/v1/stocks/{code}", "get"),
        ("/api/v1/merchants", "get"),
        ("/api/v1/merchants", "post"),
        ("/api/v1/merchants/{id}", "put"),
        ("/api/v1/merchants/{id}", "delete"),
        ("/api/v1/merchants/transaction-counts", "get"),
        ("/api/v1/policies", "get"),
        ("/api/v1/policies/stats", "get"),
        ("/api/v1/policies", "post"),
        ("/api/v1/policies/{id}", "put"),
        ("/api/v1/policies/{id}", "delete"),
        ("/api/v1/insurers", "get"),
        ("/api/v1/insurers", "post"),
        ("/api/v1/insurers/{id}", "put"),
        ("/api/v1/insurers/{id}", "delete"),
        ("/api/v1/items", "get"),
        ("/api/v1/items/{id}/cost", "get"),
        ("/api/v1/items", "post"),
        ("/api/v1/items/{id}", "put"),
        ("/api/v1/items/{id}/dispose", "post"),
        ("/api/v1/items/{id}", "delete"),
        ("/api/v1/transactions", "get"),
        ("/api/v1/transactions/search", "get"),
        ("/api/v1/transactions/orders/{source_order_no}", "get"),
        ("/api/v1/transactions/batch", "post"),
        ("/api/v1/transactions/{id}", "get"),
        ("/api/v1/transactions/{id}", "delete"),
        ("/api/v1/transactions/{id}", "put"),
        ("/api/v1/transactions/{id}/trade", "get"),
        ("/api/v1/transactions/{id}/convert", "get"),
        ("/api/v1/transactions/{id}/split", "get"),
        ("/api/v1/knowledge", "get"),
        ("/api/v1/knowledge/orders", "get"),
        ("/api/v1/knowledge/lending", "get"),
        ("/api/v1/knowledge/credit", "get"),
        ("/api/v1/knowledge/investment", "get"),
        ("/api/v1/knowledge/investment/convert", "get"),
        ("/api/v1/knowledge/investment/split", "get"),
        ("/api/v1/knowledge/investment/dividend", "get"),
        ("/api/v1/knowledge/insurance", "get"),
        ("/api/v1/knowledge/item", "get"),
        ("/api/v1/knowledge/savings-goal", "get"),
        ("/api/v1/knowledge/budget", "get"),
        ("/api/v1/knowledge/pension", "get"),
        ("/api/v1/knowledge/sources", "get"),
        ("/api/v1/knowledge/sources/alipay", "get"),
        ("/api/v1/knowledge/sources/weixin", "get"),
        ("/api/v1/knowledge/sources/jd", "get"),
        ("/api/v1/knowledge/sources/pdd", "get"),
        ("/api/v1/knowledge/sources/bank-debit", "get"),
        ("/api/v1/knowledge/sources/bank-credit", "get"),
        ("/api/v1/knowledge/sources/investment-common", "get"),
        ("/api/v1/knowledge/sources/qieman", "get"),
        ("/api/v1/knowledge/sources/danjuan", "get"),
        ("/api/v1/knowledge/sources/moomoo", "get"),
        ("/api/v1/knowledge/sources/boci", "get"),
        ("/api/v1/pension", "get"),
        ("/api/v1/pension", "put"),
        ("/api/v1/pension/estimate", "post"),
        ("/api/v1/savings-goals", "get"),
        ("/api/v1/savings-goals", "post"),
        ("/api/v1/savings-goals/{id}", "put"),
        ("/api/v1/savings-goals/{id}/archive", "post"),
        ("/api/v1/savings-goals/{id}/unarchive", "post"),
        ("/api/v1/savings-goals/{id}", "delete"),
        ("/api/v1/knowledge/physical-asset", "get"),
        ("/api/v1/physical-assets", "get"),
        ("/api/v1/physical-assets/{id}", "get"),
        ("/api/v1/physical-assets", "post"),
        ("/api/v1/physical-assets/{id}", "put"),
        ("/api/v1/physical-assets/{id}/valuations", "post"),
        ("/api/v1/physical-assets/{id}/dispose", "post"),
        ("/api/v1/physical-assets/{id}", "delete"),
    ];
    for (path, method) in expected {
        assert!(
            paths.get(*path).and_then(|p| p.get(*method)).is_some(),
            "OpenAPI 文档应包含端点 {method} {path}"
        );
    }
    for legacy in [
        concat!("/api/v1/import", "/", "knowledge"),
        concat!("/api/v1/import", "/", "knowledge/investment"),
    ] {
        assert!(
            !paths.contains_key(legacy),
            "OpenAPI 文档不应再包含已退役端点 {legacy}"
        );
    }
}

#[tokio::test]
async fn test_openapi_doc_batch_wrapper_and_duplicate_field() {
    let (app, _) = setup_app();

    let response = app
        .oneshot(
            crate::common::authed_builder()
                .uri("/api/v1/openapi.json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let bytes = body_to_bytes(response.into_body()).await;
    let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let schemas = doc["components"]["schemas"].as_object().unwrap();

    let batch = &schemas["TransactionBatchInput"];
    let props = batch["properties"].as_object().unwrap();
    assert!(props.contains_key("transactions"));
    assert!(
        props.contains_key("dedup"),
        "batch wrapper 应包含 dedup 字段"
    );
    let required = batch["required"].as_array().unwrap();
    assert!(
        required.iter().any(|r| r == "transactions"),
        "transactions 应必填"
    );
    assert!(
        !required.iter().any(|r| r == "dedup"),
        "dedup 应可缺省（默认 true）"
    );

    let result = &schemas["CreateTransactionResult"];
    assert!(
        result["properties"]["duplicate"].is_object(),
        "CreateTransactionResult 应包含 duplicate 字段"
    );

    let account = &schemas["Account"];
    assert!(
        account["properties"]["is_hidden"].is_object(),
        "Account 应包含 is_hidden 字段"
    );
    assert!(
        account["properties"]["is_archived"].is_object(),
        "Account 应包含 is_archived 字段（只增披露）"
    );
}

#[tokio::test]
async fn test_openapi_update_transaction_input_omits_idempotency_key() {
    let (app, _) = setup_app();
    let (_, doc) = get_json(&app, "/api/v1/openapi.json").await;
    let schemas = doc["components"]["schemas"].as_object().unwrap();
    let upd = &schemas["UpdateTransactionInput"];
    let props = upd["properties"].as_object().unwrap();
    assert!(props.contains_key("kind"));
    assert!(props.contains_key("amount_cents"));
    assert!(
        !props.contains_key("idempotency_key"),
        "修改请求体不应含 idempotency_key（幂等键不可编辑）"
    );
}

#[tokio::test]
async fn test_openapi_investment_fields_have_descriptions() {
    let (app, _) = setup_app();
    let (_, doc) = get_json(&app, "/api/v1/openapi.json").await;
    let schemas = doc["components"]["schemas"].as_object().unwrap();

    for schema_name in ["TransactionInput", "UpdateTransactionInput"] {
        let props = &schemas[schema_name]["properties"];
        for field in ["instrument_id", "quantity", "price_cents", "fee_cents"] {
            let description = props[field]["description"].as_str().unwrap_or_default();
            assert!(
                !description.trim().is_empty(),
                "{schema_name}.{field} 应带中文描述（契约不可为裸字段）"
            );
        }
    }
}

#[tokio::test]
async fn test_openapi_transaction_kind_is_lowercase_enum() {
    let (app, _) = setup_app();
    let (_, doc) = get_json(&app, "/api/v1/openapi.json").await;
    let schemas = doc["components"]["schemas"].as_object().unwrap();

    let tx = &schemas["Transaction"];
    let kind_ref = &tx["properties"]["kind"];
    assert_eq!(
        kind_ref["$ref"], "#/components/schemas/TransactionKind",
        "Transaction.kind 应为 TransactionKind 组件引用"
    );
    let kind_schema = &schemas["TransactionKind"];
    assert_eq!(
        kind_schema["type"], "string",
        "TransactionKind schema 应为 string"
    );
    let enum_values: Vec<&str> = kind_schema["enum"]
        .as_array()
        .expect("TransactionKind schema 应含 enum")
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert_eq!(
        enum_values,
        vec![
            "income", "expense", "transfer", "refund", "buy", "sell", "dividend", "split",
            "convert"
        ],
        "kind 枚举值应为闭集的 9 个小写字符串"
    );
}

#[tokio::test]
async fn test_openapi_doc_has_currencies_endpoint() {
    let (app, _) = setup_app();

    let response = app
        .oneshot(
            crate::common::authed_builder()
                .uri("/api/v1/openapi.json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let bytes = body_to_bytes(response.into_body()).await;
    let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let paths = doc["paths"].as_object().unwrap();
    let currencies = &paths["/api/v1/currencies"]["get"];
    assert!(currencies["summary"].is_string());
    let schemas = doc["components"]["schemas"].as_object().unwrap();
    assert!(schemas.contains_key("Currency"));
    assert!(schemas.contains_key("TransactionInput"));
}

#[tokio::test]
async fn test_openapi_doc_size_within_budget() {
    let (app, _) = setup_app();

    let response = app
        .oneshot(
            crate::common::authed_builder()
                .uri("/api/v1/openapi.json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let bytes = body_to_bytes(response.into_body()).await;
    assert!(
        bytes.len() <= 160 * 1024,
        "OpenAPI 契约文档应保持在预算内（当前 {} 字节，预算 160KB）",
        bytes.len()
    );
}

#[tokio::test]
async fn test_openapi_doc_covers_knowledge_endpoint() {
    let (app, _) = setup_app();

    let response = app
        .oneshot(
            crate::common::authed_builder()
                .uri("/api/v1/openapi.json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let bytes = body_to_bytes(response.into_body()).await;
    let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let paths = doc["paths"].as_object().unwrap();
    for (path, summary_frag) in [
        ("/api/v1/knowledge", "基座知识"),
        ("/api/v1/knowledge/orders", "订单"),
        ("/api/v1/knowledge/lending", "借贷"),
        ("/api/v1/knowledge/credit", "信用卡"),
        ("/api/v1/knowledge/investment", "投资"),
        ("/api/v1/knowledge/investment/convert", "转换"),
        ("/api/v1/knowledge/investment/split", "份额调整"),
        ("/api/v1/knowledge/investment/dividend", "分红"),
        ("/api/v1/knowledge/insurance", "保险"),
        ("/api/v1/knowledge/item", "物品"),
        ("/api/v1/knowledge/savings-goal", "储蓄目标"),
        ("/api/v1/knowledge/budget", "预算"),
        ("/api/v1/knowledge/physical-asset", "实物资产"),
        ("/api/v1/knowledge/pension", "养老规划"),
        ("/api/v1/knowledge/sources", "账单来源"),
        ("/api/v1/knowledge/sources/alipay", "支付宝"),
        ("/api/v1/knowledge/sources/weixin", "微信支付"),
        ("/api/v1/knowledge/sources/jd", "京东"),
        ("/api/v1/knowledge/sources/pdd", "拼多多"),
        ("/api/v1/knowledge/sources/bank-debit", "借记卡"),
        ("/api/v1/knowledge/sources/bank-credit", "信用卡"),
        ("/api/v1/knowledge/sources/investment-common", "投资平台"),
        ("/api/v1/knowledge/sources/qieman", "且慢"),
        ("/api/v1/knowledge/sources/danjuan", "雪球基金"),
        ("/api/v1/knowledge/sources/moomoo", "富途牛牛"),
        ("/api/v1/knowledge/sources/boci", "中银国际"),
    ] {
        let knowledge = &paths[path]["get"];
        let summary = knowledge["summary"].as_str().unwrap_or_default();
        assert!(
            summary.contains(summary_frag),
            "{path} 摘要应包含「{summary_frag}」，实际: {summary}"
        );

        let responses = knowledge["responses"].as_object().unwrap();
        let ok = responses
            .get("200")
            .unwrap_or_else(|| panic!("{path} 应包含 200 响应"));
        let content = ok["content"].as_object().expect("200 响应应声明 content");
        assert!(
            content.contains_key("text/plain"),
            "{path} 应声明 text/plain 响应"
        );
    }
}

#[tokio::test]
async fn test_openapi_doc_covers_account_balances_endpoint() {
    let (app, _) = setup_app();
    let (_, doc) = get_json(&app, "/api/v1/openapi.json").await;
    let get = &doc["paths"]["/api/v1/accounts/balances"]["get"];
    assert!(get["summary"].is_string());
    let schemas = doc["components"]["schemas"]
        .as_object()
        .expect("应包含 schemas");
    let balance = schemas
        .get("AccountBalance")
        .expect("OpenAPI 应包含 AccountBalance schema");
    let props = balance["properties"].as_object().unwrap();
    assert!(props.contains_key("account"));
    assert!(props.contains_key("balance_cents"));
}

#[tokio::test]
async fn test_openapi_doc_covers_list_transactions_params_and_schema() {
    let (app, _) = setup_app();
    let (_, doc) = get_json(&app, "/api/v1/openapi.json").await;
    let get = &doc["paths"]["/api/v1/transactions"]["get"];
    assert!(get["summary"].is_string());
    let params = get["parameters"]
        .as_array()
        .expect("GET /transactions 应声明查询参数");
    let names: Vec<&str> = params.iter().map(|p| p["name"].as_str().unwrap()).collect();
    for expected in [
        "from",
        "to",
        "account_id",
        "kinds",
        "hide_investment_related",
        "limit",
        "page",
        "page_size",
    ] {
        assert!(
            names.contains(&expected),
            "OpenAPI 应包含查询参数 {expected}"
        );
    }
    let response_200 = get["responses"]["200"]["content"]["application/json"]["schema"]
        .as_object()
        .unwrap();
    assert_eq!(
        response_200["$ref"], "#/components/schemas/TransactionListResult",
        "响应 schema 应为 TransactionListResult"
    );
    let get_desc = get["description"].as_str().unwrap_or_default();
    assert!(
        get_desc.contains("HTTP 单请求行数上限 100"),
        "GET /transactions 契约自述应声明缺省上限，实际: {get_desc}"
    );
    assert_eq!(
        get["responses"]["400"]["description"],
        "分页参数超上限：page_size > 100（transaction.page-size-over-cap）或 limit 超范围/负值（transaction.limit-out-of-range）",
        "400 响应应声明两码化条件"
    );
    let schemas = doc["components"]["schemas"]
        .as_object()
        .expect("应包含 schemas");
    let list_result = schemas
        .get("TransactionListResult")
        .expect("OpenAPI 应包含 TransactionListResult schema");
    let props = list_result["properties"].as_object().unwrap();
    assert!(props.contains_key("items"));
    assert!(props.contains_key("total"));
    assert!(props.contains_key("summary"));
    let tx = schemas
        .get("Transaction")
        .expect("OpenAPI 应包含 Transaction schema");
    let props = tx["properties"].as_object().unwrap();
    for field in [
        "id",
        "kind",
        "amount_cents",
        "account_id",
        "date",
        "is_deleted",
    ] {
        assert!(props.contains_key(field), "Transaction 应包含字段 {field}");
    }
}

#[tokio::test]
async fn test_openapi_doc_covers_delete_account_and_category_endpoints() {
    let (app, _) = setup_app();
    let (_, doc) = get_json(&app, "/api/v1/openapi.json").await;

    for (path, label) in [
        ("/api/v1/accounts/{id}", "账户"),
        ("/api/v1/categories/{id}", "分类"),
    ] {
        let delete = &doc["paths"][path]["delete"];
        assert!(
            delete["summary"].is_string(),
            "OpenAPI 应包含 {label} DELETE 端点"
        );
        let params = delete["parameters"]
            .as_array()
            .unwrap_or_else(|| panic!("{label} DELETE 应声明 path 参数"));
        assert!(
            params.iter().any(|p| p["name"] == "id"),
            "{label} DELETE 端点应声明 id 路径参数"
        );
        let responses = delete["responses"].as_object().unwrap();
        assert!(responses.contains_key("204"), "{label} 应声明 204 响应");
        assert!(responses.contains_key("404"), "{label} 应声明 404 响应");
    }
}

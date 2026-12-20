use std::collections::BTreeSet;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use tower::ServiceExt;

use tauri_app_lib::api_server::is_bootstrap_path;
use tauri_app_lib::api_server::modules::{MODULES, find_module};

use crate::common::{
    TEST_API_TOKEN, authed_builder, body_to_bytes, get_json, setup_app, setup_boot_failed_app,
    setup_locked_app,
};

const CORE_BASE_SCHEMAS: [&str; 4] = [
    "Account",
    "ErrorResponse",
    "Transaction",
    "TransactionInput",
];

fn non_core_modules()
-> impl Iterator<Item = &'static tauri_app_lib::api_server::modules::CapabilityModule> {
    MODULES.iter().filter(|module| module.slug != "core")
}

fn specialist_fields() -> BTreeSet<&'static str> {
    non_core_modules()
        .flat_map(|module| module.schema_field_extensions)
        .flat_map(|ext| ext.fields.iter().copied())
        .collect()
}

async fn fetch_json_bytes(uri: &str) -> (serde_json::Value, usize) {
    let (app, _) = setup_app();
    let response = app
        .oneshot(authed_builder().uri(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK, "{uri} 应返回 200");
    let bytes = body_to_bytes(response.into_body()).await;
    let value = serde_json::from_slice(&bytes).unwrap();
    (value, bytes.len())
}

async fn fetch_contract() -> serde_json::Value {
    fetch_json_bytes("/api/v1/contract").await.0
}

fn find_endpoint<'a>(
    doc: &'a serde_json::Value,
    method: &str,
    path: &str,
) -> &'a serde_json::Value {
    doc["endpoints"]
        .as_array()
        .expect("endpoints 数组")
        .iter()
        .find(|e| e["m"] == method && e["p"] == path)
        .unwrap_or_else(|| panic!("方言应包含端点 {method} {path}"))
}

fn strip_optional(key: &str) -> &str {
    key.strip_suffix('?').unwrap_or(key)
}

fn find_specialist_fields_in_core(doc: &serde_json::Value) -> Vec<String> {
    let mut hits = Vec::new();
    let Some(schemas) = doc["schemas"].as_object() else {
        return hits;
    };
    let banned = specialist_fields();
    for (schema_name, schema) in schemas {
        let Some(fields) = schema.as_object() else {
            continue;
        };
        for key in fields.keys() {
            let field = strip_optional(key);
            if banned.contains(field) {
                hits.push(format!("{schema_name}.{field}"));
            }
        }
    }
    hits
}

fn field_value<'a>(
    schema_obj: &'a serde_json::Value,
    field: &str,
) -> Option<&'a serde_json::Value> {
    schema_obj
        .get(field)
        .or_else(|| schema_obj.get(format!("{field}?")))
}

#[tokio::test]
async fn contract_core_dialect_header_and_module_directory() {
    let doc = fetch_contract().await;
    assert_eq!(doc["v"], "ledger-contract-2", "方言版本标记");
    assert_eq!(
        doc["base"], "http://127.0.0.1:9527/api/v1",
        "base 地址落明（端点路径省略 /api/v1 前缀）"
    );
    let legend = doc["legend"].as_str().expect("图例应为字符串");
    for frag in ["str/i64/f64/bool/obj", "T[]", "后缀?", "字段值[类型,说明]"] {
        assert!(legend.contains(frag), "图例应解释 {frag}");
    }

    let modules = doc["modules"].as_array().expect("modules 目录数组在位");
    assert_eq!(modules.len(), MODULES.len(), "目录应覆盖全部注册模块");
    for (entry, spec) in modules.iter().zip(MODULES.iter()) {
        assert_eq!(entry["slug"], spec.slug);
        assert_eq!(entry["title"], spec.title);
        assert_eq!(entry["trigger"], spec.trigger);
        assert_eq!(entry["knowledge"], spec.knowledge_path);
        assert_eq!(entry["contract"], spec.contract_path);
        if spec.slug == "core" {
            assert!(
                entry.get("requires").is_none(),
                "core 模块不应声明 requires"
            );
        } else {
            assert_eq!(
                entry["requires"],
                serde_json::json!(spec.requires),
                "{} 应声明正确的 requires",
                spec.slug
            );
        }
    }
    for slug in [
        "orders",
        "lending",
        "credit",
        "investment",
        "insurance",
        "item",
        "savings-goal",
        "budget",
        "physical-asset",
        "pension",
    ] {
        assert_eq!(
            find_module(slug).unwrap().requires,
            ["core"],
            "{slug} 应仅依赖 core"
        );
    }
    for slug in [
        "investment/convert",
        "investment/split",
        "investment/dividend",
    ] {
        assert_eq!(
            find_module(slug).unwrap().requires,
            ["core", "investment"],
            "{slug} 应依赖 core 与 investment"
        );
    }
}

#[tokio::test]
async fn contract_core_and_slices_partition_all_endpoints() {
    let core_doc = fetch_contract().await;
    let core_spec = find_module("core").unwrap();
    let core_endpoints = core_doc["endpoints"].as_array().expect("endpoints 数组");
    assert_eq!(core_endpoints.len(), core_spec.endpoints.len());

    for ep in core_spec.endpoints {
        let short = ep.path.strip_prefix("/api/v1").unwrap_or(ep.path);
        let hit = find_endpoint(&core_doc, ep.method, short);
        assert!(
            hit["s"].as_str().map(|s| !s.is_empty()).unwrap_or(false),
            "core 端点 {} {} 应含非空 summary",
            ep.method,
            ep.path
        );
    }

    for inv_path in [
        "/instruments",
        "/funds/{code}",
        "/stocks/{code}",
        "/knowledge/investment",
    ] {
        assert!(
            !core_endpoints.iter().any(|e| e["p"] == inv_path),
            "core 不应包含投资端点 {inv_path}"
        );
    }

    let legacy_base = concat!("/import", "/", "knowledge");
    let legacy_inv = concat!("/import", "/", "knowledge/investment");
    for legacy in [legacy_base, legacy_inv] {
        assert!(
            !core_endpoints.iter().any(|e| e["p"] == legacy),
            "core 不应再包含已退役端点 {legacy}"
        );
    }

    for spec in non_core_modules() {
        let slug = spec.slug;
        let (slice, _) = fetch_json_bytes(spec.contract_path).await;
        let eps = slice["endpoints"].as_array().expect("endpoints 数组");
        assert_eq!(
            eps.len(),
            spec.endpoints.len(),
            "{slug} 端点数应与注册表一致"
        );
        for ep in spec.endpoints {
            let short = ep.path.strip_prefix("/api/v1").unwrap_or(ep.path);
            let hit = find_endpoint(&slice, ep.method, short);
            assert!(
                hit["s"].as_str().map(|s| !s.is_empty()).unwrap_or(false),
                "{slug} 端点 {} {} 应含非空 summary",
                ep.method,
                ep.path
            );
        }
    }
}

#[tokio::test]
async fn contract_core_excludes_all_specialist_fields_and_schemas() {
    let doc = fetch_contract().await;
    let hits = find_specialist_fields_in_core(&doc);
    assert!(
        hits.is_empty(),
        "core 契约不得包含任何专项扩展字段，实际发现: {hits:?}"
    );

    let schemas = doc["schemas"].as_object().unwrap();
    for spec in non_core_modules() {
        let slug = spec.slug;
        for schema_name in spec.schemas {
            assert!(
                !schemas.contains_key(*schema_name),
                "core 不应包含 {slug} 专属 schema {schema_name}"
            );
        }
    }

    let mut polluted = doc.clone();
    polluted["schemas"]["TransactionInput"]["funding?"] = serde_json::json!(["obj[]", "fake"]);
    polluted["schemas"]["TransactionInput"]["instrument_id?"] = serde_json::json!(["str?", "fake"]);
    polluted["schemas"]["Account"]["credit_limit_cents?"] = serde_json::json!(["i64?", "fake"]);
    let polluted_hits = find_specialist_fields_in_core(&polluted);
    assert!(polluted_hits.contains(&"TransactionInput.funding".to_owned()));
    assert!(polluted_hits.contains(&"TransactionInput.instrument_id".to_owned()));
    assert!(polluted_hits.contains(&"Account.credit_limit_cents".to_owned()));
}

#[tokio::test]
async fn contract_module_slices_carry_only_deltas_without_core_base_schemas() {
    for spec in non_core_modules() {
        let slug = spec.slug;
        let (slice, _) = fetch_json_bytes(spec.contract_path).await;
        assert_eq!(slice["v"], "ledger-contract-2", "{slug} 方言版本");
        assert_eq!(slice["module"], slug, "{slug} module 字段");
        assert_eq!(
            slice["requires"],
            serde_json::json!(spec.requires),
            "{slug} requires 字段"
        );

        let schemas = slice["schemas"].as_object().expect("schemas 对象");
        for base in CORE_BASE_SCHEMAS {
            assert!(
                !schemas.contains_key(base),
                "{slug} 不得重复下发 core 基础 schema {base}"
            );
        }
        assert_eq!(schemas.len(), spec.schemas.len(), "{slug} 专属 schema 数量");
        for schema_name in spec.schemas {
            assert!(
                schemas.contains_key(*schema_name),
                "{slug} 应包含专属 schema {schema_name}"
            );
        }

        let extensions = slice["schema_extensions"]
            .as_object()
            .expect("schema_extensions 对象");
        assert_eq!(
            extensions.len(),
            spec.schema_field_extensions.len(),
            "{slug} schema_extensions 目标数"
        );
        for ext in spec.schema_field_extensions {
            let ext_fields = extensions[ext.schema]
                .as_object()
                .unwrap_or_else(|| panic!("{slug} 应包含 schema_extensions.{}", ext.schema));
            assert_eq!(
                ext_fields.len(),
                ext.fields.len(),
                "{slug}.{} 扩展字段数",
                ext.schema
            );
            for field in ext.fields {
                assert!(
                    field_value(&extensions[ext.schema], field).is_some(),
                    "{slug}.{} 应包含扩展字段 {field}",
                    ext.schema
                );
            }
        }
    }
}

#[tokio::test]
async fn contract_request_body_and_responses() {
    let doc = fetch_contract().await;

    let batch = find_endpoint(&doc, "POST", "/transactions/batch");
    assert_eq!(batch["body"], "TransactionBatchInput");
    assert_eq!(batch["res"]["200"], "CreateTransactionResult[]");
    assert_eq!(batch["res"]["400"], "ErrorResponse");

    assert_eq!(
        find_endpoint(&doc, "GET", "/transactions")["res"]["200"],
        "TransactionListResult"
    );

    let delete = find_endpoint(&doc, "DELETE", "/transactions/{id}");
    assert_eq!(delete["res"]["200"], "DeleteTransactionResult");
    assert_eq!(delete["res"]["404"], "ErrorResponse");
    assert!(delete["res"].get("400").is_none());

    let put = find_endpoint(&doc, "PUT", "/accounts/{id}");
    assert_eq!(put["body"], "AccountUpdateInput");
    assert_eq!(put["res"]["200"], "Account");

    assert_eq!(find_endpoint(&doc, "GET", "/knowledge")["res"]["200"], "-");

    let (inv, _) = fetch_json_bytes("/api/v1/contract/investment").await;
    assert_eq!(
        find_endpoint(&inv, "GET", "/knowledge/investment")["res"]["200"],
        "-"
    );
    let inv_endpoints = inv["endpoints"].as_array().expect("endpoints 数组");
    for legacy in [
        concat!("/import", "/", "knowledge"),
        concat!("/import", "/", "knowledge/investment"),
    ] {
        assert!(
            !inv_endpoints.iter().any(|e| e["p"] == legacy),
            "investment 不应再包含已退役端点 {legacy}"
        );
    }
}

#[tokio::test]
async fn contract_core_schema_semantics_and_type_expressions() {
    let doc = fetch_contract().await;
    let schemas = doc["schemas"].as_object().unwrap();

    assert_eq!(
        schemas["TransactionKind"],
        "income|expense|transfer|refund|buy|sell|dividend|split|convert"
    );
    assert_eq!(schemas["Transaction"]["kind"][0], "TransactionKind");
    assert_eq!(
        schemas["AccountType"],
        "cash|bank|credit|ewallet|investment|debt|receivable|other"
    );

    let batch = &schemas["TransactionBatchInput"];
    assert_eq!(batch["transactions"], "TransactionInput[]");
    assert_eq!(batch["dedup?"], "bool?");

    let result = &schemas["CreateTransactionResult"];
    assert_eq!(result["duplicate"], "bool");
    assert_eq!(result["success"], "bool");
    assert_eq!(result["id?"], "str?");
    assert_eq!(schemas["Account"]["is_hidden"][0], "bool");

    assert_eq!(schemas["TransactionListResult"]["items"], "Transaction[]");
    assert_eq!(schemas["TransactionInput"]["amount_cents"], "i64");
    assert_eq!(schemas["TransactionInput"]["merchant_name?"][0], "str?");
    assert_eq!(schemas["AccountInput"]["initial_balance_cents?"], "i64?");
    assert_eq!(schemas["Transaction"]["source?"][0], "TransactionSource?");
    assert!(
        !schemas["Transaction"]["source?"][1]
            .as_str()
            .unwrap_or_default()
            .is_empty()
    );
    assert_eq!(
        schemas["TransactionSource"]["kind"][0],
        "TransactionSourceKind"
    );

    let merchant_desc = schemas["TransactionInput"]["merchant_name?"][1]
        .as_str()
        .unwrap();
    assert!(
        merchant_desc.contains("命中复用、未命中即建") && merchant_desc.contains("merchant_id")
    );

    let upd = &schemas["UpdateTransactionInput"];
    assert!(!upd["kind"].is_null());
    assert!(!upd["amount_cents"].is_null());
    assert!(upd.get("idempotency_key").is_none());
}

#[tokio::test]
async fn contract_investment_and_orders_extensions_keep_descriptions() {
    let (inv, _) = fetch_json_bytes("/api/v1/contract/investment").await;
    assert_eq!(
        inv["schemas"]["InstrumentType"],
        "stock|fund|bond|etf|other"
    );

    for schema_name in ["TransactionInput", "UpdateTransactionInput"] {
        let props = &inv["schema_extensions"][schema_name];
        for (field, ty) in [
            ("instrument_id?", "str?"),
            ("quantity?", "f64?"),
            ("price_cents?", "i64?"),
            ("fee_cents?", "i64?"),
            ("funding_account_id?", "str?"),
        ] {
            let value = props[field]
                .as_array()
                .unwrap_or_else(|| panic!("{schema_name}.{field} 应为 [类型, 说明] 元组"));
            assert_eq!(value[0], ty, "{schema_name}.{field} 类型表达式");
            assert!(
                !value[1].as_str().unwrap_or_default().trim().is_empty(),
                "{schema_name}.{field} 应保留中文描述"
            );
        }
    }

    let funding_desc = inv["schema_extensions"]["TransactionInput"]["funding_account_id?"][1]
        .as_str()
        .unwrap_or_default();
    assert!(funding_desc.contains("buy/sell"));

    let qty_desc = inv["schema_extensions"]["TransactionInput"]["quantity?"][1]
        .as_str()
        .unwrap_or_default();
    for frag in [
        "带符号份额增量",
        "折算",
        "`−` 缩股且 |Δ| 小于当前持仓",
        "必须 ≠ 0",
        "无现金腿",
        "`price_cents` 不提供、`fee_cents` 只能为 0",
    ] {
        assert!(
            qty_desc.contains(frag),
            "quantity 应保留 split 语义 {frag:?}"
        );
    }

    let (orders, _) = fetch_json_bytes("/api/v1/contract/orders").await;
    for name in ["TransactionPurchase", "TransactionPurchaseInput"] {
        assert!(orders["schemas"].as_object().unwrap().contains_key(name));
    }
    let unit_price_desc = orders["schemas"]["TransactionPurchaseInput"]["unit_price_cents?"][1]
        .as_str()
        .unwrap_or_default();
    assert!(unit_price_desc.contains("留空"));
}

#[tokio::test]
async fn contract_all_slices_strip_provenance_security_and_data_sources() {
    let (app, _) = setup_app();
    let (_, openapi) = get_json(&app, "/api/v1/openapi.json").await;
    let openapi_text = serde_json::to_string(&openapi).unwrap();
    assert!(
        openapi_text.contains("ADR-"),
        "标准 OpenAPI 投影保留出处引用（同一源，双投影分叉点）"
    );

    for module in MODULES {
        let (doc, _) = fetch_json_bytes(module.contract_path).await;
        let text = serde_json::to_string(&doc).unwrap();
        assert!(
            !text.contains("issue #"),
            "{} 应剥离 issue 引用",
            module.contract_path
        );
        assert!(
            !text.contains("spec #"),
            "{} 应剥离 spec 引用",
            module.contract_path
        );
        assert!(
            !text.contains("ADR-"),
            "{} 应剥离 ADR 引用",
            module.contract_path
        );
        assert!(
            !text.contains("bearer_auth"),
            "{} 不得包含 bearer_auth",
            module.contract_path
        );
        for banned in ["东财", "东方财富", "eastmoney"] {
            assert!(
                !text.contains(banned),
                "{} 应数据源中立，不得出现 {banned:?}",
                module.contract_path
            );
        }
        for endpoint in doc["endpoints"].as_array().expect("endpoints 数组") {
            assert!(
                endpoint.get("security").is_none(),
                "{} 端点不得带 security 声明",
                module.contract_path
            );
        }
    }
}

#[tokio::test]
async fn contract_list_transactions_describes_hide_investment_related_param() {
    let doc = fetch_contract().await;
    let endpoint = find_endpoint(&doc, "GET", "/transactions");
    let desc = endpoint["d"].as_str().expect("端点描述应为字符串");
    assert!(desc.contains("hide_investment_related"));
}

#[tokio::test]
async fn contract_bootstrap_paths_exempt_only_openapi_and_contract_slices() {
    assert!(is_bootstrap_path("/api/v1/openapi.json"));
    for module in MODULES {
        assert!(
            is_bootstrap_path(module.contract_path),
            "{} 应为 bootstrap 豁免路径",
            module.contract_path
        );
    }
    for non_bootstrap in [
        "/api/v1/knowledge",
        "/api/v1/knowledge/orders",
        "/api/v1/knowledge/investment",
        concat!("/api/v1/import", "/", "knowledge"),
        concat!("/api/v1/import", "/", "knowledge/investment"),
        "/api/v1/accounts",
        "/api/v1/transactions",
        "/api/v1/contract/unknown",
        "/api/v1/contract/",
    ] {
        assert!(
            !is_bootstrap_path(non_bootstrap),
            "{non_bootstrap} 不得豁免锁定门与启动失败门"
        );
    }
}

#[tokio::test]
async fn contract_slices_bypass_lock_and_boot_gates_but_require_auth() {
    let locked = setup_locked_app();
    let boot_failed = setup_boot_failed_app();

    for module in MODULES {
        let uri = module.contract_path;

        let res = locked
            .clone()
            .oneshot(authed_builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK, "锁定态下 {uri} 应豁免");

        let res = boot_failed
            .clone()
            .oneshot(authed_builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK, "启动失败态下 {uri} 应豁免");

        let res = locked
            .clone()
            .oneshot(
                Request::builder()
                    .uri(uri)
                    .header("host", "127.0.0.1:9527")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            res.status(),
            StatusCode::UNAUTHORIZED,
            "锁定态下无令牌访问 {uri} 仍应 401"
        );

        let res = boot_failed
            .clone()
            .oneshot(
                Request::builder()
                    .uri(uri)
                    .header("host", "127.0.0.1:9527")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            res.status(),
            StatusCode::UNAUTHORIZED,
            "启动失败态下无令牌访问 {uri} 仍应 401"
        );

        let res = locked
            .clone()
            .oneshot(
                Request::builder()
                    .uri(uri)
                    .header("host", "127.0.0.1:9527")
                    .header("authorization", format!("Bearer {TEST_API_TOKEN}"))
                    .header("origin", "https://evil.example.com")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            res.status(),
            StatusCode::FORBIDDEN,
            "锁定态下带 Origin 访问 {uri} 仍应 403"
        );
    }
}

#[tokio::test]
async fn contract_tiered_size_budgets() {
    let (_, core_len) = fetch_json_bytes("/api/v1/contract").await;
    println!(
        "SIZE /api/v1/contract: {core_len} bytes (budget {} bytes)",
        24 * 1024
    );
    assert!(
        core_len <= 24 * 1024,
        "core 契约超出预算（当前 {core_len} 字节，上限 24KB）"
    );

    let slice_budgets: [(&str, usize); 13] = [
        ("orders", 6 * 1024),
        ("lending", 512),
        ("credit", 2 * 1024),
        ("investment", 11 * 1024),
        ("investment/convert", 3 * 1024),
        ("investment/split", 512),
        ("investment/dividend", 512),
        ("insurance", 4 * 1024),
        ("item", 4 * 1024),
        ("savings-goal", 4 * 1024),
        ("budget", 4 * 1024),
        ("physical-asset", 5 * 1024),
        ("pension", 8 * 1024),
    ];
    for (slug, budget) in slice_budgets {
        let spec = find_module(slug).unwrap();
        let (_, len) = fetch_json_bytes(spec.contract_path).await;
        println!(
            "SIZE {}: {} bytes (budget {budget} bytes)",
            spec.contract_path, len
        );
        assert!(
            len <= budget,
            "{slug} 契约切片超出预算（当前 {len} 字节，上限 {budget} 字节）"
        );
    }
}

use axum::body::Body;
use axum::http::{StatusCode, header};
use tower::ServiceExt;

use crate::common::{
    authed_builder, body_to_bytes, get_json, setup_app, setup_boot_failed_app, setup_locked_app,
};
use tauri_app_lib::api_server::modules::MODULES;
use tauri_app_lib::api_server::{SUBMODULE_EXCLUSIVE_WORDING, SUBMODULE_HEADERS};

const BANNED_PROVENANCE: [&str; 3] = ["issue #", "spec #", "ADR-"];

const BANNED_DATA_SOURCES: [&str; 3] = ["东财", "东方财富", "eastmoney"];

const KNOWLEDGE_BUDGETS: [(&str, usize); 14] = [
    ("core", 8 * 1024),
    ("orders", 3 * 1024),
    ("lending", 2 * 1024),
    ("credit", 1024),
    ("investment", 3584),
    ("investment/convert", 3584),
    ("investment/split", 2560),
    ("investment/dividend", 2560),
    ("insurance", 2048),
    ("item", 2048),
    ("savings-goal", 2 * 1024),
    ("budget", 2048),
    ("physical-asset", 2 * 1024),
    ("pension", 2048),
];

fn knowledge_budget_for(slug: &str) -> usize {
    KNOWLEDGE_BUDGETS
        .iter()
        .find(|(s, _)| *s == slug)
        .map(|(_, budget)| *budget)
        .unwrap_or_else(|| panic!("模块 {slug} 缺少知识字节预算登记"))
}

#[tokio::test]
async fn all_knowledge_endpoints_return_clean_plain_text_within_budget() {
    let (app, _) = setup_app();
    for module in MODULES {
        let path = module.knowledge_path;
        let response = app
            .clone()
            .oneshot(authed_builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{path} 应返回 200");
        assert_eq!(
            response
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("text/plain; charset=utf-8"),
            "{path} 应返回 text/plain; charset=utf-8"
        );
        let bytes = body_to_bytes(response.into_body()).await;
        assert!(!bytes.is_empty(), "{path} 正文不得为空");
        let text = String::from_utf8(bytes).expect("知识正文应为有效 UTF-8");
        let budget = knowledge_budget_for(module.slug);
        println!("SIZE {path}: {} bytes (budget {budget} bytes)", text.len());
        assert!(
            text.len() <= budget,
            "{path} 知识正文超出预算（当前 {} 字节，上限 {budget} 字节）",
            text.len()
        );
        assert!(!text.contains("{{"), "{path} 不得含模板占位符");
        for banned in BANNED_PROVENANCE {
            assert!(!text.contains(banned), "{path} 不得含出处引用 {banned:?}");
        }
        for banned in BANNED_DATA_SOURCES {
            assert!(!text.contains(banned), "{path} 不得含数据源名 {banned:?}");
        }
    }
}

#[tokio::test]
async fn base_knowledge_contains_dynamic_registry_index_and_no_submodule_body() {
    let (app, _) = setup_app();
    let response = app
        .oneshot(
            authed_builder()
                .uri("/api/v1/knowledge")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let text = String::from_utf8(body_to_bytes(response.into_body()).await).unwrap();

    let (core_body, index_section) = text
        .split_once("## 模块索引（按需获取）")
        .expect("基座知识应包含动态生成的模块索引段");

    for header in SUBMODULE_HEADERS {
        assert!(
            !core_body.contains(header),
            "基座正文不得混入子模块标题: {header}"
        );
    }
    for wording in SUBMODULE_EXCLUSIVE_WORDING {
        assert!(
            !core_body.contains(wording),
            "基座正文不得混入子模块独有措辞: {wording}"
        );
    }
    for module in MODULES {
        if module.slug == "core" {
            continue;
        }
        assert!(
            index_section.contains(module.knowledge_path),
            "模块索引缺少知识路径: {}",
            module.knowledge_path
        );
        assert!(
            index_section.contains(module.contract_path),
            "模块索引缺少契约路径: {}",
            module.contract_path
        );
        assert!(
            index_section.contains(module.trigger),
            "模块索引缺少模块 {} 的触发条件: {}",
            module.slug,
            module.trigger
        );
    }
}

#[tokio::test]
async fn locked_gate_rejects_knowledge_endpoints() {
    let app = setup_locked_app();
    for module in MODULES {
        let path = module.knowledge_path;
        let response = app
            .clone()
            .oneshot(authed_builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            StatusCode::BAD_REQUEST,
            "锁定时 {path} 应被拒绝"
        );
        let err: serde_json::Value =
            serde_json::from_slice(&body_to_bytes(response.into_body()).await).unwrap();
        assert_eq!(err["code"], "encryption.locked", "{path} 应返回锁定错误码");
    }
}

#[tokio::test]
async fn boot_failed_gate_rejects_knowledge_endpoints() {
    let app = setup_boot_failed_app();
    for path in ["/api/v1/knowledge", "/api/v1/knowledge/investment"] {
        let response = app
            .clone()
            .oneshot(authed_builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            StatusCode::BAD_REQUEST,
            "启动失败时 {path} 应被拒绝"
        );
        let err: serde_json::Value =
            serde_json::from_slice(&body_to_bytes(response.into_body()).await).unwrap();
        assert_eq!(err["code"], "boot.db-unreadable");
    }
}

#[tokio::test]
async fn openapi_covers_all_knowledge_endpoints_and_reports_size() {
    let (app, _) = setup_app();
    let response = app
        .clone()
        .oneshot(
            authed_builder()
                .uri("/api/v1/openapi.json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = body_to_bytes(response.into_body()).await;
    println!("SIZE /api/v1/openapi.json: {} bytes", bytes.len());
    let (_, doc) = get_json(&app, "/api/v1/openapi.json").await;
    let paths = doc["paths"].as_object().expect("应包含 paths 对象");
    for module in MODULES {
        let path = module.knowledge_path;
        assert!(
            paths.get(path).and_then(|p| p.get("get")).is_some(),
            "OpenAPI 应包含 GET {path}"
        );
    }
}

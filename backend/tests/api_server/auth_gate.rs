use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use tower::ServiceExt;

use ledger_app_core::api_server::SessionTokenRegistry;

use crate::common::{
    authed_builder, body_to_bytes, setup_app, setup_app_with_session_tokens, setup_locked_app,
    test_session_token,
};

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Vec<u8>) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

fn error_code(bytes: &[u8]) -> serde_json::Value {
    serde_json::from_slice(bytes).unwrap()
}

#[tokio::test]
async fn 缺失令牌时全部端点同码_401_且不区分缺失与错误() {
    let (app, _) = setup_app();
    let mut bodies = Vec::new();
    for uri in [
        "/api/v1/contract",
        "/api/v1/openapi.json",
        "/api/v1/accounts",
        "/api/v1/knowledge",
        "/api/v1/knowledge/investment",
        "/api/v1/transactions",
    ] {
        let (status, bytes) = send(
            &app,
            Request::builder()
                .uri(uri)
                .header("host", "127.0.0.1:9527")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{uri} 无令牌应 401");
        let err = error_code(&bytes);
        assert_eq!(err["code"], "api.unauthorized", "{uri} 应为统一码化 401");
        assert_eq!(err["kind"], "Invalid", "{uri} 应保持码化错误形状");
        assert!(
            !String::from_utf8_lossy(&bytes).contains(&test_session_token()),
            "{uri} 的拒绝响应不得回显令牌"
        );
        bodies.push(bytes);
    }
    let (status, wrong_bytes) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("host", "127.0.0.1:9527")
            .header("authorization", "Bearer wrong-token-value")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "错误令牌应 401");
    assert_eq!(
        wrong_bytes, bodies[2],
        "错误令牌与缺失令牌的响应必须逐字节相同，不得形成预言机（无令牌为 accounts 响应）"
    );
}

#[tokio::test]
async fn 有效令牌下发现端点与数据端点照常工作且响应不含令牌() {
    let (app, _) = setup_app();
    for uri in [
        "/api/v1/contract",
        "/api/v1/openapi.json",
        "/api/v1/accounts",
        "/api/v1/knowledge",
    ] {
        let (status, bytes) =
            send(&app, authed_builder().uri(uri).body(Body::empty()).unwrap()).await;
        assert_eq!(status, StatusCode::OK, "{uri} 有效令牌应放行");
        assert!(
            !String::from_utf8_lossy(&bytes).contains(&test_session_token()),
            "{uri} 的响应体不得出现令牌"
        );
    }
}

#[tokio::test]
async fn 伪造_host_被拒绝且缺失_host_被拒绝() {
    let (app, _) = setup_app();
    let (status, bytes) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("host", "evil.example.com:9527")
            .header("authorization", format!("Bearer {}", test_session_token()))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "伪造 Host 应被拒绝");
    assert_eq!(error_code(&bytes)["code"], "api.host-forbidden");

    let (status, bytes) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("authorization", format!("Bearer {}", test_session_token()))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "缺失 Host 应被拒绝");
    assert_eq!(error_code(&bytes)["code"], "api.host-forbidden");

    let (status, _) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("host", "localhost:9527")
            .header("authorization", format!("Bearer {}", test_session_token()))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "localhost Host 应放行");
}

#[tokio::test]
async fn 带_origin_头的请求被拒绝() {
    let (app, _) = setup_app();
    let (status, bytes) = send(
        &app,
        authed_builder()
            .uri("/api/v1/accounts")
            .header("origin", "https://evil.example.com")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "带 Origin 的请求应被拒绝");
    assert_eq!(error_code(&bytes)["code"], "api.origin-forbidden");
}

#[tokio::test]
async fn 会话令牌吊销后旧令牌被拒绝而新签发会话令牌放行() {
    let registry = SessionTokenRegistry::new();
    registry.set_active_book_fingerprint(Some("book-rotate".to_owned()));
    let old_token = registry.issue("session-old", "book-rotate");
    let app = setup_app_with_session_tokens(registry.clone());

    let (status, _) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("host", "127.0.0.1:9527")
            .header("authorization", format!("Bearer {old_token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "活跃会话令牌应放行");

    assert!(registry.revoke_session("session-old"));
    let (status, bytes) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("host", "127.0.0.1:9527")
            .header("authorization", format!("Bearer {old_token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "吊销后的旧令牌应失效");
    assert_eq!(error_code(&bytes)["code"], "api.unauthorized");

    let new_token = registry.issue("session-new", "book-rotate");
    let (status, _) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("host", "127.0.0.1:9527")
            .header("authorization", format!("Bearer {new_token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "新签发会话令牌应放行");
}

#[tokio::test]
async fn 锁定状态下有效令牌仍得锁定码且无令牌先得_401() {
    let app = setup_locked_app();
    let (status, bytes) = send(
        &app,
        authed_builder()
            .uri("/api/v1/accounts")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        error_code(&bytes)["code"],
        "encryption.locked",
        "鉴权层在外、锁定门在内：有效令牌应穿透到锁定门语义"
    );

    let (status, bytes) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("host", "127.0.0.1:9527")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(error_code(&bytes)["code"], "api.unauthorized");
}

#[tokio::test]
async fn 未定义路径同样先过鉴权层() {
    let (app, _) = setup_app();
    let (status, bytes) = send(
        &app,
        Request::builder()
            .uri("/api/v1/nonexistent")
            .header("host", "127.0.0.1:9527")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "未定义路径无令牌应 401 而非 404"
    );
    assert_eq!(error_code(&bytes)["code"], "api.unauthorized");

    let (status, _) = send(
        &app,
        authed_builder()
            .uri("/api/v1/nonexistent")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "未定义路径有效令牌应 404");
}

#[tokio::test]
async fn 有效令牌访问已退役旧知识路由返回_404() {
    let (app, _) = setup_app();
    for uri in [
        concat!("/api/v1/import", "/", "knowledge"),
        concat!("/api/v1/import", "/", "knowledge/investment"),
    ] {
        let (status, _) = send(&app, authed_builder().uri(uri).body(Body::empty()).unwrap()).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "已退役路由 {uri} 应返回 404");
    }
}

#[tokio::test]
async fn 令牌头形态守门_小写_scheme_放行且重复头与错误_scheme_拒绝() {
    let (app, _) = setup_app();
    let (status, _) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("host", "127.0.0.1:9527")
            .header("authorization", format!("bearer {}", test_session_token()))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "小写 bearer scheme 应放行");

    let (status, bytes) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("host", "127.0.0.1:9527")
            .header("authorization", format!("Bearer {}", test_session_token()))
            .header("authorization", format!("Bearer {}", test_session_token()))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "重复 Authorization 头应拒绝"
    );
    assert_eq!(error_code(&bytes)["code"], "api.unauthorized");

    let (status, _) = send(
        &app,
        Request::builder()
            .uri("/api/v1/accounts")
            .header("host", "127.0.0.1:9527")
            .header("authorization", format!("Token {}", test_session_token()))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "错误 scheme 应拒绝");
}

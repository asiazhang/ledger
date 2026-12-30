use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use tokio::sync::mpsc;
use tower::ServiceExt;

use ledger_app_core::api_server::{
    ApiState, ApiToken, DEFAULT_WRITE_APPROVAL_TIMEOUT, ExternalAccessSwitch, SessionTokenRegistry,
    SessionWriteMode, WriteApprovalDecision, WriteApprovalRequest, WriteGate, build_router,
};
use ledger_infra::db::boot::BootFailureGate;
use ledger_infra::db::encryption::EncryptionGate;
use ledger_integration_test_support as test_support;

use crate::common::{TEST_API_TOKEN, body_to_bytes};

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Vec<u8>) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = body_to_bytes(response.into_body()).await;
    (status, bytes)
}

fn req_with_token(method: &str, uri: &str, token: &str, body: Body) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:9527")
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(body)
        .unwrap()
}

fn req_no_token(uri: &str) -> Request<Body> {
    Request::builder()
        .uri(uri)
        .header("host", "127.0.0.1:9527")
        .body(Body::empty())
        .unwrap()
}

fn build_default_app(
    locked: bool,
) -> (
    Router,
    Arc<Mutex<rusqlite::Connection>>,
    ExternalAccessSwitch,
    SessionTokenRegistry,
    WriteGate,
) {
    let conn = Arc::new(Mutex::new(test_support::open()));
    let external_access = ExternalAccessSwitch::default();
    let session_tokens = SessionTokenRegistry::new();
    let write_gate = WriteGate::new();
    let router = build_router(ApiState {
        conn: conn.clone(),
        read_conn: conn.clone(),
        emitter: None,
        fund_fetch: None,
        stock_fetch: None,
        lock_gate: EncryptionGate::new(locked),
        boot_gate: BootFailureGate::new(),
        auth_token: ApiToken::new(TEST_API_TOKEN.to_string()),
        external_access: external_access.clone(),
        session_tokens: session_tokens.clone(),
        write_gate: write_gate.clone(),
    });
    (router, conn, external_access, session_tokens, write_gate)
}

#[tokio::test]
async fn external_access_defaults_off_and_toggles_cleanly() {
    let (app, _, external_access, _, _) = build_default_app(false);
    assert!(!external_access.is_enabled());

    let (missing_status, missing_bytes) = send(&app, req_no_token("/api/v1/accounts")).await;
    assert_eq!(missing_status, StatusCode::UNAUTHORIZED);

    let (status, bytes) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", TEST_API_TOKEN, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(bytes, missing_bytes);

    external_access.set_enabled(true);
    let (status, _) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", TEST_API_TOKEN, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    external_access.set_enabled(false);
    let (status, bytes) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", TEST_API_TOKEN, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(bytes, missing_bytes);
}

#[tokio::test]
async fn session_token_works_while_external_off_and_respects_revocation_and_fingerprint() {
    let (app, _, external_access, session_tokens, _) = build_default_app(false);
    assert!(!external_access.is_enabled());
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));

    let tok_a = session_tokens.issue("sess-a", "book-a");
    assert_eq!(tok_a.len(), 64);
    assert!(
        tok_a
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    );

    let (status, _) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok_a, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (missing_status, missing_bytes) = send(&app, req_no_token("/api/v1/accounts")).await;
    assert_eq!(missing_status, StatusCode::UNAUTHORIZED);

    session_tokens.set_active_book_fingerprint(Some("book-b".to_owned()));
    let (status, bytes) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok_a, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(bytes, missing_bytes);

    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let (status, _) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok_a, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let tok_b = session_tokens.issue("sess-b", "book-b");
    let revoked_other = session_tokens.revoke_other_books("book-b");
    assert_eq!(revoked_other, vec!["sess-a".to_owned()]);
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let (status, bytes) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok_a, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(bytes, missing_bytes);

    session_tokens.set_active_book_fingerprint(Some("book-b".to_owned()));
    let (status, _) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok_b, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    assert!(session_tokens.revoke_session("sess-b"));
    assert!(!session_tokens.revoke_session("sess-b"));
    let (status, _) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok_b, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let tok_c = session_tokens.issue("sess-c", "book-b");
    let tok_d = session_tokens.issue("sess-d", "book-b");
    let revoked_all = session_tokens.revoke_all();
    assert_eq!(revoked_all.len(), 2);
    for tok in [&tok_c, &tok_d] {
        let (status, _) = send(
            &app,
            req_with_token("GET", "/api/v1/accounts", tok, Body::empty()),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn session_token_fails_closed_when_active_book_fingerprint_is_none() {
    let (app, _, external_access, session_tokens, _) = build_default_app(false);
    assert!(!external_access.is_enabled());
    assert!(session_tokens.active_book_fingerprint().is_none());

    let tok = session_tokens.issue("sess-no-fp", "book-a");
    let (status, bytes) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "api.unauthorized");

    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let (status, _) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    session_tokens.set_active_book_fingerprint(None);
    let (status, bytes) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "api.unauthorized");
}

#[tokio::test]
async fn auth_stays_outside_lock_gate_for_session_tokens() {
    let (app, _, _, session_tokens, _) = build_default_app(true);
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let tok = session_tokens.issue("sess-lock", "book-a");

    let (status, bytes) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "encryption.locked");

    let (status, bytes) = send(&app, req_no_token("/api/v1/accounts")).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "api.unauthorized");

    session_tokens.revoke_session("sess-lock");
    let (status, bytes) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "api.unauthorized");
}

fn count_active(conn: &Arc<Mutex<rusqlite::Connection>>, table: &str) -> i64 {
    let guard = conn.lock().unwrap();
    guard
        .query_row(
            &format!("SELECT COUNT(*) FROM {table} WHERE is_deleted=0"),
            [],
            |r| r.get(0),
        )
        .unwrap()
}

fn capture_requests(write_gate: &WriteGate) -> mpsc::UnboundedReceiver<WriteApprovalRequest> {
    let (tx, rx) = mpsc::unbounded_channel();
    write_gate.set_callback(Some(Arc::new(move |req| {
        let _ = tx.send(req);
    })));
    rx
}

#[tokio::test]
async fn session_token_defaults_to_allow_all_and_bypasses_write_gate() {
    let (app, conn, _, session_tokens, write_gate) = build_default_app(false);
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let initial_accounts = count_active(&conn, "accounts");
    let tok = session_tokens.issue("sess-default-allow", "book-a");

    let (status, _) = send(
        &app,
        req_with_token(
            "POST",
            "/api/v1/accounts",
            &tok,
            Body::from(r#"{"name":"默认放行账户","type":"cash","currency_code":"CNY"}"#),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(count_active(&conn, "accounts"), initial_accounts + 1);
    assert_eq!(write_gate.pending_count(), 0);
}

#[tokio::test]
async fn session_get_and_batch_dry_run_bypass_write_gate() {
    let (app, conn, _, session_tokens, write_gate) = build_default_app(false);
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let mut rx = capture_requests(&write_gate);
    let tok = session_tokens.issue("sess-dry", "book-a");
    session_tokens.set_write_mode("sess-dry", SessionWriteMode::Confirm);

    let (status, _) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(rx.try_recv().is_err());

    let dry_run_body = r#"{"transactions":[],"dry_run":true}"#;
    let (status, _) = send(
        &app,
        req_with_token(
            "POST",
            "/api/v1/transactions/batch",
            &tok,
            Body::from(dry_run_body),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(rx.try_recv().is_err());
    assert_eq!(count_active(&conn, "transactions"), 0);

    for bad_body in [
        r#"{"transactions":[],"dry_run":false}"#,
        r#"{"transactions":[]}"#,
        r#"{"transactions":[],"dry_run":"true"}"#,
        r#"{not-json"#,
    ] {
        let app_clone = app.clone();
        let tok_clone = tok.clone();
        let body_owned = bad_body.to_owned();
        let handle = tokio::spawn(async move {
            send(
                &app_clone,
                req_with_token(
                    "POST",
                    "/api/v1/transactions/batch",
                    &tok_clone,
                    Body::from(body_owned),
                ),
            )
            .await
        });
        let approval = tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .expect("approval expected")
            .expect("channel open");
        assert!(write_gate.resolve(&approval.approval_id, WriteApprovalDecision::Deny));
        let (status, bytes) = handle.await.unwrap();
        assert_eq!(status, StatusCode::FORBIDDEN, "body={bad_body}");
        let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(err["code"], "api.write-denied");
    }
    assert_eq!(write_gate.pending_count(), 0);
}

#[tokio::test]
async fn session_real_writes_suspend_redact_and_respect_decisions() {
    let (app, conn, _, session_tokens, write_gate) = build_default_app(false);
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let initial_accounts = count_active(&conn, "accounts");
    assert_eq!(write_gate.timeout(), DEFAULT_WRITE_APPROVAL_TIMEOUT);
    let mut rx = capture_requests(&write_gate);
    let tok_a = session_tokens.issue("sess-a", "book-a");
    let tok_b = session_tokens.issue("sess-b", "book-a");
    session_tokens.set_write_mode("sess-a", SessionWriteMode::Confirm);
    session_tokens.set_write_mode("sess-b", SessionWriteMode::Confirm);

    let create_body = format!(
        r#"{{"name":"现金-{tok_a}","type":"cash","currency_code":"CNY","note":"Bearer inline-secret {TEST_API_TOKEN}"}}"#
    );
    let app_clone = app.clone();
    let tok_clone = tok_a.clone();
    let handle = tokio::spawn(async move {
        send(
            &app_clone,
            req_with_token(
                "POST",
                "/api/v1/accounts",
                &tok_clone,
                Body::from(create_body),
            ),
        )
        .await
    });

    let approval = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(approval.session_id, "sess-a");
    assert_eq!(approval.book_fingerprint, "book-a");
    assert_eq!(approval.method, "POST");
    assert_eq!(approval.path, "/api/v1/accounts");
    assert_eq!(
        approval.timeout_ms,
        DEFAULT_WRITE_APPROVAL_TIMEOUT.as_millis() as u64
    );
    let key_fields_str = serde_json::to_string(&approval.key_fields).unwrap();
    for secret in [tok_a.as_str(), TEST_API_TOKEN, "inline-secret"] {
        assert!(!approval.summary.contains(secret));
        assert!(!approval.path.contains(secret));
        assert!(!key_fields_str.contains(secret));
    }
    assert_eq!(count_active(&conn, "accounts"), initial_accounts);
    assert_eq!(write_gate.pending_count(), 1);
    assert_eq!(write_gate.pending_count_for_session("sess-a"), 1);

    assert!(write_gate.resolve(&approval.approval_id, WriteApprovalDecision::Allow));
    assert!(!write_gate.resolve(&approval.approval_id, WriteApprovalDecision::Allow));
    let (status, bytes) = handle.await.unwrap();
    assert_eq!(status, StatusCode::CREATED);
    let account_id: String = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(count_active(&conn, "accounts"), initial_accounts + 1);
    assert_eq!(write_gate.pending_count(), 0);

    let app_clone = app.clone();
    let tok_clone = tok_a.clone();
    let uri = format!("/api/v1/accounts/{account_id}");
    let put_uri = uri.clone();
    let handle = tokio::spawn(async move {
        send(
            &app_clone,
            req_with_token(
                "PUT",
                &put_uri,
                &tok_clone,
                Body::from(r#"{"name":"改名账户"}"#),
            ),
        )
        .await
    });
    let approval = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(approval.method, "PUT");
    assert!(write_gate.resolve(&approval.approval_id, WriteApprovalDecision::Deny));
    let (status, bytes) = handle.await.unwrap();
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&bytes).unwrap()["code"],
        "api.write-denied"
    );

    let app_clone = app.clone();
    let tok_clone = tok_a.clone();
    let handle = tokio::spawn(async move {
        send(
            &app_clone,
            req_with_token("DELETE", &uri, &tok_clone, Body::empty()),
        )
        .await
    });
    let approval = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(approval.method, "DELETE");
    assert!(write_gate.resolve(&approval.approval_id, WriteApprovalDecision::Deny));
    let (status, _) = handle.await.unwrap();
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(count_active(&conn, "accounts"), initial_accounts + 1);

    let app_clone = app.clone();
    let tok_clone = tok_a.clone();
    let handle = tokio::spawn(async move {
        send(
            &app_clone,
            req_with_token(
                "POST",
                "/api/v1/accounts",
                &tok_clone,
                Body::from(r#"{"name":"放行账户1","type":"cash","currency_code":"CNY"}"#),
            ),
        )
        .await
    });
    let approval = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert!(write_gate.resolve(
        &approval.approval_id,
        WriteApprovalDecision::AllowAllForSession
    ));
    let (status, _) = handle.await.unwrap();
    assert_eq!(status, StatusCode::CREATED);

    let (status, _) = send(
        &app,
        req_with_token(
            "POST",
            "/api/v1/accounts",
            &tok_a,
            Body::from(r#"{"name":"放行账户2","type":"cash","currency_code":"CNY"}"#),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(rx.try_recv().is_err());
    assert_eq!(count_active(&conn, "accounts"), initial_accounts + 3);

    let app_clone = app.clone();
    let handle = tokio::spawn(async move {
        send(
            &app_clone,
            req_with_token(
                "POST",
                "/api/v1/accounts",
                &tok_b,
                Body::from(r#"{"name":"另一会话账户","type":"cash","currency_code":"CNY"}"#),
            ),
        )
        .await
    });
    let approval = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(approval.session_id, "sess-b");
    assert!(write_gate.resolve(&approval.approval_id, WriteApprovalDecision::Deny));
    let (status, _) = handle.await.unwrap();
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(count_active(&conn, "accounts"), initial_accounts + 3);
}

#[tokio::test]
async fn write_gate_timeout_fails_closed_with_coded_403() {
    let (app, conn, _, session_tokens, write_gate) = build_default_app(false);
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let initial_accounts = count_active(&conn, "accounts");
    write_gate.set_timeout(Duration::from_millis(60));
    let mut rx = capture_requests(&write_gate);
    let tok = session_tokens.issue("sess-timeout", "book-a");
    session_tokens.set_write_mode("sess-timeout", SessionWriteMode::Confirm);

    let (status, bytes) = send(
        &app,
        req_with_token(
            "POST",
            "/api/v1/accounts",
            &tok,
            Body::from(r#"{"name":"超时账户","type":"cash","currency_code":"CNY"}"#),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let err: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["code"], "api.write-approval-timeout");
    assert!(rx.try_recv().is_ok());
    assert_eq!(count_active(&conn, "accounts"), initial_accounts);
    assert_eq!(write_gate.pending_count(), 0);
}

#[tokio::test]
async fn write_gate_cancel_and_revoke_wake_immediately_and_fail_closed() {
    let (app, conn, _, session_tokens, write_gate) = build_default_app(false);
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let initial_accounts = count_active(&conn, "accounts");
    let mut rx = capture_requests(&write_gate);
    let tok = session_tokens.issue("sess-cancel", "book-a");
    session_tokens.set_write_mode("sess-cancel", SessionWriteMode::Confirm);

    let app_clone = app.clone();
    let tok_clone = tok.clone();
    let handle = tokio::spawn(async move {
        send(
            &app_clone,
            req_with_token(
                "POST",
                "/api/v1/accounts",
                &tok_clone,
                Body::from(r#"{"name":"取消账户","type":"cash","currency_code":"CNY"}"#),
            ),
        )
        .await
    });
    let _ = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert!(session_tokens.cancel_pending_for_session("sess-cancel"));
    let (status, bytes) = tokio::time::timeout(Duration::from_secs(2), handle)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&bytes).unwrap()["code"],
        "api.write-approval-cancelled"
    );
    assert_eq!(write_gate.pending_count(), 0);
    let (status, _) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let app_clone = app.clone();
    let tok_clone = tok.clone();
    let handle = tokio::spawn(async move {
        send(
            &app_clone,
            req_with_token(
                "POST",
                "/api/v1/accounts",
                &tok_clone,
                Body::from(r#"{"name":"吊销账户","type":"cash","currency_code":"CNY"}"#),
            ),
        )
        .await
    });
    let _ = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert!(session_tokens.revoke_session("sess-cancel"));
    let (status, bytes) = tokio::time::timeout(Duration::from_secs(2), handle)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&bytes).unwrap()["code"],
        "api.write-approval-cancelled"
    );
    assert_eq!(count_active(&conn, "accounts"), initial_accounts);
    assert_eq!(write_gate.pending_count(), 0);

    let (status, _) = send(
        &app,
        req_with_token("GET", "/api/v1/accounts", &tok, Body::empty()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn write_gate_without_callback_fails_closed_and_external_token_bypasses() {
    let (app, conn, external_access, session_tokens, write_gate) = build_default_app(false);
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let initial_accounts = count_active(&conn, "accounts");
    let tok = session_tokens.issue("sess-nocb", "book-a");
    session_tokens.set_write_mode("sess-nocb", SessionWriteMode::Confirm);

    let (status, bytes) = send(
        &app,
        req_with_token(
            "POST",
            "/api/v1/accounts",
            &tok,
            Body::from(r#"{"name":"无回调账户","type":"cash","currency_code":"CNY"}"#),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&bytes).unwrap()["code"],
        "api.write-denied"
    );
    assert_eq!(count_active(&conn, "accounts"), initial_accounts);
    assert_eq!(write_gate.pending_count(), 0);

    external_access.set_enabled(true);
    let (status, _) = send(
        &app,
        req_with_token(
            "POST",
            "/api/v1/accounts",
            TEST_API_TOKEN,
            Body::from(r#"{"name":"外部令牌账户","type":"cash","currency_code":"CNY"}"#),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(count_active(&conn, "accounts"), initial_accounts + 1);
}

#[tokio::test]
async fn locked_gate_rejects_session_write_before_write_gate_suspends() {
    let (app, _, _, session_tokens, write_gate) = build_default_app(true);
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let mut rx = capture_requests(&write_gate);
    let tok = session_tokens.issue("sess-locked-write", "book-a");
    session_tokens.set_write_mode("sess-locked-write", SessionWriteMode::Confirm);

    let (status, bytes) = send(
        &app,
        req_with_token(
            "POST",
            "/api/v1/accounts",
            &tok,
            Body::from(r#"{"name":"锁屏账户","type":"cash","currency_code":"CNY"}"#),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&bytes).unwrap()["code"],
        "encryption.locked"
    );
    assert!(rx.try_recv().is_err());
    assert_eq!(write_gate.pending_count(), 0);
}

#[tokio::test]
async fn revoke_other_books_wakes_pending_and_batch_allow_preserves_body() {
    let (app, conn, _, session_tokens, write_gate) = build_default_app(false);
    session_tokens.set_active_book_fingerprint(Some("book-a".to_owned()));
    let mut rx = capture_requests(&write_gate);
    let tok_a = session_tokens.issue("sess-book-a", "book-a");
    let tok_b = session_tokens.issue("sess-book-b", "book-b");
    session_tokens.set_write_mode("sess-book-a", SessionWriteMode::Confirm);
    session_tokens.set_write_mode("sess-book-b", SessionWriteMode::Confirm);

    let app_clone = app.clone();
    let tok_clone = tok_a.clone();
    let handle = tokio::spawn(async move {
        send(
            &app_clone,
            req_with_token(
                "POST",
                "/api/v1/accounts",
                &tok_clone,
                Body::from(r#"{"name":"切账本账户","type":"cash","currency_code":"CNY","authorization":"auth-raw","token":"tok-raw","password":"pw-raw"}"#),
            ),
        )
        .await
    });
    let approval = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    let key_fields_str = serde_json::to_string(&approval.key_fields).unwrap();
    for secret in ["auth-raw", "tok-raw", "pw-raw"] {
        assert!(!key_fields_str.contains(secret));
    }
    let revoked = session_tokens.revoke_other_books("book-b");
    session_tokens.set_active_book_fingerprint(Some("book-b".to_owned()));
    assert_eq!(revoked, vec!["sess-book-a".to_owned()]);
    let (status, bytes) = tokio::time::timeout(Duration::from_secs(2), handle)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&bytes).unwrap()["code"],
        "api.write-approval-cancelled"
    );
    assert_eq!(write_gate.pending_count(), 0);

    let app_clone = app.clone();
    let tok_clone = tok_b.clone();
    let handle = tokio::spawn(async move {
        send(
            &app_clone,
            req_with_token(
                "POST",
                "/api/v1/accounts",
                &tok_clone,
                Body::from(r#"{"name":"批处理账户","type":"cash","currency_code":"CNY"}"#),
            ),
        )
        .await
    });
    let approval = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert!(write_gate.resolve(&approval.approval_id, WriteApprovalDecision::Allow));
    let (status, bytes) = handle.await.unwrap();
    assert_eq!(status, StatusCode::CREATED);
    let account_id: String = serde_json::from_slice(&bytes).unwrap();

    let batch_body = format!(
        r#"{{"transactions":[{{"kind":"expense","amount_cents":123,"currency_code":"CNY","account_id":"{account_id}","date":"2026-07-01"}}]}}"#
    );
    let app_clone = app.clone();
    let handle = tokio::spawn(async move {
        send(
            &app_clone,
            req_with_token(
                "POST",
                "/api/v1/transactions/batch",
                &tok_b,
                Body::from(batch_body),
            ),
        )
        .await
    });
    let approval = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(approval.key_fields["count"], 1);
    assert!(write_gate.resolve(&approval.approval_id, WriteApprovalDecision::Allow));
    let (status, bytes) = handle.await.unwrap();
    assert_eq!(status, StatusCode::OK);
    let created: Vec<serde_json::Value> = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(created.len(), 1);
    assert_eq!(count_active(&conn, "transactions"), 1);
}

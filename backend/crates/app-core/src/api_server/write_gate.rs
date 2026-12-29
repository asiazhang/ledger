use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::{Body, to_bytes};
use axum::extract::State;
use axum::http::{Method, Request, StatusCode};
use axum::middleware::Next;
use axum::response::Response;
use serde::Serialize;
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::redact::{redact_passphrase_payload, redact_sensitive_text};

use super::auth::{AuthPrincipal, coded_rejection};
use super::session::SessionWriteMode;
use super::state::ApiState;

pub const DEFAULT_WRITE_APPROVAL_TIMEOUT: Duration = Duration::from_secs(300);
pub const WRITE_DENIED_CODE: &str = "api.write-denied";
pub const WRITE_APPROVAL_TIMEOUT_CODE: &str = "api.write-approval-timeout";
pub const WRITE_APPROVAL_CANCELLED_CODE: &str = "api.write-approval-cancelled";

const MAX_WRITE_GATE_BODY_BYTES: usize = 16 * 1024 * 1024;
const MAX_BATCH_PREVIEW_ITEMS: usize = 5;
const MASK: &str = "••••••";
const SENSITIVE_APPROVAL_KEYS: &[&str] = &[
    "authorization",
    "token",
    "api_token",
    "apitoken",
    "access_token",
    "accesstoken",
    "bearer",
    "ledger_api_token",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteApprovalDecision {
    Allow,
    Deny,
    AllowAllForSession,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteApprovalRequest {
    pub approval_id: String,
    pub session_id: String,
    pub book_fingerprint: String,
    pub method: String,
    pub path: String,
    pub summary: String,
    pub key_fields: serde_json::Value,
    pub timeout_ms: u64,
}

pub type WriteApprovalCallback = Arc<dyn Fn(WriteApprovalRequest) + Send + Sync>;

struct PendingApproval {
    session_id: String,
    sender: oneshot::Sender<WriteApprovalDecision>,
}

struct WriteGateInner {
    timeout: Duration,
    callback: Option<WriteApprovalCallback>,
    pending: HashMap<String, PendingApproval>,
}

#[derive(Clone)]
pub struct WriteGate {
    inner: Arc<Mutex<WriteGateInner>>,
}

impl Default for WriteGate {
    fn default() -> Self {
        Self::with_timeout(DEFAULT_WRITE_APPROVAL_TIMEOUT)
    }
}

impl WriteGate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_timeout(timeout: Duration) -> Self {
        Self {
            inner: Arc::new(Mutex::new(WriteGateInner {
                timeout,
                callback: None,
                pending: HashMap::new(),
            })),
        }
    }

    pub fn timeout(&self) -> Duration {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).timeout
    }

    pub fn set_timeout(&self, timeout: Duration) {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).timeout = timeout;
    }

    pub fn set_callback(&self, callback: Option<WriteApprovalCallback>) {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .callback = callback;
    }

    pub fn resolve(&self, approval_id: &str, decision: WriteApprovalDecision) -> bool {
        let entry = self
            .inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending
            .remove(approval_id);
        match entry {
            Some(pending) => pending.sender.send(decision).is_ok(),
            None => false,
        }
    }

    pub fn pending_count(&self) -> usize {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending
            .len()
    }

    pub fn pending_count_for_session(&self, session_id: &str) -> usize {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending
            .values()
            .filter(|pending| pending.session_id == session_id)
            .count()
    }

    pub fn deny_all_for_session(&self, session_id: &str) -> usize {
        let entries: Vec<PendingApproval> = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let ids: Vec<String> = guard
                .pending
                .iter()
                .filter(|(_, p)| p.session_id == session_id)
                .map(|(id, _)| id.clone())
                .collect();
            ids.into_iter()
                .filter_map(|id| guard.pending.remove(&id))
                .collect()
        };
        let count = entries.len();
        for entry in entries {
            let _ = entry.sender.send(WriteApprovalDecision::Deny);
        }
        count
    }

    pub fn deny_all(&self) -> usize {
        let entries: Vec<PendingApproval> = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.pending.drain().map(|(_, p)| p).collect()
        };
        let count = entries.len();
        for entry in entries {
            let _ = entry.sender.send(WriteApprovalDecision::Deny);
        }
        count
    }

    fn register(
        &self,
        approval_id: String,
        session_id: String,
        sender: oneshot::Sender<WriteApprovalDecision>,
    ) -> Option<(WriteApprovalCallback, Duration)> {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let callback = guard.callback.clone()?;
        let timeout = guard.timeout;
        guard
            .pending
            .insert(approval_id, PendingApproval { session_id, sender });
        Some((callback, timeout))
    }

    fn remove_pending(&self, approval_id: &str) {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending
            .remove(approval_id);
    }
}

struct PendingGuard<'a> {
    gate: &'a WriteGate,
    approval_id: String,
}

impl Drop for PendingGuard<'_> {
    fn drop(&mut self) {
        self.gate.remove_pending(&self.approval_id);
    }
}

fn is_batch_path(method: &Method, path: &str) -> bool {
    method == Method::POST && path == "/api/v1/transactions/batch"
}

fn is_batch_dry_run(method: &Method, path: &str, body: Option<&serde_json::Value>) -> bool {
    is_batch_path(method, path)
        && body
            .and_then(|v| v.get("dry_run"))
            .and_then(serde_json::Value::as_bool)
            == Some(true)
}

fn is_sensitive_approval_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    SENSITIVE_APPROVAL_KEYS.contains(&lower.as_str())
}

fn redact_approval_value(value: &serde_json::Value, secrets: &[&str]) -> serde_json::Value {
    fn walk(value: &serde_json::Value, secrets: &[&str]) -> serde_json::Value {
        match value {
            serde_json::Value::Object(map) => serde_json::Value::Object(
                map.iter()
                    .map(|(k, v)| {
                        let next = if is_sensitive_approval_key(k) && !v.is_null() {
                            serde_json::Value::String(MASK.to_owned())
                        } else {
                            walk(v, secrets)
                        };
                        (k.clone(), next)
                    })
                    .collect(),
            ),
            serde_json::Value::Array(items) => {
                serde_json::Value::Array(items.iter().map(|v| walk(v, secrets)).collect())
            }
            serde_json::Value::String(s) => {
                serde_json::Value::String(redact_sensitive_text(s, secrets))
            }
            other => other.clone(),
        }
    }
    let passphrase_redacted = redact_passphrase_payload(value);
    walk(&passphrase_redacted, secrets)
}

fn build_key_fields(
    method: &Method,
    path: &str,
    body: Option<&serde_json::Value>,
    secrets: &[&str],
) -> serde_json::Value {
    let Some(parsed) = body else {
        return serde_json::Value::Null;
    };
    let redacted = redact_approval_value(parsed, secrets);
    if is_batch_path(method, path)
        && let Some(txs) = redacted
            .get("transactions")
            .and_then(serde_json::Value::as_array)
    {
        let preview: Vec<serde_json::Value> =
            txs.iter().take(MAX_BATCH_PREVIEW_ITEMS).cloned().collect();
        return serde_json::json!({
            "count": txs.len(),
            "dedup": redacted.get("dedup").cloned().unwrap_or(serde_json::Value::Null),
            "dry_run": redacted.get("dry_run").cloned().unwrap_or(serde_json::Value::Null),
            "transactions": preview,
            "truncated": txs.len() > MAX_BATCH_PREVIEW_ITEMS,
        });
    }
    redacted
}

fn build_summary(
    method: &Method,
    path: &str,
    body: Option<&serde_json::Value>,
    secrets: &[&str],
) -> String {
    let raw = if is_batch_path(method, path) {
        let count = body
            .and_then(|v| v.get("transactions"))
            .and_then(serde_json::Value::as_array)
            .map(Vec::len);
        match count {
            Some(n) => format!("{} {}（共 {n} 笔）", method.as_str(), path),
            None => format!("{} {}", method.as_str(), path),
        }
    } else if let Some(name) = body
        .and_then(|v| v.get("name"))
        .and_then(serde_json::Value::as_str)
    {
        format!("{} {}（名称：{name}）", method.as_str(), path)
    } else {
        format!("{} {}", method.as_str(), path)
    };
    redact_sensitive_text(&raw, secrets)
}

fn write_denied_response() -> Response {
    coded_rejection(StatusCode::FORBIDDEN, WRITE_DENIED_CODE, "写入操作已被拒绝")
}

fn write_timeout_response() -> Response {
    coded_rejection(
        StatusCode::FORBIDDEN,
        WRITE_APPROVAL_TIMEOUT_CODE,
        "写入审批已超时，已自动拒绝",
    )
}

fn write_cancelled_response() -> Response {
    coded_rejection(
        StatusCode::FORBIDDEN,
        WRITE_APPROVAL_CANCELLED_CODE,
        "会话已取消或已切换，挂起的写入审批已自动拒绝",
    )
}

async fn buffer_body(
    req: Request<Body>,
) -> Result<(Request<Body>, Option<serde_json::Value>), Response> {
    let (parts, body) = req.into_parts();
    let Ok(bytes) = to_bytes(body, MAX_WRITE_GATE_BODY_BYTES).await else {
        return Err(write_denied_response());
    };
    let parsed = if bytes.is_empty() {
        None
    } else {
        serde_json::from_slice::<serde_json::Value>(&bytes).ok()
    };
    Ok((Request::from_parts(parts, Body::from(bytes)), parsed))
}

pub(crate) async fn write_gate_middleware(
    State(state): State<ApiState>,
    req: Request<Body>,
    next: Next,
) -> Response {
    let principal = req.extensions().get::<AuthPrincipal>().cloned();
    let Some(AuthPrincipal::Session {
        ctx,
        mut cancel_rx,
        bearer_token,
    }) = principal
    else {
        return next.run(req).await;
    };

    let method = req.method().clone();
    if method == Method::GET {
        return next.run(req).await;
    }

    let path = req.uri().path().to_owned();
    let (req, parsed_body) = if is_batch_path(&method, &path) {
        let Ok((rebuilt, parsed)) = buffer_body(req).await else {
            return write_denied_response();
        };
        if is_batch_dry_run(&method, &path, parsed.as_ref()) {
            return next.run(rebuilt).await;
        }
        (rebuilt, Some(parsed))
    } else {
        (req, None)
    };

    if *cancel_rx.borrow() {
        return write_cancelled_response();
    }

    match state.session_tokens.write_mode(&ctx.session_id) {
        Some(SessionWriteMode::AllowAll) => return next.run(req).await,
        Some(SessionWriteMode::Confirm) => {}
        None => return write_cancelled_response(),
    }

    let (req, parsed_body) = match parsed_body {
        Some(parsed) => (req, parsed),
        None => match buffer_body(req).await {
            Ok(pair) => pair,
            Err(rejection) => return rejection,
        },
    };

    let approval_id = Uuid::now_v7().to_string();
    let (tx, rx) = oneshot::channel();
    let Some((callback, timeout)) =
        state
            .write_gate
            .register(approval_id.clone(), ctx.session_id.clone(), tx)
    else {
        return write_denied_response();
    };
    let _guard = PendingGuard {
        gate: &state.write_gate,
        approval_id: approval_id.clone(),
    };

    let secrets = [bearer_token.as_str(), state.auth_token.as_str()];
    let approval_req = WriteApprovalRequest {
        approval_id,
        session_id: ctx.session_id.clone(),
        book_fingerprint: ctx.book_fingerprint.clone(),
        method: method.as_str().to_owned(),
        path: redact_sensitive_text(&path, &secrets),
        summary: build_summary(&method, &path, parsed_body.as_ref(), &secrets),
        key_fields: build_key_fields(&method, &path, parsed_body.as_ref(), &secrets),
        timeout_ms: timeout.as_millis().min(u64::MAX as u128) as u64,
    };

    callback(approval_req);

    tokio::select! {
        decision = rx => {
            if *cancel_rx.borrow() || !state.session_tokens.is_session_active(&ctx.session_id) {
                return write_cancelled_response();
            }
            match decision {
                Ok(WriteApprovalDecision::Allow) => next.run(req).await,
                Ok(WriteApprovalDecision::AllowAllForSession) => {
                    if !state
                        .session_tokens
                        .set_write_mode(&ctx.session_id, SessionWriteMode::AllowAll)
                    {
                        return write_cancelled_response();
                    }
                    next.run(req).await
                }
                Ok(WriteApprovalDecision::Deny) | Err(_) => write_denied_response(),
            }
        }
        _ = cancel_rx.changed() => write_cancelled_response(),
        _ = tokio::time::sleep(timeout) => write_timeout_response(),
    }
}

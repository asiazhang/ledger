use std::sync::Arc;

use axum::Json;
use axum::extract::State;
use axum::http::{HeaderMap, Request, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use sha2::{Digest, Sha256};
use tokio::sync::watch;

use ledger_infra::error::AppError;

use super::session::SessionTokenContext;
use super::state::ApiState;

pub const UNAUTHORIZED_CODE: &str = "api.unauthorized";
pub const HOST_FORBIDDEN_CODE: &str = "api.host-forbidden";
pub const ORIGIN_FORBIDDEN_CODE: &str = "api.origin-forbidden";

pub(crate) struct SecretToken(String);

impl SecretToken {
    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for SecretToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(crate::redact::REDACTED)
    }
}

#[derive(Clone)]
pub(crate) enum AuthPrincipal {
    External,
    Session {
        ctx: SessionTokenContext,
        cancel_rx: watch::Receiver<bool>,
        bearer_token: Arc<SecretToken>,
    },
}

pub fn generate_api_token() -> String {
    let mut bytes = [0u8; 32];
    #[allow(clippy::expect_used)]
    getrandom::fill(&mut bytes).expect("生成本地 API 令牌失败");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub(super) fn constant_time_digest_matches(
    provided_digest: &[u8],
    provided_len: usize,
    expected_digest: &[u8],
    expected_len: usize,
) -> bool {
    let mut diff = (provided_len ^ expected_len) as u32;
    for (a, b) in provided_digest.iter().zip(expected_digest.iter()) {
        diff |= u32::from(a ^ b);
    }
    diff == 0
}

fn constant_time_token_matches(provided: &str, expected: &str) -> bool {
    let provided_digest = Sha256::digest(provided.as_bytes());
    let expected_digest = Sha256::digest(expected.as_bytes());
    constant_time_digest_matches(
        provided_digest.as_slice(),
        provided.len(),
        expected_digest.as_slice(),
        expected.len(),
    )
}

fn host_allowed(headers: &HeaderMap) -> bool {
    let mut values = headers.get_all(axum::http::header::HOST).iter();
    let Some(value) = values.next() else {
        return false;
    };
    if values.next().is_some() {
        return false;
    }
    let Ok(host_value) = value.to_str() else {
        return false;
    };
    let host = host_value.trim();
    let (host_part, port) = if let Some(rest) = host.strip_prefix('[') {
        match rest.split_once(']') {
            Some((inside, tail)) => (inside, tail.strip_prefix(':')),
            None => return false,
        }
    } else {
        match host.split_once(':') {
            Some((name, port)) => (name, Some(port)),
            None => (host, None),
        }
    };
    match port {
        Some(port) => {
            if port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
                return false;
            }
        }
        None => {
            if host.starts_with('[') {
                return false;
            }
        }
    }
    host_part == "127.0.0.1" || host_part.eq_ignore_ascii_case("localhost")
}

fn bearer_token(headers: &HeaderMap) -> Option<&str> {
    let mut values = headers.get_all(axum::http::header::AUTHORIZATION).iter();
    let first = values.next()?;
    if values.next().is_some() {
        return None;
    }
    let value = first.to_str().ok()?;
    let (scheme, rest) = value.split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("bearer") {
        return None;
    }
    let token = rest.trim_start_matches(' ');
    if token.is_empty() { None } else { Some(token) }
}

pub(super) fn coded_rejection(status: StatusCode, code: &str, message: &str) -> Response {
    (status, Json(AppError::coded(code, message))).into_response()
}

fn unauthorized_rejection() -> Response {
    coded_rejection(
        StatusCode::UNAUTHORIZED,
        UNAUTHORIZED_CODE,
        "本地 API 令牌缺失或无效，请重新复制应用内提示词后重试",
    )
}

fn authorize(headers: &HeaderMap, state: &ApiState) -> Result<AuthPrincipal, Response> {
    if headers.contains_key(axum::http::header::ORIGIN) {
        return Err(coded_rejection(
            StatusCode::FORBIDDEN,
            ORIGIN_FORBIDDEN_CODE,
            "本地 API 拒绝携带 Origin 头的请求，请使用非浏览器客户端并重新复制提示词",
        ));
    }
    if !host_allowed(headers) {
        return Err(coded_rejection(
            StatusCode::FORBIDDEN,
            HOST_FORBIDDEN_CODE,
            "本地 API 仅接受 Host 为 127.0.0.1 或 localhost 的请求",
        ));
    }
    let Some(provided) = bearer_token(headers) else {
        return Err(unauthorized_rejection());
    };
    let session_match = state.session_tokens.authenticate(provided);
    let external_match = constant_time_token_matches(provided, state.auth_token.as_str())
        && state.external_access.is_enabled();
    if let Some(verified) = session_match {
        return Ok(AuthPrincipal::Session {
            ctx: verified.ctx,
            cancel_rx: verified.cancel_rx,
            bearer_token: Arc::new(SecretToken(provided.to_owned())),
        });
    }
    if external_match {
        return Ok(AuthPrincipal::External);
    }
    Err(unauthorized_rejection())
}

pub(crate) async fn auth_middleware(
    State(state): State<ApiState>,
    mut req: Request<axum::body::Body>,
    next: Next,
) -> Response {
    match authorize(req.headers(), &state) {
        Ok(principal) => {
            req.extensions_mut().insert(principal);
            next.run(req).await
        }
        Err(rejection) => rejection,
    }
}

pub(crate) async fn auth_fallback(
    State(state): State<ApiState>,
    req: Request<axum::body::Body>,
) -> Response {
    match authorize(req.headers(), &state) {
        Ok(_) => StatusCode::NOT_FOUND.into_response(),
        Err(rejection) => rejection,
    }
}

#[cfg(test)]
mod tests {
    use super::{constant_time_token_matches, generate_api_token, host_allowed};
    use axum::http::{HeaderMap, HeaderValue};

    #[test]
    fn 生成令牌为_256_位十六进制且两次不相同() {
        let first = generate_api_token();
        let second = generate_api_token();
        assert_eq!(first.len(), 64);
        assert!(
            first
                .chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        );
        assert_ne!(first, second);
    }

    #[test]
    fn 令牌比较相等与不等() {
        assert!(constant_time_token_matches("abc-token", "abc-token"));
        assert!(!constant_time_token_matches("abc-token", "abd-token"));
        assert!(!constant_time_token_matches("abc-token", "abc-token-x"));
        assert!(!constant_time_token_matches("", "abc-token"));
    }

    fn headers_with_host(host: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            axum::http::header::HOST,
            HeaderValue::from_str(host).unwrap(),
        );
        headers
    }

    #[test]
    fn host_白名单_仅回环主机名() {
        let empty = HeaderMap::new();
        assert!(!host_allowed(&empty));
        assert!(host_allowed(&headers_with_host("127.0.0.1:9527")));
        assert!(host_allowed(&headers_with_host("127.0.0.1")));
        assert!(host_allowed(&headers_with_host("localhost:9527")));
        assert!(host_allowed(&headers_with_host("LOCALHOST")));
        assert!(!host_allowed(&headers_with_host("evil.example.com")));
        assert!(!host_allowed(&headers_with_host(
            "127.0.0.1.evil.example.com"
        )));
        assert!(!host_allowed(&headers_with_host(
            "127.0.0.1@evil.example.com"
        )));
        assert!(!host_allowed(&headers_with_host("[::1]:9527")));
        assert!(!host_allowed(&headers_with_host("")));
        assert!(!host_allowed(&headers_with_host("[127.0.0.1]junk")));
        assert!(!host_allowed(&headers_with_host("[localhost]@evil.com")));
        assert!(!host_allowed(&headers_with_host("127.0.0.1:9527@evil.com")));
        assert!(!host_allowed(&headers_with_host("127.0.0.1:9527:extra")));
        assert!(!host_allowed(&headers_with_host("127.0.0.1:abc")));
        assert!(!host_allowed(&headers_with_host("127.0.0.1:")));
    }
}

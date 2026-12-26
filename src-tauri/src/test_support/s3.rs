use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::test_support::ScratchDir;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum S3Addressing {
    PathStyle,
    VirtualHost,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum S3Deny {
    InvalidAccessKeyId,
    AccessDenied,
    NoSuchBucket,
}

impl S3Deny {
    pub fn code(self) -> &'static str {
        match self {
            S3Deny::InvalidAccessKeyId => "InvalidAccessKeyId",
            S3Deny::AccessDenied => "AccessDenied",
            S3Deny::NoSuchBucket => "NoSuchBucket",
        }
    }
}

#[derive(Debug, Clone)]
pub struct S3StubConfig {
    pub region: String,
    pub bucket: String,
    pub access_key: String,
    pub addressing: S3Addressing,
    pub deny: Option<S3Deny>,
    pub deny_list: bool,
    pub max_keys: Option<usize>,
    pub omit_next_marker: bool,
    gate: Option<S3RequestGate>,
}

impl S3StubConfig {
    pub fn new(addressing: S3Addressing) -> Self {
        Self {
            region: "us-east-1".to_string(),
            bucket: "ledger-test".to_string(),
            access_key: "test-access-key".to_string(),
            addressing,
            deny: None,
            deny_list: false,
            max_keys: None,
            omit_next_marker: false,
            gate: None,
        }
    }

    pub fn deny(mut self, deny: S3Deny) -> Self {
        self.deny = Some(deny);
        self
    }

    pub fn deny_list(mut self) -> Self {
        self.deny_list = true;
        self
    }

    pub fn max_keys(mut self, max_keys: usize) -> Self {
        self.max_keys = Some(max_keys.max(1));
        self
    }

    pub fn omit_next_marker(mut self) -> Self {
        self.omit_next_marker = true;
        self
    }

    pub fn gated_requests(mut self) -> (Self, S3Gate) {
        let (release, release_rx) = std::sync::mpsc::channel();
        self.gate = Some(S3RequestGate {
            release: Arc::new(Mutex::new(release_rx)),
            timeouts: Arc::new(Mutex::new(0)),
        });
        (self, S3Gate { release })
    }
}

#[derive(Debug)]
pub struct S3Gate {
    release: std::sync::mpsc::Sender<()>,
}

impl S3Gate {
    pub fn release(&self, count: usize) {
        for _ in 0..count {
            self.release.send(()).ok();
        }
    }
}

#[derive(Debug, Clone)]
struct S3RequestGate {
    release: Arc<Mutex<std::sync::mpsc::Receiver<()>>>,
    timeouts: Arc<Mutex<usize>>,
}

impl S3RequestGate {
    fn wait_release(&self) {
        let result = self
            .release
            .lock()
            .expect("闸门互斥体应可用")
            .recv_timeout(GATE_WAIT_LIMIT);
        if result.is_err() {
            *self.timeouts.lock().expect("闸门超时计数应可用") += 1;
        }
    }
}

const GATE_WAIT_LIMIT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S3ObservedRequest {
    pub method: String,
    pub path: String,
    pub query: Option<String>,
    pub host: Option<String>,
    pub headers: Vec<(String, String)>,
}

impl S3ObservedRequest {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }
}

pub struct S3Stub {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key: String,
    pub addressing: S3Addressing,
    _root: ScratchDir,
    observations: Arc<Mutex<Vec<S3ObservedRequest>>>,
    violations: Arc<Mutex<Vec<String>>>,
    gate_timeouts: Arc<Mutex<usize>>,
}

impl S3Stub {
    pub fn requests(&self) -> Vec<S3ObservedRequest> {
        self.observations.lock().unwrap().clone()
    }

    pub fn gate_timeouts(&self) -> usize {
        *self.gate_timeouts.lock().unwrap()
    }

    pub fn violations(&self) -> Vec<String> {
        self.violations.lock().unwrap().clone()
    }

    pub fn channel_config(&self, space: &str) -> ledger_sync_engine::SyncChannelConfig {
        ledger_sync_engine::SyncChannelConfig {
            endpoint: self.endpoint.clone(),
            region: self.region.clone(),
            bucket: self.bucket.clone(),
            access_key: self.access_key.clone(),
            secret_key: "test-secret".to_string(),
            prefix: String::new(),
            path_style: self.addressing == S3Addressing::PathStyle,
            space_id: space.to_string(),
        }
    }
}

struct StubState {
    root: std::path::PathBuf,
    region: String,
    bucket: String,
    access_key: String,
    addressing: S3Addressing,
    deny: Option<S3Deny>,
    deny_list: bool,
    max_keys: usize,
    omit_next_marker: bool,
    gate: Option<S3RequestGate>,
    uploads: Mutex<HashMap<String, (String, String)>>,
    observations: Arc<Mutex<Vec<S3ObservedRequest>>>,
    violations: Arc<Mutex<Vec<String>>>,
}

fn xml_response(status: axum::http::StatusCode, body: String) -> axum::response::Response {
    let mut response = axum::response::Response::new(axum::body::Body::from(body));
    *response.status_mut() = status;
    response.headers_mut().insert(
        axum::http::header::CONTENT_TYPE,
        axum::http::HeaderValue::from_static("application/xml"),
    );
    response
}

fn error_xml(code: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
         <Error><Code>{code}</Code><Message>{code}</Message></Error>"
    )
}

fn empty_response(status: axum::http::StatusCode) -> axum::response::Response {
    let mut response = axum::response::Response::new(axum::body::Body::empty());
    *response.status_mut() = status;
    response
}

fn etag_response(status: axum::http::StatusCode, etag: &str) -> axum::response::Response {
    let mut response = empty_response(status);
    response.headers_mut().insert(
        axum::http::header::ETAG,
        axum::http::HeaderValue::from_str(etag).unwrap(),
    );
    response
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3])
                    && let Ok(byte) = u8::from_str_radix(hex, 16)
                {
                    out.push(byte);
                    i += 3;
                    continue;
                }
                out.push(bytes[i]);
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn parse_query(query: &str) -> HashMap<String, String> {
    query
        .split('&')
        .filter(|part| !part.is_empty())
        .map(|part| match part.split_once('=') {
            Some((key, value)) => (percent_decode(key), percent_decode(value)),
            None => (percent_decode(part), String::new()),
        })
        .collect()
}

fn collect_object_keys(
    base: &std::path::Path,
    dir: &std::path::Path,
    out: &mut Vec<(String, u64)>,
) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            collect_object_keys(base, &path, out);
        } else if meta.is_file()
            && let Ok(rel) = path.strip_prefix(base)
        {
            let key = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/");
            out.push((key, meta.len()));
        }
    }
}

fn credential_scope(authorization: &str) -> Option<(String, String, String)> {
    let rest = authorization.strip_prefix("AWS4-HMAC-SHA256 ")?;
    if !rest.contains("SignedHeaders=") || !rest.contains("Signature=") {
        return None;
    }
    let credential = rest.split(',').next()?.trim().strip_prefix("Credential=")?;
    let mut parts = credential.split('/');
    let access_key = parts.next()?.to_string();
    let _date = parts.next()?;
    let region = parts.next()?.to_string();
    let service = parts.next()?.to_string();
    if parts.next()? != "aws4_request" || parts.next().is_some() {
        return None;
    }
    Some((access_key, region, service))
}

fn addressing_key(state: &StubState, path: &str, host: Option<&str>) -> Result<String, String> {
    match state.addressing {
        S3Addressing::PathStyle => {
            if host
                .and_then(|h| h.split(':').next())
                .is_some_and(|h| h.starts_with(&format!("{}.", state.bucket)))
            {
                return Err(format!(
                    "path-style 配置收到 virtual-host 形态 Host: {host:?}"
                ));
            }
            let trimmed = path.trim_start_matches('/');
            let (bucket, key) = match trimmed.split_once('/') {
                Some((bucket, key)) => (bucket, key),
                None => (trimmed, ""),
            };
            if bucket != state.bucket {
                return Err(format!(
                    "path-style 请求的桶与配置不一致: {bucket:?} != {:?}",
                    state.bucket
                ));
            }
            Ok(key.to_string())
        }
        S3Addressing::VirtualHost => {
            let hostname = host
                .and_then(|h| h.split(':').next())
                .ok_or_else(|| "virtual-host 请求缺少 Host".to_string())?;
            let expected = format!("{}.localhost", state.bucket);
            if hostname != expected {
                return Err(format!(
                    "virtual-host 形态与配置不一致: {hostname:?} != {expected:?}"
                ));
            }
            let key = path.trim_start_matches('/');
            Ok(key.to_string())
        }
    }
}

fn object_path(state: &StubState, bucket: &str, key: &str) -> std::path::PathBuf {
    state.root.join("objects").join(bucket).join(key)
}

fn multipart_dir(state: &StubState, upload_id: &str) -> std::path::PathBuf {
    state.root.join("multipart").join(upload_id)
}

pub fn spawn_s3_stub(config: S3StubConfig) -> S3Stub {
    use axum::extract::{Request, State};
    use axum::http::{Method, StatusCode};

    async fn s3(State(state): State<Arc<StubState>>, request: Request) -> axum::response::Response {
        let method = request.method().clone();
        let uri = request.uri().clone();
        let host = request
            .headers()
            .get(axum::http::header::HOST)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let headers: Vec<(String, String)> = request
            .headers()
            .iter()
            .map(|(name, value)| {
                (
                    name.as_str().to_ascii_lowercase(),
                    value.to_str().unwrap_or("<binary>").to_string(),
                )
            })
            .collect();
        let authorization = request
            .headers()
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        state.observations.lock().unwrap().push(S3ObservedRequest {
            method: method.as_str().to_string(),
            path: uri.path().to_string(),
            query: uri.query().map(str::to_string),
            host: host.clone(),
            headers,
        });

        if let Some(gate) = &state.gate {
            gate.wait_release();
        }

        let Some(authorization) = authorization else {
            state.violations.lock().unwrap().push(format!(
                "缺少 Authorization 头: {} {}",
                method,
                uri.path()
            ));
            return empty_response(StatusCode::UNAUTHORIZED);
        };
        let Some((access_key, region, service)) = credential_scope(&authorization) else {
            state
                .violations
                .lock()
                .unwrap()
                .push(format!("Authorization 形态非法: {authorization}"));
            return empty_response(StatusCode::FORBIDDEN);
        };
        if access_key != state.access_key {
            state
                .violations
                .lock()
                .unwrap()
                .push(format!("凭据范围 access key 不一致: {access_key:?}"));
            return xml_response(
                StatusCode::FORBIDDEN,
                error_xml(S3Deny::InvalidAccessKeyId.code()),
            );
        }
        if region != state.region || service != "s3" {
            state.violations.lock().unwrap().push(format!(
                "凭据范围 region/service 不一致: {region}/{service} != {}/s3",
                state.region
            ));
            return xml_response(StatusCode::FORBIDDEN, error_xml("SignatureDoesNotMatch"));
        }

        let key = match addressing_key(&state, uri.path(), host.as_deref()) {
            Ok(key) => key,
            Err(violation) => {
                state.violations.lock().unwrap().push(violation);
                return empty_response(StatusCode::BAD_REQUEST);
            }
        };

        if let Some(deny) = state.deny {
            return match deny {
                S3Deny::InvalidAccessKeyId | S3Deny::AccessDenied => {
                    xml_response(StatusCode::FORBIDDEN, error_xml(deny.code()))
                }
                S3Deny::NoSuchBucket => xml_response(StatusCode::NOT_FOUND, error_xml(deny.code())),
            };
        }

        let query = parse_query(uri.query().unwrap_or(""));
        let body = axum::body::to_bytes(request.into_body(), usize::MAX)
            .await
            .unwrap_or_default();

        if method == Method::PUT {
            if let (Some(upload_id), Some(part_number)) =
                (query.get("uploadId"), query.get("partNumber"))
            {
                let expected = state.uploads.lock().unwrap().get(upload_id).cloned();
                if expected.as_ref() != Some(&(state.bucket.clone(), key.clone())) {
                    return empty_response(StatusCode::NOT_FOUND);
                }
                let dir = multipart_dir(&state, upload_id);
                std::fs::create_dir_all(&dir).unwrap();
                std::fs::write(dir.join(part_number), &body).unwrap();
                return etag_response(StatusCode::OK, &format!("\"part-{part_number}\""));
            }

            let target = object_path(&state, &state.bucket, &key);
            let parent = target.parent().unwrap().to_path_buf();
            std::fs::create_dir_all(&parent).unwrap();
            std::fs::write(&target, &body).unwrap();
            return etag_response(StatusCode::OK, "\"put-object\"");
        }

        if method == Method::GET {
            if key.is_empty() {
                if query.contains_key("list-type") {
                    state
                        .violations
                        .lock()
                        .unwrap()
                        .push("禁止使用 ListObjectsV2 (list-type=2)".to_string());
                    return xml_response(StatusCode::BAD_REQUEST, error_xml("NotImplemented"));
                }
                if state.deny_list {
                    return xml_response(
                        StatusCode::FORBIDDEN,
                        error_xml(S3Deny::AccessDenied.code()),
                    );
                }
                let prefix = query.get("prefix").map(String::as_str).unwrap_or("");
                let marker = query.get("marker").map(String::as_str).unwrap_or("");
                let max_keys = query
                    .get("max-keys")
                    .and_then(|v| v.parse::<usize>().ok())
                    .map(|v| v.min(state.max_keys))
                    .unwrap_or(state.max_keys);
                let bucket_root = state.root.join("objects").join(&state.bucket);
                let mut all_keys = Vec::new();
                collect_object_keys(&bucket_root, &bucket_root, &mut all_keys);
                all_keys.sort_by(|a, b| a.0.cmp(&b.0));
                let filtered: Vec<(String, u64)> = all_keys
                    .into_iter()
                    .filter(|(k, _)| k.starts_with(prefix) && k.as_str() > marker)
                    .collect();
                let is_truncated = filtered.len() > max_keys;
                let page: Vec<(String, u64)> = filtered.into_iter().take(max_keys).collect();
                let mut xml = format!(
                    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
                     <ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">\
                     <Name>{}</Name><Prefix>{}</Prefix><Marker>{}</Marker>\
                     <MaxKeys>{max_keys}</MaxKeys><IsTruncated>{is_truncated}</IsTruncated>",
                    xml_escape(&state.bucket),
                    xml_escape(prefix),
                    xml_escape(marker),
                );
                for (obj_key, size) in &page {
                    xml.push_str(&format!(
                        "<Contents><Key>{}</Key><Size>{size}</Size></Contents>",
                        xml_escape(obj_key)
                    ));
                }
                if is_truncated
                    && !state.omit_next_marker
                    && let Some((last_key, _)) = page.last()
                {
                    xml.push_str(&format!(
                        "<NextMarker>{}</NextMarker>",
                        xml_escape(last_key)
                    ));
                }
                xml.push_str("</ListBucketResult>");
                return xml_response(StatusCode::OK, xml);
            }
            return match std::fs::read(object_path(&state, &state.bucket, &key)) {
                Ok(bytes) => {
                    let mut response = axum::response::Response::new(axum::body::Body::from(bytes));
                    response.headers_mut().insert(
                        axum::http::header::CONTENT_TYPE,
                        axum::http::HeaderValue::from_static("application/octet-stream"),
                    );
                    response
                }
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => xml_response(
                    StatusCode::NOT_FOUND,
                    format!(
                        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
                         <Error><Code>NoSuchKey</Code><Message>NoSuchKey</Message>\
                         <Key>{key}</Key></Error>"
                    ),
                ),
                Err(_) => empty_response(StatusCode::INTERNAL_SERVER_ERROR),
            };
        }

        if method == Method::POST {
            if query.contains_key("uploads") {
                let upload_id = ledger_infra::db::new_uuid();
                state
                    .uploads
                    .lock()
                    .unwrap()
                    .insert(upload_id.clone(), (state.bucket.clone(), key.clone()));
                std::fs::create_dir_all(multipart_dir(&state, &upload_id)).unwrap();
                return xml_response(
                    StatusCode::OK,
                    format!(
                        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
                         <InitiateMultipartUploadResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">\
                         <Bucket>{}</Bucket><Key>{key}</Key><UploadId>{upload_id}</UploadId>\
                         </InitiateMultipartUploadResult>",
                        state.bucket
                    ),
                );
            }
            if let Some(upload_id) = query.get("uploadId") {
                let expected = state.uploads.lock().unwrap().get(upload_id).cloned();
                if expected.as_ref() != Some(&(state.bucket.clone(), key.clone())) {
                    return empty_response(StatusCode::NOT_FOUND);
                }
                let dir = multipart_dir(&state, upload_id);
                let mut parts: Vec<(u64, std::path::PathBuf)> = std::fs::read_dir(&dir)
                    .unwrap()
                    .map(|entry| entry.unwrap().path())
                    .map(|path| {
                        let number = path
                            .file_name()
                            .and_then(|n| n.to_str())
                            .and_then(|n| n.parse::<u64>().ok())
                            .unwrap();
                        (number, path)
                    })
                    .collect();
                parts.sort_by_key(|(number, _)| *number);
                let mut assembled = Vec::new();
                for (_, path) in parts {
                    assembled.extend_from_slice(&std::fs::read(path).unwrap());
                }
                let target = object_path(&state, &state.bucket, &key);
                std::fs::create_dir_all(target.parent().unwrap()).unwrap();
                std::fs::write(&target, &assembled).unwrap();
                std::fs::remove_dir_all(&dir).ok();
                state.uploads.lock().unwrap().remove(upload_id);
                return xml_response(
                    StatusCode::OK,
                    format!(
                        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
                         <CompleteMultipartUploadResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">\
                         <Location>{}</Location><Bucket>{}</Bucket><Key>{key}</Key><ETag>\"complete\"</ETag>\
                         </CompleteMultipartUploadResult>",
                        state.bucket, state.bucket
                    ),
                );
            }
        }

        if method == Method::DELETE
            && let Some(upload_id) = query.get("uploadId")
        {
            state.uploads.lock().unwrap().remove(upload_id);
            std::fs::remove_dir_all(multipart_dir(&state, upload_id)).ok();
            return empty_response(StatusCode::NO_CONTENT);
        }

        empty_response(StatusCode::METHOD_NOT_ALLOWED)
    }

    let root = ScratchDir::new("s3-stub");
    let observations = Arc::new(Mutex::new(Vec::new()));
    let violations = Arc::new(Mutex::new(Vec::new()));
    let gate_timeouts = config
        .gate
        .as_ref()
        .map(|gate| gate.timeouts.clone())
        .unwrap_or_else(|| Arc::new(Mutex::new(0)));
    let state = Arc::new(StubState {
        root: root.path().to_path_buf(),
        region: config.region.clone(),
        bucket: config.bucket.clone(),
        access_key: config.access_key.clone(),
        addressing: config.addressing,
        deny: config.deny,
        deny_list: config.deny_list,
        max_keys: config.max_keys.unwrap_or(1000),
        omit_next_marker: config.omit_next_marker,
        gate: config.gate,
        uploads: Mutex::new(HashMap::new()),
        observations: observations.clone(),
        violations: violations.clone(),
    });
    let app = axum::Router::new()
        .route("/{*path}", axum::routing::any(s3).with_state(state.clone()))
        .route("/", axum::routing::any(s3).with_state(state));
    let bind = "127.0.0.1:0";
    let listener = std::net::TcpListener::bind(bind).unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async move {
            listener.set_nonblocking(true).unwrap();
            let listener = tokio::net::TcpListener::from_std(listener).unwrap();
            axum::serve(listener, app).await.unwrap();
        });
    });
    let endpoint = match config.addressing {
        S3Addressing::PathStyle => format!("http://{addr}"),
        S3Addressing::VirtualHost => format!("http://localhost:{}", addr.port()),
    };
    S3Stub {
        endpoint,
        region: config.region,
        bucket: config.bucket,
        access_key: config.access_key,
        addressing: config.addressing,
        _root: root,
        observations,
        violations,
        gate_timeouts,
    }
}
